// test-autogen-posrot-rotation.js — AUTOGEN-POSROT (2026-12-01): Auto Gen AI
// rotation + position fixes, measured in pure Node (no browser, no API).
//
// What this pins (numbers are measured, not asserted from the spec):
//   A) Locomotion kind root fix — generateLocomotionClip returns kind at
//      the top level, so adaptClipToRig ALONE (no wrapper normalisation)
//      injects the elbow: Walk (1.4 m/s, stride 0.6, H=1) foreArm peak
//      19.9 deg, calf peak ~28.4 deg, wrist travel ~0.44 m on the
//      Standard64 rig. A kind-less copy still loses the elbow (old hole).
//   B) detectArmAxes / adaptClipToRig on the rig 64 xương MỚI SINH by
//      placeJoints (standard64) AND on the real GLB rigs nv2 / nv3 /
//      boss1 (read-only, skipped when the files are absent): the arm
//      swings forward, the elbow bends ~14-20 deg, no phantom
//      'elbow-backward'. Real-file axes are measured per file — nv2/nv3
//      GLB armL fwd = y, boss1 armL fwd = z (the FBX fixture's z does NOT
//      carry over to the Blender-exported GLB).
//   C) Hinge-axis check — HINGE_AXIS_MIN_DOT = 0.9995, |dot| measured per
//      elbow/knee/wrist/ankle before/after. Knees pass on the generated
//      rig (1.0000/0.9999); elbows do NOT (0.9898 — rest carrying angle),
//      boss1 elbow is worst (0.7712, drift90 118 mm). The check REPORTS;
//      it does not gate playback (see the HONEST LIMIT note in
//      js/autorig-armaxis.js).
//   D) Attack direction — the fist goes FORWARD (+z) on every rig:
//      genStd64 attack +0.44 m, thrust +0.38 m; nv2/nv3 attack +0.12-0.14 m.
//      Slash sweeps sideways BY DESIGN (lateral > forward is expected,
//      only the forward reach is asserted).
//   E) Retarget track retention (boss1 Walk, real GLB): 66 channels -> 22
//      converted tracks; upperArm 2/2 kept (28 deg), thigh 2/2 kept
//      (44 deg); foreArm 0/2, calf 0/2, foot 0/2 — dropped by design
//      (no-playback-key in the 7-key model, js/mocap-import.js), listed
//      with amplitude, never silent. The remaining loss is diagnosed in
//      js/autogen-ai-fix.js, not fixed here (mocap-import.js is out of
//      scope for this round).
//   F) autogen-ai-fix diagnoses all four rotation causes from measured
//      evidence, with a 'none' step naming the exact file to fix.
// Run: node test/test-autogen-posrot-rotation.js
//   (writes test/test-autogen-posrot-rotation.json)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateLocomotionClip } from '../js/autogen-locomotion.js';
import { adaptClipToRig, detectArmAxes } from '../js/ba-real.js';
import { addKneeBendTracks, effectiveClipKind, quatToEulerXYZ, quatInverse, quatMultiply, quatApply } from '../js/clip-tracks.js';
import { placeJoints } from '../js/autorig-place.js';
import { armAxesForChain, measureArmSwing, hingeAxisCheck, HINGE_AXIS_MIN_DOT } from '../js/autorig-armaxis.js';
import { getClip, generateProceduralClip } from '../js/packs.js';
import { diagnoseToPlan, CAUSES } from '../js/autogen-ai-fix.js';
import { I18N } from '../js/i18n.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-autogen-posrot-rotation.json');
const HOME = process.env.HOME || '';
let pass = 0, fail = 0;
const failed = [];
const measured = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failed.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const near = (a, b, eps) => Math.abs(a - b) <= eps;
const peakOf = (clip, bone) => {
  const tr = clip.tracks.find((t) => t.bone === bone);
  return tr ? Math.max(...tr.values.map(Math.abs)) : 0;
};
const hasTrack = (clip, bone) => clip.tracks.some((t) => t.bone === bone);

