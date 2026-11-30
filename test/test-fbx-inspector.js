// test-fbx-inspector.js — test js/fbx-inspector-app.js (pure helpers).
// 1) Synthetic unit tests on fake THREE-like objects (no WebGL, no DOM):
//    header parsing, track-name parsing, clip description + fps estimate,
//    material/texture description, analyzeFBX counts/tree/bones/clips,
//    warnings (dup bone, unnamed node, empty clip, track <2 keys,
//    missing texture), buildReport shape.
// 2) REAL FBX files (READ-ONLY, never copied into the repo): header-only
//    parse of the Mixamo + rigged files in ~/workspace/user/files and
//    ~/workspace/nhanvat23 — asserts binary format + known versions
//    (Mixamo nv2 7700, Mixamo nv3 7300, Anims 7400, thieulam 7300,
//    measured 2026-11-30).
// Writes test/test-fbx-inspector.json. Run: node test/test-fbx-inspector.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatBytes, formatNumber, parseFBXHeader, fbxVersionLabel, parseTrackName,
  describeClip, describeMaterial, describeTexture, analyzeFBX, buildWarnings, buildReport,
} from '../js/fbx-inspector-app.js';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-fbx-inspector.json');
const USER_FILES = path.resolve(process.env.HOME, 'workspace/user/files');
const NV23 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// ---------- fake THREE-like objects ----------
function fakeObj(props = {}) {
  return {
    name: '', type: 'Object3D', children: [],
    position: { x: 0, y: 0, z: 0 },
    isBone: false, isMesh: false, isSkinnedMesh: false,
    ...props,
  };
}
function fakeMesh(props = {}) {
  return fakeObj({
    isMesh: true,
    geometry: {
      attributes: { position: { count: 300 } },
      index: { count: 900 },
    },
    material: null,
    ...props,
  });
}
function fakeTrack(name, times) {
  return { name, times: Float32Array.from(times), values: new Float32Array(times.length * 3) };
}

console.log('=== format helpers ===');
check('formatBytes: 4727888 -> 4.51 MB', formatBytes(4727888) === '4.51 MB', formatBytes(4727888));
check('formatBytes: 512 -> 512 B', formatBytes(512) === '512 B');
check('formatBytes: null -> —', formatBytes(null) === '—');
check('formatNumber: 50000 -> 50,000', formatNumber(50000) === '50,000');
check('fbxVersionLabel: 7700 -> 7.7', fbxVersionLabel(7700) === '7.7');
check('fbxVersionLabel: 7300 -> 7.3', fbxVersionLabel(7300) === '7.3');

console.log('\n=== parseFBXHeader (synthetic) ===');
{
  const bin = new Uint8Array(64);
  const magic = 'Kaydara FBX Binary  \0';
  for (let i = 0; i < magic.length; i++) bin[i] = magic.charCodeAt(i);
  new DataView(bin.buffer).setUint32(23, 7700, true);
  const h = parseFBXHeader(bin);
  check('binary header: format binary, version 7700, label 7.7',
    h.format === 'binary' && h.version === 7700 && h.versionLabel === '7.7', JSON.stringify(h));
}
{
  const ascii = new TextEncoder().encode('; FBX 7.4.0 project file\nFBXHeaderExtension:  {\n\tFBXHeaderVersion: 1003\n\tFBXVersion: 7400\n');
  const h = parseFBXHeader(ascii);
  check('ascii header: format ascii, version 7400', h.format === 'ascii' && h.version === 7400, JSON.stringify(h));
}
{
  let threw = false;
  try { parseFBXHeader(new Uint8Array(10)); } catch { threw = true; }
  check('too short (<27B) throws', threw);
  let threw2 = false;
  try { parseFBXHeader(new TextEncoder().encode('not an fbx file at all, definitely long enough text here')); } catch { threw2 = true; }
  check('non-FBX text throws', threw2);
}

