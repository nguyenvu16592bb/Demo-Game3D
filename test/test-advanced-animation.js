// test-advanced-animation.js — Node tests for tools/advanced-animation.html
// (4 pillars: Motion Matching, Text-to-Motion, Retarget2, Warping,
// Inertialization, Ragdoll, Locomotion+terrain, Compression, Crowd).
// Run: node test/test-advanced-animation.js
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PACKS, getClip, generateProceduralClip } from '../js/packs.js';
import { generateLocomotionClip, locomotionParams } from '../js/autogen-locomotion.js';
import { generateRig } from '../js/rig.js';
import {
  buildMotionDB, buildAllProceduralDB, queryMotionDB, queryLinear, queryKDTree,
  queryFeature, frameFeature, featureWeights, weightedDist,
  simulateMotionMatching, simulateStateMachine, measureSequenceFootSlide,
  measurePoseJerk, kindSpeed, MM_QUERY_BUDGET_MS, MM_FOOT_SLIDE_MAX_M,
} from '../js/advanim-motionmatch.js';
import {
  parseMotionCommand, parseMotionStep, synthesizeFromParams, SAMPLE_COMMANDS,
  TEXT2MOTION_HONEST_NOTE,
} from '../js/advanim-text2motion.js';
import {
  analyzeSkeletonTopology, mapJointsByTopology, retargetClipByChains,
  distributeChainRotation,
} from '../js/advanim-retarget2.js';
import {
  warpClipAngles, warpHandToPoint, applyWarpPreset, measureWarp,
  cosineBump, WARP_PRESETS,
} from '../js/advanim-warp.js';
import {
  buildTransition, measureTransition, compareTransitions,
  inertialDecay, inertialVelocityShape, TRANSITION_PAIRS,
} from '../js/advanim-inertial.js';
import { simulateRagdoll, compareRagdoll } from '../js/advanim-ragdoll.js';
import {
  planFootsteps, adaptClipToTerrain, terrainHeightAt, makeStairs,
  legFK, LOCO_PLACEMENT_MAX_M, LOCO_SLIDE_MAX_M,
} from '../js/advanim-loco.js';
import { compressClip, compareClips, reduceKeyframesRDP, quantize, COMPRESS_LEVELS } from '../js/advanim-compress.js';
import { createCrowd, stepCrowd, foveatedSubset, simulateCrowd } from '../js/advanim-crowd.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
const failed = [];
const measured = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failed.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ---------- shared fixtures ----------
const allProcClips = [];
for (const p of PACKS) for (const c of p.clips) allProcClips.push(generateProceduralClip(c));
const walkLoco = generateLocomotionClip({ kind: 'walk', speed: 1.2, height: 1 });
const runLoco = generateLocomotionClip({ kind: 'run', speed: 3.0, height: 1 });
const walk10 = generateLocomotionClip({ kind: 'walk', speed: 1.2, height: 1, duration: 10 });

// ---------- 1. Motion Matching ----------
const db = buildMotionDB([...allProcClips, walkLoco, runLoco]);
check('mm: DB built from 81 procedural + 2 locomotion clips',
  db.stats.clips === 83 && db.frames.length > 1000,
  `${db.frames.length} frames, ${db.stats.clips} clips, build ${db.buildMs.toFixed(0)} ms`);
check('mm: DB has planted walk/run frames',
  db.frames.some((f) => f.planted && f.kind === 'walk') && db.frames.some((f) => f.planted && f.kind === 'run'));
check('mm: sine walk/run frames superseded by planted source',
  !db.frames.some((f) => !f.planted && (f.kind === 'walk' || f.kind === 'run' || f.kind === 'locomotion')));

