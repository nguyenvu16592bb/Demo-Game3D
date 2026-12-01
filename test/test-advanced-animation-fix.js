// test-advanced-animation-fix.js — Node tests for the ADVANIM-FIX round
// (2026-12-01): the new pure modules the page's fixes are built on.
//   js/advanced-animation-form.js   (form gate: kind wins, unknown)
//   js/advanced-animation-adapt.js  (kind normalisation before adapt)
//   js/advanced-animation-mapping.js (bone_N -> topology mapping)
//   js/advanced-animation-testrig.js (Test Rig / Neck Check wrappers)
//   js/advanced-animation-imported.js (file clips -> page clips)
//   js/advanced-animation-export.js  (GLB export tracks, hips-bob kept)
// Run: node test/test-advanced-animation-fix.js
// Writes test-advanced-animation-fix.json next to this file.
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { advanimClipForm, advanimCanPlay, effectiveGaitKind } from '../js/advanced-animation-form.js';
import { adaptClipForPage, normalizeClipForAdapt, adaptKindOfClip } from '../js/advanced-animation-adapt.js';
import { chooseRigMapping, isBoneNNames } from '../js/advanced-animation-mapping.js';
import { runTestRigFromInput, runNeckCheckFromPositions } from '../js/advanced-animation-testrig.js';
import { threeClipToProcClip } from '../js/advanced-animation-imported.js';
import { buildExportTracks } from '../js/advanced-animation-export.js';
import { generateProceduralClip } from '../js/packs.js';
import { generateLocomotionClip } from '../js/autogen-locomotion.js';
import { generateRig } from '../js/rig.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
const failed = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failed.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

const AXES = {
  armL: { fwd: { axis: 'x', sign: 1 }, out: { axis: 'z', sign: 1 } },
  armR: { fwd: { axis: 'x', sign: 1 }, out: { axis: 'z', sign: 1 } },
  foreArmL: { fwd: { axis: 'x', sign: 1 }, out: { axis: 'z', sign: 1 } },
  foreArmR: { fwd: { axis: 'x', sign: 1 }, out: { axis: 'z', sign: 1 } },
};
const foreArmTracks = (clip) => (clip.tracks || []).filter((t) => t.bone === 'foreArmL' || t.bone === 'foreArmR');

// ---------- form ----------
check('form: kind wins over a contradicting form (quad kind + form human)',
  advanimClipForm({ form: 'human', kind: 'quad-walk' }) === 'quadruped');
check('form: kind wins the other way too (human kind + form quadruped)',
  advanimClipForm({ form: 'quadruped', kind: 'walk' }) === 'human');
check('form: kind from params.kind (legacy locomotion)',
  advanimClipForm({ params: { kind: 'run' } }) === 'human');
check('form: Text-to-Motion walk (gaitKind) is human',
  advanimClipForm({ kind: 'text2motion', gaitKind: 'walk' }) === 'human');
check('form: no kind/form is unknown, not human',
  advanimClipForm({}) === 'unknown' && advanimClipForm(null) === 'unknown');
check('form: form-only valid value is honoured',
  advanimClipForm({ form: 'quadruped' }) === 'quadruped' && advanimClipForm({ form: 'floating' }) === 'floating');
check('form: ghost-hover kind maps to floating',
  advanimClipForm({ kind: 'ghost-hover' }) === 'floating');
check('form: effectiveGaitKind prefers top-level kind, falls back to params.kind',
  effectiveGaitKind({ kind: 'run' }) === 'run' && effectiveGaitKind({ params: { kind: 'walk' } }) === 'walk'
  && effectiveGaitKind({ kind: 'text2motion', gaitKind: 'jump' }) === 'jump'
  && effectiveGaitKind({ kind: 'text2motion' }) === null);
check('form: unknown clip is blocked on a quad rig, allowed on a human rig',
  advanimCanPlay({}, 'quadruped').allowed === false && advanimCanPlay({}, 'human').allowed === true);
check('form: human clip blocked on quad rig, quad clip blocked on human rig',
  advanimCanPlay({ kind: 'walk' }, 'quadruped').allowed === false
  && advanimCanPlay({ kind: 'quad-walk' }, 'human').allowed === false
  && advanimCanPlay({ kind: 'walk' }, 'monster-biped').allowed === true);

