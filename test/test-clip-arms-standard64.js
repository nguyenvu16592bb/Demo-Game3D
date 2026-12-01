// test-clip-arms-standard64.js — Node tests for the Basic States arms bug
// on the Auto Rig Standard 64 rig (nhanvat3_1.glb, 1.0 m chibi).
//
// LIVE observation (browser task, 2026-11-30 23:55–00:02, old code): Walk /
// Run / Attack showed NO arm movement while legs strode and Wave worked.
// Diagnosis, measured (see ~/workspace/clip-arms-test/diag.json + step.json):
//   * the clip DATA is fine (walk arm x 22 deg, run 38 deg, attack -70 deg);
//   * the Standard64 rig is identity-rest (all rest Euler 0, world quat
//     identity), so detectArmAxes returns fwd = x/-1 and adaptation is the
//     identity for x-tracks — the local play path produces EXACTLY the
//     FK-predicted wrist travel (walk 0.359 m vs 0.36 predicted, run 0.55 m,
//     attack fist +0.446 m FORWARD at u=0.5);
//   * the REAL remaining local bug was the Auto Gen — Locomotion path:
//     generateLocomotionClip returned NO `kind` (only params.kind), so
//     adaptClipToRig skipped the elbow-bend injection — locomotion Walk
//     played with straight elbows (foreArm 0 deg) and straight knees.
//     effectiveClipKind() in js/clip-tracks.js + kind normalisation in
//     the play wrappers (tools/animation.html, tools/advanced-animation.html)
//     worked around it; AUTOGEN-POSROT (2026-12-01) fixed it at the root —
//     the generator now returns kind at the top level — and this test
//     pins the root fix (section F) instead of the workaround.
// This test pins the fixed behaviour in pure Node (FK through the real
// nv3 joint positions, measured in the browser 2026-11-30 — see below).
// Run: node test/test-clip-arms-standard64.js (writes test-clip-arms-standard64.json).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { getClip, getPack, generateProceduralClip } from '../js/packs.js';
import { adaptClipToRig, detectArmAxes, poseAtTime, eulerDegToQuat, quatApply } from '../js/ba-real.js';
import { addKneeBendTracks, effectiveClipKind } from '../js/clip-tracks.js';
import { generateLocomotionClip } from '../js/autogen-locomotion.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
const failed = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failed.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const approxPeak = (a, b, eps = 0.3) => Math.abs(a - b) <= eps; // sampled sine peaks sit ~0.03 below the authored amp
const peakOf = (clip, bone) => {
  const tr = clip.tracks.find((t) => t.bone === bone);
  return tr ? Math.max(...tr.values.map(Math.abs)) : 0;
};
const hasTrack = (clip, bone) => clip.tracks.some((t) => t.bone === bone);

// ---------- rig fixtures ----------
// Standard64 identity-rest arm axes, measured in the browser on the real
// Auto Rig Standard 64 rig built from nhanvat3_1.glb (diag.json):
// UpperArm rest Euler (0,0,0), world quat identity, hand offset down-out.
// detectArmAxes gives fwd = x/-1, out = z/+1 (L) / z/-1 (R) — re-asserted
// here from the raw rest data so a rig change is caught, not assumed.
const STD_REST = {
  armL: { restEuler: [0, 0, 0], worldQuat: [0, 0, 0, 1], wristOff: [0.1698, -0.406, 0.0495], side: 1 },
  armR: { restEuler: [0, 0, 0], worldQuat: [0, 0, 0, 1], wristOff: [-0.1698, -0.406, 0.0495], side: -1 },
  foreArmL: { restEuler: [0, 0, 0], worldQuat: [0, 0, 0, 1], wristOff: [0.1487, -0.2904, 0.08], side: 1 },
  foreArmR: { restEuler: [0, 0, 0], worldQuat: [0, 0, 0, 1], wristOff: [-0.1487, -0.2904, 0.08], side: -1 },
};
const STD_AXES = {};
for (const [key, f] of Object.entries(STD_REST)) {
  STD_AXES[key] = detectArmAxes(f.restEuler, f.worldQuat, f.wristOff, f.side,
    key.startsWith('foreArm') ? 'bend' : 'swing');
}
// Mixamo axes (fixtures from test-blender-addons-arms.js — real FBX rest
// pose nhanvat2_1_mixamo_202228-28230600.fbx): fwd is 'z', mirrored signs.
const MIX_REST = {
  armL: { restEuler: [26.4468, 1.622, -0.8067], worldQuat: [0.7113, 0.0843, -0.6939, 0.0738], wristOff: [0.2534, -0.5103, 0.0714], side: 1 },
  armR: { restEuler: [26.4799, -2.6326, 1.3107], worldQuat: [0.7161, -0.0881, 0.6889, 0.0698], wristOff: [-0.2534, -0.5103, 0.0532], side: -1 },
  foreArmL: { restEuler: [0, -61.1972, 35.2929], worldQuat: [-0.2575, 0.0452, 0.882, -0.3922], wristOff: [0.1791, -0.1843, 0.0754], side: 1 },
  foreArmR: { restEuler: [0, 66.382, -34.2607], worldQuat: [0.2227, 0.0315, 0.8942, 0.3871], wristOff: [-0.1791, -0.1843, 0.0604], side: -1 },
};
const MIX_AXES = {};
for (const [key, f] of Object.entries(MIX_REST)) {
  MIX_AXES[key] = detectArmAxes(f.restEuler, f.worldQuat, f.wristOff, f.side,
    key.startsWith('foreArm') ? 'bend' : 'swing');
}

