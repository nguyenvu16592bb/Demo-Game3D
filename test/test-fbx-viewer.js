// test-fbx-viewer.js — test js/fbx-viewer-app.js (pure helpers, Node-safe).
// 1) Synthetic unit tests (header parsing binary + ASCII, view-mode props,
//    fit distance, bbox hint, bone tree build/flatten/find, stats on a
//    fake scene, morph targets, embedded textures, bone info, session
//    meta no-op under Node).
// 2) REAL FBX files (READ-ONLY, never copied into the repo): header magic
//    + version of every .fbx in ~/workspace/nhanvat23 and the named files
//    in ~/workspace/user/files (Mixamo 41-bone file + thieulam rigged).
// Writes test/test-fbx-viewer.json. Run: node test/test-fbx-viewer.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatBytes, formatNumber, formatClipTime, clamp01,
  computeFitDistance, bboxMetersHint,
  FBX_BINARY_MAGIC, parseFBXHeader, isFBX,
  viewModeMaterialProps,
  collectFBXStats, buildBoneTree, flattenBoneTree, findBoneNode,
  collectMorphTargets, collectEmbeddedTextures, boneInfo,
  FBX_VIEWER_SESSION_KEY, saveLastFileMeta, loadLastFileMeta, clearLastFileMeta,
} from '../js/fbx-viewer-app.js';

const HOME = process.env.HOME;
const NV23 = path.resolve(HOME, 'workspace/nhanvat23');
const USER_FILES = path.resolve(HOME, 'workspace/user/files');
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-fbx-viewer.json');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// ---------- formatting / math ----------
console.log('=== formatting + math ===');
check('formatBytes: 4727888 -> 4.51 MB', formatBytes(4727888) === '4.51 MB', formatBytes(4727888));
check('formatBytes: 512 -> 512 B', formatBytes(512) === '512 B');
check('formatBytes: null -> —', formatBytes(null) === '—');
check('formatNumber: 50000 -> 50,000', formatNumber(50000) === '50,000');
check('formatClipTime: 67 -> 1:07', formatClipTime(67) === '1:07');
check('formatClipTime: 5.5 -> 0:05', formatClipTime(5.5) === '0:05');
check('formatClipTime: NaN -> 0:00', formatClipTime(NaN) === '0:00');
check('clamp01: 1.5 -> 1, -0.2 -> 0', clamp01(1.5) === 1 && clamp01(-0.2) === 0 && clamp01(0.4) === 0.4);
{
  const d = computeFitDistance(2, 50, 1.25);
  check('computeFitDistance(2, 50, 1.25) ≈ 2.68', Math.abs(d - 2.677) < 0.01, d.toFixed(3));
  check('computeFitDistance: bigger model -> bigger distance',
    computeFitDistance(180, 50, 1.25) > computeFitDistance(2, 50, 1.25));
  check('computeFitDistance: bad input -> 5', computeFitDistance(0) === 5 && computeFitDistance(NaN) === 5);
}
{
  const h = bboxMetersHint(180);
  check('bboxMetersHint(180): ≈1.80 m hint', h.meters === 1.8 && /1,80|1.80/.test(h.label), h.label);
  const h2 = bboxMetersHint(2);
  check('bboxMetersHint(2): no metres hint (not cm range)', h2.meters === null, h2.label);
  check('bboxMetersHint(0): —', bboxMetersHint(0).label === '—');
}

// ---------- FBX header ----------
console.log('\n=== FBX header ===');
function binaryHeader(version) {
  const buf = Buffer.alloc(64);
  buf.write(FBX_BINARY_MAGIC, 0, 'ascii');
  buf.writeUInt32LE(version, 23);
  return buf;
}
{
  check('parseFBXHeader: binary v7400', (() => {
    const h = parseFBXHeader(binaryHeader(7400));
    return h.format === 'binary' && h.version === 7400;
  })());
  check('parseFBXHeader: binary v7700', parseFBXHeader(binaryHeader(7700)).version === 7700);
  check('isFBX: binary header true', isFBX(binaryHeader(7500)) === true);
  const ascii = Buffer.from('; FBX 7.4.0 project file\r\nFBXHeaderExtension:  {\r\n\tFileVersion: 7400\r\n}\r\n' + 'x'.repeat(100));
  check('parseFBXHeader: ASCII v7400', (() => {
    const h = parseFBXHeader(ascii);
    return h.format === 'ascii' && h.version === 7400;
  })());
  check('isFBX: ASCII header true', isFBX(ascii) === true);
  check('parseFBXHeader: random bytes throw', (() => {
    try { parseFBXHeader(Buffer.from('hello world, this is not an fbx file at all!!')); return false; }
    catch { return true; }
  })());
  check('parseFBXHeader: empty buffer throws', (() => {
    try { parseFBXHeader(Buffer.alloc(0)); return false; } catch { return true; }
  })());
  check('isFBX: random bytes false', isFBX(Buffer.from('hello world, this is not an fbx file at all!!')) === false);
  check('isFBX: short buffer false', isFBX(Buffer.alloc(5)) === false);
}