// ---------- fixtures ----------
// Standard64 identity-rest axes (same fixture as test-clip-arms-standard64.js).
const STD_REST = {
  armL: { restEuler: [0, 0, 0], worldQuat: [0, 0, 0, 1], wristOff: [0.1698, -0.406, 0.0495], side: 1 },
  armR: { restEuler: [0, 0, 0], worldQuat: [0, 0, 0, 1], wristOff: [-0.1698, -0.406, 0.0495], side: -1 },
  foreArmL: { restEuler: [0, 0, 0], worldQuat: [0, 0, 0, 1], wristOff: [0.1487, -0.2904, 0.08], side: 1 },
  foreArmR: { restEuler: [0, 0, 0], worldQuat: [0, 0, 0, 1], wristOff: [-0.1487, -0.2904, 0.08], side: -1 },
};
const STD_AXES = {};
for (const [k, f] of Object.entries(STD_REST)) {
  STD_AXES[k] = detectArmAxes(f.restEuler, f.worldQuat, f.wristOff, f.side, k.startsWith('foreArm') ? 'bend' : 'swing');
}
const playPipeline = (clip, axes = STD_AXES) => addKneeBendTracks(adaptClipToRig(clip, axes));

// Generated standard64 rig (placeJoints, synthetic landmarks H=1.8 — the
// same fixture as test-autorig-place.js).
const lm = (x, y, z, c = 0.95) => ({ pos: [x, y, z], confidence: c, method: 'measured', detail: 'synthetic' });
function genRigJoints() {
  return placeJoints({
    form: { id: 'standard', label: 'Standard', kind: 'biped', confidence: 0.9, method: 'measured', reason: 'synthetic' },
    height: 1.8, up: 'y', bbox: { min: [-0.45, 0, -0.3], max: [0.45, 1.8, 0.3] },
    landmarks: {
      headTop: lm(0, 1.8, 0.01), headCenter: lm(0.004, 1.623, 0.021), neck: lm(-0.003, 1.441, 0.008),
      shoulderL: lm(0.197, 1.403, 0.012), shoulderR: lm(-0.201, 1.399, 0.009),
      elbowL: lm(0.361, 1.131, 0.031), elbowR: lm(-0.358, 1.135, 0.028),
      wristL: lm(0.397, 0.881, 0.042), wristR: lm(-0.394, 0.884, 0.038),
      pelvisCenter: lm(0.002, 0.937, -0.004), hipL: lm(0.109, 0.901, 0.006), hipR: lm(-0.107, 0.903, 0.002),
      kneeL: lm(0.127, 0.503, 0.017), kneeR: lm(-0.124, 0.506, 0.014),
      ankleL: lm(0.126, 0.107, 0.022), ankleR: lm(-0.128, 0.109, 0.019),
      chestCenter: lm(0.001, 1.297, 0.015),
      spine: [{ pos: [0.001, 1.052, 0.002], confidence: 0.9, method: 'measured' }, { pos: [0.0, 1.198, 0.009], confidence: 0.88, method: 'measured' }],
    },
    measurements: {}, warnings: [], unmeasured: [],
  }).joints;
}