console.log('\n=== parseTrackName ===');
{
  const a = parseTrackName('Hips.position');
  check('Hips.position -> node Hips, property position', a.node === 'Hips' && a.property === 'position');
  const b = parseTrackName('mixamorig:LeftArm.quaternion');
  check('mixamorig:LeftArm.quaternion keeps prefix', b.node === 'mixamorig:LeftArm' && b.property === 'quaternion');
  const c = parseTrackName('Head.morphTargetInfluences[2]');
  check('morph track -> property morph, index 2', c.node === 'Head' && c.property === 'morph' && c.morphIndex === 2);
  const d = parseTrackName('NoDot');
  check('no dot -> property (không rõ)', d.property === '(không rõ)');
}

console.log('\n=== describeClip ===');
{
  const clip = {
    name: 'Walk', duration: 1.0,
    tracks: [
      fakeTrack('Hips.position', [0, 1 / 30, 2 / 30, 1]),
      fakeTrack('LeftArm.quaternion', [0, 1 / 30, 2 / 30, 1]),
      fakeTrack('Head.scale', [0]),
    ],
  };
  const d = describeClip(clip);
  check('clip: 3 tracks, 9 total keys', d.tracks === 3 && d.totalKeys === 9, `${d.tracks} tracks, ${d.totalKeys} keys`);
  check('clip: fpsEstimate 30 from 1/30 gaps', d.fpsEstimate === 30, `fps=${d.fpsEstimate}`);
  check('clip: frames 31 (1.0s @30fps + 1)', d.frames === 31, `frames=${d.frames}`);
  check('clip: duration 1.0', d.duration === 1);
  check('clip: track detail node/property parsed',
    d.trackDetails[0].node === 'Hips' && d.trackDetails[0].property === 'position' && d.trackDetails[1].property === 'quaternion');
  check('clip: single-key track keeps keys=1', d.trackDetails[2].keys === 1);
}
{
  const empty = describeClip({ name: 'Empty', duration: 0, tracks: [] });
  check('empty clip: 0 tracks, fps null, frames null',
    empty.tracks === 0 && empty.fpsEstimate === null && empty.frames === null);
}

console.log('\n=== describeMaterial / describeTexture ===');
{
  const mat = {
    name: 'Skin', type: 'MeshStandardMaterial', transparent: false, opacity: 1,
    color: { getHexString: () => 'c8a080' },
    map: { name: 'skin_diffuse' }, normalMap: null,
  };
  const d = describeMaterial(mat);
  check('material: color #c8a080, 1 map slot', d.color === '#c8a080' && d.maps.length === 1 && d.maps[0].slot === 'map');
  const noColor = describeMaterial({ name: 'M', type: 'MeshBasicMaterial' });
  check('material without color -> color null', noColor.color === null);
  const emb = describeTexture({ name: 'tex', image: { src: 'data:image/png;base64,AAA', width: 512, height: 512 } });
  check('texture data-URL -> nhúng, 512x512', emb.source === 'nhúng' && emb.width === 512 && emb.height === 512);
  const ext = describeTexture({ name: 'tex2', image: { src: 'models/foo.fbm/tex.jpg', width: 1024, height: 1024 } });
  check('texture path -> ngoài, file kept', ext.source === 'ngoài' && ext.file === 'models/foo.fbm/tex.jpg');
  const missing = describeTexture({ name: 'tex3', image: null });
  check('texture no image -> thiếu', missing.source === 'thiếu');
}

