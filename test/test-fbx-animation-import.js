// test-fbx-animation-import.js — Lỗi 7 (BOSS1-FBX-FIX): FBX import on
// tools/animation.html.
// 1) REAL FBX files parsed in Node with three 0.160 FBXLoader (window shim:
//    the loader calls window.URL.createObjectURL for embedded textures and
//    window.innerWidth for camera nodes): every version on disk (7300 /
//    7400 / 7500 / 7700 + ASCII 7.3) must parse without throwing, and the
//    bone/skinned/animation counts must match the headless-browser sweep
//    (~/workspace/fix-boss1-walk-test/fbx-animation/probe-results.json).
//    The headline result: the Mixamo 7300 files are MESH-ONLY (0 bones in
//    the file itself — no LimbNode/Deformer nodes), NOT a loader failure.
// 2) importMocap on the real FBX animations (same shape js/app.js builds):
//    Rigged_Anims -> 3 clips x 22 tracks, 0 warnings; the Mixamo 7700
//    file -> 1 static clip (<=1 track); soidown UniRig bone_N -> 0-track
//    clips with no-mappable-bones (documented mapping limit, not a parse bug).
// 3) Static wiring asserts: the FBX-fix anchors in js/app.js,
//    tools/animation.html and the fbx.* i18n keys (VI + EN).
// Writes test/test-fbx-animation-import.json.
// Run: node test/test-fbx-animation-import.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const OUT = path.resolve(DIR, 'test-fbx-animation-import.json');

// --- FBXLoader needs a window (createObjectURL for embedded textures,
// innerWidth/innerHeight for camera nodes) — shim it for Node. ---
globalThis.window = globalThis;
globalThis.window.URL = URL;
globalThis.window.innerWidth = 1280;
globalThis.window.innerHeight = 800;
// ImageLoader (external textures) touches document; stub it so a missing
// texture file fails async instead of throwing inside parse.
globalThis.document = {
  createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, setAttribute() {} }),
  createElement: () => ({ addEventListener() {}, removeEventListener() {}, setAttribute() {} }),
};

const THREE = await import('/home/hatch/workspace/basicrig-human-test/node_modules/three/build/three.module.js');
const { FBXLoader } = await import('/home/hatch/workspace/basicrig-human-test/node_modules/three/examples/jsm/loaders/FBXLoader.js');
const { importMocap } = await import('../js/mocap-import.js');
const { I18N } = await import('../js/i18n.js');

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const WS = '/home/hatch/workspace';
const FILES = [
  // key, path, fbxVersion, expBones, expSkinned, expAnims
  ['nv2-mixamo-7300', `${WS}/user/files/nhanvat2_1_mixamo_202228.fbx`, 7300, 0, 0, 0],
  ['nv3-mixamo-7300', `${WS}/user/files/nhanvat3_1_mixamo_202203.fbx`, 7300, 0, 0, 0],
  ['thandieu-7300', `${WS}/user/files/thandieu-Mixamo.fbx`, 7300, 0, 0, 0],
  ['coco-7300', `${WS}/user/files/coco-today-Mixamo.fbx`, 7300, 0, 0, 0],
  ['lhs-mixamo-7300-meshonly', `${WS}/.test-fbx/lenhhosung-AutoRigPro-Mixamo.fbx`, 7300, 0, 0, 0],
  ['nv2-mixamo-7700', `${WS}/user/files/nhanvat2_1_mixamo_202228-28230600.fbx`, 7700, 41, 1, 1],
  ['lenhhosungv2f-7500', `${WS}/user/files/lenhhosungv2f.fbx`, 7500, 41, 1, 1],
  ['lhs-fixed-7300', `${WS}/.test-fbx/lenhhosung-AutoRigPro-Fixed.fbx`, 7300, 41, 1, 0],
  ['xbot-ascii', `${WS}/your_files/X-Bot-Mixamo.fbx`, 'ascii', 65, 1, 0],
  ['nv2-rigged-anims-7400', `${WS}/nhanvat23/nhanvat2_Rigged_Anims.fbx`, 7400, 21, 1, 3],
  ['nv3-rigged-anims-7400', `${WS}/nhanvat23/nhanvat3_Rigged_Anims.fbx`, 7400, 21, 1, 3],
  ['nv2-rigged-7400', `${WS}/nhanvat23/nhanvat2_Rigged.fbx`, 7400, 21, 1, 0],
  ['nv3-rigged-7400', `${WS}/nhanvat23/nhanvat3_Rigged.fbx`, 7400, 21, 1, 0],
  ['soidown-anims-7400', `${WS}/UniRig/results/soidown_run/tripo_convert_soidown_Anims.fbx`, 7400, 26, 1, 3],
  ['soidown-neckfix-7400', `${WS}/nhanvat23/soidown_NeckFix_v3_Rigged.fbx`, 7400, 21, 1, 0],
];