// FK wrist positions on the Standard64 rig (world rest positions from the
// same browser measurement — diag.json; character faces +z, toes +z):
// UpperArm (±0.1456, 0.7766, 0), ForeArm = UpperArm + (±0.0211, -0.1156,
// -0.0305), Hand = ForeArm + (±0.1487, -0.2904, 0.0800). All rest quats
// identity, so FK = Euler-XYZ rotations only (spine twist NOT modelled —
// browser numbers for spine-twist kinds are >= these FK numbers).
const UP = { L: [0.1456, 0.7766, 0], R: [-0.1456, 0.7766, 0] };
const FORE_OFF = { L: [0.0211, -0.1156, -0.0305], R: [-0.0211, -0.1156, -0.0305] };
const HAND_OFF = { L: [0.1487, -0.2904, 0.08], R: [-0.1487, -0.2904, 0.08] };
const REST_HAND_Z = 0.0495;
function fkHand(pose, side) {
  const rot = (k) => { const v = pose.rot[k] || { x: 0, y: 0, z: 0 }; return eulerDegToQuat(v.x, v.y, v.z); };
  const qU = rot(side === 'L' ? 'armL' : 'armR');
  const qF = rot(side === 'L' ? 'foreArmL' : 'foreArmR');
  const inner = quatApply(qF, HAND_OFF[side]);
  const sum = [FORE_OFF[side][0] + inner[0], FORE_OFF[side][1] + inner[1], FORE_OFF[side][2] + inner[2]];
  const r = quatApply(qU, sum);
  return [UP[side][0] + r[0], UP[side][1] + r[1], UP[side][2] + r[2]];
}
// Full play-path pipeline as the wrappers run it (adapt + knee bend).
function playPipeline(procClip, axes = STD_AXES) {
  return addKneeBendTracks(adaptClipToRig(procClip, axes));
}
function wristTravel(procClip, axes = STD_AXES) {
  const adapted = playPipeline(procClip, axes);
  const rows = [];
  for (let i = 0; i <= 48; i++) {
    const pose = poseAtTime(adapted, (i / 48) * procClip.duration);
    rows.push({ HL: fkHand(pose, 'L'), HR: fkHand(pose, 'R') });
  }
  const rng = (key, idx) => {
    const vs = rows.map((r) => r[key][idx]);
    return Math.max(...vs) - Math.min(...vs);
  };
  return { adapted, rows,
    HLz: rng('HL', 2), HLx: rng('HL', 0), HLy: rng('HL', 1),
    HRz: rng('HR', 2), HRx: rng('HR', 0), HRy: rng('HR', 1) };
}
const clip = (id) => generateProceduralClip(getClip('basic-states-12', id));
const measured = {};

