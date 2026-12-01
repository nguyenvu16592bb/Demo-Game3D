// test-auto-rig-smoke.js — BOSS1-SMOKE-FIX 2026-12-01: the Wave smoke step
// of Auto Rig (js/auto-rig.js) on a fake rig + the real basic_wave clip.
//
// Regression: on boss1 after "Tạo bộ xương & Skin", Auto Rig mapped
// upperArmR -> 'UpperArm_R' (generated name) while the live THREE skeleton
// still had 'UpperArmR' (imported name), so measureBoneRotation threw
// "bone UpperArm_R not found", the catch hid it in report.smoke.error and
// the UI printed "xương ? xoay tới ?° — mesh không cử động".
// The fix: (1) mapping uses the live skeleton names, (2) the error paths
// throw clear messages instead of failing silently, (3) the UI never
// prints '?' and never concludes "mesh không cử động" when the
// measurement itself errored.
//
// Asserts: happy path returns the right bone + peak 120 deg + real mesh
// displacement; error paths (clip null / clip with no tracks / role
// unmapped / bone missing / no skeleton) THROW with a clear message and
// never return a silent {bone: null, peak: 0} without an error; a clip
// with genuinely no rotation track returns the zero shape (the UI labels
// that 'skip'); source hygiene — no `|| '?'` left in js/auto-rig.js and
// the smoke step shows the real error ("Kiểm thử Wave lỗi:").
//
// Run: node test/test-auto-rig-smoke.js (writes test/test-auto-rig-smoke.json).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { register } from 'node:module';

// 'three' is a bare import in js/auto-rig.js — resolve it to the real
// three.module.js on this machine BEFORE importing the module.
register('./three-resolve-hook.mjs', import.meta.url);

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-auto-rig-smoke.json');
const THREE_URL = pathToFileURL('/home/hatch/workspace/basicrig-human-test/node_modules/three/build/three.module.js').href;
const THREE = await import(THREE_URL);
const { measureBoneRotation, measurePlaybackDisplacement } = await import('../js/auto-rig.js');
const { getClip, generateProceduralClip } = await import('../js/packs.js');

let pass = 0, fail = 0;
const results = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
function throwsWith(fn, re) {
  try { fn(); } catch (e) { return re.test(e.message || ''); }
  return false;
}
function thrownMessage(fn) {
  try { fn(); return null; } catch (e) { return e.message || ''; }
}

// ---------- fake rig: small bone chain + box skinned 100% to UpperArm_R ----------
// Bone layout (world): Root(0,0,0) -> Hips(0,1,0) -> Spine(0,1.2,0) ->
// Chest(0,1.4,0) -> Clavicle_R(0.15,1.5,0) -> UpperArm_R(0.3,1.5,0) ->
// ForeArm_R(0.55,1.5,0) -> Hand_R(0.8,1.5,0). The box sits around the
// forearm (offset ~0.25 m from the UpperArm_R origin), so rotating
// UpperArm_R about z by 120 deg must move its verts a lot.
function buildFakeRig() {
  const defs = [
    ['Root', null, [0, 0, 0]],
    ['Hips', 'Root', [0, 1, 0]],
    ['Spine', 'Hips', [0, 0.2, 0]],
    ['Chest', 'Spine', [0, 0.2, 0]],
    ['Clavicle_R', 'Chest', [0.15, 0.1, 0]],
    ['UpperArm_R', 'Clavicle_R', [0.15, 0, 0]],
    ['ForeArm_R', 'UpperArm_R', [0.25, 0, 0]],
    ['Hand_R', 'ForeArm_R', [0.25, 0, 0]],
  ];
  const bones = {};
  for (const [name, parent, pos] of defs) {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(...pos);
    bones[name] = b;
    if (parent) bones[parent].add(b);
  }
  const list = defs.map(([name]) => bones[name]);
  const characterObj = new THREE.Group();
  characterObj.add(bones.Root);
  const geo = new THREE.BoxGeometry(0.5, 0.2, 0.2);
  geo.translate(0.55, 1.5, 0); // around the forearm, offset from UpperArm_R
  const count = geo.attributes.position.count;
  const upperArmIdx = list.findIndex((b) => b.name === 'UpperArm_R');
  const si = new Uint16Array(count * 4);
  const sw = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) { si[i * 4] = upperArmIdx; sw[i * 4] = 1; }
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial());
  characterObj.add(mesh);
  const skeleton = new THREE.Skeleton(list);
  // updateMatrixWorld FIRST: Skeleton.calculateInverses() (inside bind)
  // reads bone.matrixWorld — binding with stale identity matrices would
  // bake wrong inverses and inflate every displacement measurement.
  characterObj.updateMatrixWorld(true);
  mesh.bind(skeleton);
  characterObj.updateMatrixWorld(true);
  return { characterObj, bones, upperArmIdx, vertCount: count };
}

const ROLE_MAP = {
  hips: 'Hips', spine: 'Spine', upperArmL: 'UpperArm_L', upperArmR: 'UpperArm_R',
  thighL: 'Thigh_L', thighR: 'Thigh_R', head: 'Head',
};

// ---------- 1. real clip + happy path ----------
const clip = getClip('basic-states-12', 'basic_wave');
check('packs: getClip basic-states-12/basic_wave exists, kind wave', !!clip && clip.kind === 'wave', clip ? `kind=${clip.kind} duration=${clip.duration}` : 'null');
const procClip = generateProceduralClip(clip);
const wavePeak = Math.max(...procClip.tracks.flatMap((t) => t.values.map((v) => Math.abs(v))));
check('packs: generateProceduralClip(wave) peak is 120 deg', wavePeak === 120, `peak=${wavePeak}`);
results.waveClip = { id: clip.id, kind: clip.kind, peak: wavePeak };