// ---------- adapt ----------
{
  const walk = generateLocomotionClip({ kind: 'walk', speed: 1.2, height: 1 });
  const kindless = { ...walk };
  delete kindless.kind;
  check('adapt: adaptKindOfClip recovers walk from params.kind',
    adaptKindOfClip(kindless) === 'walk');
  check('adapt: normalizeClipForAdapt copies kind onto a kind-less clip without mutating it',
    normalizeClipForAdapt(kindless).kind === 'walk' && kindless.kind === undefined);
  check('adapt: clip with a correct kind is returned as-is (same object)',
    normalizeClipForAdapt(walk) === walk);
  check('adapt: text2motion clip normalises to its gaitKind',
    normalizeClipForAdapt({ kind: 'text2motion', gaitKind: 'run', tracks: [] }).kind === 'run'
    && normalizeClipForAdapt({ kind: 'text2motion', tracks: [] }).kind === 'text2motion');
  const adapted = adaptClipForPage(kindless, AXES);
  check('adapt: kind-less walk gets elbow-bend tracks via the page entry point',
    foreArmTracks(adapted).length === 2, `foreArm=${foreArmTracks(adapted).length}`);
  check('adapt: input clip is not mutated by the page entry point',
    kindless.kind === undefined && !foreArmTracks(kindless).length);
  check('adapt: no axes -> clip returned unchanged',
    adaptClipForPage(walk, null) === walk);
}

// ---------- mapping ----------
{
  const std64 = generateRig('standard64', 1).joints.map((j) => j.name);
  const stdRes = chooseRigMapping(std64, generateRig('standard64', 1).joints);
  check('mapping: Standard 64 still maps by name 23/23',
    stdRes.method === 'name' && stdRes.mapped === 23, `${stdRes.method} ${stdRes.mapped}/23`);
  check('mapping: isBoneNNames detects bone_N rigs only',
    isBoneNNames(Array.from({ length: 34 }, (_, i) => `bone_${i}`)) === true
    && isBoneNNames(std64) === false && isBoneNNames(['bone_0', 'Hips']) === false);
}

// ---------- testrig wrappers ----------
check('testrig: runTestRigFromInput returns null without positions/joints',
  runTestRigFromInput(null) === null && runTestRigFromInput({ positions: [0, 0, 0] }) === null);
check('testrig: runNeckCheckFromPositions returns null without data',
  runNeckCheckFromPositions([], 1) === null && runNeckCheckFromPositions([[0, 0.8, 0]], 0) === null);
{
  // Dense cylinder cloud (body r=0.12, head sphere r=0.09 at y 1.45):
  // just asserts the wrapper returns a real checkNeckHeadGeometry
  // result shape ({usable boolean}), not a stub.
  const pts = [];
  for (let i = 0; i < 800; i++) {
    const a = (i % 40) / 40 * Math.PI * 2;
    const y = 0.05 + Math.floor(i / 40) / 20 * 1.35;
    pts.push([Math.cos(a) * 0.12, y, Math.sin(a) * 0.12]);
  }
  for (let i = 0; i < 200; i++) {
    const a = (i % 20) / 20 * Math.PI * 2;
    const b = Math.floor(i / 20) / 10 * Math.PI;
    pts.push([Math.cos(a) * Math.sin(b) * 0.09, 1.45 + Math.cos(b) * 0.09, Math.sin(a) * Math.sin(b) * 0.09]);
  }
  const neck = runNeckCheckFromPositions(pts, 1.6);
  check('testrig: runNeckCheckFromPositions returns a real neck check result',
    neck && typeof neck.usable === 'boolean' && neck.neck && neck.head,
    `usable=${neck && neck.usable}`);
}