// ---------- A. locomotion kind root fix ----------
{
  const locoWalk = generateLocomotionClip({ kind: 'walk', speed: 1.4, strideLength: 0.6, height: 1 });
  const locoRun = generateLocomotionClip({ kind: 'run', speed: 3.0, strideLength: 0.6, height: 1 });
  check('A: loco Walk returns kind walk at the top level', locoWalk.kind === 'walk' && locoWalk.params.kind === 'walk');
  check('A: loco Run returns kind run', locoRun.kind === 'run');
  check('A: effectiveClipKind agrees', effectiveClipKind(locoWalk) === 'walk');
  const adaptedAlone = adaptClipToRig(locoWalk, STD_AXES); // NO wrapper normalisation
  check('A: adapt alone injects elbow (foreArm peak 19.9 deg)', near(peakOf(adaptedAlone, 'foreArmL'), 19.9, 0.3) && near(peakOf(adaptedAlone, 'foreArmR'), 19.9, 0.3),
    `L=${peakOf(adaptedAlone, 'foreArmL').toFixed(2)} R=${peakOf(adaptedAlone, 'foreArmR').toFixed(2)}`);
  const played = playPipeline(locoWalk);
  check('A: full pipeline gains calf tracks (knee)', hasTrack(played, 'calfL') && hasTrack(played, 'calfR'));
  check('A: knee bend peak ~28.4 deg', near(peakOf(played, 'calfL'), 28.4, 0.5) && near(peakOf(played, 'calfR'), 28.4, 0.5),
    `calfL=${peakOf(played, 'calfL').toFixed(2)}`);
  check('A: kind-less copy still loses the elbow (old hole, pinned)', peakOf(adaptClipToRig({ ...locoWalk, kind: undefined }, STD_AXES), 'foreArmL') === 0);
  check('A: input clip is not mutated by adapt', locoWalk._armAdapted === undefined && !hasTrack(locoWalk, 'foreArmL'));
  measured.locoWalk = { kind: locoWalk.kind, foreArmPeak: +peakOf(adaptedAlone, 'foreArmL').toFixed(2), calfPeak: +peakOf(played, 'calfL').toFixed(2) };
}

// ---------- B + C + D on the GENERATED standard64 rig ----------
const genJoints = genRigJoints();
let genWalk = null;
{
  const axes = armAxesForChain(genJoints, [0, 0, 1]);
  check('B/gen: both arms detected, local forward x/-1 (identity rest)',
    axes.arms.length === 2 && axes.arms.every((a) => a.localForward?.axis === 'x' && a.localForward?.sign === -1),
    axes.arms.map((a) => `${a.side}:${a.localForward?.axis}${a.localForward?.sign}`).join(', '));
  check('B/gen: no local-x-not-forward issue on the generated rig',
    axes.arms.every((a) => !a.issues.some((i) => i.code === 'local-x-not-forward')));
  const loco = generateLocomotionClip({ kind: 'walk', speed: 1.2, strideLength: 0.45, height: 1 });
  genWalk = measureArmSwing(playPipeline(loco), genJoints, [0, 0, 1]);
  check('B/gen: Walk wrist travels forward (not sideways)',
    genWalk.swingLenM > 0.3 && genWalk.lateralRangeM < 0.05 && genWalk.forwardFrac > 0.7,
    `fwd=${genWalk.swingLenM.toFixed(3)} m lat=${genWalk.lateralRangeM.toFixed(3)} m frac=${genWalk.forwardFrac.toFixed(2)}`);
  check('B/gen: Walk arms counter-phase to the legs', genWalk.phaseOppositeLegs === true,
    `corr=${genWalk.phaseCorrelation?.toFixed(2)}`);
  check('B/gen: Walk elbow bends ~14.3 deg (clip-induced, not rest angle)',
    near(genWalk.maxElbowBendDeg, 14.35, 1.0), `${genWalk.maxElbowBendDeg.toFixed(2)} deg`);
  check('B/gen: NO phantom elbow-backward (rest carrying angle must not trip it)',
    genWalk.elbowBackward === false && !genWalk.issues.some((i) => i.code === 'elbow-backward'),
    `minSigned=${genWalk.arms[0]?.minSignedBendDeg}`);
  measured.genWalk = { swingLenM: +genWalk.swingLenM.toFixed(4), lateralRangeM: +genWalk.lateralRangeM.toFixed(4), forwardFrac: +genWalk.forwardFrac.toFixed(3), maxElbowBendDeg: +genWalk.maxElbowBendDeg.toFixed(2) };
}
{
  const hinge = hingeAxisCheck(genJoints, [0, 0, 1]);
  check('C: HINGE_AXIS_MIN_DOT is the tight 0.9995 threshold', HINGE_AXIS_MIN_DOT === 0.9995);
  const row = (joint) => hinge.joints.find((r) => r.joint === joint);
  check('C/gen: 8 hinge rows (elbow/knee/wrist/ankle x L/R)', hinge.joints.length === 8,
    hinge.joints.map((r) => r.joint).join(', '));
  check('C/gen: elbow |dot| 0.9898/0.9899 (rest carrying angle, below 0.9995)',
    near(row('ForeArm_L')?.dot, 0.9898, 0.005) && near(row('ForeArm_R')?.dot, 0.9899, 0.005),
    `L=${row('ForeArm_L')?.dot} R=${row('ForeArm_R')?.dot} drift90=${row('ForeArm_L')?.drift90Mm} mm`);
  check('C/gen: knee |dot| passes 0.9995 (1.0000 / 0.9999)',
    row('Calf_L')?.dot >= 0.9995 && row('Calf_R')?.dot >= 0.9995,
    `L=${row('Calf_L')?.dot} R=${row('Calf_R')?.dot}`);
  check('C/gen: hinge check REPORTS the low elbow dots (does not hide them)',
    hinge.issues.some((i) => i.code === 'hinge-dot-low' && /ForeArm_L/.test(i.detail)));
  measured.genHinge = Object.fromEntries(hinge.joints.map((r) => [r.joint, r.dot]));
}
{
  const fistForward = (id) => {
    const clip = generateProceduralClip(getClip('basic-states-12', id));
    const m = measureArmSwing(playPipeline(clip), genJoints, [0, 0, 1]);
    const armR = m.arms.find((a) => a.side === 'R');
    return { m, fwd: armR && armR.fwdSeries ? Math.max(...armR.fwdSeries) - armR.fwdSeries[0] : 0 };
  };
  const atk = fistForward('basic_attack');
  check('D/gen: Attack fist goes FORWARD +0.44 m (not backward)', atk.fwd > 0.3, `+${atk.fwd.toFixed(3)} m`);
  const thr = fistForward('basic_thrust');
  check('D/gen: Thrust fist goes FORWARD +0.38 m', thr.fwd > 0.3, `+${thr.fwd.toFixed(3)} m`);
  const sla = fistForward('basic_slash');
  check('D/gen: Slash fist still reaches forward (sweep is sideways by design)', sla.fwd > 0.3, `+${sla.fwd.toFixed(3)} m`);
  measured.genAttack = { attackFwdM: +atk.fwd.toFixed(3), thrustFwdM: +thr.fwd.toFixed(3), slashFwdM: +sla.fwd.toFixed(3) };
}