// Exact query: a known frame's own feature must retrieve an exact match.
// Many frames tie exactly (identical idle frames across clips — frame 1234
// has 2,335 exact ties in the 4,460-frame DB), so the KD-tree may return
// any tied frame; the check is on the DISTANCE, not on frame identity
// (same principle as the KD-tree-vs-linear check below). Asserting object
// identity here was brittle: pack changes only reshuffle which tied frame
// the tree returns, while the retrieved distance stays 0.
{
  const target = db.frames[1234];
  const r = queryKDTree(db.tree, target.feature);
  const linear = queryLinear(db.frames, target.feature);
  check('mm: exact query retrieves an exact-match frame',
    r.dist < 1e-9 && Math.abs(r.dist - linear.dist) < 1e-9,
    `dist=${r.dist.toExponential(1)}`);
}
// KD-tree agrees with linear scan on random queries. Two frames can tie
// exactly (e.g. identical idle frames from two clips), so the check is
// on the DISTANCE, not on frame identity.
{
  let agree = 0; const N = 20;
  for (let i = 0; i < N; i++) {
    const f = db.frames[(i * 317) % db.frames.length];
    const a = queryKDTree(db.tree, f.feature);
    const b = queryLinear(db.frames, f.feature);
    if (Math.abs(a.dist - b.dist) < 1e-9) agree++;
  }
  check('mm: KD-tree agrees with linear scan (distance)', agree === N, `${agree}/${N}`);
}
// Query time < 5 ms (median over 200 queries).
{
  const times = [];
  for (let i = 0; i < 200; i++) {
    const f = db.frames[(i * 53) % db.frames.length];
    const t0 = performance.now();
    queryMotionDB(db, f.feature);
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  const med = times[Math.floor(times.length / 2)];
  const p95 = times[Math.floor(times.length * 0.95)];
  measured.mmQueryMs = { median: med, p95 };
  check('mm: query < 5 ms (median)', med < MM_QUERY_BUDGET_MS,
    `median ${med.toFixed(3)} ms, p95 ${p95.toFixed(3)} ms`);
}
// Joystick path: walk 2 s -> turn 180 deg -> run 2 s -> idle 1 s.
function joystickPath() {
  const path = [];
  const push = (dur, speed, headingDeg) => {
    for (let t = 0; t < dur; t += 0.05) path.push({ dt: 0.05, speed, headingRad: (headingDeg * Math.PI) / 180 });
  };
  push(2, 1.2, 0); push(0.5, 1.2, 90); push(0.5, 1.2, 180); push(2, 3.0, 180); push(1, 0, 180);
  return path;
}
{
  const path = joystickPath();
  const mm = simulateMotionMatching(db, path);
  measured.mmSim = { seams: mm.seams, slideMax: mm.slide.slideMax, slideP95: mm.slide.slideP95,
    slideMaxSeam: mm.slide.slideMaxSeam, seamFrames: mm.slide.seamFrames,
    jerkMax: mm.jerk.jerkMax, duration: mm.duration };
  check('mm: simulation runs the full joystick path', mm.samples.length === path.length,
    `${mm.samples.length} samples, ${mm.duration.toFixed(1)} s`);
  check('mm: steady-state foot slide <= 0.02 m on planted locomotion',
    mm.slide.measured && mm.slide.passed,
    `slideMax=${mm.slide.slideMax?.toExponential(2)} m, stanceFrames=${mm.slide.stanceFrames}, seamSlideMax=${mm.slide.slideMaxSeam?.toExponential(2) ?? 'n/a'} m (${mm.slide.seamFrames} seam frames)`);
  check('mm: jerk is finite', Number.isFinite(mm.jerk.jerkMax), `jerkMax=${mm.jerk.jerkMax?.toExponential(2)}`);
  const sm = simulateStateMachine(db, path);
  measured.smSim = { seams: sm.seams, slideMax: sm.slide.slideMax, slideMaxSeam: sm.slide.slideMaxSeam, jerkMax: sm.jerk.jerkMax };
  check('sm: state machine baseline runs the same path', sm.samples.length === path.length,
    `switches=${sm.switches}, slideMax=${sm.slide.slideMax?.toExponential(2) ?? 'n/a'} m, seamSlideMax=${sm.slide.slideMaxSeam?.toExponential(2) ?? 'n/a'} m, jerkMax=${sm.jerk.jerkMax?.toExponential(2) ?? 'n/a'}`);
  check('mm vs sm: comparison table is measurable', Number.isFinite(mm.jerk.jerkMax) && Number.isFinite(sm.jerk.jerkMax));
}

// ---------- 2. Text-to-Motion ----------
{
  check('t2m: 10 sample commands all parse', SAMPLE_COMMANDS.length === 10
    && SAMPLE_COMMANDS.every((c) => parseMotionCommand(c).ok));
  const run = parseMotionCommand('chạy nhanh về phía trước');
  check('t2m: "chạy nhanh về phía trước" -> run 4.8 m/s, heading 0',
    run.steps[0].kind === 'run' && approx(run.steps[0].speed, 4.8) && run.steps[0].headingDeg === 0,
    `kind=${run.steps[0].kind} speed=${run.steps[0].speed}`);
  const slowLeft = parseMotionCommand('đi bộ chậm sang trái');
  check('t2m: "đi bộ chậm sang trái" -> walk 0.72 m/s, heading -90',
    slowLeft.steps[0].kind === 'walk' && approx(slowLeft.steps[0].speed, 0.72)
    && slowLeft.steps[0].headingDeg === -90, `speed=${slowLeft.steps[0].speed}`);
  const seq = parseMotionCommand('đi bộ rồi vẫy tay');
  check('t2m: "đi bộ rồi vẫy tay" -> 2 steps, gesture wave',
    seq.steps.length === 2 && seq.steps[1].gesture === 'wave', `steps=${seq.steps.length}`);
  const timed = parseMotionCommand('chạy rất nhanh về phía trước trong 3 giây');
  check('t2m: duration hint parsed', approx(timed.steps[0].duration, 3)
    && approx(timed.steps[0].speed, 6.0), `dur=${timed.steps[0].duration} speed=${timed.steps[0].speed}`);
  check('t2m: honest note labels rule-based synthesis',
    TEXT2MOTION_HONEST_NOTE.includes('KHÔNG phải model'));
  // Synthesis from a parsed command.
  const byKind = new Map();
  for (const c of allProcClips) if (!byKind.has(c.kind)) byKind.set(c.kind, c);
  const clipIndex = { byKind, locomotion: { walk: walkLoco, run: runLoco } };
  const syn = synthesizeFromParams(parseMotionCommand('đi bộ rồi vẫy tay'), clipIndex);
  check('t2m: synthesis produces a playable clip', syn.ok && syn.clip.tracks.length > 0
    && syn.clip.duration > 0, `dur=${syn.clip?.duration.toFixed(2)}s tracks=${syn.clip?.tracks.length}`);
  check('t2m: synthesis receipt lists steps + honest note',
    syn.receipt && syn.receipt.steps.length === 2 && syn.receipt.note === TEXT2MOTION_HONEST_NOTE);
}

// ---------- 3. Auto-Retargeting (topology + chains) ----------
{
  const src = generateRig('standard64', 1);
  const tgt = generateRig('basic35', 1);
  const topo = analyzeSkeletonTopology(src.joints);
  check('retarget2: topology analysis finds arm/leg/spine chains',
    topo.chains.armL?.length > 0 && topo.chains.legL?.length > 0 && topo.chains.spine?.length > 0,
    `armL=${topo.chains.armL?.length} legL=${topo.chains.legL?.length} spine=${topo.chains.spine?.length}`);
  const map = mapJointsByTopology(src.joints, tgt.joints);
  measured.retarget2Map = { mapped: map.mapped, total: map.total, coverage: map.coverage };
  check('retarget2: topology mapping covers >= 80% of target joints',
    map.coverage >= 0.8, `${map.mapped}/${map.total} (${Math.round(map.coverage * 100)}%)`);
  const walkClip = getClip('basic-states-12', 'basic_walk');
  const procWalk = generateProceduralClip(walkClip);
  const r10 = retargetClipByChains(walk10, src.joints, tgt.joints, map);
  measured.retarget2TimeMs = r10.timeMs;
  check('retarget2: retargets a 10 s clip (time measured, < 1000 ms)',
    r10.clip.tracks.length > 0 && r10.timeMs < 1000, `${r10.timeMs.toFixed(1)} ms`);
  check('retarget2: all driven roles mapped', r10.unmappedRoles.length === 0,
    `mapped=${r10.mappedRoles.join(',')}`);
  // Identical structures -> zero angle error.
  const same = retargetClipByChains(procWalk, src.joints, src.joints, mapJointsByTopology(src.joints, src.joints));
  let maxErr = 0;
  for (const tr of procWalk.tracks) {
    const rt = same.clip.tracks.find((t) => t.bone === tr.bone && t.axis === tr.axis);
    if (!rt) continue;
    for (let i = 0; i < tr.values.length; i++) maxErr = Math.max(maxErr, Math.abs(rt.values[i] - tr.values[i]));
  }
  check('retarget2: identical structures -> 0 angle error', maxErr < 1e-9, `maxErr=${maxErr}`);
  const dist = distributeChainRotation(
    [{ joint: 'a', angleDeg: 30 }, { joint: 'b', angleDeg: 20 }], [0.5, 0.5]);
  check('retarget2: chain distribution preserves total rotation',
    approx(dist.reduce((s, d) => s + d.angleDeg, 0), 50), `sum=${dist.reduce((s, d) => s + d.angleDeg, 0)}`);
}

// ---------- 4. Motion Warping ----------
{
  const jump = generateProceduralClip(getClip('basic-states-12', 'basic_jump'));
  const w = warpClipAngles(jump, [{ time: jump.duration / 2, bone: 'hips', axis: 'y', value: 0.65, unit: 'm' }]);
  check('warp: angle constraint residual ~0', w.residualMaxDeg < 0.5, `residual=${w.residualMaxDeg.toFixed(4)}`);
  // Distortion is honest here: raising the hips by +0.40 m on a base
  // jump of ~0.25 m more than doubles the jump height, so the offset
  // energy exceeds the base energy. The number is reported, not hidden.
  check('warp: distortion is finite and reported', Number.isFinite(w.distortionPct),
    `distortion=${w.distortionPct.toFixed(1)}% (jump height ~doubled by the warp)`);
  check('warp: cosine bump is 1 at centre, 0 at edge', approx(cosineBump(0), 1) && approx(cosineBump(1), 0));
  // Hand target at EXACT full arm reach (0.24 + 0.22 = 0.46 m) from the
  // shoulder, in the sagittal plane: only then can the straight arm the
  // 7-role clip format can express hit it (a bent-elbow IK solution
  // needs a forearm track the format does not have).
  const hand = warpHandToPoint(
    generateProceduralClip(getClip('basic-states-12', 'basic_wave')),
    { shoulderPos: [0.22, 0.82, 0], upperLen: 0.24, foreLen: 0.22,
      targetPoint: [0.22, 1.171, 0.295], time: 1.0 });
  measured.warpReachM = hand.reachErrorM;
  check('warp: hand reaches target within 2 cm', hand.reachErrorM <= 0.02,
    `reachError=${(hand.reachErrorM * 100).toFixed(2)} cm, reachable=${hand.reachable}, idealErr=${(hand.idealReachErrorM * 100).toFixed(2)} cm`);
  for (const p of WARP_PRESETS) {
    const r = applyWarpPreset(jump, p.id);
    check(`warp: preset "${p.id}" applies`, r.ok === true, `kind=${r.kind}`);
  }
  const m = measureWarp(jump, w.clip, [{ time: jump.duration / 2, bone: 'hips', axis: 'y', value: 0.65, unit: 'm' }]);
  check('warp: measureWarp reports pass', m.passed === true, `residual=${m.residualMaxDeg.toFixed(3)}`);
}

// ---------- 5. Inertialization ----------
{
  const idle = generateProceduralClip(getClip('basic-states-12', 'basic_idle'));
  const run = generateProceduralClip(getClip('basic-states-12', 'basic_run'));
  const walk = generateProceduralClip(getClip('basic-states-12', 'basic_walk'));
  const jump = generateProceduralClip(getClip('basic-states-12', 'basic_jump'));
  check('inertial: decay shape 1->0, velocity shape 0->0',
    approx(inertialDecay(0), 1) && approx(inertialDecay(1), 0) && approx(inertialVelocityShape(0), 0));
  const rows = compareTransitions(idle, run, 0.3);
  measured.inertialIdleRun = rows;
  const cf = rows.find((r) => r.method === 'crossfade');
  const iner = rows.find((r) => r.method === 'inertial');
  const dead = rows.find((r) => r.method === 'dead');
  check('inertial: inertial loses less momentum than cross-fade (Idle->Run)',
    iner.velocityGap < cf.velocityGap,
    `inertial=${iner.velocityGap.toFixed(3)} vs crossfade=${cf.velocityGap.toFixed(3)}`);
  check('inertial: all 3 methods produce finite metrics',
    [cf, iner, dead].every((r) => Number.isFinite(r.velocityGap) && Number.isFinite(r.jerkMax)));
  const rows2 = compareTransitions(walk, jump, 0.3);
  const cf2 = rows2.find((r) => r.method === 'crossfade');
  const iner2 = rows2.find((r) => r.method === 'inertial');
  check('inertial: inertial loses less momentum (Walk->Jump)',
    iner2.velocityGap < cf2.velocityGap,
    `inertial=${iner2.velocityGap.toFixed(3)} vs crossfade=${cf2.velocityGap.toFixed(3)}`);
  check('inertial: transition pairs defined', TRANSITION_PAIRS.length === 3);
}

// ---------- 6. Active Ragdoll ----------
{
  const active = simulateRagdoll({ impulse: 2.0, tension: 0.8, duration: 5 });
  measured.ragdollActive = { maxLeanDeg: active.maxLeanDeg, recoveryTimeS: active.recoveryTimeS, fell: active.fell };
  check('ragdoll: active (tension 0.8) recovers after a push',
    active.recovered && active.recoveryTimeS != null && active.recoveryTimeS < 3,
    `maxLean=${active.maxLeanDeg.toFixed(1)}° recovery=${active.recoveryTimeS?.toFixed(2)}s`);
  check('ragdoll: active lean stays below 45 deg', active.maxLeanDeg < 45,
    `maxLean=${active.maxLeanDeg.toFixed(1)}°`);
  const passive = simulateRagdoll({ impulse: 2.0, tension: 0, duration: 5 });
  measured.ragdollPassive = { maxLeanDeg: passive.maxLeanDeg, fell: passive.fell, getupDone: passive.getupDone };
  check('ragdoll: passive (tension 0) falls under the same push', passive.fell === true,
    `maxLean=${passive.maxLeanDeg.toFixed(1)}°`);
  check('ragdoll: passive gets back up procedurally', passive.getupDone === true,
    `getupTime=${passive.getupTimeS?.toFixed(2)}s`);
  const cmp = compareRagdoll(2.0);
  check('ragdoll: compare returns both sides',
    cmp.passive.fell === true && cmp.active.recovered === true);
}

// ---------- 7. Procedural Locomotion + terrain ----------
{
  const stairs = makeStairs({ stepHeight: 0.12, stepDepth: 0.3, count: 3, startZ: 1.0 });
  check('loco: terrain height follows the stairs',
    terrainHeightAt(stairs, 0.5) === 0 && terrainHeightAt(stairs, 1.05) === 0.12
    && terrainHeightAt(stairs, 1.35) === 0.24 && terrainHeightAt(stairs, 1.65) === 0.36);
  const plan = planFootsteps({ speed: 1.2, height: 1, terrain: stairs, duration: 3 });
  check('loco: planned steps land on the stairs',
    plan.targets.some((t) => t.y === 0.12) && plan.targets.some((t) => t.y === 0.24),
    `${plan.targets.length} steps`);
  const adapted = adaptClipToTerrain(walkLoco, { speed: 1.2, height: 1, terrain: stairs });
  measured.locoTerrain = { placementErrM: adapted.placement.errorMaxM,
    slideMax: adapted.slide.slideMax };
  check('loco: foot lands on the step within 2 cm',
    adapted.placement.passed, `err=${(adapted.placement.errorMaxM * 100).toFixed(2)} cm`);
  check('loco: adapted clip foot slide <= 0.02 m (steady state)',
    adapted.slide.measured && adapted.slide.passed,
    `slideMax=${adapted.slide.slideMax?.toExponential(2)} m, switchSlideMax=${adapted.slide.slideMaxSwitch?.toExponential(2) ?? 'n/a'} m (${adapted.slide.switchFrames} switch frames, straight-leg format limit)`);
  const flat = adaptClipToTerrain(walkLoco, { speed: 1.2, height: 1, terrain: { type: 'flat' } });
  check('loco: flat terrain also adapts cleanly', flat.placement.passed && flat.slide.passed,
    `placement=${(flat.placement.errorMaxM * 100).toFixed(2)} cm, slide=${flat.slide.slideMax?.toExponential(2)} m`);
  const fk = legFK([0, 0.52, 0], 0, 0, 0.24, 0.22);
  check('loco: leg FK straight down reaches the ankle', approx(fk[1], 0.52 - 0.46, 1e-9),
    `footY=${fk[1].toFixed(3)}`);
}

// ---------- 8. Animation Compression ----------
{
  const kinds = ['basic_idle', 'basic_walk', 'basic_run', 'basic_attack', 'basic_wave'];
  const rows = [];
  for (const id of kinds) {
    const clip = generateProceduralClip(getClip('basic-states-12', id));
    const c = compressClip(clip, 'medium');
    rows.push({ id, reductionPct: c.reductionPct, maxErrDeg: c.maxErrDeg });
  }
  measured.compressMedium = rows;
  check('compress: medium level reduces >= 50% on all 5 sample clips',
    rows.every((r) => r.reductionPct >= 50),
    rows.map((r) => `${r.id} ${r.reductionPct.toFixed(0)}%`).join(', '));
  check('compress: medium level max error <= 2 deg on all 5 clips',
    rows.every((r) => r.maxErrDeg <= 2.0),
    rows.map((r) => `${r.id} ${r.maxErrDeg.toFixed(2)}°`).join(', '));
  const clip = generateProceduralClip(getClip('basic-states-12', 'basic_walk'));
  const heavy = compressClip(clip, 'heavy');
  const light = compressClip(clip, 'light');
  check('compress: heavier level compresses more than light',
    heavy.reductionPct > light.reductionPct,
    `heavy=${heavy.reductionPct.toFixed(0)}% light=${light.reductionPct.toFixed(0)}%`);
  const cmp = compareClips(clip, heavy.clip);
  check('compress: compareClips agrees with the reported error',
    Math.abs(cmp.maxErrDeg - heavy.maxErrDeg) < 0.5, `compare=${cmp.maxErrDeg.toFixed(2)}° reported=${heavy.maxErrDeg.toFixed(2)}°`);
  const rdp = reduceKeyframesRDP([0, 0.5, 1, 1.5, 2], [0, 10, 20, 10, 0], 0.5);
  check('compress: RDP keeps endpoints', rdp.times[0] === 0 && rdp.times[rdp.times.length - 1] === 2);
  const q = quantize([0, 5, 10], 2);
  check('compress: quantization error bounded by half a step',
    q.maxErr <= (10 / 3) / 2 + 1e-9, `maxErr=${q.maxErr.toFixed(3)}`);
}

// ---------- 9. Crowd Simulation ----------
{
  const sim = simulateCrowd(50, 5, { fps: 30, seed: 42 });
  measured.crowd50 = { collisionsEnd: sim.collisionsEnd, steps: sim.steps };
  check('crowd: 50 agents, 5 s -> 0 collisions left',
    sim.collisionsEnd === 0, `collisions=${sim.collisionsEnd}`);
  const simF = simulateCrowd(50, 5, { fps: 30, seed: 42, foveated: true, focus: { x: 0, z: 0 } });
  measured.crowd50Foveated = { collisionsEnd: simF.collisionsEnd, avgUpdatedPct: simF.avgUpdatedPct };
  check('crowd: foveated updates fewer agents',
    simF.avgUpdatedPct < 100 && simF.avgUpdatedPct < 80,
    `updated=${simF.avgUpdatedPct.toFixed(1)}%`);
  check('crowd: foveated still ends collision-free', simF.collisionsEnd === 0,
    `collisions=${simF.collisionsEnd}`);
  const agents = createCrowd(100, { seed: 7 });
  const sub = foveatedSubset(agents, { x: 0, z: 0 }, 0);
  check('crowd: foveated subset is a strict subset', sub.update.length < 100 && sub.update.length > 0,
    `${sub.update.length}/100`);
  const step = stepCrowd(createCrowd(20, { seed: 3 }), 1 / 30);
  check('crowd: one step reports a collision count', Number.isInteger(step.collisions));
}

console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
writeFileSync(join(__dirname, 'test-advanced-animation.json'), JSON.stringify({ pass, fail, failed, measured }, null, 2) + '\n');
if (fail) process.exitCode = 1;