console.log('\n=== analyzeFBX (synthetic scene) ===');
let analysis;
{
  const hips = fakeObj({ name: 'Hips', isBone: true, position: { x: 0, y: 1, z: 0 } });
  const spine = fakeObj({ name: 'Spine', isBone: true, position: { x: 0, y: 0.2, z: 0 } });
  const spineDup = fakeObj({ name: 'Spine', isBone: true, position: { x: 0, y: 0.1, z: 0 } });
  const unnamed = fakeObj({ name: '', isBone: true });
  const mesh = fakeMesh({
    name: 'Body',
    morphTargetDictionary: { Smile: 0, Blink: 1 },
    material: { name: 'Skin', type: 'MeshStandardMaterial', color: { getHexString: () => 'ffffff' }, map: { name: 'skin', image: null } },
  });
  const root = fakeObj({ name: 'Root', children: [hips, mesh] });
  hips.children = [spine, spineDup, unnamed];
  const clips = [
    { name: 'Idle', duration: 2, tracks: [fakeTrack('Hips.position', [0, 0.5, 1, 1.5, 2]), fakeTrack('Spine.quaternion', [0, 1, 2])] },
    { name: 'Empty', duration: 0, tracks: [] },
  ];
  const bbox = { min: [-0.5, 0, -0.3], max: [0.5, 1.8, 0.3], size: [1, 1.8, 0.6], center: [0, 0.9, 0] };
  analysis = analyzeFBX(root, clips, { name: 'test.fbx', size: 123456, format: 'binary', version: 7700, versionLabel: '7.7', unitScaleFactor: 100 }, bbox);
  check('counts: 6 nodes, 1 mesh, 4 bones, 2 clips', analysis.counts.nodes === 6 && analysis.counts.meshes === 1 && analysis.counts.bones === 4 && analysis.counts.clips === 2,
    JSON.stringify(analysis.counts));
  check('counts: 900 tris / 300 verts', analysis.counts.totalTriangles === 300 && analysis.counts.totalVertices === 300,
    `${analysis.counts.totalTriangles} tris, ${analysis.counts.totalVertices} verts`);
  check('counts: 1 material, 1 texture, 2 morphs',
    analysis.counts.materials === 1 && analysis.counts.textures === 1 && analysis.counts.morphTargets === 2);
  check('counts: 1 unnamed node', analysis.counts.unnamedNodes === 1);
  check('height 1.8 from bbox Y (unit m, factor 100)', analysis.height === 1.8);
  check('unitScaleFactor kept in report file', analysis.file.unitScaleFactor === 100 && analysis.file.unit === 'm');
  check('bboxMeters equals bbox when factor is 100', analysis.bboxMeters.size[1] === 1.8);
  {
    // Blender cm export (factor 1): raw 101.045 units = 1.010 m, not 101 m.
    const cm = analyzeFBX(root, [], { name: 'cm.fbx', unitScaleFactor: 1 },
      { min: [0, 0, 0], max: [50, 101.045, 30], size: [50, 101.045, 30], center: [25, 50.5, 15] });
    check('cm file (factor 1): height 1.011 m after conversion', cm.height === 1.011, `height=${cm.height}`);
    check('cm file: bboxMeters Y 1.0105, unit cm', cm.bboxMeters.size[1] === 1.0105 && cm.file.unit === 'cm');
    const noFactor = analyzeFBX(root, [], { name: 'nof.fbx' },
      { min: [0, 0, 0], max: [50, 101.045, 30], size: [50, 101.045, 30], center: [25, 50.5, 15] });
    check('missing factor + big bbox (101): guesses cm, height 1.011',
      noFactor.height === 1.011 && noFactor.file.unitScaleFactor === 1 && noFactor.file.unitGuessed === true, `height=${noFactor.height}`);
    const noFactorSmall = analyzeFBX(root, [], { name: 'thieulam-like.fbx' },
      { min: [-0.7, 0, -0.4], max: [0.7, 1.8, 0.4], size: [1.4, 1.8, 0.8], center: [0, 0.9, 0] });
    check('missing factor + small bbox (1.8): guesses m, height 1.8',
      noFactorSmall.height === 1.8 && noFactorSmall.file.unitScaleFactor === 100 && noFactorSmall.file.unitGuessed === true, `height=${noFactorSmall.height}`);
  }
  check('tree: root has 2 children, Hips depth 1, Spine depth 2',
    analysis.tree.children.length === 2 && analysis.tree.children[0].depth === 1 && analysis.tree.children[0].children[0].depth === 2);
  check('bones: parent of Spine is Hips, depth 2',
    analysis.bones.find((b) => b.name === 'Spine' && b.depth === 2)?.parent === 'Hips');
  check('bones: position kept', analysis.bones[0].position[1] === 1);
  check('morphs: Body has Smile, Blink', analysis.morphs.length === 1 && analysis.morphs[0].targets.join(',') === 'Smile,Blink');
  check('clips: Idle fps 2 (min gap 0.5)', analysis.clips[0].fpsEstimate === 2, `fps=${analysis.clips[0].fpsEstimate}`);
  check('no bbox -> height null', analyzeFBX(root, [], {}, null).height === null);
}