function fbxVersion(buf) {
  const magic = buf.subarray(0, 21).toString('latin1');
  if (magic.startsWith('Kaydara FBX Binary')) return buf.readUInt32LE(23);
  return 'ascii';
}

const parsed = {};
for (const [key, p, ver, expBones, expSkinned, expAnims] of FILES) {
  const exists = fs.existsSync(p);
  check(`${key}: file exists on disk`, exists, p);
  if (!exists) continue;
  const buf = fs.readFileSync(p);
  check(`${key}: FBX version is ${ver}`, fbxVersion(buf) === ver, `got ${fbxVersion(buf)}`);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  let obj = null, err = null;
  try {
    obj = new FBXLoader().parse(ab, '');
  } catch (e) { err = e; }
  check(`${key}: FBXLoader.parse does not throw`, err === null, err ? err.message.slice(0, 200) : '');
  if (!obj) continue;
  parsed[key] = obj;
  let bones = 0, skinned = 0, meshes = 0;
  const boneNames = [];
  obj.traverse((o) => {
    if (o.isBone) { bones++; boneNames.push(o.name); }
    if (o.isSkinnedMesh) skinned++;
    if (o.isMesh) meshes++;
  });
  const anims = obj.animations || [];
  check(`${key}: bones=${expBones}`, bones === expBones, `got ${bones}`);
  check(`${key}: skinnedMeshes=${expSkinned}`, skinned === expSkinned, `got ${skinned}`);
  check(`${key}: animations=${expAnims}`, anims.length === expAnims, `got ${anims.length} (${anims.map((a) => a.name).join(', ')})`);
  if (expBones === 0) {
    check(`${key}: mesh-only file still has a mesh`, meshes >= 1, `meshes=${meshes}`);
    check(`${key}: mesh-only file has no mixamorig/LimbNode strings`, !buf.toString('latin1').includes('mixamorig'), 'file contains a skeleton after all');
  }
}