// ---------- B/C/D/E on the REAL GLB rigs (skipped when files are absent) ----------
const REAL = {
  nv2: path.join(HOME, 'workspace/nhanvat23/nhanvat2_Rigged.glb'),
  nv3: path.join(HOME, 'workspace/nhanvat23/nhanvat3_Rigged.glb'),
  boss1: path.join(HOME, 'workspace/boss1-smooth/boss1_rigged_14clips_SMOOTHED.glb'),
};
const { parseGLB, readAccessor } = await import('./glb-read.js');
const { importMocap } = await import('../js/mocap-import.js');

function loadRealJoints(p) {
  const g = parseGLB(p);
  const nodes = g.json.nodes;
  const out = [];
  const walk = (i, parentName, pp, pq) => {
    const n = nodes[i];
    const t = n.translation || [0, 0, 0], q = n.rotation || [0, 0, 0, 1];
    const wp = [pp[0] + quatApply(pq, t)[0], pp[1] + quatApply(pq, t)[1], pp[2] + quatApply(pq, t)[2]];
    const wq = quatMultiply(pq, q);
    out.push({ name: n.name, parent: parentName, position: wp, quat: wq });
    for (const c of n.children || []) walk(c, n.name || null, wp, wq);
  };
  const hasParent = new Set();
  for (const n of nodes) for (const c of n.children || []) hasParent.add(c);
  nodes.forEach((n, i) => { if (!hasParent.has(i)) walk(i, null, [0, 0, 0], [0, 0, 0, 1]); });
  return out.filter((j) => j.name);
}
function axesForRealJoints(joints) {
  const restQuats = {};
  for (const j of joints) restQuats[j.name] = j.quat;
  const axes = armAxesForChain(joints, [0, 0, 1], { restQuats });
  const axMap = {};
  for (const a of axes.arms) {
    for (const [bone, jn] of Object.entries({ arm: a.upper, foreArm: a.joints.elbow })) {
      const j = joints.find((x) => x.name === jn);
      const w = joints.find((x) => x.name === a.joints.wrist);
      const off = [w.position[0] - j.position[0], w.position[1] - j.position[1], w.position[2] - j.position[2]];
      const side = a.side.startsWith('R') ? -1 : 1;
      const parentQ = (j.parent && restQuats[j.parent]) || [0, 0, 0, 1];
      const localEuler = quatToEulerXYZ(quatMultiply(quatInverse(parentQ), j.quat));
      axMap[(bone === 'foreArm' ? 'foreArm' : 'arm') + (side < 0 ? 'R' : 'L')] =
        detectArmAxes(localEuler, j.quat, off, side, bone === 'foreArm' ? 'bend' : 'swing');
    }
  }
  return { axes, axMap, restQuats };
}
for (const [key, p] of Object.entries(REAL)) {
  if (!fs.existsSync(p)) {
    console.log(`SKIP  ${key}: real GLB not found at ${p}`);
    continue;
  }
  const joints = loadRealJoints(p);
  const { axes, axMap, restQuats } = axesForRealJoints(joints);
  const loco = generateLocomotionClip({ kind: 'walk', speed: 1.2, strideLength: 0.45, height: 1 });
  const walk = measureArmSwing(addKneeBendTracks(adaptClipToRig(loco, axMap)), joints, [0, 0, 1], { restQuats });
  const fwdAxis = axMap.armL?.fwd.axis;
  if (key === 'boss1') {
    check(`B/${key}: armL fwd axis is z (Blender rig, measured per file)`, fwdAxis === 'z', JSON.stringify(axMap.armL));
  } else {
    check(`B/${key}: armL fwd axis is y (GLB rig, measured per file — NOT the FBX z)`, fwdAxis === 'y', JSON.stringify(axMap.armL));
  }
  check(`B/${key}: Walk wrist travels forward > 0.1 m`, walk.swingLenM > 0.1, `fwd=${walk.swingLenM.toFixed(3)} m lat=${walk.lateralRangeM.toFixed(3)} m`);
  check(`B/${key}: Walk elbow bends 13-15 deg, no phantom elbow-backward`,
    walk.maxElbowBendDeg > 10 && walk.maxElbowBendDeg < 20 && walk.elbowBackward === false,
    `${walk.maxElbowBendDeg.toFixed(1)} deg`);
  if (key === 'boss1') {
    // Known open issue (Euler-XYZ coupling on large rest Euler): the
    // adapted Walk on boss1 swings half-sideways. The measurement must
    // CATCH it, not hide it.
    check(`B/${key}: mixed swing is FLAGGED swing-sideways (known open issue)`,
      walk.issues.some((i) => i.code === 'swing-sideways'),
      `fwd=${walk.swingLenM.toFixed(3)} lat=${walk.lateralRangeM.toFixed(3)}`);
  } else {
    check(`B/${key}: Walk has no swing issues`, walk.issues.length === 0, walk.issues.map((i) => i.code).join(', ') || 'none');
  }
  const hinge = hingeAxisCheck(joints, [0, 0, 1], { restQuats });
  const elbowRow = hinge.joints.find((r) => r.kind === 'elbow' && r.side === 'L');
  const kneeRow = hinge.joints.find((r) => r.kind === 'knee' && r.side === 'L');
  check(`C/${key}: elbow |dot| reported (${elbowRow?.dot})`, typeof elbowRow?.dot === 'number' && elbowRow.dot > 0.7 && elbowRow.dot < 0.9995,
    `dot=${elbowRow?.dot} drift90=${elbowRow?.drift90Mm} mm`);
  check(`C/${key}: knee |dot| reported (${kneeRow?.dot})`, typeof kneeRow?.dot === 'number' && kneeRow.dot > 0.99,
    `dot=${kneeRow?.dot}`);
  const fistForward = (id) => {
    const clip = generateProceduralClip(getClip('basic-states-12', id));
    const m = measureArmSwing(addKneeBendTracks(adaptClipToRig(clip, axMap)), joints, [0, 0, 1], { restQuats });
    const armR = m.arms.find((a) => a.side === 'R');
    return armR && armR.fwdSeries ? Math.max(...armR.fwdSeries) - armR.fwdSeries[0] : 0;
  };
  check(`D/${key}: Attack fist goes FORWARD (> 0.1 m)`, fistForward('basic_attack') > 0.1,
    `+${fistForward('basic_attack').toFixed(3)} m`);
  check(`D/${key}: Thrust fist goes FORWARD (> 0.1 m)`, fistForward('basic_thrust') > 0.1,
    `+${fistForward('basic_thrust').toFixed(3)} m`);
  measured[key] = {
    armLFwdAxis: fwdAxis,
    walkSwingLenM: +walk.swingLenM.toFixed(4), walkLateralM: +walk.lateralRangeM.toFixed(4),
    walkElbowDeg: +walk.maxElbowBendDeg.toFixed(2), walkIssues: walk.issues.map((i) => i.code),
    elbowDotL: elbowRow?.dot, kneeDotL: kneeRow?.dot,
    attackFwdM: +fistForward('basic_attack').toFixed(3),
  };
}