// ---------- A. clip data has arm tracks (the live bug is NOT missing data) ----------
{
  check('data: walk arm tracks peak 22 deg', approxPeak(peakOf(clip('basic_walk'), 'armL'), 22) && approxPeak(peakOf(clip('basic_walk'), 'armR'), 22));
  check('data: run arm tracks peak ~37.6 deg', Math.abs(peakOf(clip('basic_run'), 'armL') - 37.6) < 0.2);
  check('data: attack right arm peaks 70 deg, left ~20 deg', approxPeak(peakOf(clip('basic_attack'), 'armR'), 70) && Math.abs(peakOf(clip('basic_attack'), 'armL') - 19.9) < 0.2);
  check('data: wave right arm z peaks 120 deg', approxPeak(peakOf(clip('basic_wave'), 'armR'), 120));
}

// ---------- B. Standard64 axes detection (identity rest) ----------
{
  check('axes: Standard64 armL fwd = x/-1', STD_AXES.armL.fwd.axis === 'x' && STD_AXES.armL.fwd.sign === -1, JSON.stringify(STD_AXES.armL));
  check('axes: Standard64 armR fwd = x/-1', STD_AXES.armR.fwd.axis === 'x' && STD_AXES.armR.fwd.sign === -1, JSON.stringify(STD_AXES.armR));
  check('axes: Standard64 armL out = z/+1, armR out = z/-1 (mirrored)', STD_AXES.armL.out.axis === 'z' && STD_AXES.armL.out.sign === 1 && STD_AXES.armR.out.axis === 'z' && STD_AXES.armR.out.sign === -1);
}

// ---------- C. adaptation on Standard64: tracks kept, elbow injected ----------
{
  const walk = playPipeline(clip('basic_walk'));
  check('adapt: walk keeps arm x 22 deg on identity rig', walk.tracks.find((t) => t.bone === 'armL').axis === 'x' && approxPeak(peakOf(walk, 'armL'), 22));
  check('adapt: walk elbow injection foreArm peaks 15.4 deg', Math.abs(peakOf(walk, 'foreArmL') - 15.4) < 0.2 && Math.abs(peakOf(walk, 'foreArmR') - 15.4) < 0.2);
  const run = playPipeline(clip('basic_run'));
  check('adapt: run elbow injection foreArm peaks 26.3 deg', Math.abs(peakOf(run, 'foreArmL') - 26.3) < 0.2);
  check('adapt: walk/run gain calf tracks (knee bend)', hasTrack(walk, 'calfL') && hasTrack(walk, 'calfR') && hasTrack(run, 'calfL'));
  check('adapt: attack gains no elbow track (no walk/run injection)', !hasTrack(playPipeline(clip('basic_attack')), 'foreArmL'));
  check('adapt: input clip is not mutated', (() => {
    const raw = clip('basic_walk');
    const before = JSON.stringify(raw.tracks);
    playPipeline(raw);
    return JSON.stringify(raw.tracks) === before && raw._armAdapted === undefined;
  })());
  check('adapt: wave armR z flips sign on identity rig (abduction fix)', (() => {
    const w = adaptClipToRig(clip('basic_wave'), STD_AXES);
    const tr = w.tracks.find((t) => t.bone === 'armR' && t.axis === 'z');
    return tr && Math.abs(Math.min(...tr.values) + 120) < 0.01;
  })());
}