// ---------- importMocap on the real FBX animations (app.js shape) ----------
function toParsed(key, obj) {
  const restPose = {};
  const bones = [];
  obj.traverse((o) => {
    if (o.isBone) {
      bones.push(o.name);
      restPose[o.name] = {
        quaternion: [o.quaternion.x, o.quaternion.y, o.quaternion.z, o.quaternion.w],
        position: [o.position.x, o.position.y, o.position.z],
      };
    }
  });
  return {
    fileName: `${key}.fbx`,
    restPose,
    sourceBones: bones,
    animations: (obj.animations || []).map((a) => ({
      name: a.name, duration: a.duration,
      tracks: a.tracks.map((tr) => ({ name: tr.name, times: [...tr.times], values: [...tr.values] })),
    })),
  };
}
{
  const res = importMocap(toParsed('nv2-rigged-anims-7400', parsed['nv2-rigged-anims-7400']), { existingIds: [] });
  check('mocap: Rigged_Anims -> 3 clips', res.clips.length === 3, `got ${res.clips.length}`);
  check('mocap: Rigged_Anims clips are Armature|Idle/Run/Attack',
    ['Armature|Idle', 'Armature|Run', 'Armature|Attack'].every((n) => res.clips.some((c) => c.name === n)),
    res.clips.map((c) => c.name).join(', '));
  check('mocap: Rigged_Anims clips have 22 tracks each',
    res.clips.every((c) => (c.tracks || []).length === 22),
    res.clips.map((c) => (c.tracks || []).length).join(','));
  check('mocap: Rigged_Anims clips have 0 warnings',
    res.clips.every((c) => (c.warnings || []).length === 0),
    JSON.stringify(res.clips.map((c) => c.warnings)));
}
{
  const res = importMocap(toParsed('nv2-mixamo-7700', parsed['nv2-mixamo-7700']), { existingIds: [] });
  check('mocap: Mixamo 7700 -> 1 clip', res.clips.length === 1, `got ${res.clips.length}`);
  check('mocap: Mixamo 7700 clip is a static pose (<=1 track)',
    res.clips.length === 1 && (res.clips[0].tracks || []).length <= 1,
    `tracks=${res.clips.length ? (res.clips[0].tracks || []).length : 'n/a'}`);
}
{
  const res = importMocap(toParsed('soidown-anims-7400', parsed['soidown-anims-7400']), { existingIds: [] });
  check('mocap: soidown UniRig -> 3 clips recorded', res.clips.length === 3, `got ${res.clips.length}`);
  check('mocap: soidown UniRig clips have 0 tracks (bone_N unmapped)',
    res.clips.every((c) => (c.tracks || []).length === 0),
    res.clips.map((c) => (c.tracks || []).length).join(','));
  check('mocap: soidown UniRig clips warn no-mappable-bones',
    res.clips.every((c) => (c.warnings || []).some((w) => (w.code || w) === 'no-mappable-bones')),
    JSON.stringify(res.clips.map((c) => c.warnings)));
}

// ---------- static wiring asserts (the fix itself) ----------
const appJs = readSrc('js/app.js');
const animHtml = readSrc('tools/animation.html');
check('wiring: app.js has the mesh-only FBX branch',
  appJs.includes("stats.jointCount === 0 && stats.meshes > 0") && appJs.includes("fbx.meshOnly"));
check('wiring: app.js shows a progress bar before character import',
  appJs.includes("ensureProgressBar('fbx-import', $('btn-import'), { cancellable: false })"));
check('wiring: app.js shows a progress bar before target import',
  appJs.includes("ensureProgressBar('fbx-import-target', $('btn-import-target'), { cancellable: false })"));
check('wiring: app.js shows a progress bar for mocap import',
  appJs.includes("ensureProgressBar('fbx-mocap-import', $('btn-mocap-import'), { cancellable: false })"));
check('wiring: app.js uses the FBX no-animation guidance for .fbx files',
  appJs.includes("fbx.mocapNoAnim"));
check('wiring: app.js flags a 1-keyframe static clip',
  appJs.includes("fbx.mocapStatic"));
check('wiring: retarget file input accepts .fbx',
  animHtml.includes('id="retarget-glb-input" accept=".glb,.gltf,.fbx,.blend"'));
check('wiring: export note sits next to the export buttons',
  animHtml.includes('data-i18n="fbx.exportNote"'));
check('wiring: js/import.js FBX parse untouched (still sync FBXLoader.parse)',
  readSrc('js/import.js').includes("obj = new FBXLoader().parse(buf, '');"));
for (const k of ['fbx.meshOnly', 'fbx.importProgress', 'fbx.mocapProgress', 'fbx.mocapNoAnim', 'fbx.mocapStatic', 'fbx.exportNote']) {
  check(`i18n: key ${k} exists in VI and EN, non-empty`,
    typeof I18N.vi[k] === 'string' && I18N.vi[k].length > 0 && typeof I18N.en[k] === 'string' && I18N.en[k].length > 0);
}

fs.writeFileSync(OUT, JSON.stringify({ pass, fail, failures }, null, 2));
console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (failures.length) console.log('Failures: ' + failures.join(' | '));
process.exit(fail ? 1 : 0);