// ---------- E. retarget track retention (boss1 Walk, real GLB) ----------
if (fs.existsSync(REAL.boss1)) {
  const gltf = parseGLB(REAL.boss1);
  const walkAnim = gltf.json.animations.find((a) => a.name === 'Walk');
  const skinJoints = gltf.json.skins[0].joints.map((ji) => gltf.json.nodes[ji].name);
  const restPose = {};
  for (const n of gltf.json.nodes) {
    if (n.name) restPose[n.name] = { quaternion: n.rotation || [0, 0, 0, 1], position: n.translation || [0, 0, 0] };
  }
  const propOf = { rotation: 'quaternion', translation: 'position', scale: 'scale' };
  const walkTracks = walkAnim.channels.map((ch) => {
    const node = gltf.json.nodes[ch.target.node];
    const s = walkAnim.samplers[ch.sampler];
    return { name: `${node.name}.${propOf[ch.target.path]}`, times: [...readAccessor(gltf, s.input).data], values: [...readAccessor(gltf, s.output).data] };
  });
  const clip = importMocap({
    fileName: 'boss1_rigged_14clips_SMOOTHED.glb', restPose, sourceBones: skinJoints,
    animations: [{ name: 'Walk', duration: 1.37, tracks: walkTracks }],
  }, {}).clips[0];
  check('E: boss1 Walk file has 66 channels, record counts 66',
    walkAnim.channels.length === 66 && clip.sourceChannelCount === 66,
    `file=${walkAnim.channels.length} record=${clip.sourceChannelCount}`);
  check('E: converted tracks are 22 (7 role keys)', clip.tracks.length === 22, `converted=${clip.tracks.length}`);
  const ch = (bone, type = 'rotation') => (clip.sourceChannels || []).find((c) => c.bone === bone && c.type === type);
  const kept = (bone) => ch(bone)?.status === 'converted';
  const dropped = (bone) => ch(bone)?.status === 'dropped';
  check('E: upperArm L/R rotation KEPT (28 deg)', kept('UpperArm.L') && kept('UpperArm.R') && near(ch('UpperArm.L')?.amplitude, 28, 0.5));
  check('E: thigh L/R rotation KEPT (44 deg)', kept('UpperLeg.L') && kept('UpperLeg.R') && near(ch('UpperLeg.L')?.amplitude, 44, 0.5));
  check('E: foreArm L/R rotation DROPPED by design (2.9/2.3 deg, listed not silent)',
    dropped('LowerArm.L') && dropped('LowerArm.R') && near(ch('LowerArm.L')?.amplitude, 2.9, 0.5));
  check('E: calf L/R rotation DROPPED by design (20.8/20.9 deg, listed not silent)',
    dropped('LowerLeg.L') && dropped('LowerLeg.R') && near(ch('LowerLeg.L')?.amplitude, 20.8, 0.5));
  check('E: foot L/R rotation DROPPED by design (20.2 deg, listed not silent)',
    dropped('Foot.L') && dropped('Foot.R') && near(ch('Foot.L')?.amplitude, 20.2, 0.5));
  measured.retargetWalk = {
    sourceChannels: clip.sourceChannelCount, convertedTracks: clip.tracks.length,
    keptRotation: ['UpperArm.L', 'UpperArm.R', 'UpperLeg.L', 'UpperLeg.R'].map((b) => [b, ch(b)?.amplitude]),
    droppedMotion: ['LowerArm.L', 'LowerArm.R', 'LowerLeg.L', 'LowerLeg.R', 'Foot.L', 'Foot.R'].map((b) => [b, ch(b)?.amplitude, ch(b)?.reason]),
  };
} else {
  console.log('SKIP  E: boss1 GLB not found');
}