// ---------- D. FK wrist travel on Standard64 (browser-measured numbers) ----------
// Browser (step.json, deterministic stepping): walk 0.359 m, run 0.527 /
// 0.565 m, attack fist +0.446 m forward at u=0.5, wave hand +0.756 m up.
// FK here omits spine twist, so thresholds sit ~15% below the FK values.
{
  const w = wristTravel(clip('basic_walk'));
  measured.walk = { HLz: +w.HLz.toFixed(3), HRz: +w.HRz.toFixed(3) };
  check('fk: walk wrist fore-aft travel >= 0.30 m each hand (browser 0.359)', w.HLz >= 0.30 && w.HRz >= 0.30, `HLz=${w.HLz.toFixed(3)} HRz=${w.HRz.toFixed(3)}`);
  check('fk: walk arms counter-phase (u=0.25 L fwd / R back, u=0.75 reversed)', (() => {
    const a = w.rows[12], b = w.rows[36]; // u=0.25 / u=0.75 of 48 steps
    return a.HL[2] > REST_HAND_Z && a.HR[2] < REST_HAND_Z && b.HL[2] < REST_HAND_Z && b.HR[2] > REST_HAND_Z;
  })(), `u.25 HLz=${w.rows[12].HL[2].toFixed(3)} HRz=${w.rows[12].HR[2].toFixed(3)}`);
  const r = wristTravel(clip('basic_run'));
  measured.run = { HLz: +r.HLz.toFixed(3), HRz: +r.HRz.toFixed(3) };
  check('fk: run wrist fore-aft travel >= 0.45 m (browser 0.527/0.565)', r.HLz >= 0.45 && r.HRz >= 0.45, `HLz=${r.HLz.toFixed(3)} HRz=${r.HRz.toFixed(3)}`);
  check('fk: run elbows bend (foreArm peak 26.3 deg)', Math.abs(peakOf(r.adapted, 'foreArmL') - 26.3) < 0.2);
  const at = wristTravel(clip('basic_attack'));
  measured.attack = { HRz: +at.HRz.toFixed(3), HRzMax: +Math.max(...at.rows.map((x) => x.HR[2])).toFixed(3) };
  check('fk: attack right fist reaches FORWARD (max z > rest + 0.30 m, not backward)', Math.max(...at.rows.map((x) => x.HR[2])) > REST_HAND_Z + 0.30, `maxHRz=${Math.max(...at.rows.map((x) => x.HR[2])).toFixed(3)} rest=${REST_HAND_Z}`);
  check('fk: attack right wrist travel >= 0.30 m (browser 0.446)', at.HRz >= 0.30, `HRz=${at.HRz.toFixed(3)}`);
  const wv = wristTravel(clip('basic_wave'));
  measured.wave = { HRy: +wv.HRy.toFixed(3), HRx: +wv.HRx.toFixed(3) };
  check('fk: wave right hand rises >= 0.60 m (browser 0.756)', wv.HRy >= 0.60, `HRy=${wv.HRy.toFixed(3)}`);
  check('fk: wave left hand does not move', wv.HLz === 0 && wv.HLx === 0 && wv.HLy === 0);
  const j = wristTravel(clip('basic_jump'));
  check('fk: jump gains injected arm raise (wrist travel >= 0.25 m)', j.HLz >= 0.25 && j.HRz >= 0.25, `HLz=${j.HLz.toFixed(3)}`);
  const bow = wristTravel(clip('basic_bow'));
  check('fk: bow intentionally moves no arm (spine/head only)', bow.HLz === 0 && bow.HRz === 0);
}

// ---------- E. all 12 Basic States clips move the arms where the motion needs them ----------
{
  const needArm = { basic_walk: 0.30, basic_run: 0.45, basic_jump: 0.25, basic_wave: 0.60,
    basic_attack: 0.30, basic_slash: 0.30, basic_thrust: 0.25, basic_jab: 0.20,
    basic_cross: 0.25, basic_combo: 0.50 };
  for (const c of getPack('basic-states-12').clips) {
    const t = wristTravel(clip(c.id));
    const best = Math.max(t.HLz, t.HRz, t.HLy, t.HRy);
    const want = needArm[c.id];
    if (want === undefined) { // idle / bow: arms (near-)still by design
      check(`fk12: ${c.id} arms (near-)still by design`, best < 0.1, `best=${best.toFixed(3)}`);
    } else {
      check(`fk12: ${c.id} wrist travel >= ${want} m`, best >= want, `best=${best.toFixed(3)}`);
    }
    measured[c.id] = { best: +best.toFixed(3) };
  }
}

