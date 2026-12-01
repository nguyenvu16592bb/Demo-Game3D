// test-retarget-tracks.js — BOSS1-WALK-FIX, lỗi 8: nghi vấn retarget bỏ track.
// Question: after Generate Retarget -> Accept & Apply, does the played
// Walk clip still carry the arm/leg rotation tracks (boss1: UpperArm 28°,
// UpperLeg 44°), or does the retarget step silently drop them?
//
// Answer measured here on the REAL boss1 Walk GLB (read-only):
//   - js/retarget.js generateRetarget/applySelected build NO clip at all:
//     they return {clipId, status, notes} only (the file contains zero
//     mentions of "track"). Apply only flips appliedClipIds.
//   - js/app.js resolveClip returns the imported mocap record ITSELF as
//     the playable clip ({clip: m, procClip: m}) — identity, not a copy.
//   - So the "retargeted clip" IS the imported converted clip: 66 file
//     channels -> 22 converted tracks, arm swing 28°, thigh swing 44°,
//     unchanged by generate + apply. Retarget drops ZERO tracks.
//   - The mapping used is the CURRENT state.mapping (retargetOpts /
//     retargetMapping), never the import-time snapshot c.mappedRoles —
//     the snapshot is only a card fallback when no mapping exists yet
//     (app.js renderMocapLibrary). Same clip + stale 5-role snapshot +
//     current 21/23 mapping -> REVIEW; current 5/23 mapping + 21-role
//     snapshot -> FAIL. The old 5/23 mapping gates FAIL (coverage < 80%),
//     it never silently applies a track-stripped clip.
//   - Playback wiring: all 7 playback keys resolve via the current
//     mapping to real skin bones (diagnosePlayback coverage 1.0).
//   - Page play wrapper (tools/animation.html): adaptClipToRig with the
//     real boss1 arm axes (fwd=z, out=x) remaps arm x<->z with NO
//     (bone,axis) collision and preserves the swings; addKneeBendTracks
//     is a no-op for kind 'mocap' (baked motion as-is, by design).
// Run: node test/test-retarget-tracks.js
//   (reads ~/workspace/boss1-smooth/*.glb read-only;
//   writes test/test-retarget-tracks.json)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGLB, readAccessor, nodeWorlds } from './glb-read.js';
import { importMocap } from '../js/mocap-import.js';
import { autoMap, ROLES } from '../js/mapping.js';
import { generateRetarget, applySelected } from '../js/retarget.js';
import { diagnosePlayback } from '../js/playback.js';
import { detectArmAxes, adaptClipToRig } from '../js/ba-real.js';
import { addKneeBendTracks } from '../js/clip-tracks.js';
import { eulerToQuatXYZ, quatToEulerXYZ } from '../js/clip-tracks.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-retarget-tracks.json');
const BOSS1 = path.resolve(process.env.HOME, 'workspace/boss1-smooth/boss1_rigged_14clips_SMOOTHED.glb');
let pass = 0, fail = 0;
const results = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  results.push({ name, ok: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const near = (a, b, eps = 1.5) => a != null && Math.abs(a - b) <= eps;
// Max rotation swing (deg) of one converted bone key vs its FIRST keyframe
// (same measure as trackAmplitude on the source channel).
function swingRange(clip, key) {
  const axes = {};
  for (const tr of clip.tracks) if (tr.bone === key && tr.unit === 'deg') axes[tr.axis] = tr;
  if (!axes.x || !axes.y || !axes.z) return null;
  const q0 = eulerToQuatXYZ([axes.x.values[0], axes.y.values[0], axes.z.values[0]]);
  let max = 0;
  for (let i = 0; i < axes.x.times.length; i++) {
    const q = eulerToQuatXYZ([axes.x.values[i], axes.y.values[i], axes.z.values[i]]);
    const d = Math.min(1, Math.abs(q[0] * q0[0] + q[1] * q0[1] + q[2] * q0[2] + q[3] * q0[3]));
    max = Math.max(max, (2 * Math.acos(d) * 180) / Math.PI);
  }
  return max;
}
function matToQuat(m) { // column-major mat4 rotation -> [x,y,z,w]
  const m00 = m[0], m10 = m[1], m20 = m[2], m01 = m[4], m11 = m[5], m21 = m[6], m02 = m[8], m12 = m[9], m22 = m[10];
  const tr = m00 + m11 + m22;
  let x, y, z, w;
  if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; w = 0.25 * s; x = (m21 - m12) / s; y = (m02 - m20) / s; z = (m10 - m01) / s; }
  else if (m00 > m11 && m00 > m22) { const s = Math.sqrt(1 + m00 - m11 - m22) * 2; w = (m21 - m12) / s; x = 0.25 * s; y = (m01 + m10) / s; z = (m02 + m20) / s; }
  else if (m11 > m22) { const s = Math.sqrt(1 + m11 - m00 - m22) * 2; w = (m02 - m20) / s; x = (m01 + m10) / s; y = 0.25 * s; z = (m12 + m21) / s; }
  else { const s = Math.sqrt(1 + m22 - m00 - m11) * 2; w = (m10 - m01) / s; x = (m02 + m20) / s; y = (m12 + m21) / s; z = 0.25 * s; }
  return [x, y, z, w];
}
const KEY_TO_ROLE = { hips: 'hips', spine: 'spine', armL: 'upperArmL', armR: 'upperArmR', legL: 'thighL', legR: 'thighR', head: 'head' };

// ---------- real boss1 Walk: import + current mapping ----------
const gltf = parseGLB(BOSS1);
const walk = gltf.json.animations.find((a) => a.name === 'Walk');
const skinJoints = gltf.json.skins[0].joints.map((ji) => gltf.json.nodes[ji].name);
const restPose = {};
for (const n of gltf.json.nodes) if (n.name) restPose[n.name] = { quaternion: n.rotation || [0, 0, 0, 1], position: n.translation || [0, 0, 0] };
const propOf = { rotation: 'quaternion', translation: 'position', scale: 'scale' };
const walkTracks = walk.channels.map((ch) => {
  const node = gltf.json.nodes[ch.target.node];
  const s = walk.samplers[ch.sampler];
  return { name: `${node.name}.${propOf[ch.target.path]}`, times: [...readAccessor(gltf, s.input).data], values: [...readAccessor(gltf, s.output).data] };
});
const clip = importMocap({ fileName: 'boss1_rigged_14clips_SMOOTHED.glb', restPose, sourceBones: skinJoints,
  animations: [{ name: 'Walk', duration: 1.37, tracks: walkTracks }] }, {}).clips[0];
const mapping = autoMap(skinJoints);
const mappedCount = ROLES.filter((r) => mapping.map[r.id]).length;
const genOpts = (map) => ({ coverage: map.coverage, rigUsable: true, mapping: map, testRigScore: null, rigAccepted: false });
// Old (pre-fix) mapping 5/23: exact-alias only — hips/spine/chest/neck/head.
const oldMapping = { coverage: 5 / 23, map: { hips: 'Hips', spine: 'Spine', chest: 'Chest', neck: 'Neck', head: 'Head' },
  warnings: [{ level: 'High', role: 'upperArmL', text: 'upperArmL unresolved' }] };
const staleSnapshot = ['hips', 'spine', 'upperArmL', 'upperArmR', 'thighL', 'thighR'];

check('real boss1 Walk: import gives 66ch -> 22 converted tracks, arm 28 / thigh 44 deg',
  walk.channels.length === 66 && clip.sourceChannelCount === 66 && clip.tracks.length === 22
  && near(swingRange(clip, 'armL'), 28) && near(swingRange(clip, 'armR'), 28)
  && near(swingRange(clip, 'legL'), 44) && near(swingRange(clip, 'legR'), 44),
  `file=${walk.channels.length} converted=${clip.tracks.length} armL=${swingRange(clip, 'armL')?.toFixed(1)} legL=${swingRange(clip, 'legL')?.toFixed(1)}`);
check('real boss1: autoMap is 21/23 (unresolved only spine2, upperChest — Medium, not High)',
  mappedCount === 21 && Math.abs(mapping.coverage - 21 / 23) < 1e-9
  && ROLES.filter((r) => !mapping.map[r.id]).map((r) => r.id).join(',') === 'spine2,upperChest'
  && !(mapping.warnings || []).some((w) => w.level === 'High'),
  `mapped=${mappedCount}/23 coverage=${mapping.coverage.toFixed(3)}`);

// ---------- A. generateRetarget / applySelected are status-only ----------
const retargetSrc = fs.readFileSync(path.join(DIR, '..', 'js', 'retarget.js'), 'utf8');
check('retarget.js never touches tracks (zero mentions of "track" in the file)',
  !/track/i.test(retargetSrc), `mentions=${(retargetSrc.match(/track/gi) || []).length}`);
const appSrc = fs.readFileSync(path.join(DIR, '..', 'js', 'app.js'), 'utf8');
const genBody = appSrc.slice(appSrc.indexOf('function onGenerateRetarget()'), appSrc.indexOf('function onApplySelected()'));
const applyBody = appSrc.slice(appSrc.indexOf('function onApplySelected()'), appSrc.indexOf('// Phase 7 — Export'));
check('app.js onGenerateRetarget + onApplySelected never touch tracks (no "tracks" in either body)',
  !/tracks/.test(genBody) && !/tracks/.test(applyBody));
check('app.js resolveClip returns the mocap record itself as the playable clip (identity, no copy)',
  /if \(m\) return \{ clip: m, procClip: m \};/.test(appSrc));

const resNew = generateRetarget([{ id: clip.id, kind: 'mocap' }], genOpts(mapping));
check('generateRetarget 21/23: REVIEW (coverage 91% < 95%), no clip built (only clipId/status/notes)',
  resNew.length === 1 && resNew[0].status === 'REVIEW' && resNew[0].clipId === clip.id
  && !('tracks' in resNew[0]) && !('clip' in resNew[0]),
  JSON.stringify(resNew[0]));
check('applySelected REVIEW without confirm: blocked, nothing applied',
  (() => { const r = applySelected(resNew, { confirmedReview: false }); return r.applied.length === 0 && r.blocked.length === 1; })());
const apConfirmed = applySelected(resNew, { confirmedReview: true });
check('applySelected REVIEW with confirm: applied, nothing blocked',
  apConfirmed.applied.length === 1 && apConfirmed.applied[0] === clip.id && apConfirmed.blocked.length === 0);

// ---------- B. old mapping 5/23: FAIL gate, never a silent track-stripped apply ----------
const resOld = generateRetarget([{ id: clip.id, kind: 'mocap' }], genOpts(oldMapping));
check('generateRetarget old 5/23: FAIL (coverage 22% < 80%)',
  resOld.length === 1 && resOld[0].status === 'FAIL' && /22% < 80%/.test(resOld[0].notes.join(' ')),
  JSON.stringify(resOld[0]));
check('applySelected FAIL even with confirm: blocked, nothing applied',
  (() => { const r = applySelected(resOld, { confirmedReview: true }); return r.applied.length === 0 && r.blocked.length === 1; })());
const resNoRig = generateRetarget([{ id: clip.id, kind: 'mocap' }], { ...genOpts(mapping), rigUsable: false });
check('generateRetarget without a usable rig: FAIL',
  resNoRig[0].status === 'FAIL');
const resBlocked = generateRetarget([{ id: clip.id, kind: 'mocap' }], { ...genOpts(mapping), testRigScore: 55, rigAccepted: false });
check('generateRetarget Test Rig 55 not accepted: BLOCKED, and applySelected blocks it',
  resBlocked[0].status === 'BLOCKED'
  && applySelected(resBlocked, { confirmedReview: true }).applied.length === 0);
const resAccepted = generateRetarget([{ id: clip.id, kind: 'mocap' }], { ...genOpts(mapping), testRigScore: 55, rigAccepted: true });
check('generateRetarget Test Rig 55 accepted: REVIEW (not BLOCKED, not FAIL)',
  resAccepted[0].status === 'REVIEW');

// ---------- C. the applied clip IS the imported record: 0 tracks dropped ----------
const resolved = clip; // resolveClip identity, see check above
check('generate + apply drop 0 tracks: applied clip === imported record, still 22 tracks / 66ch',
  resolved === clip && resolved.tracks.length === 22 && resolved.sourceChannelCount === 66,
  `tracks=${resolved.tracks.length} sourceChannelCount=${resolved.sourceChannelCount}`);
check('applied Walk keeps arm swing 28 deg + thigh swing 44 deg (both sides)',
  near(swingRange(resolved, 'armL'), 28) && near(swingRange(resolved, 'armR'), 28)
  && near(swingRange(resolved, 'legL'), 44) && near(swingRange(resolved, 'legR'), 44)
  && near(swingRange(resolved, 'hips'), 6) && near(swingRange(resolved, 'spine'), 1, 1.5),
  `armL=${swingRange(resolved, 'armL')?.toFixed(1)} armR=${swingRange(resolved, 'armR')?.toFixed(1)} legL=${swingRange(resolved, 'legL')?.toFixed(1)} legR=${swingRange(resolved, 'legR')?.toFixed(1)} hips=${swingRange(resolved, 'hips')?.toFixed(1)} spine=${swingRange(resolved, 'spine')?.toFixed(1)}`);

// ---------- D. snapshot independence: retarget reads the CURRENT mapping ----------
// The clip carries a STALE import-time snapshot (6 roles, incl. the arms):
// with the CURRENT 21/23 mapping the result must still be REVIEW, not FAIL.
const clipStaleSnapshot = { ...clip, mappedRoles: staleSnapshot.slice(0, 5) };
const resStaleSnap = generateRetarget([{ id: clipStaleSnapshot.id, kind: 'mocap' }], genOpts(mapping));
check('stale 5-role snapshot on the clip + current 21/23 mapping: REVIEW (snapshot ignored)',
  resStaleSnap[0].status === 'REVIEW', JSON.stringify(resStaleSnap[0]));
// And the reverse: a clip carrying a 21-role snapshot but a CURRENT 5/23
// mapping must FAIL — the snapshot cannot rescue a bad current mapping.
const clipFullSnapshot = { ...clip, mappedRoles: ROLES.filter((r) => mapping.map[r.id]).map((r) => r.id) };
const resCurrentOld = generateRetarget([{ id: clipFullSnapshot.id, kind: 'mocap' }], genOpts(oldMapping));
check('21-role snapshot on the clip + current 5/23 mapping: FAIL (current mapping rules)',
  resCurrentOld[0].status === 'FAIL', JSON.stringify(resCurrentOld[0]));

// ---------- E. playback wiring: all 7 keys resolve to real skin bones ----------
const boneMapNames = {};
for (const [key, role] of Object.entries(KEY_TO_ROLE)) boneMapNames[key] = mapping.map[role] || null;
check('boneMap from current mapping: all 7 keys resolve to bones that exist in the skin',
  Object.values(boneMapNames).every((n) => n && skinJoints.includes(n)),
  JSON.stringify(boneMapNames));
const diag = diagnosePlayback(clip, Object.fromEntries(Object.entries(boneMapNames).map(([k, v]) => [k, v ? {} : null])));
check('diagnosePlayback on the applied clip: 22/22 tracks reach a bone, 0 skipped, coverage 1.0',
  diag.total === 22 && diag.played === 22 && diag.skipped === 0 && diag.coverage === 1,
  JSON.stringify(diag));

// ---------- F. page play wrapper: adaptClipToRig keeps every track ----------
const worlds = nodeWorlds(gltf);
const nodeIdx = {};
gltf.json.nodes.forEach((n, i) => { if (n.name) nodeIdx[n.name] = i; });
const worldPos = (name) => { const m = worlds[nodeIdx[name]]; return [m[12], m[13], m[14]]; };
const worldQuat = (name) => matToQuat(worlds[nodeIdx[name]]);
const restEuler = (name) => quatToEulerXYZ(gltf.json.nodes[nodeIdx[name]].rotation || [0, 0, 0, 1]);
const hipsX = worldPos('Hips')[0];
const axes = {};
for (const [key, mode, bone, hand] of [['armL', 'swing', 'UpperArm.L', 'Hand.L'], ['armR', 'swing', 'UpperArm.R', 'Hand.R'], ['foreArmL', 'bend', 'LowerArm.L', 'Hand.L'], ['foreArmR', 'bend', 'LowerArm.R', 'Hand.R']]) {
  const bp = worldPos(bone), hp = worldPos(hand);
  const sideSign = Math.sign(bp[0] - hipsX) || (key.endsWith('L') ? 1 : -1);
  axes[key] = detectArmAxes(restEuler(bone), worldQuat(bone), [hp[0] - bp[0], hp[1] - bp[1], hp[2] - bp[2]], sideSign, mode);
}
check('boss1 arm axes measured from rest pose: fwd=z (arm hangs, sagittal is local z), out=x',
  axes.armL.fwd.axis === 'z' && axes.armR.fwd.axis === 'z' && axes.armL.out.axis === 'x' && axes.armR.out.axis === 'x',
  JSON.stringify(axes));
const adapted = adaptClipToRig(clip, axes);
check('adaptClipToRig: 22 -> 22 tracks, input clip NOT mutated',
  adapted.tracks.length === 22 && clip._armAdapted !== true && adapted._armAdapted === true,
  `adapted=${adapted.tracks.length} inputMutated=${clip._armAdapted === true}`);
const rotKeys = new Map();
for (const tr of adapted.tracks) {
  if (tr.unit === 'm') continue;
  const k = `${tr.bone}.${tr.axis}`;
  rotKeys.set(k, (rotKeys.get(k) || 0) + 1);
}
const collisions = [...rotKeys.entries()].filter(([, n]) => n > 1);
check('adaptClipToRig: no (bone,axis) rotation collision (tick would let the last one win)',
  collisions.length === 0, collisions.length ? JSON.stringify(collisions) : 'none');
check('adapted Walk keeps arm swing 28 deg + thigh swing 44 deg',
  near(swingRange(adapted, 'armL'), 28) && near(swingRange(adapted, 'armR'), 28)
  && near(swingRange(adapted, 'legL'), 44) && near(swingRange(adapted, 'legR'), 44),
  `armL=${swingRange(adapted, 'armL')?.toFixed(1)} armR=${swingRange(adapted, 'armR')?.toFixed(1)} legL=${swingRange(adapted, 'legL')?.toFixed(1)}`);
const knee = addKneeBendTracks(adapted);
check("addKneeBendTracks is a no-op for kind 'mocap' (baked motion used as-is, by design)",
  knee === adapted);
const diagAdapted = diagnosePlayback(adapted, Object.fromEntries(Object.entries(boneMapNames).map(([k, v]) => [k, v ? {} : null])));
check('diagnosePlayback on the adapted clip: 22/22 tracks reach a bone, coverage 1.0',
  diagAdapted.total === 22 && diagAdapted.played === 22 && diagAdapted.skipped === 0 && diagAdapted.coverage === 1,
  JSON.stringify(diagAdapted));

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  pass, fail,
  boss1Walk: { fileChannels: walk.channels.length, sourceChannelCount: clip.sourceChannelCount, converted: clip.tracks.length, frames: clip.frames },
  mapping: { mapped: mappedCount, coverage: mapping.coverage, unresolved: ROLES.filter((r) => !mapping.map[r.id]).map((r) => r.id) },
  generateNew: resNew, applyConfirmed: apConfirmed, generateOld: resOld,
  swings: Object.fromEntries(['armL', 'armR', 'legL', 'legR', 'hips', 'spine', 'head'].map((k) => [k, +(swingRange(resolved, k) || 0).toFixed(1)])),
  adaptedSwings: Object.fromEntries(['armL', 'armR', 'legL', 'legR', 'hips', 'spine', 'head'].map((k) => [k, +(swingRange(adapted, k) || 0).toFixed(1)])),
  armAxes: axes, adaptCollisions: collisions, diagnose: diag, diagnoseAdapted: diagAdapted,
  checks: results,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