// ---------- view modes ----------
console.log('\n=== view modes ===');
{
  const solid = viewModeMaterialProps('solid');
  check('solid: opaque, not wireframe', solid.wireframe === false && solid.transparent === false && solid.opacity === 1 && solid.depthWrite === true);
  const wire = viewModeMaterialProps('wireframe');
  check('wireframe: wireframe true, opaque', wire.wireframe === true && wire.transparent === false && wire.opacity === 1);
  const xray = viewModeMaterialProps('xray');
  check('xray: transparent 0.35, depthWrite false', xray.wireframe === false && xray.transparent === true && xray.opacity === 0.35 && xray.depthWrite === false);
  check('unknown mode falls back to solid', viewModeMaterialProps('banana').wireframe === false && viewModeMaterialProps('banana').transparent === false);
  check('solid/wireframe/xray are three distinct modes',
    JSON.stringify(solid) !== JSON.stringify(wire) && JSON.stringify(wire) !== JSON.stringify(xray));
}

// ---------- bone tree ----------
console.log('\n=== bone tree ===');
const MIXAMO_21 = [
  ['Hips', null], ['Spine', 'Hips'], ['Spine1', 'Spine'], ['Neck', 'Spine1'], ['Head', 'Neck'],
  ['LeftShoulder', 'Spine1'], ['LeftArm', 'LeftShoulder'], ['LeftForeArm', 'LeftArm'], ['LeftHand', 'LeftForeArm'],
  ['RightShoulder', 'Spine1'], ['RightArm', 'RightShoulder'], ['RightForeArm', 'RightArm'], ['RightHand', 'RightForeArm'],
  ['LeftUpLeg', 'Hips'], ['LeftLeg', 'LeftUpLeg'], ['LeftFoot', 'LeftLeg'], ['LeftToeBase', 'LeftFoot'],
  ['RightUpLeg', 'Hips'], ['RightLeg', 'RightUpLeg'], ['RightFoot', 'RightLeg'], ['RightToeBase', 'RightFoot'],
].map(([name, parentName]) => ({ name, parentName }));
{
  const tree = buildBoneTree(MIXAMO_21);
  check('buildBoneTree: 1 root (Hips)', tree.length === 1 && tree[0].name === 'Hips', tree.map((r) => r.name).join(','));
  const flat = flattenBoneTree(tree);
  check('flattenBoneTree: 21 bones', flat.length === 21, `${flat.length} bones`);
  const byName = Object.fromEntries(flat.map((r) => [r.name, r]));
  check('depth: Head 4, LeftHand 6, LeftToeBase 4, RightFoot 3',
    byName.Head.depth === 4 && byName.LeftHand.depth === 6 && byName.LeftToeBase.depth === 4 && byName.RightFoot.depth === 3,
    `Head=${byName.Head.depth} LeftHand=${byName.LeftHand.depth} LeftToeBase=${byName.LeftToeBase.depth} RightFoot=${byName.RightFoot.depth}`);
  check('path: LeftHand = Hips/Spine/Spine1/LeftShoulder/LeftArm/LeftForeArm/LeftHand',
    byName.LeftHand.path === 'Hips/Spine/Spine1/LeftShoulder/LeftArm/LeftForeArm/LeftHand', byName.LeftHand.path);
  check('findBoneNode: LeftHand found, 0 children', findBoneNode(tree, 'LeftHand')?.name === 'LeftHand' && findBoneNode(tree, 'LeftHand').children.length === 0);
  check('findBoneNode: Hips has 3 children (Spine, LeftUpLeg, RightUpLeg)',
    findBoneNode(tree, 'Hips').children.length === 3);
  check('findBoneNode: missing name -> null', findBoneNode(tree, 'Nope') === null);
  check('buildBoneTree: missing parent -> root', buildBoneTree([{ name: 'A', parentName: 'Ghost' }]).length === 1);
  check('buildBoneTree: empty -> []', buildBoneTree([]).length === 0);
  check('buildBoneTree: cycle does not hang (A<->B)',
    (() => {
      const t = buildBoneTree([{ name: 'A', parentName: 'B' }, { name: 'B', parentName: 'A' }]);
      return flattenBoneTree(t).length === 2;
    })());
}