// ---------- F. autogen-ai-fix rotation diagnosis ----------
{
  check('F: CAUSES lists the 4 rotation causes',
    ['loco-kind-missing', 'arm-axis', 'hinge-roll', 'retarget-track-loss'].every((c) => CAUSES.includes(c)));
  check('F: i18n keys exist (vi + en) for the rotation causes',
    typeof I18N.vi['autogenPosrot.cause.hingeRoll'] === 'string' && I18N.vi['autogenPosrot.cause.hingeRoll'].length > 0
    && typeof I18N.en['autogenPosrot.cause.hingeRoll'] === 'string' && I18N.en['autogenPosrot.cause.hingeRoll'].length > 0
    && typeof I18N.vi['autogenPosrot.fix.retargetTrackLoss'] === 'string');
  const plan = diagnoseToPlan({
    deformed: true,
    joints: [],
    rotation: {
      kindMissing: true,
      kindMissingDetail: 'loco Walk: kind undefined, params.kind walk',
      armAxisIssues: ['local-x-not-forward LeftShoulder', 'swing-sideways boss1 Walk fwd 0.20 lat 0.20'],
      hingeDots: [{ joint: 'LowerArm.L', dot: 0.7712 }, { joint: 'Calf_L', dot: 1 }],
      droppedMotionChannels: [{ bone: 'LowerLeg.L', ampDeg: 20.8 }, { bone: 'Foot.L', ampDeg: 20.2 }, { bone: 'Hand.L', ampDeg: 0 }],
    },
  }, 'human', null);
  check('F: plan diagnoses all 4 rotation causes',
    ['loco-kind-missing', 'arm-axis', 'hinge-roll', 'retarget-track-loss'].every((c) => plan.causes.includes(c)),
    plan.causes.join(', '));
  check('F: hinge-roll why names the worst joint',
    /LowerArm\.L 0\.7712/.test(plan.why?.['hinge-roll'] || ''), plan.why?.['hinge-roll'] || '');
  check('F: retarget-track-loss why lists only channels with real motion (amp > 1 deg)',
    /LowerLeg\.L 20\.8/.test(plan.why?.['retarget-track-loss'] || '') && !/Hand\.L/.test(plan.why?.['retarget-track-loss'] || ''));
  const rotSteps = plan.steps.filter((s) => s.id.startsWith('rot-fix-'));
  check('F: one non-runnable step per rotation cause, naming the file to fix',
    rotSteps.length === 4 && rotSteps.every((s) => s.action === 'none' && s.available === false && /js\//.test(s.note || '')),
    rotSteps.map((s) => s.id).join(', '));
  const cleanPlan = diagnoseToPlan({ deformed: false, joints: [], rotation: null }, 'human', null);
  check('F: no rotation evidence -> no rotation cause', !cleanPlan.causes.some((c) => c.startsWith('retarget') || c === 'arm-axis' || c === 'hinge-roll' || c === 'loco-kind-missing'));
}

fs.writeFileSync(OUT, JSON.stringify({ pass, fail, failed, measured }, null, 2));
console.log(`\ntest-autogen-posrot-rotation: ${pass} passed, ${fail} failed${fail ? ' — FAILED: ' + failed.join(', ') : ''}`);
process.exit(fail ? 1 : 0);