// ---------- F. locomotion kind (root fix, AUTOGEN-POSROT 2026-12-01) ----------
// generateLocomotionClip used to return NO `kind` (only params.kind), so
// adaptClipToRig skipped the elbow-bend injection and the locomotion Walk
// played with straight elbows (foreArm 0 deg) — the wrappers worked around
// it by normalising a copy ({...clip, kind: params.kind}). The generator
// now returns kind at the top level, so the direct play pipeline injects
// the elbow; the params.kind fallback in effectiveClipKind() is kept for
// older kind-less clips (a kind-less copy below still loses the elbow in
// adaptClipToRig, while addKneeBendTracks still recovers the knee via the
// fallback — that asymmetry is pinned here, not hidden).
{
  const locoWalk = generateLocomotionClip({ kind: 'walk', speed: 1.4, strideLength: 0.6, height: 1 });
  const locoRun = generateLocomotionClip({ kind: 'run', speed: 3.0, strideLength: 0.6, height: 1 });
  check('loco: generated clip HAS kind at the top level (root fix)', locoWalk.kind === 'walk' && locoWalk.locomotion === true && locoWalk.params.kind === 'walk');
  check('loco: effectiveClipKind reads kind (params.kind fallback kept)', effectiveClipKind(locoWalk) === 'walk' && effectiveClipKind(locoRun) === 'run' && effectiveClipKind({ locomotion: true, params: { kind: 'run' } }) === 'run');
  check('loco: effectiveClipKind prefers authored kind, null otherwise', effectiveClipKind(clip('basic_walk')) === 'walk' && effectiveClipKind({}) === null && effectiveClipKind(null) === null);
  check('loco: addKneeBendTracks adds calf tracks to a locomotion clip', (() => {
    const out = addKneeBendTracks(locoWalk);
    return out !== locoWalk && hasTrack(out, 'calfL') && hasTrack(out, 'calfR');
  })());
  check('loco: addKneeBendTracks does not mutate the locomotion clip', (() => {
    const before = JSON.stringify(locoWalk.tracks);
    addKneeBendTracks(locoWalk);
    return JSON.stringify(locoWalk.tracks) === before && locoWalk.kind === 'walk';
  })());
  // Direct play pipeline (no wrapper normalisation needed any more).
  const played = playPipeline(locoWalk);
  check('loco: direct walk gains elbow tracks (foreArm peak 19.9 deg)', Math.abs(peakOf(played, 'foreArmL') - 19.9) < 0.3 && Math.abs(peakOf(played, 'foreArmR') - 19.9) < 0.3);
  check('loco: direct walk gains calf tracks', hasTrack(played, 'calfL') && hasTrack(played, 'calfR'));
  // Regression pin for the old hole: a kind-less copy (as the generator
  // used to emit) still loses the elbow in adaptClipToRig.
  const kindless = { ...locoWalk, kind: undefined };
  check('loco: kind-less copy loses the elbow in adaptClipToRig (old hole, pinned)', peakOf(adaptClipToRig(kindless, STD_AXES), 'foreArmL') === 0);
  check('loco: kind-less copy still gains calf via effectiveClipKind fallback', hasTrack(addKneeBendTracks(kindless), 'calfL'));
  const fixedTravel = wristTravel(locoWalk);
  const holeTravel = wristTravel(kindless);
  measured.locomotionWalk = { rawHLz: +holeTravel.HLz.toFixed(3), fixedHLz: +fixedTravel.HLz.toFixed(3) };
  check('loco: fixed walk wrist travel exceeds kind-less (elbow adds reach)', fixedTravel.HLz > holeTravel.HLz + 0.03, `hole=${holeTravel.HLz.toFixed(3)} fixed=${fixedTravel.HLz.toFixed(3)}`);
  check('loco: fixed run gains elbow + calf tracks', (() => {
    const p = playPipeline(locoRun);
    return hasTrack(p, 'foreArmL') && hasTrack(p, 'calfL');
  })());
}

// ---------- G. Mixamo (non-identity rest) adaptation ----------
{
  const walkMix = adaptClipToRig(clip('basic_walk'), MIX_AXES);
  const armL = walkMix.tracks.find((t) => t.bone === 'armL');
  check('mixamo: walk arm remaps to fwd axis z (not x)', armL.axis === 'z', `axis=${armL.axis}`);
  check('mixamo: walk keeps 22 deg swing after remap', approxPeak(peakOf(walkMix, 'armL'), 22));
  check('mixamo: walk gains elbow tracks on the bend axis', hasTrack(walkMix, 'foreArmL') && walkMix.tracks.find((t) => t.bone === 'foreArmL').axis === 'z');
  check('mixamo: adapted clip is flagged, input untouched', walkMix._armAdapted === true && clip('basic_walk')._armAdapted === undefined);
}

fs.writeFileSync(path.join(__dirname, 'test-clip-arms-standard64.json'),
  JSON.stringify({ pass, fail, failed, measured }, null, 2));
console.log(`\ntest-clip-arms-standard64: ${pass} passed, ${fail} failed${fail ? ' — FAILED: ' + failed.join(', ') : ''}`);
process.exit(fail ? 1 : 0);