// ---------- stats on a fake scene (no three.js in Node) ----------
console.log('\n=== collectFBXStats (fake scene) ===');
function fakeScene() {
  const texA = { uuid: 'tex-a', name: 'body_d', image: { width: 1024, height: 1024 } };
  const texB = { uuid: 'tex-b', name: 'body_n', image: { width: 512, height: 512 } };
  const mat1 = { uuid: 'mat-1', name: 'Body', map: texA, normalMap: texB };
  const mat2 = { uuid: 'mat-2', name: 'Eyes', map: texA }; // shares texA
  const mesh1 = {
    isMesh: true, isSkinnedMesh: true, name: 'BodyMesh',
    geometry: { attributes: { position: { count: 37613 } }, index: { count: 100000 } },
    material: mat1,
  };
  const mesh2 = {
    isMesh: true, name: 'EyeMesh',
    geometry: { attributes: { position: { count: 500 } }, index: null },
    material: [mat2, mat1], // multi-material, mat1 reused
  };
  const bones = MIXAMO_21.map((b) => ({ isBone: true, name: b.name }));
  const root = { traverse(fn) { fn({}); fn(mesh1); fn(mesh2); for (const b of bones) fn(b); } };
  return root;
}
{
  const s = collectFBXStats(fakeScene(), 4727888, [
    { name: 'Idle', duration: 2.5 }, { name: 'Walk', duration: 1.2 },
  ]);
  check('stats: verts 37613 + 500 = 38113', s.verts === 38113, `${s.verts}`);
  check('stats: tris 33333 + 167 = 33500', s.tris === 33500, `${s.tris}`);
  check('stats: meshes 2, skinned 1', s.meshes === 2 && s.skinnedMeshes === 1);
  check('stats: bones 21', s.bones === 21 && s.boneNames.length === 21 && s.boneNames.includes('LeftHand'));
  check('stats: materials 2 (mat1 shared, counted once)', s.materials === 2, `${s.materials}`);
  check('stats: textures 2 (texA shared, counted once)', s.textures === 2, `${s.textures}`);
  check('stats: clips 2, total duration 3.7', s.clips === 2 && Math.abs(s.totalClipDuration - 3.7) < 1e-9, `${s.totalClipDuration}`);
  check('stats: clipNames Idle/Walk', s.clipNames.join(',') === 'Idle,Walk');
  check('stats: fileSize kept', s.fileSize === 4727888);
  check('stats: empty scene -> zeros', (() => {
    const e = collectFBXStats({ traverse(fn) { fn({}); } }, 0, []);
    return e.verts === 0 && e.tris === 0 && e.bones === 0 && e.clips === 0 && e.materials === 0;
  })());
}