console.log('\n=== buildWarnings ===');
{
  const w = buildWarnings(analysis);
  const codes = w.map((x) => x.code);
  check('warn: DUP_BONE for Spine x2', codes.includes('DUP_BONE'), codes.join(','));
  check('warn: UNNAMED_NODE', codes.includes('UNNAMED_NODE'));
  check('warn: EMPTY_CLIP for Empty', codes.includes('EMPTY_CLIP'));
  check('warn: MISSING_TEXTURE for skin map with no image', codes.includes('MISSING_TEXTURE'));
  check('warn: no TRACK_FEW_KEYS (all tracks >= 2 keys here)', !codes.includes('TRACK_FEW_KEYS'));
  check('warn: no NO_BONES (bones exist)', !codes.includes('NO_BONES'));
  const clean = buildWarnings(analyzeFBX(
    fakeObj({ name: 'R', children: [fakeObj({ name: 'B', isBone: true })] }),
    [{ name: 'A', duration: 1, tracks: [fakeTrack('B.position', [0, 1])] }], {}, null));
  check('clean scene: 0 warnings', clean.length === 0, clean.map((x) => x.code).join(','));
  const fewKeys = buildWarnings(analyzeFBX(fakeObj({ name: 'R' }),
    [{ name: 'A', duration: 1, tracks: [fakeTrack('B.position', [0])] }], {}, null));
  check('single-key track -> TRACK_FEW_KEYS', fewKeys.some((x) => x.code === 'TRACK_FEW_KEYS'));
  const meshOnly = buildWarnings(analyzeFBX(fakeObj({ name: 'R', children: [fakeMesh({ name: 'M' })] }), [], {}, null));
  check('mesh-only scene -> NO_BONES', meshOnly.some((x) => x.code === 'NO_BONES'));
}
{
  const r = buildReport(analysis, buildWarnings(analysis));
  check('buildReport: tool + file + counts + nodeTree + warnings',
    r.tool.startsWith('FBX Inspector') && r.file.name === 'test.fbx' && r.counts.bones === 4
    && Array.isArray(r.nodeTree.children) && Array.isArray(r.warnings) && r.warnings.length > 0);
  check('buildReport: JSON-serialisable', typeof JSON.stringify(r) === 'string' && JSON.parse(JSON.stringify(r)).counts.nodes === 6);
}

// ---------- real FBX files: header only (read-only) ----------
console.log('\n=== real FBX headers (read-only) ===');
const realFiles = {
  mixamo: { path: path.join(USER_FILES, 'nhanvat2_1_mixamo_202228-28230600.fbx'), version: 7700 },
  mixamoNv3: { path: path.join(USER_FILES, 'nhanvat3_1_mixamo_202203.fbx'), version: 7300 },
  nv2Anims: { path: path.join(NV23, 'nhanvat2_Rigged_Anims.fbx'), version: 7400 },
  nv3Anims: { path: path.join(NV23, 'nhanvat3_Rigged_Anims.fbx'), version: 7400 },
  thieulam: { path: path.join(USER_FILES, 'thieulam-Rigged-FixedAxes-LowPoly-Grounded.fbx'), version: 7300 },
};
const headerResults = {};
for (const [key, spec] of Object.entries(realFiles)) {
  const buf = fs.readFileSync(spec.path);
  const h = parseFBXHeader(buf);
  check(`${key}: binary FBX version ${spec.version}`,
    h.format === 'binary' && h.version === spec.version, `got ${h.format} ${h.version}, ${formatBytes(buf.length)}`);
  headerResults[key] = { file: path.basename(spec.path), size: buf.length, ...h };
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Pure-helper tests for js/fbx-inspector-app.js. Real FBX files are header-parsed read-only (no copies in the repo); full structure (bones/clips/tracks) is verified in the real browser probe ~/workspace/fbx-pages-test/fbx-inspector/.',
  pass, fail,
  realHeaders: headerResults,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