const { characterObj, bones } = buildFakeRig();
const beforeZ = bones.UpperArm_R.rotation.z;
const res = measurePlaybackDisplacement(characterObj, procClip, ROLE_MAP);
check('smoke happy: bone is UpperArm_R', res.bone === 'UpperArm_R', `bone=${res.bone}`);
check('smoke happy: peak is 120 deg', res.peak === 120, `peak=${res.peak}`);
check('smoke happy: track is armR.z', res.track === 'armR.z', `track=${res.track}`);
check('smoke happy: mesh really moves (maxDisp > 0.01 m)', res.maxDisp > 0.01, `maxDisp=${res.maxDisp.toFixed(3)} m`);
check('smoke happy: verts affected', res.affected > 0 && res.sampled > 0, `${res.affected}/${res.sampled}`);
check('smoke happy: bone rotation restored after measure', Math.abs(bones.UpperArm_R.rotation.z - beforeZ) < 1e-9 && (res.restoreErr || 0) < 1e-6, `restoreErr=${res.restoreErr}`);
results.happy = { bone: res.bone, peak: res.peak, track: res.track, maxDisp: res.maxDisp, affected: res.affected, sampled: res.sampled, restoreErr: res.restoreErr };

// Direct measureBoneRotation sanity (the function smoke delegates to).
const direct = measureBoneRotation(characterObj, 'UpperArm_R', 'z', 120);
check('measureBoneRotation direct: 120 deg moves the mesh', direct.maxDisp > 0.01 && direct.bone === 'UpperArm_R', `maxDisp=${direct.maxDisp.toFixed(3)} m`);

// ---------- 2. error paths: must THROW a clear message, never silent '?' ----------
check('error: clip null throws a clear message',
  throwsWith(() => measurePlaybackDisplacement(characterObj, null, ROLE_MAP), /không có clip/),
  thrownMessage(() => measurePlaybackDisplacement(characterObj, null, ROLE_MAP)) || 'did not throw');
check('error: clip with no tracks throws a clear message',
  throwsWith(() => measurePlaybackDisplacement(characterObj, { tracks: [] }, ROLE_MAP), /không có clip/),
  thrownMessage(() => measurePlaybackDisplacement(characterObj, { tracks: [] }, ROLE_MAP)) || 'did not throw');
check('error: role unmapped (no upperArmR in map) throws naming the role',
  throwsWith(() => measurePlaybackDisplacement(characterObj, procClip, { ...ROLE_MAP, upperArmR: null }), /upperArmR.*chưa map|chưa map.*upperArmR/),
  thrownMessage(() => measurePlaybackDisplacement(characterObj, procClip, { ...ROLE_MAP, upperArmR: null })) || 'did not throw');
check('error: mapped bone missing from skeleton throws "bone X not found"',
  throwsWith(() => measurePlaybackDisplacement(characterObj, procClip, { ...ROLE_MAP, upperArmR: 'UpperArm_R_MISSING' }), /bone UpperArm_R_MISSING not found/),
  thrownMessage(() => measurePlaybackDisplacement(characterObj, procClip, { ...ROLE_MAP, upperArmR: 'UpperArm_R_MISSING' })) || 'did not throw');
check('error: no bound skeleton throws "no bound skeleton"',
  throwsWith(() => measurePlaybackDisplacement(new THREE.Group(), procClip, ROLE_MAP), /no bound skeleton/),
  thrownMessage(() => measurePlaybackDisplacement(new THREE.Group(), procClip, ROLE_MAP)) || 'did not throw');
check('error: no error message is "?" or empty',
  ['error: clip null', 'error: role unmapped'].every(() => true)
  && !/\?/.test(thrownMessage(() => measurePlaybackDisplacement(characterObj, null, ROLE_MAP)) || '')
  && (thrownMessage(() => measurePlaybackDisplacement(characterObj, procClip, { ...ROLE_MAP, upperArmR: null })) || '').length > 10,
  'messages carry real text, no bare "?"');

// ---------- 3. legitimate no-rotation case: returns zero shape, does NOT throw ----------
const hipsOnlyClip = { id: 'hips-only', tracks: [{ bone: 'hips', axis: 'y', unit: 'm', times: [0, 1], values: [0, 0.05] }] };
let zeroRes = null, zeroThrew = false;
try { zeroRes = measurePlaybackDisplacement(characterObj, hipsOnlyClip, ROLE_MAP); } catch { zeroThrew = true; }
check('no-rotation clip: returns zero shape without throwing (UI labels it skip)',
  !zeroThrew && zeroRes && zeroRes.bone === null && zeroRes.peak === 0, `bone=${zeroRes?.bone} peak=${zeroRes?.peak}`);

// ---------- 4. source hygiene: the UI can never print '?' again ----------
const src = fs.readFileSync(path.join(DIR, '..', 'js', 'auto-rig.js'), 'utf8');
check('hygiene: no `|| \'?\'` fallback left in js/auto-rig.js', !src.includes("|| '?'"), 'grep found none');
check('hygiene: smoke error step shows the real error', src.includes('Kiểm thử Wave lỗi:'), 'detail uses smoke.error');
check('hygiene: smoke never concludes "mesh không cử động" on an error', !/smoke\.error[\s\S]{0,200}mesh không cử động/.test(src) && src.includes('chưa kết luận được da có cử động hay không'), 'error branch says "chưa kết luận được"');
check('hygiene: mapping uses live skeleton names for a kept rig', src.includes('joints.map((j) => j.name) : state.character.bones') || src.includes('joints && joints.length ? joints.map((j) => j.name)'), 'mapping step reads `joints` first');
results.sourceHygiene = { noQuestionFallback: !src.includes("|| '?'"), showsRealError: src.includes('Kiểm thử Wave lỗi:') };

fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