// ---------- morph targets / textures / bone info ----------
console.log('\n=== morphs / textures / bone info ===');
{
  const morphs = collectMorphTargets([
    { name: 'Face', morphTargetDictionary: { Smile: 0, Blink: 1 }, morphTargetInfluences: [0.5, 0] },
    { name: 'Body', morphTargetDictionary: null, morphTargetInfluences: null },
    { name: 'NoDict' },
  ]);
  check('collectMorphTargets: 1 mesh with morphs, 2 targets', morphs.length === 1 && morphs[0].targets.length === 2, JSON.stringify(morphs));
  check('morph values: Smile 0.5, Blink 0', morphs[0].targets[0].value === 0.5 && morphs[0].targets[1].value === 0);
  check('collectMorphTargets: [] -> []', collectMorphTargets([]).length === 0);
  const texA = { uuid: 't1', name: 'diffuse.png', image: { width: 2048, height: 1024, src: 'blob:http://x/1' } };
  const texB = { uuid: 't2', name: 'nrm.png', image: null };
  const list = collectEmbeddedTextures([
    { name: 'Body', map: texA, normalMap: texB },
    { name: 'Eyes', map: texA }, // same texture object again
  ]);
  check('collectEmbeddedTextures: 2 entries (shared tex counted once)', list.length === 2, `${list.length}`);
  check('texture 1: diffuse 2048x1024, embedded, has src',
    list[0].name === 'diffuse.png' && list[0].width === 2048 && list[0].height === 1024 && list[0].embedded === true && !!list[0].src);
  check('texture 2: no image -> not embedded, size null',
    list[1].embedded === false && list[1].width === null && list[1].src === null);
  check('collectEmbeddedTextures: [] -> []', collectEmbeddedTextures([]).length === 0);
  const info = boneInfo(
    { name: 'LeftHand', parent: { name: 'LeftForeArm' }, children: [{ name: 'Finger1' }], position: { x: 1, y: 2, z: 3 } },
    [10, 20, 30],
  );
  check('boneInfo: parent LeftForeArm, 1 child, local [1,2,3], world [10,20,30]',
    info.parentName === 'LeftForeArm' && info.childCount === 1 && info.childNames[0] === 'Finger1' &&
    info.localPosition.join(',') === '1,2,3' && info.worldPosition.join(',') === '10,20,30');
  check('boneInfo: null -> null', boneInfo(null) === null);
  check('boneInfo: root bone parent null', boneInfo({ name: 'Hips', parent: null, children: [], position: [0, 0, 0] }).parentName === null);
}

// ---------- session meta (Node: no sessionStorage -> safe no-ops) ----------
console.log('\n=== session meta (Node) ===');
check('FBX_VIEWER_SESSION_KEY is fbx-viewer-last-file', FBX_VIEWER_SESSION_KEY === 'fbx-viewer-last-file');
check('loadLastFileMeta() -> null without sessionStorage', loadLastFileMeta() === null);
check('saveLastFileMeta() -> false without sessionStorage', saveLastFileMeta({ name: 'x.fbx' }) === false);
check('clearLastFileMeta() -> false without sessionStorage', clearLastFileMeta() === false);

// ---------- real FBX files (read-only) ----------
console.log('\n=== real FBX files (read-only) ===');
const REAL_FILES = [
  { dir: NV23, path: 'nhanvat2_Rigged.fbx', note: 'Mixamo 21 bones (verify json)' },
  { dir: NV23, path: 'nhanvat2_Rigged_Anims.fbx', note: 'rigged + anims' },
  { dir: NV23, path: 'nhanvat3_Rigged.fbx', note: 'Mixamo 21 bones (verify json)' },
  { dir: NV23, path: 'nhanvat3_Rigged_Anims.fbx', note: 'rigged + anims' },
  { dir: USER_FILES, path: 'nhanvat2_1_mixamo_202228-28230600.fbx', note: 'Mixamo 41 bones, 1.8 m' },
  { dir: USER_FILES, path: 'thieulam-Rigged-FixedAxes-LowPoly-Grounded.fbx', note: 'thieulam rigged' },
];
const realResults = {};
for (const spec of REAL_FILES) {
  const full = path.join(spec.dir, spec.path);
  const exists = fs.existsSync(full);
  check(`${spec.path}: file exists`, exists);
  if (!exists) { realResults[spec.path] = { exists: false }; continue; }
  const buf = fs.readFileSync(full);
  const size = buf.length;
  check(`${spec.path}: size > 1 MB (${formatBytes(size)})`, size > 1024 * 1024, formatBytes(size));
  let header = null;
  try { header = parseFBXHeader(buf); } catch (e) { header = { error: e.message }; }
  check(`${spec.path}: binary FBX header, version ${header?.version}`,
    header?.format === 'binary' && Number.isFinite(header?.version) && header.version >= 7000 && header.version <= 8000,
    header?.format ? `format=${header.format} version=${header.version}` : header?.error);
  check(`${spec.path}: isFBX true`, isFBX(buf) === true);
  realResults[spec.path] = { size, header, note: spec.note };
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Pure-helper unit tests + read-only FBX header checks on real files in ~/workspace/nhanvat23 and ~/workspace/user/files (no files copied into the repo). Browser behaviour (three.js render, skeleton, clip playback, screenshot) is verified separately by the headless-Chromium probe in ~/workspace/fbx-pages-test/fbx-viewer/.',
  realFiles: realResults,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