// ---------- imported clips ----------
{
  const restEuler = { Hips: [0, 0, 0], LeftArm: [0, 0, 0], Spine: [0, 0, 0] };
  const restPos = { Hips: [0, 0.95, 0], LeftArm: [0.2, 1.3, 0], Spine: [0, 1.1, 0] };
  const s45 = Math.sin(Math.PI / 4), c45 = Math.cos(Math.PI / 4);
  // REGRESSION (fix 2026-12-01): THREE lưu times/values dạng Float32Array
  // — bản đầu của threeClipToProcClip dùng Array.isArray nên bỏ hết track
  // thật, boss1 0/14 clip vào select. Test này DÙNG Float32Array như thật.
  const F = (arr) => new Float32Array(arr);
  const threeClip = {
    name: 'Walk', duration: 1.0,
    tracks: [
      { name: 'Hips.quaternion', times: F([0, 0.5, 1]), values: F([0, 0, 0, 1, 0, s45, 0, c45, 0, 0, 0, 1]) },
      { name: 'Hips.position', times: F([0, 0.5, 1]), values: F([0, 0.95, 0, 0, 1.0, 0, 0, 0.95, 0]) },
      { name: 'LeftArm.quaternion', times: F([0, 1]), values: F([0, 0, 0, 1, 0, 0, 0, 1]) },
      { name: 'SomeMesh.quaternion', times: F([0, 1]), values: F([0, 0, 0, 1, 0, 0, 0, 1]) },
      { name: 'LeftArm.scale', times: F([0, 1]), values: F([1, 1, 1, 1, 1, 1]) },
    ],
  };
  const pc = threeClipToProcClip(threeClip, restEuler, restPos, { sourceFile: 'boss1.glb', form: 'human', hipsBoneName: 'Hips' });
  check('imported: clip converts with file source + form tagged',
    pc && pc.id === 'imported:boss1.glb:Walk' && pc.form === 'human' && pc.sourceFile === 'boss1.glb' && pc.imported === true,
    `id=${pc && pc.id}`);
  check('imported: quaternion track becomes 3 Euler-delta tracks (Hips Y 90 deg at t=0.5)',
    pc && pc.tracks.filter((t) => t.bone === 'Hips' && t.axis === 'y' && t.unit === 'deg').length === 1
    && Math.abs(pc.tracks.find((t) => t.bone === 'Hips' && t.axis === 'y' && t.unit === 'deg').values[1] - 90) < 0.5,
    `Hips y values=${pc && pc.tracks.find((t) => t.bone === 'Hips' && t.axis === 'y' && t.unit === 'deg').values}`);
  check('imported: hips position becomes a unit-m track (bob 0.05 m at t=0.5)',
    pc && pc.tracks.some((t) => t.bone === 'Hips' && t.unit === 'm' && Math.abs(t.values[1] - 0.05) < 1e-9),
    JSON.stringify(pc && pc.tracks.filter((t) => t.unit === 'm')));
  check('imported: non-bone node and scale tracks are dropped',
    pc && !pc.tracks.some((t) => t.bone === 'SomeMesh'),
    `bones=${pc && [...new Set(pc.tracks.map((t) => t.bone))].join(',')}`);
  check('imported: empty clip returns null',
    threeClipToProcClip({ name: 'x', duration: 0, tracks: [] }, restEuler, restPos, {}) === null
    && threeClipToProcClip({ name: 'x', duration: 1, tracks: [{ name: 'Nope.quaternion', times: [0], values: [0, 0, 0, 1] }] }, restEuler, restPos, {}) === null);
}

// ---------- export tracks ----------
{
  const walk = generateLocomotionClip({ kind: 'walk', speed: 1.2, height: 1 });
  const resolveBone = (key) => {
    const map = { hips: 'Hips', spine: 'Spine', armL: 'LeftArm', armR: 'RightArm', legL: 'LeftUpLeg', legR: 'RightUpLeg', head: 'Head' };
    const node = map[key];
    if (!node) return null;
    return { node, restEulerDeg: [0, 0, 0], restPos: key === 'hips' ? [0, 0.95, 0] : [0, 0, 0] };
  };
  const { tracks, dropped } = buildExportTracks(walk, resolveBone);
  const quat = tracks.filter((t) => t.type === 'quaternion');
  const pos = tracks.filter((t) => t.type === 'position');
  const normOk = quat.every((t) => {
    for (let i = 0; i < t.values.length; i += 4) {
      const l = Math.hypot(t.values[i], t.values[i + 1], t.values[i + 2], t.values[i + 3]);
      if (Math.abs(l - 1) > 1e-6) return false;
    }
    return true;
  });
  check('export: walk clip builds quaternion tracks with unit quaternions',
    quat.length >= 5 && normOk, `quat tracks=${quat.length}`);
  check('export: hips-bob unit-m track is KEPT as a position track (not dropped)',
    pos.length === 1 && pos[0].node === 'Hips' && pos[0].values.length > 3
    && Math.min(...pos[0].values.filter((_, i) => i % 3 === 1)) < 0.95
    && Math.max(...pos[0].values.filter((_, i) => i % 3 === 1)) - Math.min(...pos[0].values.filter((_, i) => i % 3 === 1)) > 0.001,
    `position tracks=${pos.map((t) => t.node).join(',')}, hipsY range=${pos.length ? (Math.min(...pos[0].values.filter((_, i) => i % 3 === 1)).toFixed(3) + '..' + Math.max(...pos[0].values.filter((_, i) => i % 3 === 1)).toFixed(3)) : 'none'}`);
  check('export: tracks for unresolvable bones are reported as dropped',
    buildExportTracks({ ...walk, tracks: [...walk.tracks, { bone: 'nope', axis: 'x', unit: 'deg', times: [0], values: [0] }] }, resolveBone).dropped.includes('nope'));
  check('export: zero-duration clip builds no tracks',
    buildExportTracks({ duration: 0, tracks: walk.tracks }, resolveBone).tracks.length === 0);
}

console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
writeFileSync(join(__dirname, 'test-advanced-animation-fix.json'),
  JSON.stringify({ pass, fail, failed }, null, 2) + '\n');
if (fail) process.exitCode = 1;
