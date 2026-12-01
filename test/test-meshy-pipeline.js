// test-meshy-pipeline.js — Node tests for the Meshy Pipeline page
// (tools/meshy-pipeline.html): pure modules js/meshy-*.js + real GLB files
// (read-only, ~/workspace/nhanvat23/) for limits / facing / quadruped.
// Run: node test/test-meshy-pipeline.js
import { writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';
import {
  MESH_LIMITS, checkTriLimit, validateUpload, detectFacing,
  checkGroundAndOrigin, checkTextureReadiness, redZoneReport,
} from '../js/meshy-limits.js';
import {
  countLimbs, countUpperProtrusions, classifyCreature, generateSmartRig, clusterXZ,
} from '../js/meshy-smartrig.js';
import {
  parseMotionText, synthesizeMotionPlan, splitActions, TEXT2MOTION_SAMPLES,
  fitPlanToDuration,
} from '../js/meshy-text2motion.js';
import {
  FPS_OPTIONS, MERGE_MAX_CLIPS, resampleClipFPS, mergeClips,
  scaleClipToHeight, EXPORT_PRESETS, presetBoneMap, mixamoBoneNameCheck,
} from '../js/meshy-clips.js';
import {
  clampPercent, formatElapsed, estimateETA, createProgressTracker,
} from '../js/meshy-progress.js';
import { generateRig, checkNeckHeadGeometry } from '../js/rig.js';
import { detectQuadruped, generateQuadrupedRig } from '../js/rig-quadruped.js';
import { autoMap } from '../js/mapping.js';
import { PACKS, getClip, generateProceduralClip, clipSeamError } from '../js/packs.js';
import {
  CHARACTER_SPECIES, SPECIES_IDS, generateSampleSpec, specToPrimitives,
  QUADRUPED_SPECIES, QUAD_CLIPS, generateQuadrupedClip, gaitDiagonalSync,
  CREATURE_PRESETS, creatureSpec,
} from '../js/meshy-generator.js';
import { remeshToTarget, remeshTargetFor, REMESH_LIMITS } from '../js/meshy-remesh.js';
import { generateProceduralTexture, analyzeUVIslands, uvOverlapHeatmap } from '../js/meshy-texture.js';
import { generateApiCode } from '../js/meshy-codegen.js';
import { optimizePlan, trackMonthlyUsage } from '../js/meshy-optimizer.js';
import { blendProceduralClips, measureBlendDeviation } from '../js/meshy-blend.js';
import { thicknessSkinDemo, estimateLocalThickness } from '../js/meshy-thickness.js';
import { landmarksToClip } from '../js/mediapipe-map.js';
import { filterPresets, createTaskHistoryLog } from '../js/meshy-cloud.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MODELS = join(homedir(), 'workspace', 'nhanvat23');
let pass = 0, fail = 0;
const failed = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failed.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const measured = {};

// ---------- helpers: synthetic meshes ----------
function syntheticToePositions(facing) {
  // A body block + a toe box sticking out in `facing` direction, at ground level.
  const pts = [];
  for (let i = 0; i < 200; i++) pts.push([(Math.random() - 0.5) * 0.3, 0.3 + Math.random() * 0.6, (Math.random() - 0.5) * 0.3]);
  const dir = { '+z': [0, 1], '-z': [0, -1], '+x': [1, 0], '-x': [-1, 0] }[facing];
  for (let i = 0; i < 60; i++) {
    pts.push([dir[0] * (0.16 + Math.random() * 0.08), Math.random() * 0.05, dir[1] * (0.16 + Math.random() * 0.08)]);
  }
  return pts;
}
function syntheticCreature6() {
  // Deterministic 6-leg creature: body ellipsoid + 6 leg columns + head + tail blobs.
  const pts = [];
  const rnd = (() => { let s = 42; return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648; })();
  for (let i = 0; i < 3000; i++) pts.push([(rnd() - 0.5) * 0.3, 0.3 + (rnd() * 2 - 1) * 0.2, (rnd() - 0.5) * 1.0]);
  for (const [lx, lz] of [[-0.12, -0.35], [0.12, -0.35], [-0.12, 0], [0.12, 0], [-0.12, 0.35], [0.12, 0.35]]) {
    for (let i = 0; i < 120; i++) pts.push([lx + (rnd() - 0.5) * 0.06, rnd() * 0.25, lz + (rnd() - 0.5) * 0.06]);
  }
  for (let i = 0; i < 150; i++) pts.push([(rnd() - 0.5) * 0.12, 0.42 + rnd() * 0.1, 0.55 + (rnd() - 0.5) * 0.1]);
  for (let i = 0; i < 80; i++) pts.push([(rnd() - 0.5) * 0.08, 0.35 + rnd() * 0.08, -0.62 + (rnd() - 0.5) * 0.08]);
  return pts;
}
function analyzeGLB(path) {
  const g = parseGLB(path);
  const worlds = nodeWorlds(g);
  let tris = 0;
  const positions = [];
  g.json.meshes?.forEach((m, mi) => {
    m.primitives.forEach((p) => {
      const pos = readAccessor(g, p.attributes.POSITION);
      const idx = p.indices != null ? readAccessor(g, p.indices) : null;
      tris += (idx ? idx.count : pos.count) / 3;
      const nodeIdx = g.json.nodes.findIndex((n) => n.mesh === mi);
      const M = nodeIdx >= 0 ? worlds[nodeIdx] : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
      for (let i = 0; i < pos.count; i++) positions.push(applyMat(M, [pos.data[i * 3], pos.data[i * 3 + 1], pos.data[i * 3 + 2]]));
    });
  });
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of positions) for (let k = 0; k < 3; k++) { if (p[k] < min[k]) min[k] = p[k]; if (p[k] > max[k]) max[k] = p[k]; }
  return { tris: Math.round(tris), positions, bbox: { min, max, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] }, height: max[1] - min[1] };
}
function findClipByKind(kind) {
  for (const p of PACKS) {
    const c = p.clips.find((x) => x.kind === kind);
    if (c) return c;
  }
  return null;
}

// ---------- 1. hard limits ----------
check('limits: MAX_TRIS is 380000', MESH_LIMITS.MAX_TRIS === 380000);
check('limits: 380001 tris -> block', checkTriLimit(380001).action === 'block' && checkTriLimit(380001).ok === false);
check('limits: 380000 tris -> remesh advice, still riggable', checkTriLimit(380000).action === 'remesh' && checkTriLimit(380000).ok === true);
check('limits: 300000 tris -> ok', checkTriLimit(300000).action === 'ok');
check('limits: 50000 tris -> ok', checkTriLimit(50000).action === 'ok');
check('limits: block message names remesh target 300000', checkTriLimit(500000).message.includes('300.000'));

// ---------- 2. upload validation ----------
{
  const v = validateUpload({ name: 'char.glb', sizeBytes: 50 * 1024 * 1024, tris: 50000 });
  check('upload: GLB 50MB 50k tris -> ok', v.ok === true && v.checks.every((c) => c.status === 'pass'), JSON.stringify(v.checks.map((c) => c.status)));
  const f = validateUpload({ name: 'char.fbx', sizeBytes: 10 * 1024 * 1024, tris: 50000 });
  check('upload: FBX warns rig-format (API needs GLB)', f.ok === true && f.checks.find((c) => c.id === 'rig-format').status === 'warn');
  const bad = validateUpload({ name: 'char.png', sizeBytes: 1000, tris: 0 });
  check('upload: PNG -> fail', bad.ok === false && bad.fatal === true);
  const big = validateUpload({ name: 'char.glb', sizeBytes: 500 * 1024 * 1024, tris: 1000 });
  check('upload: 500MB -> fail', big.ok === false);
  const over = validateUpload({ name: 'char.glb', sizeBytes: 1000, tris: 400000 });
  check('upload: 400k tris -> fail', over.ok === false && over.checks.find((c) => c.id === 'tris').status === 'fail');
}

// ---------- 3. facing detection ----------
{
  const box = { min: [-0.2, 0, -0.2], max: [0.2, 1, 0.2] };
  const fz = detectFacing(syntheticToePositions('+z'), box);
  check('facing: toe +z -> axis +z, no fix', fz.axis === '+z' && fz.needsFix === false && fz.rotateYDeg === 0, `axis=${fz.axis} conf=${fz.confidence.toFixed(2)}`);
  const fnz = detectFacing(syntheticToePositions('-z'), box);
  check('facing: toe -z -> axis -z, rotate 180', fnz.axis === '-z' && fnz.needsFix === true && fnz.rotateYDeg === 180, `axis=${fnz.axis}`);
  const fx = detectFacing(syntheticToePositions('+x'), box);
  check('facing: toe +x -> rotate -90', fx.axis === '+x' && fx.rotateYDeg === -90, `axis=${fx.axis}`);
  const fxm = detectFacing(syntheticToePositions('-x'), box);
  check('facing: toe -x -> rotate +90', fxm.axis === '-x' && fxm.rotateYDeg === 90, `axis=${fxm.axis}`);
  const empty = detectFacing([], box);
  check('facing: no geometry -> unknown', empty.axis === 'unknown');
}

// ---------- 4. ground + origin ----------
{
  const g1 = checkGroundAndOrigin({ min: [-0.2, 0, -0.2], max: [0.2, 1, 0.2] });
  check('ground: centred + feet at 0 -> no fix', g1.needsFix === false && g1.feetOnGround === true && g1.centered === true);
  const g2 = checkGroundAndOrigin({ min: [-0.1, 0.05, -0.3], max: [0.3, 1.05, 0.1] });
  check('ground: feet 0.05 + centre off -> fix dx/dy/dz', g2.needsFix === true && approx(g2.fix.dy, -0.05) && approx(g2.fix.dx, -0.1) && approx(g2.fix.dz, 0.1), JSON.stringify(g2.fix));
}

// ---------- 5. texture readiness ----------
{
  const t1 = checkTextureReadiness({ hasUV: true, uvCoverage: 0.6, uvOverlap: 0.03, textureCount: 2, maxRes: 1024 });
  check('texture: good UV -> ready, score 100', t1.ready === true && t1.score === 100);
  const t2 = checkTextureReadiness({ hasUV: false, uvCoverage: 0, uvOverlap: 0, textureCount: 0, maxRes: 0 });
  check('texture: no UV -> fail, not ready', t2.ready === false && t2.checks.find((c) => c.id === 'uv').status === 'fail');
  const t3 = checkTextureReadiness({ hasUV: true, uvCoverage: 0.2, uvOverlap: 0.2, textureCount: 1, maxRes: 8192 });
  check('texture: low coverage + overlap + 8k -> not ready', t3.ready === false && t3.score < 50, `score=${t3.score}`);
}

// ---------- 6. red zones ----------
{
  const r = redZoneReport({ handVerts: 12, flareRatio: 2.1, extraMeshes: 2, morphCount: 0, testRigPoses: 10 });
  check('redzone: 5 flags raised', r.length === 5, r.map((x) => x.id).join(','));
  check('redzone: fingers + cloth + facial are red', r.filter((x) => x.level === 'red').length === 3);
  const r2 = redZoneReport({ handVerts: 500, flareRatio: 1.1, extraMeshes: 0, morphCount: 3, testRigPoses: 14 });
  check('redzone: clean mesh -> no flags', r2.length === 0);
}

// ---------- 7. Smart Rig (synthetic 6-limb creature) ----------
{
  const pts = syntheticCreature6();
  const bbox = { min: [-0.2, 0, -0.66], max: [0.2, 0.52, 0.6] };
  const limbs = countLimbs(pts, bbox, 0.52);
  check('smartrig: 6 ground limb clusters', limbs.limbCount === 6, `got ${limbs.limbCount}`);
  const up = countUpperProtrusions(pts, bbox, 0.52);
  check('smartrig: 0 upper protrusions on this creature', up.count === 0, `got ${up.count}`);
  const cls = classifyCreature(pts, bbox, 0.52);
  check('smartrig: classified multi-limb', cls.type === 'multi-limb', cls.reason);
  const sr = generateSmartRig(pts, bbox, 0.52);
  check('smartrig: 28 joints (7 core + 3 tail + 6x3 limbs)', sr.jointCount === 28, `got ${sr.jointCount}`);
  check('smartrig: stability beta + warnings', sr.stability === 'beta' && sr.warnings.length >= 1);
  check('smartrig: has Tail01 + 6 limb chains', sr.joints.some((j) => j.name === 'Tail01') && [1, 2, 3, 4, 5, 6].every((i) => sr.joints.some((j) => j.name.startsWith(`Limb${i}_`))));
  const names = new Set(sr.joints.map((j) => j.name));
  check('smartrig: every non-root joint parent exists', sr.joints.every((j) => !j.parent || names.has(j.parent)));
  const cl = clusterXZ(pts.filter((p) => p[1] <= 0.05), 0.03);
  check('smartrig: clusterXZ finds clusters', cl.length >= 6, `got ${cl.length}`);
}

// ---------- 8. text-to-motion ----------
{
  const p1 = parseMotionText('một người nhảy lên và xoay người');
  check('text2motion: jump + spin, 2 actions', p1.ok === true && p1.actions.length === 2 && p1.actions[0].kind === 'jump' && p1.actions[1].kind === 'spin', JSON.stringify(p1.actions.map((a) => a.kind)));
  const p2 = parseMotionText('chạy nhanh về phía trước');
  check('text2motion: run fast forward', p2.actions[0].kind === 'run' && p2.actions[0].speed === 1.5 && p2.actions[0].direction === 'forward');
  const p3 = parseMotionText('đi bộ rồi vẫy tay');
  check('text2motion: walk then wave', p3.actions.length === 2 && p3.actions[0].kind === 'walk' && p3.actions[1].kind === 'wave');
  const p4 = parseMotionText('a person walks forward then waves');
  check('text2motion: English walk then wave', p4.actions.length === 2 && p4.actions[0].kind === 'walk' && p4.actions[1].kind === 'wave');
  const p5 = parseMotionText('xyz không rõ gì cả');
  check('text2motion: unknown text -> not ok', p5.ok === false);
  const plan = synthesizeMotionPlan(p1, findClipByKind);
  check('text2motion: plan 2 clips, biped-only, retention 3 days', plan.ok === true && plan.actions.length === 2 && plan.bipedOnly === true && plan.retentionDays === 3 && plan.totalDuration > 0, `total=${plan.totalDuration.toFixed(2)}s`);
  check('text2motion: plan actions carry the clip object (controller needs a.clip)', plan.actions.every((a) => a.clip && a.clip.id === a.clipId && a.clip.duration === a.duration), plan.actions.map((a) => a.clipId).join(', '));
  const plan2 = synthesizeMotionPlan(parseMotionText('tấn công rồi đá'), findClipByKind);
  check('text2motion: attack then kick plan', plan2.ok === true && plan2.actions[0].kind === 'attack' && plan2.actions[1].kind === 'kick');
  check('text2motion: 6 samples provided', TEXT2MOTION_SAMPLES.length === 6);
  check('text2motion: splitActions splits on "rồi"', splitActions('a rồi b').length === 2);
  // M3: fit the plan to the requested duration (was: 7.2s plan printed
  // next to a 3s request, with no trim and no statement of what was made).
  {
    const pWW = parseMotionText('đi bộ rồi vẫy tay');
    const raw = synthesizeMotionPlan(pWW, findClipByKind);
    check('text2motion M3: raw plan walk+wave = 7.17s', Math.abs(raw.totalDuration - 7.17) < 0.02, `total=${raw.totalDuration.toFixed(2)}s`);
    const fit3 = synthesizeMotionPlan(pWW, findClipByKind, 3);
    check('text2motion M3: fit to 3s -> total exactly 3.0s, trimmed, orig kept', fit3.trimmed === true && Math.abs(fit3.totalDuration - 3) < 0.01 && Math.abs(fit3.originalTotalDuration - 7.17) < 0.02, `total=${fit3.totalDuration.toFixed(2)}s orig=${fit3.originalTotalDuration.toFixed(2)}s`);
    check('text2motion M3: fitted durations sum to target (walk 1.2 + wave 1.8)', Math.abs(fit3.actions.reduce((s, a) => s + a.fittedDuration, 0) - 3) < 0.01 && fit3.actions.length === 2 && Math.abs(fit3.actions[0].fittedDuration - 1.2) < 0.01 && Math.abs(fit3.actions[1].fittedDuration - 1.8) < 0.01, fit3.actions.map((a) => `${a.label}:${a.fittedDuration.toFixed(1)}`).join(' + '));
    const fit1 = synthesizeMotionPlan(pWW, findClipByKind, 1);
    check('text2motion M3: fit to 1s -> walk shortened to 1.0, wave dropped', fit1.trimmed === true && fit1.actions.length === 1 && fit1.dropped.includes('Vẫy tay') && Math.abs(fit1.totalDuration - 1) < 0.01, `kept=${fit1.actions.map((a) => a.label)} dropped=${fit1.dropped}`);
    const short = synthesizeMotionPlan(parseMotionText('chạy nhanh về phía trước'), findClipByKind, 3);
    check('text2motion M3: short plan (0.6s) kept as-is, never stretched', short.trimmed === false && Math.abs(short.totalDuration - 0.6) < 0.01, `total=${short.totalDuration.toFixed(2)}s`);
    const noTarget = synthesizeMotionPlan(pWW, findClipByKind);
    check('text2motion M3: no target -> raw plan untouched', noTarget.trimmed === undefined && Math.abs(noTarget.totalDuration - 7.17) < 0.02);
    const f = fitPlanToDuration({ actions: [{ label: 'A', duration: 5, speed: 1 }, { label: 'B', duration: 5, speed: 2 }], totalDuration: 7.5 }, 3);
    check('text2motion M3: fitPlanToDuration pure (7.5 -> 3.0, B dropped)', f.trimmed === true && Math.abs(f.totalDuration - 3) < 0.01 && f.dropped.length === 1 && f.dropped[0] === 'B' && f.actions.length === 1 && Math.abs(f.actions[0].fittedDuration - 3) < 0.01, `total=${f.totalDuration} dropped=${f.dropped}`);
  }
}

// ---------- 9. clips: FPS, merge, scale ----------
{
  const jumpClip = getClip('basic-states-12', 'basic_jump');
  const proc = generateProceduralClip(jumpClip);
  check('clips: proc jump 24fps', proc.fps === 24 && proc.frames === Math.round(jumpClip.duration * 24));
  const r30 = resampleClipFPS(proc, 30);
  check('clips: resample 24->30fps frames', r30.fps === 30 && r30.frames === Math.round(proc.duration * 30), `frames=${r30.frames}`);
  check('clips: resample keeps exact seam', clipSeamError(r30) === 0);
  const r60 = resampleClipFPS(proc, 60);
  check('clips: resample 24->60fps frames', r60.frames === Math.round(proc.duration * 60));
  check('clips: bad fps throws', (() => { try { resampleClipFPS(proc, 48); return false; } catch { return true; } })());
  check('clips: FPS options are 24/25/30/60', JSON.stringify(FPS_OPTIONS) === JSON.stringify([24, 25, 30, 60]));
  const three = [findClipByKind('walk'), findClipByKind('run'), findClipByKind('wave')].map((c) => generateProceduralClip(c));
  const m3 = mergeClips(three);
  check('clips: merge 3 -> ok, total = sum', m3.ok === true && m3.count === 3 && approx(m3.totalDuration, three.reduce((s, c) => s + c.duration, 0)));
  const m0 = mergeClips([]);
  check('clips: merge 0 -> refuse', m0.ok === false);
  const m11 = mergeClips(Array.from({ length: 11 }, (_, i) => ({ id: 'c' + i, name: 'c' + i, duration: 1 })));
  check('clips: merge 11 -> refuse (max 10)', m11.ok === false && m11.count === 11);
  const m10 = mergeClips(Array.from({ length: 10 }, (_, i) => ({ id: 'c' + i, name: 'c' + i, duration: 1 })));
  check('clips: merge 10 -> ok (max)', m10.ok === true && m10.count === MERGE_MAX_CLIPS);
  const scaled = scaleClipToHeight(proc, 2.0, 1.0);
  const bob = scaled.tracks.find((t) => t.unit === 'm');
  const bob0 = proc.tracks.find((t) => t.unit === 'm');
  check('clips: scale to 2m doubles hip bob', bob && approx(Math.max(...bob.values), Math.max(...bob0.values) * 2), `scale=${scaled.scaleFactor}`);
  const scaledRot = scaleClipToHeight(proc, 2.0, 1.0);
  check('clips: scale leaves rotation tracks unchanged', scaledRot.tracks.filter((t) => t.unit !== 'm').every((t, i) => t.values.every((v, k) => v === proc.tracks.filter((x) => x.unit !== 'm')[i].values[k])));
}

// ---------- 10. export presets ----------
{
  check('export: 5 presets incl. Apple AR', EXPORT_PRESETS.length === 5 && EXPORT_PRESETS.some((p) => p.id === 'apple-ar'));
  check('export: Apple AR notes USDZ needs outside conversion', EXPORT_PRESETS.find((p) => p.id === 'apple-ar').notes.includes('USDZ'));
  const rig64 = generateRig('standard64', 1.0);
  const names = rig64.joints.map((j) => j.name);
  const un = presetBoneMap('unreal', names);
  check('export: Unreal maps Pelvis->pelvis, UpperArm_L->upperarm_l', un.map.Pelvis === 'pelvis' && un.map.UpperArm_L === 'upperarm_l' && un.map.Foot_R === 'foot_r');
  check('export: Unreal leaves fingers/twists unmapped (kept as-is)', un.unmapped.length > 0 && un.unmapped.every((n) => un.map[n] === n), `unmapped=${un.unmapped.length}`);
  const uu = presetBoneMap('unity', names);
  check('export: Unity keeps Mixamo names (identity)', names.every((n) => uu.map[n] === n) && uu.unmapped.length === 0);
  const mc = mixamoBoneNameCheck(['Hips', 'Spine', 'Bad Name']);
  // 'Bad Name' trips TWO rules (space + illegal char) -> 2 issues, both naming it.
  check('export: Mixamo name check flags spaces', mc.ok === false && mc.issues.length === 2 && mc.issues.every((i) => i.startsWith('Bad Name')));
  check('export: Mixamo name check clean on rig64', mixamoBoneNameCheck(names).ok === true);
  const am = autoMap(names);
  check('export: standard64 auto-maps 23/23', am.mapped === 23 && am.coverage === 1, am.summary);
}

// ---------- 11. progress tracker ----------
{
  check('progress: clampPercent clamps', clampPercent(150) === 100 && clampPercent(-5) === 0 && clampPercent(42.5) === 42.5);
  check('progress: formatElapsed', formatElapsed(45.5) === '45.5 s' && formatElapsed(90) === '1 ph 30 s');
  check('progress: estimateETA 5/10 in 1000ms -> ~1s', approx(estimateETA(5, 10, 1000), 1, 0.01));
  check('progress: estimateETA no speed -> null', estimateETA(0, 10, 1000) === null && estimateETA(5, 10, 0) === null);
  let now = 0;
  const tr = createProgressTracker(4, () => now);
  tr.start('test');
  now = 1000;
  tr.setStep(1, 'step2', 0.5);
  check('progress: tracker percent = (1+0.5)/4', approx(tr.percent, 37.5) && approx(tr.elapsedSec, 1));
  check('progress: tracker eta (1.5/4 done in 1s -> 1.667s left)', approx(tr.etaSec, 5 / 3, 0.01), `eta=${tr.etaSec}`);
  // snapshot() — the view the page's Prog.paint()/finish() reads. (Bug found
  // in a real browser 2026-11-30: snapshot did not exist, so every
  // Prog.start() threw "this.tracker.snapshot is not a function" and all
  // long operations died at 0% with no result text.)
  const snap = tr.snapshot();
  check('progress: snapshot pct/stepIndex/stepLabel match tracker', snap.pct === tr.percent && snap.stepIndex === 1 && snap.stepLabel === 'step2', `pct=${snap.pct} step=${snap.stepIndex} label=${snap.stepLabel}`);
  check('progress: snapshot elapsedText + etaText are bare durations', snap.elapsedText === '1.0 s' && snap.etaText === '1.7 s', `elapsed=${snap.elapsedText} eta=${snap.etaText}`);
  check('progress: snapshot etaText has no "còn ~" prefix (bar adds it)', !snap.etaText.includes('còn'), `etaText=${snap.etaText}`);
  const tr0 = createProgressTracker(4, () => 0);
  tr0.start('x');
  const snap0 = tr0.snapshot();
  check('progress: snapshot before progress -> pct 0, etaText empty', snap0.pct === 0 && snap0.etaText === '' && snap0.elapsedText === '0.0 s');
}

// ---------- 12. real GLB files ----------
{
  const q = generateQuadrupedRig(0.6, 1.0, 0.3);
  check('real: quadruped rig is 26 joints', q.jointCount === 26 && q.joints.length === 26);
}
if (existsSync(join(MODELS, 'nhanvat2_1.glb'))) {
  const a = analyzeGLB(join(MODELS, 'nhanvat2_1.glb'));
  measured.nv2_1 = { tris: a.tris, height: a.height };
  check('real: nv2_1 50000 tris within Meshy limit', checkTriLimit(a.tris).ok === true && a.tris === 50000, `tris=${a.tris}`);
  const f = detectFacing(a.positions, a.bbox);
  check('real: nv2_1 faces +z (no rotation needed)', f.axis === '+z' && f.needsFix === false, `axis=${f.axis} conf=${f.confidence.toFixed(2)}`);
  const g = checkGroundAndOrigin(a.bbox);
  check('real: nv2_1 centred + feet on ground', g.needsFix === false);
  const neck = checkNeckHeadGeometry(a.positions, a.height);
  check('real: nv2_1 neck NOT usable (real Meshy/3DLabTools error)', neck.usable === false && neck.neck.max === 0, `neckMax=${neck.neck.max}`);
  const cls = classifyCreature(a.positions, a.bbox, a.height);
  check('real: nv2_1 classified humanoid', cls.type === 'humanoid', cls.reason);
  measured.nv2_1_neck = { usable: neck.usable, neckMax: neck.neck.max };
} else {
  check('real: nv2_1 file present', false, 'missing nhanvat2_1.glb');
}
if (existsSync(join(MODELS, 'nhanvat2_NeckFix.glb'))) {
  const a = analyzeGLB(join(MODELS, 'nhanvat2_NeckFix.glb'));
  measured.neckfix = { tris: a.tris };
  check('real: NeckFix 52016 tris within limit', checkTriLimit(a.tris).ok === true, `tris=${a.tris}`);
  const neck = checkNeckHeadGeometry(a.positions, a.height);
  check('real: NeckFix neck usable (306 verts)', neck.usable === true && neck.neck.max >= 50, `neckMax=${neck.neck.max}`);
  const rig = generateRig('standard64', a.height);
  check('real: NeckFix standard64 = 64 joints', rig.jointCount === 64);
  const dq = detectQuadruped(a.bbox, a.positions);
  check('real: NeckFix NOT quadruped', dq.isQuadruped === false, dq.reason);
} else {
  check('real: NeckFix file present', false, 'missing nhanvat2_NeckFix.glb');
}
if (existsSync(join(MODELS, 'soidown_NeckFix_v3_Rigged.glb'))) {
  const a = analyzeGLB(join(MODELS, 'soidown_NeckFix_v3_Rigged.glb'));
  measured.soidown = { tris: a.tris, height: a.height };
  const dq = detectQuadruped(a.bbox, a.positions);
  check('real: soidown detected quadruped', dq.isQuadruped === true, dq.reason);
  const limbs = countLimbs(a.positions, a.bbox, a.height);
  check('real: soidown 4 ground limb clusters', limbs.limbCount === 4, `got ${limbs.limbCount}`);
  const cls = classifyCreature(a.positions, a.bbox, a.height);
  check('real: soidown classified quadruped', cls.type === 'quadruped', cls.reason);
  const f = detectFacing(a.positions, a.bbox);
  check('real: soidown faces -z (needs 180 deg fix)', f.axis === '-z' && f.needsFix === true && f.rotateYDeg === 180, `axis=${f.axis}`);
  const sr = generateSmartRig(a.positions, a.bbox, a.height);
  check('real: smart rig runs on soidown too (beta)', sr.stability === 'beta' && sr.jointCount > 20, `joints=${sr.jointCount}`);
  measured.soidown_facing = { axis: f.axis, rotateYDeg: f.rotateYDeg };
} else {
  check('real: soidown file present', false, 'missing soidown_NeckFix_v3_Rigged.glb');
}

// ================= 13. CLOUD: credit =================
import {
  CREDIT_PRICES, FREE_PLAN, calculateCredits,
  RIGGING_CHECK_CONDITIONS, runRiggingCheck, measureRiggingCheckFacts,
  checkLimbsSeparated, checkOnPlatform,
  SKELETON_TEMPLATES, MIXAMO_CORE_BONES, applySkeletonTemplate,
  inheritTemplateForAnimation, includeFingers,
  T2M_MODES, T2M_LIMITS, validateTextToMotion, normalizeRigType,
  ANIMATION_API_LIMITS, validateAnimationApi, validatePostProcess,
  TASK_TIMEOUT_MS, TASK_MAX_ATTEMPTS, createTaskQueue,
} from '../js/meshy-cloud.js';

// ---------- synthetic bipeds for Rigging Check ----------
function syntheticBiped({ fused = false, pedestal = false } = {}) {
  const pts = [];
  const rnd = (() => { let s = 7; return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648; })();
  // Torso x[-0.09,0.09] y[0.35,0.95] z[-0.07,0.07]
  for (let i = 0; i < 1500; i++) pts.push([(rnd() * 2 - 1) * 0.09, 0.35 + rnd() * 0.6, (rnd() * 2 - 1) * 0.07]);
  // Head blob y[0.9,1.0]
  for (let i = 0; i < 200; i++) pts.push([(rnd() * 2 - 1) * 0.06, 0.9 + rnd() * 0.1, (rnd() * 2 - 1) * 0.06]);
  // Arms: separated (x=±0.17, r=0.025, gap 0.045 to torso) or fused (x=±0.10)
  const armX = fused ? 0.10 : 0.17;
  for (const sx of [-1, 1]) for (let i = 0; i < 200; i++) {
    pts.push([sx * armX + (rnd() * 2 - 1) * 0.025, 0.55 + rnd() * 0.3, (rnd() * 2 - 1) * 0.025]);
  }
  // Legs: separated (x=±0.08, r=0.03) or fused (one wide column)
  if (fused) {
    for (let i = 0; i < 300; i++) pts.push([(rnd() * 2 - 1) * 0.08, rnd() * 0.35, (rnd() * 2 - 1) * 0.03]);
  } else {
    for (const sx of [-1, 1]) for (let i = 0; i < 150; i++) {
      pts.push([sx * 0.08 + (rnd() * 2 - 1) * 0.03, rnd() * 0.35, (rnd() * 2 - 1) * 0.03]);
    }
  }
  // Toe box forward (+z) at ground level: z[0.07,0.14], x[-0.06,0.06], y[0,0.05]
  for (let i = 0; i < 120; i++) pts.push([(rnd() * 2 - 1) * 0.06, rnd() * 0.05, 0.07 + rnd() * 0.07]);
  // Pedestal: wide flat box x[-0.3,0.3] z[-0.3,0.3] y[0,0.04]
  if (pedestal) for (let i = 0; i < 400; i++) pts.push([(rnd() * 2 - 1) * 0.3, rnd() * 0.04, (rnd() * 2 - 1) * 0.3]);
  const bbox = { min: [-0.3, 0, -0.3], max: [0.3, 1.0, 0.3] };
  // Tight bbox for the non-pedestal case is measured from the points instead:
  if (!pedestal) {
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (const p of pts) for (let k = 0; k < 3; k++) { if (p[k] < mn[k]) mn[k] = p[k]; if (p[k] > mx[k]) mx[k] = p[k]; }
    bbox.min = mn; bbox.max = mx;
  }
  bbox.size = [bbox.max[0] - bbox.min[0], bbox.max[1] - bbox.min[1], bbox.max[2] - bbox.min[2]];
  return { pts, bbox, height: 1.0 };
}
const goodBiped = syntheticBiped();

{
  check('cloud: 7 Rigging Check conditions defined', RIGGING_CHECK_CONDITIONS.length === 7);
  const c1 = calculateCredits({ rigging: 'api', riggingCheck: true, t2m: { mode: 'prime', count: 1 }, animationActions: 3 });
  check('cloud: credit total api 5 + check 1 + prime 10 + 3 actions = 19', c1.total === 19 && c1.freeRemaining === 81 && c1.overFree === false, `total=${c1.total}`);
  check('cloud: credit prices match analysis', CREDIT_PRICES.riggingApi === 5 && CREDIT_PRICES.riggingCheck === 1 && CREDIT_PRICES.text2motionSwift === 3 && CREDIT_PRICES.text2motionPrime === 10 && CREDIT_PRICES.riggingWeb === 0);
  const c2 = calculateCredits({ rigging: 'web' });
  check('cloud: rigging web costs 0 credits', c2.total === 0 && c2.webTotal === 0);
  const c3 = calculateCredits({ animationActions: 101 });
  check('cloud: 101 actions exceed free 100 credits', c3.overFree === true && c3.freeRemaining < 0, `total=${c3.total}`);
  const c3b = calculateCredits({ animationActions: 100 });
  check('cloud: exactly 100 credits = free limit, remaining 0, not over', c3b.total === 100 && c3b.freeRemaining === 0 && c3b.overFree === false);
  check('cloud: free plan 100 credits/month, CC BY 4.0', FREE_PLAN.creditsPerMonth === 100 && FREE_PLAN.license === 'CC BY 4.0' && FREE_PLAN.attributionRequired === true);
  const c4 = calculateCredits({ t2m: { mode: 'swift', count: 2 } });
  check('cloud: swift x2 = 6 credits', c4.total === 6);
}

// ---------- 14. CLOUD: Rigging Check ----------
{
  const limbs = checkLimbsSeparated(goodBiped.pts, goodBiped.bbox, 1.0, 'humanoid');
  check('cloud: good biped limbs separated (elbow 3, knee 2)', limbs.separated === true && limbs.elbowClusters === 3 && limbs.kneeClusters === 2, limbs.detail);
  const fused = syntheticBiped({ fused: true });
  const limbsF = checkLimbsSeparated(fused.pts, fused.bbox, 1.0, 'humanoid');
  check('cloud: fused limbs -> NOT separated', limbsF.separated === false && limbsF.elbowClusters === 1, limbsF.detail);
  const plat = checkOnPlatform(goodBiped.pts, goodBiped.bbox, 1.0);
  check('cloud: good biped NOT on platform (toe is not a pedestal)', plat.onPlatform === false, plat.detail);
  const withPed = syntheticBiped({ pedestal: true });
  const plat2 = checkOnPlatform(withPed.pts, withPed.bbox, 1.0);
  check('cloud: pedestal detected (both axes > 1.3x)', plat2.onPlatform === true && plat2.ratioX > 1.3 && plat2.ratioZ > 1.3, plat2.detail);
  const facts = measureRiggingCheckFacts(goodBiped.pts, goodBiped.bbox, 1.0, 50000, 1);
  const rc = runRiggingCheck(facts);
  check('cloud: good biped riggable, animation_type humanoid', rc.riggable === true && rc.animationType === 'humanoid' && rc.failedCount === 0 && rc.credits === 1, `type=${facts.type} failed=${rc.failedCount}`);
  const rcFused = runRiggingCheck(measureRiggingCheckFacts(fused.pts, fused.bbox, 1.0, 50000, 1));
  check('cloud: fused biped NOT riggable, code limbs_not_separated', rcFused.riggable === false && rcFused.errorCode === 'limbs_not_separated', `code=${rcFused.errorCode}`);
  const rcPed = runRiggingCheck(measureRiggingCheckFacts(withPed.pts, withPed.bbox, 1.0, 50000, 1));
  check('cloud: pedestal biped NOT riggable, code on_platform', rcPed.riggable === false && rcPed.errorCode === 'on_platform', `code=${rcPed.errorCode}`);
  // Each remaining condition, one by one (facts object built directly):
  const base = { characterCount: 1, type: 'humanoid', upright: true, limbsSeparated: true, limbsDetail: 'ok', onPlatform: false, platformDetail: 'ok', facing: { axis: '+z', detail: 'ok' }, tris: 50000, triOk: true, triDetail: 'ok' };
  check('cloud: 2 characters -> multiple_characters', runRiggingCheck({ ...base, characterCount: 2 }).errorCode === 'multiple_characters');
  check('cloud: multi-limb type -> unsupported_type', runRiggingCheck({ ...base, type: 'multi-limb' }).errorCode === 'unsupported_type');
  check('cloud: not upright -> not_upright', runRiggingCheck({ ...base, upright: false }).errorCode === 'not_upright');
  check('cloud: facing -z -> facing_wrong', runRiggingCheck({ ...base, facing: { axis: '-z', detail: 'x' } }).errorCode === 'facing_wrong');
  check('cloud: 400k tris -> too_many_faces', runRiggingCheck({ ...base, tris: 400000, triOk: false, triDetail: 'over' }).errorCode === 'too_many_faces');
  check('cloud: Rigging Check returns 7 per-condition results', runRiggingCheck(base).checks.length === 7);
}

// ---------- 15. CLOUD: skeleton templates + fingers ----------
{
  const rig64 = generateRig('standard64', 1.0);
  check('cloud: meshyrig is the default template', SKELETON_TEMPLATES.meshyrig.default === true && SKELETON_TEMPLATES.meshyrig.boneCount === 24);
  check('cloud: 9 templates (meshyrig/mixamo/ue5_mannequin/max_biped/unity_humanoid/maya_human_ik/blender_rigify_basic_human/cc5_hd_neutral_base/daz_genesis9)', Object.keys(SKELETON_TEMPLATES).length === 9, Object.keys(SKELETON_TEMPLATES).join(','));
  check('cloud: Mixamo core is 22 bones', MIXAMO_CORE_BONES.length === 22);
  const tMix = applySkeletonTemplate(rig64.joints, 'mixamo');
  check('cloud: mixamo template renames Pelvis->Hips, UpperArm_L->LeftArm', tMix.joints.some((j) => j.name === 'Hips') && tMix.joints.some((j) => j.name === 'LeftArm') && tMix.joints.some((j) => j.name === 'LeftToeBase'));
  check('cloud: mixamo template keeps UpperChest (not in template)', tMix.joints.some((j) => j.name === 'UpperChest') && tMix.unmapped.some((u) => u.name === 'UpperChest'));
  check('cloud: mixamo template parent chain still valid', (() => { const names = new Set(tMix.joints.map((j) => j.name)); return tMix.joints.every((j) => !j.parent || names.has(j.parent)); })());
  const tMesh = applySkeletonTemplate(rig64.joints, 'meshyrig');
  check('cloud: meshyrig template maps the same 22 core bones', tMesh.mappedCount === tMix.mappedCount && tMesh.inherited.skeleton === 'meshyrig');
  const tUe = applySkeletonTemplate(rig64.joints, 'ue5_mannequin');
  check('cloud: ue5 template renames Pelvis->pelvis, UpperArm_L->upperarm_l', tUe.joints.some((j) => j.name === 'pelvis') && tUe.joints.some((j) => j.name === 'upperarm_l') && tUe.joints.some((j) => j.name === 'ball_l'));
  const inh = inheritTemplateForAnimation('mixamo');
  check('cloud: animation inherits chosen template (mixamo, 22 bones)', inh.skeleton === 'mixamo' && inh.boneNames.length === 22 && inh.boneNames.includes('LeftArm'));
  const minimal = [
    { name: 'Root', parent: null, position: [0, 0.9, 0] },
    { name: 'Hand_L', parent: 'Root', position: [-0.2, 0.6, 0] },
    { name: 'Hand_R', parent: 'Root', position: [0.2, 0.6, 0] },
  ];
  const fing = includeFingers(minimal, 'biped');
  check('cloud: includeFingers adds 20 bones (5 fingers x 2 x 2 hands)', fing.ok === true && fing.added === 20 && fing.joints.some((j) => j.name === 'Thumb01_L') && fing.joints.some((j) => j.name === 'Pinky02_R'), fing.note);
  check('cloud: includeFingers note says fine motion still needs keyframes', fing.note.includes('keyframe'));
  const fingQ = includeFingers(minimal, 'quadruped');
  check('cloud: includeFingers refuses quadruped', fingQ.ok === false && fingQ.code === 'fingers_biped_only');
  const fingAgain = includeFingers(rig64.joints, 'biped');
  check('cloud: includeFingers no-op when fingers already exist', fingAgain.ok === true && fingAgain.added === 0);
}

// ---------- 16. CLOUD: Text-to-Motion validation ----------
{
  check('cloud: T2M limits 400 chars, 2-10s step 0.5, retention 3 days', T2M_LIMITS.maxPromptChars === 400 && T2M_LIMITS.minDurationSec === 2 && T2M_LIMITS.maxDurationSec === 10 && T2M_LIMITS.durationStepSec === 0.5 && T2M_LIMITS.retentionDays === 3);
  check('cloud: T2M swift 3 credits -> BVH, prime 10 -> FBX', T2M_MODES.swift.credits === 3 && T2M_MODES.swift.returns === 'BVH' && T2M_MODES.prime.credits === 10 && T2M_MODES.prime.returns === 'FBX');
  const v1 = validateTextToMotion({ prompt: 'x'.repeat(401), durationSec: 5, mode: 'swift', rigType: 'biped' });
  check('cloud: T2M 401 chars -> prompt_too_long (400)', v1.ok === false && v1.errors.some((e) => e.code === 'prompt_too_long' && e.status === 400));
  const v2 = validateTextToMotion({ prompt: 'x'.repeat(400), durationSec: 5, mode: 'swift', rigType: 'biped' });
  check('cloud: T2M exactly 400 chars -> ok', v2.ok === true);
  const v3 = validateTextToMotion({ prompt: '', durationSec: 5, mode: 'swift', rigType: 'biped' });
  check('cloud: T2M empty prompt -> prompt_empty', v3.ok === false && v3.errors.some((e) => e.code === 'prompt_empty'));
  for (const bad of [1.5, 10.5, 2.25, 0, NaN]) {
    const v = validateTextToMotion({ prompt: 'nhảy lên', durationSec: bad, mode: 'swift', rigType: 'biped' });
    check(`cloud: T2M duration ${bad} -> invalid_duration (400)`, v.ok === false && v.errors.some((e) => e.code === 'invalid_duration'));
  }
  for (const good of [2, 2.5, 5, 10]) {
    const v = validateTextToMotion({ prompt: 'nhảy lên', durationSec: good, mode: 'prime', rigType: 'biped' });
    check(`cloud: T2M duration ${good}s prime -> ok, 10 credits, FBX`, v.ok === true && v.credits === 10 && v.returns === 'FBX');
  }
  const vq = validateTextToMotion({ prompt: 'nhảy lên', durationSec: 5, mode: 'swift', rigType: 'quadruped' });
  check('cloud: T2M quadruped -> unsupported_rig_type (400)', vq.ok === false && vq.errors.some((e) => e.code === 'unsupported_rig_type'));
  const vw = validateTextToMotion({ prompt: 'nhảy lên', durationSec: 5, mode: 'swift', rigType: 'biped' });
  check('cloud: T2M ok warns apply before 3-day expiry', vw.ok === true && vw.warning.includes('3 ngày') && vw.retentionDays === 3);
}

// ---------- 17. CLOUD: Animation API + post-process ----------
{
  const biped = (id) => ({ id, name: id, rigType: 'biped' });
  const quad = (id, species) => ({ id, name: id, rigType: 'quadruped', species });
  check('cloud: Animation API max 10 actions', ANIMATION_API_LIMITS.maxActions === 10);
  const e0 = validateAnimationApi({ actions: [], rigType: 'biped' });
  check('cloud: 0 actions -> no_actions (400)', e0.ok === false && e0.errors.some((e) => e.code === 'no_actions'));
  const e11 = validateAnimationApi({ actions: Array.from({ length: 11 }, (_, i) => biped('a' + i)), rigType: 'biped' });
  check('cloud: 11 actions -> too_many_actions (400)', e11.ok === false && e11.errors.some((e) => e.code === 'too_many_actions'));
  const eDup = validateAnimationApi({ actions: [biped('walk'), biped('walk')], rigType: 'biped' });
  check('cloud: duplicate action -> duplicate_action (400)', eDup.ok === false && eDup.errors.some((e) => e.code === 'duplicate_action'));
  const eMis = validateAnimationApi({ actions: [biped('walk')], rigType: 'quadruped' });
  check('cloud: biped anim on quadruped rig -> rig_type_mismatch', eMis.ok === false && eMis.errors.some((e) => e.code === 'rig_type_mismatch'));
  const eMis2 = validateAnimationApi({ actions: [quad('gallop', 'horse')], rigType: 'biped' });
  check('cloud: quadruped anim on biped rig -> rig_type_mismatch', eMis2.ok === false && eMis2.errors.some((e) => e.code === 'rig_type_mismatch'));
  const eQ = validateAnimationApi({ actions: [quad('gallop', 'horse'), quad('trot', 'wolf')], rigType: 'quadruped', rigSpecies: 'dog' });
  check('cloud: quadruped anim works on ANY quadruped rig (species ignored)', eQ.ok === true && eQ.credits === 2, eQ.rigSpeciesNote || '');
  const eOk = validateAnimationApi({ actions: [biped('walk'), biped('run'), biped('idle')], rigType: 'biped' });
  check('cloud: 3 biped actions on biped rig -> ok, 3 credits', eOk.ok === true && eOk.credits === 3);
  // Rig-type vocabulary: the page stores 'humanoid' for a biped rig, but
  // the API validators speak 'biped'. A humanoid rig IS a biped rig —
  // normalizing must accept biped actions + T2M on it. (Bug found in a
  // real browser 2026-11-30: every biped preset was refused with
  // rig_type_mismatch on a humanoid rig, so the Auto Pipeline rigged
  // fine at 85/100 but added 0 clips and export failed validation.)
  const eHum = validateAnimationApi({ actions: [biped('walk'), biped('run')], rigType: 'humanoid' });
  check('cloud: biped actions on HUMANIOD rig -> ok (humanoid is biped)', eHum.ok === true && eHum.credits === 2, JSON.stringify(eHum.errors));
  const eHumQ = validateAnimationApi({ actions: [quad('trot', 'wolf')], rigType: 'humanoid' });
  check('cloud: quadruped anim on HUMANIOD rig -> still mismatch', eHumQ.ok === false && eHumQ.errors.some((e) => e.code === 'rig_type_mismatch'));
  const vHum = validateTextToMotion({ prompt: 'nhảy lên', durationSec: 5, mode: 'swift', rigType: 'humanoid' });
  check('cloud: Text-to-Motion on HUMANIOD rig -> ok', vHum.ok === true, JSON.stringify(vHum.errors));
  check('cloud: normalizeRigType humanoid->biped, others unchanged', normalizeRigType('humanoid') === 'biped' && normalizeRigType('quadruped') === 'quadruped' && normalizeRigType('smartrig') === 'smartrig' && normalizeRigType('biped') === 'biped');
  const p1 = validatePostProcess({ ops: [{ type: 'fbx2usdz' }], hasFbx: false });
  check('cloud: fbx2usdz without FBX -> missing_fbx + refund note', p1.ok === false && p1.errors.some((e) => e.code === 'missing_fbx' && e.refund));
  const p2 = validatePostProcess({ ops: [{ type: 'fbx2usdz' }, { type: 'extract_armature' }], hasFbx: true });
  check('cloud: fbx2usdz + extract_armature with FBX -> ok', p2.ok === true);
  const p3 = validatePostProcess({ ops: [{ type: 'change_fps', fps: 48 }], hasFbx: false });
  check('cloud: change_fps 48 -> invalid_fps (400)', p3.ok === false && p3.errors.some((e) => e.code === 'invalid_fps'));
  const p4 = validatePostProcess({ ops: [{ type: 'change_fps', fps: 30 }], hasFbx: false });
  check('cloud: change_fps 30 without FBX -> ok (no FBX needed)', p4.ok === true);
}

// ---------- 18. CLOUD: task queue ----------
{
  let now = 0;
  const q = createTaskQueue({ maxConcurrent: 2, timeoutMs: TASK_TIMEOUT_MS, nowFn: () => now });
  check('cloud: task timeout is 300s, max attempts 3', TASK_TIMEOUT_MS === 300000 && TASK_MAX_ATTEMPTS === 3);
  const rig = q.submit({ kind: 'rig', label: 'Rig nhân vật' });
  check('cloud: task id is readable (task_rig_001)', rig.id === 'task_rig_001' && rig.state === 'queued');
  const motion = q.chain(rig, { kind: 'motion', label: 'Text-to-Motion' });
  check('cloud: motion task chained to rig task_id', motion.parentId === rig.id && motion.id === 'task_motion_002');
  const anim = q.chain(motion, { kind: 'animation', label: 'Animation API' });
  check('cloud: animation task chained to motion task_id', anim.parentId === motion.id);
  const s1 = q.start(rig.id);
  check('cloud: rig task starts (processing, attempt 1)', s1.ok === true && s1.task.state === 'processing' && s1.task.attempts === 1);
  const s2 = q.start(motion.id);
  check('cloud: motion task starts (concurrency 2)', s2.ok === true);
  const s3 = q.start(anim.id);
  check('cloud: 3rd task blocked by concurrency limit (2)', s3.ok === false && s3.reason === 'concurrency_limit');
  const done = q.succeed(rig.id, 'Rig xong: 64 xương');
  check('cloud: rig task succeeded with detail', done.ok === true && done.task.state === 'succeeded' && done.task.detail.includes('64 xương'));
  const s3b = q.start(anim.id);
  check('cloud: animation task starts after a slot frees', s3b.ok === true);
  const f1 = q.fail(anim.id, 'api_error', 'Animation API lỗi');
  check('cloud: animation task failed', f1.ok === true && f1.task.state === 'failed' && f1.task.error === 'api_error');
  const r1 = q.retry(anim.id);
  check('cloud: failed task retries to queued', r1.ok === true && r1.task.state === 'queued');
  const rBad = q.retry(rig.id);
  check('cloud: succeeded task cannot retry', rBad.ok === false && rBad.reason === 'only_failed_can_retry');
  check('cloud: poll returns current state', q.poll(motion.id).state === 'processing');
  check('cloud: poll unknown id returns null', q.poll('task_nope_999') === null);
  // Timeout: motion started at t=0, advance clock past 300s.
  now = TASK_TIMEOUT_MS + 1;
  const timedOut = q.checkTimeouts();
  check('cloud: processing task over 300s -> failed timeout', timedOut.length === 1 && timedOut[0].id === motion.id && timedOut[0].error === 'timeout');
  check('cloud: task log records every transition', q.taskLog().length >= 8 && q.taskLog().every((e) => e.taskId && e.state));
  // Max attempts: fail/retry 3 times.
  let now2 = 0;
  const q2 = createTaskQueue({ maxConcurrent: 1, timeoutMs: 60000, nowFn: () => now2 });
  const t = q2.submit({ kind: 'rig', label: 'Rig' });
  for (let i = 0; i < 3; i++) { q2.start(t.id); q2.fail(t.id, 'err'); if (i < 2) q2.retry(t.id); }
  const rMax = q2.retry(t.id);
  check('cloud: retry blocked after 3 attempts', rMax.ok === false && rMax.reason === 'max_attempts_reached');
  check('cloud: queue list shows all tasks', q2.list().length === 1 && q2.list()[0].attempts === 3);
}

// ---------- 19. CLOUD: Rigging Check on real files ----------
if (existsSync(join(MODELS, 'nhanvat2_NeckFix.glb'))) {
  const a = analyzeGLB(join(MODELS, 'nhanvat2_NeckFix.glb'));
  const rc = runRiggingCheck(measureRiggingCheckFacts(a.positions, a.bbox, a.height, a.tris, 1));
  // NeckFix: robe hides the legs -> knee slice is 1 cluster -> limbs_not_separated.
  // That is the HONEST Meshy-style result for a robed chibi, not a bug.
  check('cloud: NeckFix Rigging Check reports limbs_not_separated (robe hides legs)', rc.riggable === false && rc.errorCode === 'limbs_not_separated', `failed=${rc.failedCount} checks: ${rc.checks.filter((c) => c.status === 'fail').map((c) => c.id).join(',')}`);
  measured.neckfix_rigging_check = { riggable: rc.riggable, errorCode: rc.errorCode, failed: rc.checks.filter((c) => c.status === 'fail').map((c) => c.id) };
}
if (existsSync(join(MODELS, 'soidown_NeckFix_v3_Rigged.glb'))) {
  const a = analyzeGLB(join(MODELS, 'soidown_NeckFix_v3_Rigged.glb'));
  const rc = runRiggingCheck(measureRiggingCheckFacts(a.positions, a.bbox, a.height, a.tris, 1));
  check('cloud: soidown Rigging Check fails on facing (-z), not on type', rc.riggable === false && rc.checks.find((c) => c.id === 'type').status === 'pass' && rc.checks.find((c) => c.id === 'facing').status === 'fail', `failed: ${rc.checks.filter((c) => c.status === 'fail').map((c) => c.id).join(',')}`);
  measured.soidown_rigging_check = { riggable: rc.riggable, errorCode: rc.errorCode, failed: rc.checks.filter((c) => c.status === 'fail').map((c) => c.id) };
}

// ================= 20. BỔ SUNG 2: Bảng Rig + Bảng Animation =================
import {
  RIG_REQUEST_DEFAULTS, T2M_DEFAULT_MODE, convertHeightMeters,
  validateRigRequest, validateAnimationRequest,
  PRESET_CATEGORIES, classifyPresetCategory, buildPresetLibrary,
  validateQuadrupedPreset, CREDIT_STRATEGIES, estimateT2MSavings,
} from '../js/meshy-cloud.js';

// ---------- 20a. 9 template + đơn vị cm/m ----------
{
  check('rig-table: meshyrig unit cm, template khác unit m', SKELETON_TEMPLATES.meshyrig.unit === 'cm' && SKELETON_TEMPLATES.mixamo.unit === 'm' && SKELETON_TEMPLATES.ue5_mannequin.unit === 'm' && SKELETON_TEMPLATES.daz_genesis9.unit === 'm');
  const cm = convertHeightMeters(1.7, 'meshyrig');
  check('rig-table: height 1.7m trên meshyrig = 170 cm', cm.value === 170 && cm.unit === 'cm');
  const m = convertHeightMeters(1.7, 'mixamo');
  check('rig-table: height 1.7m trên mixamo = 1.7 m', m.value === 1.7 && m.unit === 'm');
  const rig64 = generateRig('standard64', 1.0);
  const names = new Set(rig64.joints.map((j) => j.name));
  const checkChain = (joints) => {
    const ns = new Set(joints.map((j) => j.name));
    return joints.every((j) => !j.parent || ns.has(j.parent));
  };
  const tMax = applySkeletonTemplate(rig64.joints, 'max_biped');
  check('rig-table: max_biped renames Pelvis->Bip001 Pelvis', tMax.joints.some((j) => j.name === 'Bip001 Pelvis') && tMax.joints.some((j) => j.name === 'Bip001 L UpperArm') && checkChain(tMax.joints));
  const tUni = applySkeletonTemplate(rig64.joints, 'unity_humanoid');
  check('rig-table: unity_humanoid renames Pelvis->Hips, UpperArm_L->LeftUpperArm', tUni.joints.some((j) => j.name === 'Hips') && tUni.joints.some((j) => j.name === 'LeftUpperArm') && checkChain(tUni.joints));
  const tMaya = applySkeletonTemplate(rig64.joints, 'maya_human_ik');
  check('rig-table: maya_human_ik renames như Mixamo (Hips/LeftArm)', tMaya.joints.some((j) => j.name === 'Hips') && tMaya.joints.some((j) => j.name === 'LeftArm'));
  const tRig = applySkeletonTemplate(rig64.joints, 'blender_rigify_basic_human');
  check('rig-table: rigify renames Pelvis->hips, UpperArm_L->upper_arm.L', tRig.joints.some((j) => j.name === 'hips') && tRig.joints.some((j) => j.name === 'upper_arm.L') && checkChain(tRig.joints));
  const tCc = applySkeletonTemplate(rig64.joints, 'cc5_hd_neutral_base');
  check('rig-table: cc5 renames Pelvis->CC_Base_Hips', tCc.joints.some((j) => j.name === 'CC_Base_Hips') && tCc.joints.some((j) => j.name === 'CC_Base_L_Hand'));
  const tDaz = applySkeletonTemplate(rig64.joints, 'daz_genesis9');
  check('rig-table: daz renames Pelvis->hip, UpperArm_L->lUpperArm', tDaz.joints.some((j) => j.name === 'hip') && tDaz.joints.some((j) => j.name === 'lUpperArm') && checkChain(tDaz.joints));
  for (const tid of Object.keys(SKELETON_TEMPLATES)) {
    const t = applySkeletonTemplate(rig64.joints, tid);
    check(`rig-table: template ${tid} maps >0 bones, chain valid`, t.ok === true && t.mappedCount > 0 && checkChain(t.joints));
  }
  check('rig-table: Text-to-Motion mặc định Prime', T2M_DEFAULT_MODE === 'prime');
  check('rig-table: RIG defaults height biped 1.7m, max 380k tris, URL 400MB / data URI 100MB', RIG_REQUEST_DEFAULTS.heightMetersBiped === 1.7 && RIG_REQUEST_DEFAULTS.maxTris === 380000 && RIG_REQUEST_DEFAULTS.maxFileUrlMB === 400 && RIG_REQUEST_DEFAULTS.maxFileDataUriMB === 100);
}

// ---------- 20b. validateRigRequest ----------
{
  const base = { animationType: 'biped', skeletonTemplate: 'meshyrig', includeFingers: false, handType: 'normal', heightMeters: 1.7, tris: 50000, fileFormat: 'glb', fileSizeBytes: 50 * 1024 * 1024, faces: 50000, hasDraco: false, hasTexture: true, assetType: 'normal', characterCount: 1, facing: '+z' };
  const ok = validateRigRequest(base);
  check('rig-table: rig request hợp lệ -> ok, 5 credits, height 170cm', ok.ok === true && ok.credits === 5 && ok.normalized.heightValue === 170 && ok.normalized.heightUnit === 'cm', JSON.stringify(ok.normalized));
  const neg = validateRigRequest({ ...base, heightMeters: -1 });
  check('rig-table: height_meters âm -> 400 invalid_height_meters', neg.ok === false && neg.errors.some((e) => e.code === 'invalid_height_meters' && e.status === 400));
  const zero = validateRigRequest({ ...base, heightMeters: 0 });
  check('rig-table: height_meters 0 -> 400', zero.ok === false && zero.errors.some((e) => e.code === 'invalid_height_meters'));
  const def = validateRigRequest({ ...base, heightMeters: undefined });
  check('rig-table: không ghi height_meters biped -> mặc định 1.7', def.ok === true && def.normalized.heightMeters === 1.7);
  const q = validateRigRequest({ ...base, animationType: 'quadruped', heightMeters: 1.7, skeletonTemplate: 'meshyrig' });
  check('rig-table: quadruped hợp lệ, height_meters bị bỏ qua (giữ kích thước gốc)', q.ok === true && q.normalized.heightNote.includes('giữ nguyên kích thước gốc'));
  const qT = validateRigRequest({ ...base, animationType: 'quadruped', skeletonTemplate: 'mixamo' });
  check('rig-table: quadruped + template mixamo -> 400', qT.ok === false && qT.errors.some((e) => e.code === 'template_not_allowed_quadruped' && e.status === 400));
  const qF = validateRigRequest({ ...base, animationType: 'quadruped', includeFingers: true });
  check('rig-table: quadruped + include_fingers -> 400', qF.ok === false && qF.errors.some((e) => e.code === 'fingers_not_allowed_quadruped' && e.status === 400));
  const fbx = validateRigRequest({ ...base, fileFormat: 'fbx' });
  check('rig-table: file FBX cho API -> 400 invalid_file_format (GLB bắt buộc)', fbx.ok === false && fbx.errors.some((e) => e.code === 'invalid_file_format'));
  const big = validateRigRequest({ ...base, fileSizeBytes: 500 * 1024 * 1024 });
  check('rig-table: file URL 500MB -> 400 file_too_large', big.ok === false && big.errors.some((e) => e.code === 'file_too_large'));
  const bigUri = validateRigRequest({ ...base, fileSizeBytes: 150 * 1024 * 1024, isDataUri: true });
  check('rig-table: file data URI 150MB -> 400 file_too_large (giới hạn 100MB)', bigUri.ok === false && bigUri.errors.some((e) => e.code === 'file_too_large'));
  const manyFaces = validateRigRequest({ ...base, fileSizeBytes: 150 * 1024 * 1024, faces: 11000000 });
  check('rig-table: file >100MB + 11M face -> 400 too_many_faces', manyFaces.ok === false && manyFaces.errors.some((e) => e.code === 'too_many_faces'));
  const draco = validateRigRequest({ ...base, hasDraco: true });
  check('rig-table: file Draco -> 400 draco_not_supported', draco.ok === false && draco.errors.some((e) => e.code === 'draco_not_supported'));
  const tris = validateRigRequest({ ...base, tris: 400000 });
  check('rig-table: 400k tris -> 400 too_many_faces + gợi ý remesh 300k', tris.ok === false && tris.errors.some((e) => e.code === 'too_many_faces' && e.message.includes('300') && e.message.toLowerCase().includes('remesh')));
  const badType = validateRigRequest({ ...base, skeletonTemplate: 'nope' });
  check('rig-table: template không rõ -> 400 invalid_skeleton_template', badType.ok === false && badType.errors.some((e) => e.code === 'invalid_skeleton_template'));
  const facing = validateRigRequest({ ...base, facing: '-z' });
  check('rig-table: facing -z -> 400 facing_wrong', facing.ok === false && facing.errors.some((e) => e.code === 'facing_wrong'));
  const relief = validateRigRequest({ ...base, assetType: 'bas-relief' });
  check('rig-table: bas-relief -> 403 bas_relief_rejected', relief.ok === false && relief.errors.some((e) => e.code === 'bas_relief_rejected' && e.status === 403));
  const multi = validateRigRequest({ ...base, assetType: 'multi-character' });
  check('rig-table: nhiều nhân vật trong 1 mesh -> 403 multiple_characters', multi.ok === false && multi.errors.some((e) => e.code === 'multiple_characters' && e.status === 403));
  const untex = validateRigRequest({ ...base, assetType: 'untextured' });
  check('rig-table: mesh không texture -> 403 untextured_mesh', untex.ok === false && untex.errors.some((e) => e.code === 'untextured_mesh' && e.status === 403));
  const unclear = validateRigRequest({ ...base, assetType: 'unclear-limbs' });
  check('rig-table: chi không rõ -> 422 limbs_not_separated, không tính credit', unclear.ok === false && unclear.errors.some((e) => e.code === 'limbs_not_separated' && e.status === 422 && e.creditCharged === false));
  const block = validateRigRequest({ ...base, includeFingers: true, handType: 'block' });
  check('rig-table: include_fingers + tay block -> 422 fingers_not_available, không tính credit', block.ok === false && block.errors.some((e) => e.code === 'fingers_not_available' && e.status === 422 && e.creditCharged === false));
  const badAnim = validateRigRequest({ ...base, animationType: 'fish' });
  check('rig-table: animation_type lạ -> 400 invalid_animation_type', badAnim.ok === false && badAnim.errors.some((e) => e.code === 'invalid_animation_type'));
  const mitt = includeFingers([
    { name: 'Root', parent: null, position: [0, 0.9, 0] },
    { name: 'Hand_L', parent: 'Root', position: [-0.2, 0.6, 0] },
    { name: 'Hand_R', parent: 'Root', position: [0.2, 0.6, 0] },
  ], 'biped', 'mitten');
  check('rig-table: tay mitten -> ít finger bone hơn (8 thay vì 20)', mitt.ok === true && mitt.added === 8 && mitt.joints.some((j) => j.name === 'Mitten01_L'));
  const blk = includeFingers([
    { name: 'Root', parent: null, position: [0, 0.9, 0] },
    { name: 'Hand_L', parent: 'Root', position: [-0.2, 0.6, 0] },
  ], 'biped', 'block');
  check('rig-table: tay block -> 422 fingers_not_available', blk.ok === false && blk.code === 'fingers_not_available' && blk.status === 422 && blk.creditCharged === false);
}

// ---------- 20c. validateAnimationRequest ----------
{
  const biped = (id) => ({ id, name: id, rigType: 'biped' });
  const noRig = validateAnimationRequest({ actions: [biped('walk')], rigType: 'biped' });
  check('anim-table: thiếu rig_task_id -> 400 missing_rig_task_id', noRig.ok === false && noRig.errors.some((e) => e.code === 'missing_rig_task_id'));
  const proc = validateAnimationRequest({ rigTaskId: 'task_rig_001', rigTaskState: 'processing', actions: [biped('walk')], rigType: 'biped' });
  check('anim-table: rig task chưa SUCCEEDED -> 400 rig_task_not_succeeded', proc.ok === false && proc.errors.some((e) => e.code === 'rig_task_not_succeeded'));
  const okReq = validateAnimationRequest({ rigTaskId: 'task_rig_001', rigTaskState: 'succeeded', actions: [biped('walk'), biped('run')], rigType: 'biped' });
  check('anim-table: rig SUCCEEDED + 2 actions -> ok, 2 credits', okReq.ok === true && okReq.credits === 2 && okReq.rigTaskId === 'task_rig_001');
  const one = validateAnimationRequest({ rigTaskId: 'task_rig_001', rigTaskState: 'succeeded', actions: [biped('walk')], rigType: 'biped' });
  check('anim-table: danh sách 1 ID = action_id', one.ok === true && one.singleActionId === 'walk');
  const dup = validateAnimationRequest({ rigTaskId: 'task_rig_001', rigTaskState: 'succeeded', actions: [biped('walk'), biped('walk')], rigType: 'biped' });
  check('anim-table: trùng action -> 400 duplicate_action', dup.ok === false && dup.errors.some((e) => e.code === 'duplicate_action'));
  const over = validateAnimationRequest({ rigTaskId: 'task_rig_001', rigTaskState: 'succeeded', actions: Array.from({ length: 11 }, (_, i) => biped('a' + i)), rigType: 'biped' });
  check('anim-table: 11 actions -> 400 too_many_actions', over.ok === false && over.errors.some((e) => e.code === 'too_many_actions'));
  const mis = validateAnimationRequest({ rigTaskId: 'task_rig_001', rigTaskState: 'succeeded', actions: [biped('walk')], rigType: 'quadruped' });
  check('anim-table: biped anim trên rig quadruped -> 400 rig_type_mismatch', mis.ok === false && mis.errors.some((e) => e.code === 'rig_type_mismatch'));
  const motion = validateAnimationRequest({ rigTaskId: 'task_rig_001', rigTaskState: 'succeeded', actions: [biped('walk')], rigType: 'biped', motionTaskId: 'task_motion_002' });
  check('anim-table: motion_task_id -> copy-on-create, clip retarget_clip, hết hạn 3 ngày', motion.ok === true && motion.motion && motion.motion.copyOnCreate === true && motion.motion.outputClipName === 'retarget_clip' && motion.motion.expiresInDays === 3);
  const ppDefault = validateAnimationRequest({ rigTaskId: 'task_rig_001', rigTaskState: 'succeeded', actions: [biped('walk')], rigType: 'biped', postProcess: [{ type: 'change_fps' }], hasFbx: false });
  check('anim-table: change_fps không ghi fps -> mặc định 30, ok', ppDefault.ok === true);
  const ppFail = validateAnimationRequest({ rigTaskId: 'task_rig_001', rigTaskState: 'succeeded', actions: [biped('walk')], rigType: 'biped', postProcess: [{ type: 'fbx2usdz' }], hasFbx: false });
  check('anim-table: fbx2usdz không FBX -> task fail + hoàn credit', ppFail.ok === false && ppFail.errors.some((e) => e.code === 'missing_fbx' && e.refund));
  const cur = validateAnimationRequest({ rigTaskId: 'task_rig_001', rigTaskState: 'succeeded', actions: [biped('walk')], rigType: 'biped', downloadMode: 'current' });
  check('anim-table: download Current = chỉ clip đang phát', cur.ok === true && cur.downloadMode === 'current' && cur.downloadNote.includes('đang phát'));
  const all = validateAnimationRequest({ rigTaskId: 'task_rig_001', rigTaskState: 'succeeded', actions: [biped('walk')], rigType: 'biped', downloadMode: 'all' });
  check('anim-table: download All Added = tất cả clip trong 1 file', all.ok === true && all.downloadMode === 'all' && all.downloadNote.includes('1 file'));
}

// ---------- 20d. thư viện preset 5 category + quadruped chỉ walking ----------
{
  check('anim-table: đúng 5 category preset', JSON.stringify(PRESET_CATEGORIES) === JSON.stringify(['Walk & Run', 'Daily Actions', 'Dancing', 'Fighting', 'Body Movements']));
  check('anim-table: classify walk/run -> Walk & Run', classifyPresetCategory('walk') === 'Walk & Run' && classifyPresetCategory('run') === 'Walk & Run');
  check('anim-table: classify dance -> Dancing, attack -> Fighting, jump -> Body Movements, idle -> Daily Actions', classifyPresetCategory('dance') === 'Dancing' && classifyPresetCategory('attack') === 'Fighting' && classifyPresetCategory('jump') === 'Body Movements' && classifyPresetCategory('idle') === 'Daily Actions');
  const lib = buildPresetLibrary();
  check('anim-table: thư viện = 81 clip biped + 1 clip quadruped mẫu', lib.total === 82 && lib.bipedCount === 81, `total=${lib.total}`);
  check('anim-table: mọi preset có đủ ID/Name/Category/SubCategory/rig_type/Preview', lib.presets.every((p) => p.id && p.name && p.category && p.subCategory && p.rigType && p.preview));
  check('anim-table: mọi preset thuộc đúng 1 trong 5 category', lib.presets.every((p) => PRESET_CATEGORIES.includes(p.category)));
  const perCat = {};
  for (const p of lib.presets) perCat[p.category] = (perCat[p.category] || 0) + 1;
  check('anim-table: tổng số preset theo category = 82', Object.values(perCat).reduce((s, n) => s + n, 0) === 82, JSON.stringify(perCat));
  check('anim-table: Meshy thật có 600+ preset (ghi rõ)', lib.meshyRealCount === '600+');
  const qw = validateQuadrupedPreset({ rigType: 'quadruped', clipKind: 'walk' });
  check('anim-table: quadruped + walking -> ok', qw.ok === true);
  const qr = validateQuadrupedPreset({ rigType: 'quadruped', clipKind: 'run' });
  check('anim-table: quadruped + run -> từ chối quadruped_only_walking', qr.ok === false && qr.code === 'quadruped_only_walking' && qr.status === 400);
  const qa = validateQuadrupedPreset({ rigType: 'quadruped', clipKind: 'attack' });
  check('anim-table: quadruped + attack -> từ chối', qa.ok === false && qa.code === 'quadruped_only_walking');
  const qb = validateQuadrupedPreset({ rigType: 'biped', clipKind: 'attack' });
  check('anim-table: biped + attack -> ok (không bị giới hạn walking)', qb.ok === true);
}

// ---------- 20e. kinh tế credit ----------
{
  check('anim-table: 5 chiến lược tiết kiệm credit', CREDIT_STRATEGIES.length === 5);
  const s = estimateT2MSavings(5);
  check('anim-table: 5 task T2M Swift tiết kiệm 35 credit so với Prime', s.swiftTotal === 15 && s.primeTotal === 50 && s.saved === 35);
  const s0 = estimateT2MSavings(0);
  check('anim-table: 0 task -> tiết kiệm 0', s0.saved === 0);
}

// ================= 21. BỔ SUNG 3: mã lỗi đầy đủ + finger sâu + MeshyRig =================
import {
  ERROR_CODE_TABLE, RIGGING_CHECK_API_LAUNCHED, checkRateLimit,
  validateRiggingCheckRequest, FINGER_BONE_NAMES, FINGER_CASES,
  assessHandTopology, quadrupedBonusClips, SMART_RIG_LIMITS,
  validateSmartRigAnimation, MESHYRIG_RESEARCH, geodesicDemo,
  DIAGNOSIS_CASES, diagnoseCharacter, COMPARE_TABLE,
} from '../js/meshy-cloud.js';

// ---------- 21a. mã lỗi Rigging API 400/422/429 ----------
{
  const base = { animationType: 'biped', skeletonTemplate: 'meshyrig', includeFingers: false, handType: 'normal', heightMeters: 1.7, tris: 50000, fileFormat: 'glb', fileSizeBytes: 50 * 1024 * 1024, faces: 50000, hasDraco: false, hasTexture: true, assetType: 'normal', characterCount: 1, facing: '+z' };
  const url1 = validateRigRequest({ ...base, inputMode: 'url' });
  check('err-table: rig qua URL thiếu model_url + input_task_id -> 400 missing_model_url', url1.ok === false && url1.errors.some((e) => e.code === 'missing_model_url' && e.status === 400));
  const url2 = validateRigRequest({ ...base, inputMode: 'url', modelUrl: 'https://example.com/a.glb', urlDownloadable: false });
  check('err-table: URL không tải được -> 400 model_url_unreachable', url2.ok === false && url2.errors.some((e) => e.code === 'model_url_unreachable'));
  const url3 = validateRigRequest({ ...base, inputMode: 'url', modelUrl: 'https://example.com/a.glb', urlDownloadable: true });
  check('err-table: URL tải được + đủ tham số -> ok', url3.ok === true);
  const tex1 = validateRigRequest({ ...base, textureImageUrl: 'https://x.com/t.png', textureImageSizeMB: 25 });
  check('err-table: texture_image_url 25MB -> 400 texture_image_too_large', tex1.ok === false && tex1.errors.some((e) => e.code === 'texture_image_too_large'));
  const tex2 = validateRigRequest({ ...base, textureImageUrl: 'https://x.com/t.jpg', textureImageFormat: 'jpg' });
  check('err-table: ảnh texture JPG -> 400 texture_image_not_png', tex2.ok === false && tex2.errors.some((e) => e.code === 'texture_image_not_png'));
  const tex3 = validateRigRequest({ ...base, textureImageUrl: 'https://x.com/t.png', textureImageSizeMB: 5, textureImageFormat: 'png' });
  check('err-table: texture PNG 5MB -> ok', tex3.ok === true);
  const fTex = validateRigRequest({ ...base, includeFingers: true, textureImageUrl: 'https://x.com/t.png' });
  check('err-table: fingers + texture_image_url -> 400', fTex.ok === false && fTex.errors.some((e) => e.code === 'fingers_texture_image_url' && e.status === 400));
  const fQuad = validateRigRequest({ ...base, includeFingers: true, quadTopology: true });
  check('err-table: fingers + quad topology -> 400', fQuad.ok === false && fQuad.errors.some((e) => e.code === 'fingers_quad_topology'));
  const hdr1 = validateRigRequest({ ...base, fileSizeBytes: 150 * 1024 * 1024, headerReadable: false });
  check('err-table: file >100MB không đọc được header -> 400 header_unreadable', hdr1.ok === false && hdr1.errors.some((e) => e.code === 'header_unreadable'));
  const hdr2 = validateRigRequest({ ...base, headerTooComplex: true });
  check('err-table: header quá phức tạp -> 400 header_too_complex', hdr2.ok === false && hdr2.errors.some((e) => e.code === 'header_too_complex'));
  const noBody = validateRigRequest({ ...base, bodyFound: false });
  check('err-table: không tìm thấy humanoid body -> 422 body_not_found, không tính credit', noBody.ok === false && noBody.errors.some((e) => e.code === 'body_not_found' && e.status === 422 && e.creditCharged === false));
  const noTpl = validateRigRequest({ ...base, templateAvailable: false });
  check('err-table: template không khả dụng cho model -> 422 template_not_available, không tính credit', noTpl.ok === false && noTpl.errors.some((e) => e.code === 'template_not_available' && e.status === 422 && e.creditCharged === false));
  const rl = validateRigRequest({ ...base, rateLimited: true, retryAfterSec: 120 });
  check('err-table: vượt rate limit -> 429 rate_limited + Retry-After 120s', rl.ok === false && rl.errors.some((e) => e.code === 'rate_limited' && e.status === 429 && e.message.includes('120')));
  const rlCheck = checkRateLimit({ requests: 150, limit: 100, retryAfterSec: 60 });
  check('err-table: checkRateLimit 150/100 -> 429 + Retry-After 60', rlCheck.limited === true && rlCheck.status === 429 && rlCheck.retryAfterSec === 60);
  const rlOk = checkRateLimit({ requests: 50, limit: 100 });
  check('err-table: checkRateLimit 50/100 -> 200, không giới hạn', rlOk.limited === false && rlOk.status === 200);
  check('err-table: bảng mã lỗi có đủ Rigging API + Rigging Check API', ERROR_CODE_TABLE.riggingApi.length >= 20 && ERROR_CODE_TABLE.riggingCheckApi.length === 10);
  check('err-table: mọi mã lỗi Rigging API đều không tính credit', ERROR_CODE_TABLE.riggingApi.every((e) => e.creditCharged === false) && ERROR_CODE_TABLE.riggingCheckApi.every((e) => e.creditCharged === false));
}

// ---------- 21b. Rigging Check API (25/11/2026): 400/401/402/403/404/429 ----------
{
  check('err-table: Rigging Check API ra mắt 25/11/2026', RIGGING_CHECK_API_LAUNCHED === '2026-11-25');
  const ok = validateRiggingCheckRequest({ inputTaskId: 'task_rig_001', taskExists: true, taskState: 'succeeded', apiKeyValid: true, credits: 10, creditsRequired: 1, plan: 'pro', assetType: 'normal', previewExists: true });
  check('err-table: Rigging Check hợp lệ -> ok', ok.ok === true && ok.launched === '2026-11-25');
  const m1 = validateRiggingCheckRequest({});
  check('err-table: thiếu input_task_id -> 400', m1.ok === false && m1.errors.some((e) => e.code === 'missing_input_task_id' && e.status === 400));
  const m2 = validateRiggingCheckRequest({ inputTaskId: 'task_x', taskExists: false });
  check('err-table: task không tồn tại -> 400 task_not_found', m2.ok === false && m2.errors.some((e) => e.code === 'task_not_found'));
  const m3 = validateRiggingCheckRequest({ inputTaskId: 'task_x', taskExists: true, taskState: 'processing' });
  check('err-table: task chưa SUCCEEDED -> 400 task_not_succeeded', m3.ok === false && m3.errors.some((e) => e.code === 'task_not_succeeded'));
  const m4 = validateRiggingCheckRequest({ inputTaskId: 'task_x', taskExists: true, taskState: 'succeeded', apiKeyValid: false });
  check('err-table: API key không hợp lệ -> 401 invalid_api_key', m4.ok === false && m4.errors.some((e) => e.code === 'invalid_api_key' && e.status === 401));
  const m5 = validateRiggingCheckRequest({ inputTaskId: 'task_x', taskExists: true, taskState: 'succeeded', apiKeyValid: true, credits: 0, creditsRequired: 1, plan: 'pro' });
  check('err-table: không đủ credit -> 402 insufficient_credits', m5.ok === false && m5.errors.some((e) => e.code === 'insufficient_credits' && e.status === 402));
  const m6 = validateRiggingCheckRequest({ inputTaskId: 'task_x', taskExists: true, taskState: 'succeeded', apiKeyValid: true, plan: 'free' });
  check('err-table: gói Free không được dùng check -> 402', m6.ok === false && m6.errors.some((e) => e.code === 'free_plan_check_not_allowed' && e.status === 402));
  const m7 = validateRiggingCheckRequest({ inputTaskId: 'task_x', taskExists: true, taskState: 'succeeded', apiKeyValid: true, plan: 'pro', assetType: 'bas-relief' });
  check('err-table: bas-relief -> 403', m7.ok === false && m7.errors.some((e) => e.code === 'bas_relief_rejected' && e.status === 403));
  const m8 = validateRiggingCheckRequest({ inputTaskId: 'task_x', taskExists: true, taskState: 'succeeded', apiKeyValid: true, plan: 'pro', previewExists: false });
  check('err-table: không tìm thấy preview -> 404 preview_not_found', m8.ok === false && m8.errors.some((e) => e.code === 'preview_not_found' && e.status === 404));
  const m9 = validateRiggingCheckRequest({ inputTaskId: 'task_x', taskExists: true, taskState: 'succeeded', apiKeyValid: true, plan: 'pro', taskExpired: true });
  check('err-table: task hết hạn -> 404 task_expired', m9.ok === false && m9.errors.some((e) => e.code === 'task_expired' && e.status === 404));
  const m10 = validateRiggingCheckRequest({ inputTaskId: 'task_x', taskExists: true, taskState: 'succeeded', apiKeyValid: true, plan: 'pro', pendingTasks: 50, maxPending: 10 });
  check('err-table: quá nhiều task chờ -> 429 rate_limited', m10.ok === false && m10.errors.some((e) => e.code === 'rate_limited' && e.status === 429));
}

// ---------- 21c. finger bones sâu ----------
{
  check('finger: tên bone Mixamo ví dụ LeftHandThumb1', FINGER_BONE_NAMES.Left[0] === 'LeftHandThumb1' && FINGER_BONE_NAMES.Left.length === 10 && FINGER_BONE_NAMES.Right.length === 10);
  check('finger: 5 trường hợp bị từ chối, tất cả không tính credit', FINGER_CASES.length === 5 && FINGER_CASES.every((c) => c.creditCharged === false));
  check('finger: có case 422 + case fail thử lại fingers=false', FINGER_CASES.some((c) => c.status === 422) && FINGER_CASES.some((c) => c.action.includes('include_fingers = false')));
  // Tay 5 ngón tách rõ: cổ tay (-0.1,0,0), tay (0,0,0), 5 ngón dọc +x, tách nhau 0.02.
  const hand5 = [];
  const rnd = (() => { let s = 3; return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648; })();
  for (let i = 0; i < 200; i++) hand5.push([(rnd() - 0.5) * 0.03, (rnd() - 0.5) * 0.04, (rnd() - 0.5) * 0.02]); // lòng bàn tay
  for (let f = 0; f < 5; f++) {
    for (let i = 0; i < 40; i++) hand5.push([0.03 + rnd() * 0.05, (f - 2) * 0.02 + (rnd() - 0.5) * 0.006, (rnd() - 0.5) * 0.008]);
  }
  const a5 = assessHandTopology(hand5, [0, 0, 0], [-0.1, 0, 0]);
  check('finger: 5 ngón tách rõ -> full, 20 bone', a5.quality === 'full' && a5.fingerClusters === 5 && a5.expectedBones === 20, a5.note);
  // Tay mitten: 1 khối (900 điểm — tay thật có hàng nghìn đỉnh, vùng đầu
  // ngón dày đặc; 300 điểm quá thưa làm đám điểm rời rạc giả tạo).
  const mitt = [];
  for (let i = 0; i < 900; i++) mitt.push([(rnd() - 0.5) * 0.08, (rnd() - 0.5) * 0.05, (rnd() - 0.5) * 0.02]);
  const am = assessHandTopology(mitt, [0, 0, 0], [-0.1, 0, 0]);
  check('finger: tay mitten 1 khối -> block, 0 bone, animate cả bàn tay như 1 khối', am.quality === 'block' && am.expectedBones === 0 && am.animateNote.includes('1 khối'));
  // Tay 2 ngón: partial.
  const two = [];
  for (let i = 0; i < 100; i++) two.push([(rnd() - 0.5) * 0.03, (rnd() - 0.5) * 0.04, (rnd() - 0.5) * 0.02]);
  for (const fy of [-0.02, 0.02]) for (let i = 0; i < 40; i++) two.push([0.03 + rnd() * 0.05, fy + (rnd() - 0.5) * 0.006, (rnd() - 0.5) * 0.008]);
  const a2 = assessHandTopology(two, [0, 0, 0], [-0.1, 0, 0]);
  check('finger: 2 ngón -> partial, 8 bone', a2.quality === 'partial' && a2.fingerClusters === 2 && a2.expectedBones === 8);
  const aU = assessHandTopology([], null, null);
  check('finger: thiếu dữ liệu -> unknown', aU.quality === 'unknown');
}

// ---------- 21d. quadruped bonus + Smart Rig giới hạn ----------
{
  const both = quadrupedBonusClips({ walkOk: true, runOk: true });
  check('quad: tặng kèm cả walk + run, task thành công', both.walkUrl === 'walk' && both.runUrl === 'run' && both.taskSucceeded === true);
  const noRun = quadrupedBonusClips({ walkOk: true, runOk: false });
  check('quad: không tạo được run -> URL run rỗng nhưng task vẫn thành công', noRun.walkUrl === 'walk' && noRun.runUrl === '' && noRun.taskSucceeded === true);
  const noBoth = quadrupedBonusClips({ walkOk: false, runOk: false });
  check('quad: không tạo được cả 2 -> 2 URL rỗng, task vẫn thành công', noBoth.walkUrl === '' && noBoth.runUrl === '' && noBoth.taskSucceeded === true);
  check('smartrig: không dùng được animation library, chỉ tải GLB', SMART_RIG_LIMITS.animationLibrary === false && SMART_RIG_LIMITS.textToMotion === false && JSON.stringify(SMART_RIG_LIMITS.downloadFormats) === JSON.stringify(['GLB']));
  const s1 = validateSmartRigAnimation({ rigType: 'smartrig', actionType: 'preset' });
  check('smartrig: preset bị từ chối rõ ràng', s1.ok === false && s1.code === 'smartrig_no_animation_library');
  const s2 = validateSmartRigAnimation({ rigType: 'smartrig', actionType: 'text2motion' });
  check('smartrig: Text-to-Motion bị từ chối rõ ràng', s2.ok === false && s2.code === 'smartrig_no_animation_library');
  const s3 = validateSmartRigAnimation({ rigType: 'humanoid', actionType: 'preset' });
  check('smartrig: humanoid dùng preset bình thường', s3.ok === true);
}

// ---------- 21e. MeshyRig geodesic demo ----------
{
  check('meshyRig: nghiên cứu công bố 27/10/2026, chưa phải sản phẩm thương mại', MESHYRIG_RESEARCH.published === '2026-10-27' && MESHYRIG_RESEARCH.status === 'research' && MESHYRIG_RESEARCH.note.includes('nghiên cứu'));
  check('meshyRig: 3 cấp (template -> primitives -> custom algorithm)', MESHYRIG_RESEARCH.levels.length === 3);
  const g = geodesicDemo({ turns: 2, radius: 0.1, pitch: 0.02 });
  check('meshyRig: đường thẳng = bước cuộn 0.02m', Math.abs(g.straight - 0.02) < 1e-9);
  check('meshyRig: geodesic 1 vòng helix ~0.629m', Math.abs(g.geodesic - Math.sqrt((2 * Math.PI * 0.1) ** 2 + 0.02 ** 2)) < 1e-9);
  check('meshyRig: geodesic gấp >30x đường thẳng (đường thẳng nối nhầm qua khe)', g.ratio > 30, `ratio=${g.ratio.toFixed(1)}x`);
  const g2 = geodesicDemo({ turns: 1, radius: 0.05, pitch: 0.01 });
  check('meshyRig: cuộn nhỏ hơn vẫn geodesic >> thẳng', g2.geodesic > g2.straight * 10, `ratio=${g2.ratio.toFixed(1)}x`);
}

// ---------- 21f. chẩn đoán 4 lỗi ----------
{
  check('diagnosis: đúng 4 lỗi phổ biến', DIAGNOSIS_CASES.length === 4);
  const d1 = diagnoseCharacter({ extraMeshes: 2, flareRatio: 1.0, groundNeedsFix: false, tris: 50000, unweighted: 0, maxDev: 0, mappingCoverage: 1, testRigPoses: 14 });
  check('diagnosis: phụ kiện dính -> lỗi vật thể di chuyển như 1 khối', d1.some((d) => d.id === 'stuck-props'));
  const d2 = diagnoseCharacter({ extraMeshes: 0, flareRatio: 1.0, groundNeedsFix: true, tris: 50000, unweighted: 0, maxDev: 0, mappingCoverage: 1, testRigPoses: 14 });
  check('diagnosis: chưa căn giữa/chân Y=0 -> lỗi lơ lửng', d2.some((d) => d.id === 'floating'));
  const d3 = diagnoseCharacter({ extraMeshes: 0, flareRatio: 1.0, groundNeedsFix: false, tris: 400000, unweighted: 0, maxDev: 0, mappingCoverage: 1, testRigPoses: 14 });
  check('diagnosis: 400k tris -> lỗi rách/kéo giãn ở khớp', d3.some((d) => d.id === 'tearing'));
  const d3b = diagnoseCharacter({ extraMeshes: 0, flareRatio: 1.0, groundNeedsFix: false, tris: 50000, unweighted: 5, maxDev: 0, mappingCoverage: 1, testRigPoses: 14 });
  check('diagnosis: đỉnh chưa gán weight -> lỗi rách/kéo giãn', d3b.some((d) => d.id === 'tearing'));
  const d4 = diagnoseCharacter({ extraMeshes: 0, flareRatio: 1.0, groundNeedsFix: false, tris: 50000, unweighted: 0, maxDev: 0, mappingCoverage: 0.8, testRigPoses: 10 });
  check('diagnosis: mapping 80% + pose 10/14 -> lỗi đặt rig point sai', d4.some((d) => d.id === 'rig-points'));
  const d0 = diagnoseCharacter({ extraMeshes: 0, flareRatio: 1.0, groundNeedsFix: false, tris: 50000, unweighted: 0, maxDev: 0, mappingCoverage: 1, testRigPoses: 14 });
  check('diagnosis: nhân vật tốt -> không lỗi nào', d0.length === 0);
  check('diagnosis: mỗi lỗi có triệu chứng + nguyên nhân + cách sửa + nút kiểm tra', DIAGNOSIS_CASES.every((c) => c.symptom && c.cause && c.fix && c.check));
}

// ---------- 21g. bảng so sánh 5 công cụ ----------
{
  check('compare: 5 công cụ (Meshy/AccuRIG/Mixamo/Rigify/Auto-Rig Pro)', JSON.stringify(COMPARE_TABLE.tools) === JSON.stringify(['Meshy', 'AccuRIG', 'Mixamo', 'Rigify', 'Auto-Rig Pro']));
  check('compare: 7 mặt so sánh', COMPARE_TABLE.rows.length === 7);
  check('compare: mỗi hàng đủ 5 công cụ + mỗi mặt có ít nhất 1 mặt thắng', COMPARE_TABLE.rows.every((r) => COMPARE_TABLE.tools.every((t) => r[t] && typeof r[t].text === 'string') && COMPARE_TABLE.tools.some((t) => r[t].win === true)));
  check('compare: Meshy thắng cloud/quadruped/template/thư viện', COMPARE_TABLE.rows.find((r) => r.aspect === 'Cloud / tự động hoá').Meshy.win === true && COMPARE_TABLE.rows.find((r) => r.aspect === 'Quadruped / non-humanoid').Meshy.win === true);
  check('compare: Auto-Rig Pro thắng chỉnh sâu + production/facial', COMPARE_TABLE.rows.find((r) => r.aspect === 'Chỉnh sâu / kiểm soát')['Auto-Rig Pro'].win === true && COMPARE_TABLE.rows.find((r) => r.aspect === 'Production / facial')['Auto-Rig Pro'].win === true);
  check('compare: Mixamo thắng miễn phí + thư viện', COMPARE_TABLE.rows.find((r) => r.aspect === 'Miễn phí / không credit').Mixamo.win === true && COMPARE_TABLE.rows.find((r) => r.aspect === 'Thư viện animation').Mixamo.win === true);
}

// ================= 22. BỔ SUNG 4: ví dụ tốt/xấu + Transform + Marker + chẩn đoán 5 lỗi =================
import {
  GOOD_EXAMPLE, BAD_EXAMPLE, sliceClusters, robeProfile,
  detectClaspedHands, estimateHandWrist, evaluatePoseQuality,
  drawGoodSilhouette, drawBadSilhouette, measureSymmetry,
  detectPoseStandard, RIG_DIAGNOSIS_5, diagnoseRig5, countXSegments,
} from '../js/meshy-examples.js';
import {
  ROTATE_Y_PRESETS, TRANSFORM_DEFAULTS, applyTransformParams,
  checkAlignmentConditions, validateTransform, detectOrcArmor,
} from '../js/meshy-transform.js';
import {
  MARKER_GROUPS, MARKER_TOTAL, MARKER_MAX_ATTEMPTS,
  autoPlaceMarkers, mirrorMarker, mirrorMarkers,
  validateMarkers, recordMarkerAttempt,
} from '../js/meshy-markers.js';

const rng4 = (() => { let s = 777; return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648; })();
function buildGoodPose() {
  const pts = [];
  for (let i = 0; i < 800; i++) pts.push([(rng4() - 0.5) * 0.18, 0.5 + rng4() * 0.35, (rng4() - 0.5) * 0.1]); // thân
  for (let i = 0; i < 200; i++) { const a = rng4() * Math.PI * 2, b = rng4() * Math.PI; pts.push([0.07 * Math.sin(b) * Math.cos(a), 0.93 + 0.07 * Math.cos(b), 0.07 * Math.sin(b) * Math.sin(a)]); } // đầu
  for (const s of [-1, 1]) {
    for (let i = 0; i < 300; i++) { // tay A-pose nghiêng 30° xuống
      const t = rng4() * 0.35;
      pts.push([s * (0.09 + 0.866 * t) + (rng4() - 0.5) * 0.04, 0.8 - 0.5 * t + (rng4() - 0.5) * 0.04, (rng4() - 0.5) * 0.05]);
    }
    for (let f = 0; f < 5; f++) { // 5 ngón tách rõ, kéo dài theo hướng tay
      for (let i = 0; i < 30; i++) {
        const u = rng4() * 0.07;
        pts.push([s * (0.393 + 0.866 * u) + s * 0.5 * (f - 2) * 0.02 + (rng4() - 0.5) * 0.006, 0.625 - 0.5 * u + 0.866 * (f - 2) * 0.02 + (rng4() - 0.5) * 0.006, (rng4() - 0.5) * 0.012]);
      }
    }
  }
  for (const s of [-1, 1]) for (let i = 0; i < 300; i++) pts.push([s * 0.06 + (rng4() - 0.5) * 0.08, rng4() * 0.5, (rng4() - 0.5) * 0.08]); // 2 chân tách
  for (const s of [-1, 1]) for (let i = 0; i < 60; i++) pts.push([s * 0.06 + (rng4() - 0.5) * 0.06, rng4() * 0.03, 0.04 + rng4() * 0.06]); // mũi chân nhô về +z
  for (let i = 0; i < 30; i++) pts.push([(rng4() - 0.5) * 0.02, 0.92 + (rng4() - 0.5) * 0.03, 0.07 + rng4() * 0.02]); // mũi nhô về +z
  return pts;
}
function buildBadPose() {
  const pts = [];
  for (let i = 0; i < 1500; i++) { // áo choàng hình thang trùm kín
    const y = rng4() * 0.85;
    const hw = 0.28 - (0.28 - 0.12) * (y / 0.85);
    pts.push([(rng4() - 0.5) * 2 * hw, y, (rng4() - 0.5) * 0.16]);
  }
  for (let i = 0; i < 150; i++) { const a = rng4() * Math.PI * 2, b = rng4() * Math.PI; pts.push([0.06 * Math.sin(b) * Math.cos(a), 0.92 + 0.06 * Math.cos(b), 0.06 * Math.sin(b) * Math.sin(a)]); }
  for (let i = 0; i < 120; i++) { // tay chắp trước bụng (khối trước thân)
    const a = rng4() * Math.PI * 2, b = rng4() * Math.PI;
    pts.push([0.05 * Math.sin(b) * Math.cos(a), 0.52 + 0.05 * Math.cos(b), 0.11 + 0.05 * Math.sin(b) * Math.sin(a)]);
  }
  return pts;
}
function bboxOfPts(pts) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of pts) for (let k = 0; k < 3; k++) { if (p[k] < min[k]) min[k] = p[k]; if (p[k] > max[k]) max[k] = p[k]; }
  return { min, max, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] };
}

// ---------- 22a. ví dụ tốt/xấu ----------
{
  check('ex: ví dụ TỐT mô tả A/T-pose, tay dang, ngón tách', GOOD_EXAMPLE.traits.some((t) => t.includes('A/T-pose')) && GOOD_EXAMPLE.traits.some((t) => t.includes('Ngón tay')));
  check('ex: ví dụ XẤU mô tả áo choàng trùm kín + tay chắp', BAD_EXAMPLE.traits.some((t) => t.includes('trùm kín')) && BAD_EXAMPLE.traits.some((t) => t.includes('chắp')));
  const good = buildGoodPose();
  const bad = buildBadPose();
  const gb = bboxOfPts(good), bb = bboxOfPts(bad);
  const gEval = evaluatePoseQuality(good, gb, 1.0);
  check('ex: pose tốt -> verdict good, 100 điểm', gEval.verdict === 'good' && gEval.score === 100, JSON.stringify(gEval.criteria.map((c) => `${c.id}:${c.pass}`)));
  const bEval = evaluatePoseQuality(bad, bb, 1.0);
  check('ex: pose xấu (áo choàng + tay chắp) -> verdict bad, 0 điểm + có cách sửa', bEval.verdict === 'bad' && bEval.score === 0 && bEval.fixes.length >= 3, JSON.stringify(bEval.criteria.map((c) => `${c.id}:${c.pass}`)));
  const elbowGood = sliceClusters(good, 0.55, 0.7, 0.03);
  check('ex: lát cắt khuỷu pose tốt có ≥3 cụm (thân + 2 tay)', elbowGood.length >= 3, `${elbowGood.length} cụm`);
  const elbowBad = sliceClusters(bad, 0.55, 0.7, 0.03);
  check('ex: lát cắt khuỷu pose xấu chỉ 1 cụm (áo choàng liền)', elbowBad.length === 1, `${elbowBad.length} cụm`);
  const legGood = countXSegments(good, 0, 0.08, 0.03);
  check('ex: chân pose tốt tách 2 đoạn ở Y≈0', legGood >= 2, `${legGood} đoạn`);
  const legBad = countXSegments(bad, 0, 0.08, 0.03);
  check('ex: chân pose xấu dính 1 đoạn (áo choàng)', legBad === 1, `${legBad} đoạn`);
  const profGood = robeProfile(good, gb, 1.0);
  check('ex: hemRatio pose tốt < 1.0 (chân hẹp, thân rộng)', profGood.hemRatio < 1.0, `hemRatio=${profGood.hemRatio.toFixed(2)}`);
  const profBad = robeProfile(bad, bb, 1.0);
  check('ex: hemRatio pose xấu > 1.0 (hem rộng hơn torso)', profBad.hemRatio > 1.0, `hemRatio=${profBad.hemRatio.toFixed(2)}`);
  const claspBad = detectClaspedHands(bad, bb, 1.0);
  check('ex: phát hiện tay chắp trước bụng ở pose xấu', claspBad.clasped === true, `ratio=${claspBad.ratio.toFixed(2)}`);
  const claspGood = detectClaspedHands(good, gb, 1.0);
  check('ex: pose tốt không bị nhận nhầm tay chắp', claspGood.clasped === false, `ratio=${claspGood.ratio.toFixed(2)}`);
  const hw = estimateHandWrist(good, gb, 1.0);
  check('ex: ước lượng được tay/cổ tay từ pose tốt (2 bên)', hw !== null && hw.length === 2);
  check('ex: pose xấu không ước lượng được tay (tay dính thân)', estimateHandWrist(bad, bb, 1.0) === null);
  // Silhouette: stub ctx ghi lại lệnh vẽ.
  const stubCtx = () => { const calls = []; return { calls, strokeStyle: '', fillStyle: '', lineWidth: 1, beginPath() { calls.push('begin'); }, moveTo() { calls.push('move'); }, lineTo() { calls.push('line'); }, arc() { calls.push('arc'); }, fill() { calls.push('fill'); }, stroke() { calls.push('stroke'); }, closePath() { calls.push('close'); } }; };
  const cg = stubCtx(); const dg = drawGoodSilhouette(cg, 200, 200);
  check('ex: vẽ silhouette TỐT (đầu tròn + tay dang + 5 ngón)', dg.kind === 'good' && cg.calls.filter((c) => c === 'arc').length >= 1 && cg.calls.length > 20, `${cg.calls.length} lệnh vẽ`);
  const cb = stubCtx(); const db = drawBadSilhouette(cb, 200, 200);
  check('ex: vẽ silhouette XẤU (áo choàng + tay chắp)', db.kind === 'bad' && cb.calls.length > 0 && cb.calls.length < cg.calls.length);
}

// ---------- 22b. Transform ----------
{
  check('transform: preset xoay Y 0/90/180/-90', JSON.stringify(ROTATE_Y_PRESETS) === JSON.stringify([0, 90, 180, -90]));
  check('transform: mặc định cao 1.7m', TRANSFORM_DEFAULTS.heightMeters === 1.7);
  const p1 = applyTransformParams([[0, 0, 1]], { rotY: 180 }, 1.0);
  check('transform: xoay Y 180° lật mặt trước/sau', Math.abs(p1[0][2] - -1) < 1e-9 && Math.abs(p1[0][0]) < 1e-9);
  const p2 = applyTransformParams([[1, 0, 0]], { rotY: 90 }, 1.0);
  check('transform: xoay Y 90°: +X -> -Z', Math.abs(p2[0][0]) < 1e-9 && Math.abs(p2[0][2] - -1) < 1e-9);
  const p3 = applyTransformParams([[0.1, 0.5, 0.2]], { rotY: 0, offsetX: -0.1, offsetY: 0.05 }, 1.0);
  check('transform: offset X/Y tịnh tiến đúng', Math.abs(p3[0][0]) < 1e-9 && Math.abs(p3[0][1] - 0.55) < 1e-9);
  const p4 = applyTransformParams([[0, 1, 0]], { heightMeters: 1.7 }, 1.0);
  check('transform: scale về cao 1.7m', Math.abs(p4[0][1] - 1.7) < 1e-9);
  const good = buildGoodPose();
  const gb = bboxOfPts(good);
  const al = checkAlignmentConditions(good, gb);
  check('transform: pose tốt căn giữa + mặt +z + chân Y=0 -> 3/3 điều kiện pass', al.ok === true && al.checks.length === 3 && al.checks.every((c) => c.pass), al.checks.map((c) => `${c.id}:${c.pass}`).join(','));
  const shifted = good.map((p) => [p[0] + 0.1, p[1] + 0.05, p[2]]);
  const al2 = checkAlignmentConditions(shifted, bboxOfPts(shifted));
  check('transform: lệch tâm +0.1 / chân +0.05 -> 2 điều kiện fail', al2.ok === false && al2.checks.find((c) => c.id === 'centered').pass === false && al2.checks.find((c) => c.id === 'feet').pass === false);
  const fixed = applyTransformParams(shifted, { offsetX: -0.1, offsetY: -0.05 }, 1.0);
  const al3 = checkAlignmentConditions(fixed, bboxOfPts(fixed));
  check('transform: offset sửa lại -> 3/3 pass', al3.ok === true);
  const v1 = validateTransform(al);
  check('transform: validate cho phép Tiếp theo khi 3/3 pass', v1.ok === true && v1.canProceed === true);
  const v2 = validateTransform(al2);
  check('transform: validate chặn Tiếp theo khi có điều kiện fail', v2.ok === false && v2.canProceed === false && v2.failed.length === 2);
  // Orc: sừng mũ + gai giáp vai.
  const orc = buildGoodPose();
  for (let i = 0; i < 60; i++) orc.push([-0.3 + (rng4() - 0.5) * 0.05, 0.95 + rng4() * 0.04, (rng4() - 0.5) * 0.05]); // sừng trái
  for (let i = 0; i < 60; i++) orc.push([0.3 + (rng4() - 0.5) * 0.05, 0.95 + rng4() * 0.04, (rng4() - 0.5) * 0.05]); // sừng phải
  for (let i = 0; i < 60; i++) orc.push([-0.45 + (rng4() - 0.5) * 0.04, 0.8 + (rng4() - 0.5) * 0.06, (rng4() - 0.5) * 0.04]); // gai giáp vai
  const armor = detectOrcArmor(orc, bboxOfPts(orc), 1.0);
  check('transform: phát hiện sừng mũ + gai giáp vai, cảnh báo tách giáp vai', armor.warn === true && armor.message.includes('tách riêng giáp vai'), armor.message.slice(0, 60));
  const plain = detectOrcArmor(buildGoodPose(), bboxOfPts(buildGoodPose()), 1.0);
  check('transform: pose thường không cảnh báo giáp', plain.warn === false);
}

// ---------- 22c. Marker ----------
{
  check('marker: 7 nhóm, 12 marker, màu đúng Meshy (vai vàng, khuỷu xanh lá, cổ tay hồng, háng cam, cằm xanh dương)', MARKER_GROUPS.length === 7 && MARKER_TOTAL === 12 &&
    MARKER_GROUPS.find((g) => g.id === 'shoulders').color === '#FFD400' &&
    MARKER_GROUPS.find((g) => g.id === 'elbows').color === '#00C853' &&
    MARKER_GROUPS.find((g) => g.id === 'wrists').color === '#FF4081' &&
    MARKER_GROUPS.find((g) => g.id === 'groin').color === '#FF6D00' &&
    MARKER_GROUPS.find((g) => g.id === 'chin').color === '#2962FF');
  check('marker: mỗi nhóm có hướng dẫn vị trí giải phẫu', MARKER_GROUPS.every((g) => g.guide && g.guide.length > 5));
  check('marker: khuỷu = nếp gấp, không phải giữa cẳng tay', MARKER_GROUPS.find((g) => g.id === 'elbows').guide.includes('nếp gấp'));
  check('marker: vai bỏ qua giáp vai lồi lõm', MARKER_GROUPS.find((g) => g.id === 'shoulders').guide.includes('BỎ QUA giáp vai'));
  check('marker: cằm không bị mũ che', MARKER_GROUPS.find((g) => g.id === 'chin').guide.includes('không bị mũ che'));
  const good = buildGoodPose();
  const gb = bboxOfPts(good);
  const mkRaw = autoPlaceMarkers(gb, 1.0);
  const gcx = (gb.min[0] + gb.max[0]) / 2;
  check('marker: vai trái/phải đối xứng qua trục giữa (chưa snap)', Math.abs(mkRaw.shoulders.L[0] + mkRaw.shoulders.R[0] - 2 * gcx) < 1e-9);
  const mk = autoPlaceMarkers(gb, 1.0, good);
  const total = Object.values(mk).reduce((n, m) => n + Object.keys(m).length, 0);
  check('marker: AI tự đặt đủ 12 marker', total === 12);
  check('marker: háng + cằm là điểm giữa (1 marker)', mk.groin.C && mk.chin.C && !mk.groin.L);
  const mir = mirrorMarker([0.3, 0.5, 0.1], 0);
  check('marker: symmetry mirror x -> -x', Math.abs(mir[0] - -0.3) < 1e-9 && mir[1] === 0.5);
  const mirAll = mirrorMarkers({ shoulders: { L: [0.2, 0.8, 0], R: [0.9, 0.8, 0] }, groin: { C: [0, 0.5, 0] } }, 0);
  check('marker: mirror tất cả cặp, điểm giữa giữ nguyên', Math.abs(mirAll.shoulders.R[0] - -0.2) < 1e-9 && mirAll.groin.C[0] === 0);
  const vOk = validateMarkers(mk, good);
  check('marker: marker AI tự đặt trên pose tốt hợp lệ (trong model)', vOk.ok === true && vOk.count === 12, vOk.errors.map((e) => e.message).join('; '));
  const badMk = JSON.parse(JSON.stringify(mk));
  badMk.elbows.L = [5, 5, 5];
  const vBad = validateMarkers(badMk, good);
  check('marker: marker nằm ngoài mô hình -> lỗi marker_outside_model', vBad.ok === false && vBad.errors.some((e) => e.code === 'marker_outside_model'));
  const offMk = JSON.parse(JSON.stringify(mk));
  offMk.groin.C = [0.2, 0.5, 0];
  const vOff = validateMarkers(offMk, good);
  check('marker: háng lệch trục giữa -> lỗi marker_off_center', vOff.ok === false && vOff.errors.some((e) => e.code === 'marker_off_center'));
  const a1 = recordMarkerAttempt(0, false);
  check('marker: đặt lần 1 fail -> được đặt lại lần 2', a1.action === 'retry' && a1.allowed === true);
  const a2 = recordMarkerAttempt(1, false);
  check('marker: đặt lần 2 vẫn fail -> DỪNG, hướng về sửa mesh, không cho lần 3', a2.action === 'fix-mesh' && a2.allowed === false && a2.message.includes('Remesh'));
  check('marker: tối đa 2 lần đặt lại', MARKER_MAX_ATTEMPTS === 2);
  const aOk = recordMarkerAttempt(1, true);
  check('marker: đặt tốt -> tiếp tục', aOk.action === 'done' && aOk.allowed === true);
}

// ---------- 22d. chẩn đoán 5 lỗi rig + đối xứng + tư thế ----------
{
  check('diag5: đúng 5 lỗi, mỗi lỗi có triệu chứng + nguyên nhân + cách sửa + nút kiểm tra', RIG_DIAGNOSIS_5.length === 5 && RIG_DIAGNOSIS_5.every((c) => c.symptom && c.cause && c.fix && c.check));
  const d1 = diagnoseRig5({ poseStandard: false, asymmetric: false, tris: 50000, unweighted: 0, maxDev: 0, extraMeshes: 0, flareRatio: 1, groundNeedsFix: false });
  check('diag5: tư thế không chuẩn -> vai/hông sụp', d1.some((d) => d.id === 'collapse'));
  const d2 = diagnoseRig5({ poseStandard: true, asymmetric: true, tris: 50000, unweighted: 0, maxDev: 0, extraMeshes: 0, flareRatio: 1, groundNeedsFix: false });
  check('diag5: mất cân đối -> một bên rách', d2.some((d) => d.id === 'asymmetric') && d2.find((d) => d.id === 'asymmetric').fix.includes('symmetrical'));
  const d3 = diagnoseRig5({ poseStandard: true, asymmetric: false, tris: 400000, unweighted: 0, maxDev: 0, extraMeshes: 0, flareRatio: 1, groundNeedsFix: false });
  check('diag5: 400k tris -> mesh rách ở khớp', d3.some((d) => d.id === 'tearing'));
  const d4 = diagnoseRig5({ poseStandard: true, asymmetric: false, tris: 50000, unweighted: 0, maxDev: 0, extraMeshes: 2, flareRatio: 1, groundNeedsFix: false });
  check('diag5: phụ kiện dính -> di chuyển như 1 khối', d4.some((d) => d.id === 'stuck'));
  const d5 = diagnoseRig5({ poseStandard: true, asymmetric: false, tris: 50000, unweighted: 0, maxDev: 0, extraMeshes: 0, flareRatio: 1, groundNeedsFix: true });
  check('diag5: căn chỉnh sai -> chạy trên/dưới sàn, sửa ở Transform', d5.some((d) => d.id === 'floor') && d5.find((d) => d.id === 'floor').fix.includes('Transform'));
  const d0 = diagnoseRig5({ poseStandard: true, asymmetric: false, tris: 50000, unweighted: 0, maxDev: 0, extraMeshes: 0, flareRatio: 1, groundNeedsFix: false });
  check('diag5: nhân vật tốt -> không lỗi nào', d0.length === 0);
  const good = buildGoodPose();
  const gb = bboxOfPts(good);
  const sym = measureSymmetry(good, gb);
  check('diag5: pose tốt đối xứng (asymmetry < 0.15)', sym.asymmetric === false, `asymmetry=${sym.asymmetry.toFixed(2)}`);
  const asymPts = good.map((p) => (p[0] > 0 ? [p[0] * 1.8, p[1], p[2]] : p));
  const sym2 = measureSymmetry(asymPts, bboxOfPts(asymPts));
  check('diag5: bên phải phình 1.8x -> phát hiện mất cân đối', sym2.asymmetric === true, `asymmetry=${sym2.asymmetry.toFixed(2)}`);
  const pose = detectPoseStandard(good, gb, 1.0);
  check('diag5: pose tốt là A/T-pose chuẩn', pose.standard === true, pose.detail);
  const hang = [];
  for (let i = 0; i < 800; i++) hang.push([(rng4() - 0.5) * 0.18, 0.5 + rng4() * 0.35, (rng4() - 0.5) * 0.1]);
  for (const s of [-1, 1]) for (let i = 0; i < 300; i++) hang.push([s * 0.12 + (rng4() - 0.5) * 0.05, 0.3 + rng4() * 0.5, (rng4() - 0.5) * 0.05]); // tay buông thẳng
  for (const s of [-1, 1]) for (let i = 0; i < 300; i++) hang.push([s * 0.06 + (rng4() - 0.5) * 0.08, rng4() * 0.5, (rng4() - 0.5) * 0.08]);
  const pose2 = detectPoseStandard(hang, bboxOfPts(hang), 1.0);
  check('diag5: tay buông thẳng không phải A/T-pose', pose2.standard === false, pose2.detail);
}

// ---------- MỞ RỘNG TỐI ĐA (12 mục) ----------

// (1) Trình tạo nhân vật mẫu mở rộng — 6 loài + tham số chi tiết.
{
  check('gen: 6 loài hợp lệ', SPECIES_IDS.length === 6 && SPECIES_IDS.every((id) => CHARACTER_SPECIES[id]));
  const orc = generateSampleSpec('orc', { height: 1.8 });
  check('gen: orc có sừng + gai vai + nanh, vai rộng hơn người', orc.accessories.includes('horns') && orc.accessories.includes('shoulder_spikes') && orc.accessories.includes('tusks') && orc.shoulderW > generateSampleSpec('human').shoulderW, `shoulderW orc=${orc.shoulderW.toFixed(2)} vs người=${generateSampleSpec('human').shoulderW.toFixed(2)}`);
  const elf = generateSampleSpec('elf');
  check('gen: elf có tai dài', elf.accessories.includes('long_ears'));
  const robot = generateSampleSpec('robot');
  check('gen: robot có ăng-ten + đèn ngực', robot.accessories.includes('antenna') && robot.accessories.includes('chest_light'));
  const cat = generateSampleSpec('cat');
  check('gen: mèo là quadruped, có bodyLength + đuôi', cat.kind === 'quadruped' && cat.bodyLength > 0 && cat.accessories.includes('tail'));
  const wolf = generateSampleSpec('wolf', { height: 0.8 });
  check('gen: sói cao 0.8 m đúng tham số', approx(wolf.height, 0.8));
  const tPose = generateSampleSpec('human', { pose: 'T' });
  check('gen: T-pose tay ngang 90°', tPose.armAngleDeg === 90);
  check('gen: A-pose tay 30°', generateSampleSpec('human', { pose: 'A' }).armAngleDeg === 30);
  let threw = false; try { generateSampleSpec('dragon'); } catch (e) { threw = true; }
  check('gen: loài không tồn tại -> throw', threw);
  threw = false; try { generateSampleSpec('human', { height: 0 }); } catch (e) { threw = true; }
  check('gen: chiều cao 0 -> throw', threw);
  const humanParts = specToPrimitives(generateSampleSpec('human', { height: 1.7 }));
  const partNames = new Set(humanParts.map((p) => p.part));
  check('gen: humanoid có đủ đầu/cổ/thân/tay/chân/toe', ['head', 'neck', 'torso', 'armL', 'armR', 'legL', 'legR', 'toe'].every((p) => partNames.has(p)), [...partNames].join(','));
  const quadParts = specToPrimitives(generateSampleSpec('wolf'));
  check('gen: quadruped có 4 chân + đầu + thân', quadParts.filter((p) => p.part === 'legL' || p.part === 'legR').length === 4 && quadParts.some((p) => p.part === 'head') && quadParts.some((p) => p.part === 'body'));
  const spider = creatureSpec('spider');
  check('gen: nhện 8 chi, ước 30 xương, không animation library, chỉ GLB', spider.limbs === 8 && spider.estJoints === 30 && spider.animationLibrary === false && spider.exportFormats.join() === 'GLB', `estJoints=${spider.estJoints}`);
  const dragon = creatureSpec('dragon');
  check('gen: rồng 6 chi (4 chân + 2 cánh) + đuôi, ước 27 xương', dragon.limbs === 6 && dragon.tail === true && dragon.estJoints === 27, `estJoints=${dragon.estJoints}`);
  const bird = creatureSpec('bird');
  check('gen: chim 4 chi (2 chân + 2 cánh)', bird.limbs === 4);
}

// (8) Quadruped mở rộng — loài + trot/gallop/idle/sit.
{
  check('quad: 4 preset loài, ngựa cao hơn chó', QUADRUPED_SPECIES.horse.height > QUADRUPED_SPECIES.dog.height && QUADRUPED_SPECIES.wolf.height === 0.8, `ngựa=${QUADRUPED_SPECIES.horse.height} sói=${QUADRUPED_SPECIES.wolf.height}`);
  check('quad: 6 clip (walk/run thật + trot/gallop/idle/sit clone extra)', QUAD_CLIPS.length === 6 && QUAD_CLIPS.filter((c) => c.meshyReal).length === 2 && QUAD_CLIPS.filter((c) => !c.meshyReal).length === 4);
  const trot = generateQuadrupedClip('quad_trot', 1.2);
  check('quad: trot 1.2s = 29 frame, seam 0', trot.frames === 29 && clipSeamError(trot) === 0, `frames=${trot.frames}`);
  const sync = gaitDiagonalSync(trot);
  check('quad: trot chéo chân đồng pha (FL+BR cùng dấu, ngược FR)', sync && sync.trot === true, JSON.stringify(sync));
  const gallop = generateQuadrupedClip('quad_gallop', 1.0);
  const mid = Math.floor(gallop.frames / 4);
  const vFL = gallop.tracks.find((t) => t.bone === 'legFL').values[mid];
  const vBL = gallop.tracks.find((t) => t.bone === 'legBL').values[mid];
  check('quad: gallop cặp trước/ngược cặp sau (rotary)', Math.sign(vFL) === -Math.sign(vBL), `FL=${vFL.toFixed(1)} BL=${vBL.toFixed(1)}`);
  const sit = generateQuadrupedClip('quad_sit', 2.0);
  const sitTrack = sit.tracks.find((t) => t.bone === 'legBL');
  check('quad: sit ease bump — giữa lớn hơn đầu', sitTrack.values[Math.floor(sitTrack.values.length / 2)] > sitTrack.values[0] + 20, `mid=${sitTrack.values[Math.floor(sitTrack.values.length / 2)].toFixed(1)} start=${sitTrack.values[0].toFixed(1)}`);
  let threw = false; try { generateQuadrupedClip('quad_fly', 1); } catch (e) { threw = true; }
  check('quad: kind lạ -> throw', threw);
}

// (3) Remesh thật — synthetic grid + file NeckFix thật.
{
  const N = 160; // grid 160x160 quads = 51,200 tris
  const pos = new Float64Array((N + 1) * (N + 1) * 3);
  for (let iy = 0; iy <= N; iy++) for (let ix = 0; ix <= N; ix++) {
    const i = iy * (N + 1) + ix;
    pos[i * 3] = ix / N; pos[i * 3 + 1] = 0.1 * Math.sin(ix * 0.3) * Math.cos(iy * 0.3); pos[i * 3 + 2] = iy / N;
  }
  const idx = [];
  for (let iy = 0; iy < N; iy++) for (let ix = 0; ix < N; ix++) {
    const a = iy * (N + 1) + ix, b = a + 1, c = a + N + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  check('remesh: grid synthetic 51.200 tris', idx.length / 3 === 51200);
  const r = remeshToTarget(pos, idx, 25000, false);
  check('remesh: 51.200 -> <= 25.000 tris', r.trisAfter <= 25000 && r.trisAfter > 0, `${r.trisBefore} -> ${r.trisAfter}`);
  check('remesh: giữ silhouette >= 90%', r.retentionPct >= 90, `retention=${r.retentionPct.toFixed(1)}%`);
  check('remesh: bbox lệch < 5%', r.bboxDeltaPct < 5, `bboxDelta=${r.bboxDeltaPct.toFixed(2)}%`);
  const cap = remeshTargetFor(400000, false);
  check('remesh: 400k tris -> cần remesh, cap 300.000', cap.needed === true && cap.target === 300000);
  const capQ = remeshTargetFor(200000, true);
  check('remesh: quad topology 200k -> cap 150.000', capQ.needed === true && capQ.target === 150000);
  check('remesh: 52.016 tris -> không cần remesh', remeshTargetFor(52016, false).needed === false);
  check('remesh: giới hạn Meshy 300k / 150k', REMESH_LIMITS.maxTris === 300000 && REMESH_LIMITS.maxTrisQuad === 150000);
  if (existsSync(join(MODELS, 'nhanvat2_NeckFix.glb'))) {
    const g = parseGLB(join(MODELS, 'nhanvat2_NeckFix.glb'));
    const p0 = g.json.meshes[0].primitives[0];
    const pArr = readAccessor(g, p0.attributes.POSITION);
    const iArr = readAccessor(g, p0.indices);
    const rp = new Float64Array(pArr.count * 3);
    for (let i = 0; i < pArr.count * 3; i++) rp[i] = pArr.data[i];
    const rr = remeshToTarget(rp, Array.from(iArr.data), 25000, false);
    check('remesh: file thật NeckFix 52.016 -> <= 25.000 tris', rr.trisAfter <= 25000 && rr.trisAfter > 0, `${rr.trisBefore} -> ${rr.trisAfter}`);
    check('remesh: file thật giữ silhouette >= 85%', rr.retentionPct >= 85, `retention=${rr.retentionPct.toFixed(1)}%`);
    measured.remeshReal = { before: rr.trisBefore, after: rr.trisAfter, retention: +rr.retentionPct.toFixed(1) };
  }
}

// (4) Texture procedural + UV islands + heatmap.
{
  const tex = generateProceduralTexture({ width: 64, height: 64, baseColor: '#c47b4a', roughnessVar: 0.35, detail: 'fabric' });
  check('tex: 64x64 RGBA = 16.384 byte', tex.pixels.length === 64 * 64 * 4);
  const px = [tex.pixels[0], tex.pixels[1], tex.pixels[2]];
  check('tex: pixel đầu gần màu nền #c47b4a (shade 0.82..1.18)', px[0] >= 150 && px[0] <= 255 && px[1] >= 90 && px[1] <= 160, `rgb=${px.join(',')}`);
  check('tex: kênh alpha mang roughness (0..255)', tex.pixels[3] >= 0 && tex.pixels[3] <= 255);
  const tex2 = generateProceduralTexture({ width: 32, height: 32, baseColor: '#222222', detail: 'scales' });
  check('tex: scales khác fabric (pixel khác nhau)', tex2.pixels[0] !== tex.pixels[0] || tex2.pixels[1] !== tex.pixels[1]);
  // 2 quad riêng biệt (vùng UV không giao nhau) -> 2 islands, overlap 0%;
  // 2 quad chồng UV hoàn toàn (cùng 1 ô UV) -> 1 island, overlap 50%
  // theo diện tích (diện tích cộng dồn 2.0, diện tích phủ 1.0).
  // M4: bộ ước lượng cũ (đếm mật độ đỉnh, lưới 16) báo 100% trên mọi mesh
  // dày; bộ mới đo bằng diện tích (1 - phủ/cộng dồn) + heatmap theo vùng 3D.
  const uvsA = new Float32Array([0, 0, 0.4, 0, 0.4, 0.4, 0, 0.4, 0.6, 0.6, 1, 0.6, 1, 1, 0.6, 1]);
  const posA = new Float64Array([0, 0, 0, 0.4, 0, 0, 0.4, 0.4, 0, 0, 0.4, 0, 2, 0, 0, 2.4, 0, 0, 2.4, 0.4, 0, 2, 0.4, 0]);
  const idxA = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7];
  const isl = analyzeUVIslands(uvsA, idxA);
  check('tex: 2 quad UV riêng -> 2 islands', isl.islandCount === 2, `islands=${isl.islandCount}`);
  const uvsB = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]);
  const posB = new Float64Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 2, 0, 0, 3, 0, 0, 3, 1, 0, 2, 1, 0]);
  const islB = analyzeUVIslands(uvsB, idxA);
  check('tex: 2 quad chồng UV -> 1 island', islB.islandCount === 1, `islands=${islB.islandCount}`);
  const heatA = uvOverlapHeatmap(uvsA, idxA, 64, posA);
  // Area overlap is exactly 0. Cell overlap is < 5% (not exactly 0):
  // the two triangles of one quad both claim the cell centres lying
  // exactly on their shared diagonal, and their 3D centroids are far
  // apart — a shared edge is not overlap, but the sampler cannot tell
  // it from one. On real meshes this artifact is ~0,01% (see the
  // NeckFix check below); the headline number is the area one.
  check('tex M4: UV riêng -> overlap 0% (diện tích), heatmap < 5%', heatA.overlapPct === 0 && heatA.cellOverlapPct < 5, `overlap=${heatA.overlapPct.toFixed(1)}% cells=${heatA.cellOverlapPct.toFixed(1)}%`);
  const heatB = uvOverlapHeatmap(uvsB, idxA, 64, posB);
  check('tex M4: UV chồng hoàn toàn -> overlap 50% (diện tích)', Math.abs(heatB.overlapPct - 50) < 1, `overlap=${heatB.overlapPct.toFixed(1)}%`);
  check('tex M4: UV chồng hoàn toàn -> heatmap ô chồng > 90%', heatB.cellOverlapPct > 90, `cells=${heatB.cellOverlapPct.toFixed(1)}%`);
  const heatBNoPos = uvOverlapHeatmap(uvsB, idxA, 64, null);
  check('tex M4: không có positions -> overlap diện tích vẫn 50%', Math.abs(heatBNoPos.overlapPct - 50) < 1 && heatBNoPos.method === 'island', `overlap=${heatBNoPos.overlapPct.toFixed(1)}% method=${heatBNoPos.method}`);
  // Đối chiếu với layout UV tốt đã biết: file thật NeckFix có UV pack đúng
  // (diện tích phủ = diện tích cộng dồn) -> overlap ~0%, không phải 100%.
  if (existsSync(join(MODELS, 'nhanvat2_NeckFix.glb'))) {
    const g = parseGLB(join(MODELS, 'nhanvat2_NeckFix.glb'));
    let best = null;
    for (const m of g.json.meshes) for (const pr of m.primitives) {
      const n = g.json.accessors[pr.attributes.POSITION].count;
      if (!best || n > best.n) best = { pr, n };
    }
    const pr = best.pr;
    const pArr = readAccessor(g, pr.attributes.POSITION);
    const uvArr = readAccessor(g, pr.attributes.TEXCOORD_0);
    const iArr = readAccessor(g, pr.indices);
    const t0 = Date.now();
    const heatReal = uvOverlapHeatmap(uvArr.data, Array.from(iArr.data), 256, pArr.data);
    check('tex M4: file thật NeckFix overlap ~0% (không phải 100% như bộ cũ)', heatReal.overlapPct < 1, `overlap=${heatReal.overlapPct.toFixed(2)}% union=${heatReal.unionArea.toFixed(3)} summed=${heatReal.summedArea.toFixed(3)}`);
    check('tex M4: file thật lưới 256 phân giải được >= 40% triangle', heatReal.votedTris / heatReal.triCount >= 0.4, `voted=${heatReal.votedTris}/${heatReal.triCount} (${(100 * heatReal.votedTris / heatReal.triCount).toFixed(0)}%)`);
    measured.overlapReal = { pct: +heatReal.overlapPct.toFixed(2), union: +heatReal.unionArea.toFixed(3), summed: +heatReal.summedArea.toFixed(3), votedPct: Math.round(100 * heatReal.votedTris / heatReal.triCount), ms: Date.now() - t0 };
  }
}

// (5) API code generator.
{
  const cfg = {
    rig: { modelUrl: '<URL>', animationType: 'biped', template: 'mixamo', includeFingers: true, heightMeters: 1.7 },
    animation: { rigTaskId: 'task_rig_001', actionIds: ['basic-states-12:basic_walk', 'combat-12:combat_attack'] },
    t2m: { prompt: 'nhảy lên và xoay người', mode: 'prime', duration: 5 },
  };
  const curl = generateApiCode(cfg, 'curl').code;
  check('codegen: curl chứa template mixamo + fingers + height 1.7', curl.includes('mixamo') && curl.includes('true') && curl.includes('1.7'));
  check('codegen: curl chứa action_ids đã chọn', curl.includes('basic-states-12:basic_walk') && curl.includes('combat-12:combat_attack'));
  check('codegen: curl chứa prompt + prime + duration 5', curl.includes('nhảy lên và xoay người') && curl.includes('prime') && curl.includes('5'));
  check('codegen: curl dùng placeholder key + cảnh báo, không key thật', curl.includes('MESHY_API_KEY') && curl.includes('WARNING'));
  const py = generateApiCode(cfg, 'python').code;
  check('codegen: python dùng requests.post + key từ env', py.includes('requests.post') && py.includes('MESHY_API_KEY'));
  const js = generateApiCode(cfg, 'js').code;
  check('codegen: js dùng fetch + Authorization Bearer', js.includes('fetch') && js.includes('Authorization'));
  const empty = generateApiCode({}, 'curl');
  check('codegen: không cấu hình -> empty', empty.empty === true);
}

// (6) Credit optimizer + ngân sách tháng.
{
  const plan = optimizePlan({ characters: [
    { id: 'c1', actions: ['a', 'b', 'c'], t2m: { mode: 'prime' } },
    { id: 'c2', actions: ['a', 'b', 'c'], t2m: null },
  ] }, 0);
  // 2 rig (10) + 2 check (2) + 1 Prime (10) + 6 action (6) = 28.
  check('opt: 2 char x 3 action + 1 Prime -> API đầy đủ 28 credit', plan.plans.find((p) => p.id === 'api_full').total === 28, `api=${plan.plans.find((p) => p.id === 'api_full').total}`);
  check('opt: rẻ nhất là web-first 16 credit (Prime 10 + 6 action)', plan.cheapest.id === 'web_first' && plan.cheapest.total === 16, `${plan.cheapest.id}=${plan.cheapest.total}`);
  check('opt: tiết kiệm 12 credit so với API đầy đủ', plan.savingsVsApiFull === 12);
  check('opt: rẻ nhất vừa gói Free 100', plan.cheapestFitsFree === true);
  const zero = optimizePlan({ characters: [{ id: 'c1', actions: [], t2m: null }] }, 0);
  check('opt: 1 char không action/T2M -> API đầy đủ 6 credit (5 rig + 1 check)', zero.plans.find((p) => p.id === 'api_full').total === 6, `api=${zero.plans.find((p) => p.id === 'api_full').total}`);
  const b1 = trackMonthlyUsage(95, 10);
  check('opt: dùng 95 + thêm 10 -> vượt 5 credit', b1.over === true && b1.overBy === 5 && b1.remaining === 0);
  const b2 = trackMonthlyUsage(85, 0);
  check('opt: dùng 85/100 -> cảnh báo sắp hết (≥80%)', b2.warn === true && b2.pct === 85);
  const b3 = trackMonthlyUsage(50, 0);
  check('opt: dùng 50/100 -> còn 50, không cảnh báo', b3.remaining === 50 && b3.warn === false);
}

// (7) Thư viện animation — tìm kiếm / lọc / yêu thích.
{
  const lib = buildPresetLibrary();
  check('lib: 82 preset (81 biped + 1 quadruped)', lib.total === 82 && lib.presets.length === 82, `total=${lib.total}`);
  const walk = filterPresets(lib.presets, { query: 'walk' });
  check('lib: tìm "walk" -> toàn kết quả chứa walk', walk.length > 0 && walk.every((p) => (`${p.name} ${p.id}`.toLowerCase().includes('walk'))), `n=${walk.length}`);
  const fighting = filterPresets(lib.presets, { category: 'Fighting' });
  check('lib: lọc category Fighting -> đúng category', fighting.length > 0 && fighting.every((p) => p.category === 'Fighting'), `n=${fighting.length}`);
  const quad = filterPresets(lib.presets, { rigType: 'quadruped' });
  check('lib: lọc rigType quadruped -> 1 preset (quad_walk)', quad.length === 1 && quad[0].id === 'quadruped:quad_walk');
  const short = filterPresets(lib.presets, { maxDuration: 2 });
  check('lib: lọc duration ≤ 2s -> toàn ≤ 2s', short.length > 0 && short.every((p) => p.duration <= 2), `n=${short.length}`);
  const fav = filterPresets(lib.presets, { favorites: new Set(['basic-states-12:basic_walk']) });
  check('lib: lọc yêu thích -> đúng 1 preset', fav.length === 1 && fav[0].id === 'basic-states-12:basic_walk');
  const none = filterPresets(lib.presets, { query: 'zzz-khong-co' });
  check('lib: tìm không có -> 0 kết quả', none.length === 0);
}

// (11a) Blend 2 preset.
{
  // Same duration for both clips so index j maps to the same time in both.
  const walk = generateProceduralClip({ ...findClipByKind('walk'), duration: 2.0 });
  const wave = generateProceduralClip({ ...findClipByKind('wave'), duration: 2.0 });
  const b0 = blendProceduralClips(walk, wave, 0);
  const maxDiff0 = Math.max(...b0.tracks.flatMap((t, i) => t.values.map((v, j) => Math.abs(v - (walk.tracks.find((x) => x.bone === t.bone && x.axis === t.axis)?.values[j] ?? 0)))));
  check('blend: w=0 -> bằng clip A', maxDiff0 < 1e-9, `maxDiff=${maxDiff0}`);
  const b1 = blendProceduralClips(walk, wave, 1);
  const maxDiff1 = Math.max(...b1.tracks.flatMap((t) => t.values.map((v, j) => Math.abs(v - (wave.tracks.find((x) => x.bone === t.bone && x.axis === t.axis)?.values[j] ?? 0)))));
  check('blend: w=1 -> bằng clip B', maxDiff1 < 1e-9, `maxDiff=${maxDiff1}`);
  const b5 = blendProceduralClips(walk, wave, 0.5);
  check('blend: w=0.5 giữ seam 0 (vòng lặp kín)', clipSeamError(b5) === 0);
  const dev = measureBlendDeviation(b5, walk, wave);
  check('blend: w=0.5 lệch góc > 0° so với 2 clip gốc', dev.maxDeg > 0, dev.summary);
  const dev0 = measureBlendDeviation(b0, walk, wave);
  check('blend: w=0 lệch 0° so với A', dev0.vsA.maxDeg < 1e-9, `vsA=${dev0.vsA.maxDeg}`);
  check('blend: tên clip ghi rõ trọng số 50%', b5.name.includes('50%'));
}

// (11b) Lịch sử task trong phiên.
{
  const h = createTaskHistoryLog();
  h.add({ taskId: 't1', kind: 'rig', state: 'succeeded', credits: 5, detail: '64 xương' });
  h.add({ taskId: 't2', kind: 'text_to_motion', state: 'succeeded', credits: 10 });
  h.add({ taskId: 't3', kind: 'export_glb', state: 'failed', credits: 0 });
  check('history: 3 task, tổng 15 credit', h.count() === 3 && h.totalCredits() === 15);
  check('history: lọc succeeded -> 2 task', h.byState('succeeded').length === 2);
  h.update('t3', { state: 'succeeded' });
  check('history: update trạng thái t3 -> succeeded', h.byState('succeeded').length === 3);
  const parsed = JSON.parse(h.toJSON());
  check('history: toJSON parse được, count 3, totalCredits 15', parsed.count === 3 && parsed.totalCredits === 15 && parsed.entries.length === 3);
}

// (12) MeshyRig mở rộng — skin theo độ dày cục bộ.
{
  const d = thicknessSkinDemo(200);
  check('thick: naive gán nhầm đỉnh bụng (>0)', d.naiveBellyWrong > 0, `naiveBellyWrong=${d.naiveBellyWrong}`);
  check('thick: thickness-aware đúng hơn naive', d.thickPct > d.naivePct, `naive=${d.naivePct.toFixed(1)}% thick=${d.thickPct.toFixed(1)}%`);
  check('thick: cải thiện > 5 điểm %', d.improvementPct > 5, `+${d.improvementPct.toFixed(1)}pp`);
  check('thick: thickness-aware còn ít đỉnh bụng gán nhầm hơn', d.thickBellyWrong < d.naiveBellyWrong, `${d.thickBellyWrong} < ${d.naiveBellyWrong}`);
  const bellyPts = [], legPts = [];
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    bellyPts.push([0.15 * Math.cos(a), 0.15 * Math.sin(a), 0]);
    legPts.push([0.16 + 0.03 * Math.cos(a), 0.3, 0.03 * Math.sin(a)]);
  }
  const bellyTh = estimateLocalThickness(bellyPts, [0, 0, 0], [0, 0, 1]);
  const legTh = estimateLocalThickness(legPts, [0.16, 0, 0], [0, 1, 0]);
  const mean = (arr) => arr.reduce((s, v) => s + v, 0) / arr.length;
  check('thick: độ dày bụng ~0.30 m, chân ~0.06 m (tỉ lệ ~5x)', approx(mean(bellyTh), 0.30, 0.01) && approx(mean(legTh), 0.06, 0.01), `bụng=${mean(bellyTh).toFixed(2)} chân=${mean(legTh).toFixed(2)}`);
}

// ---------- 13. Video-mocap bridge: landmarksToClip input guard ----------
// (Bug found in a real browser 2026-11-30: doVideoMocap passed the whole
// { frames, report } object from extractFromVideoFile into landmarksToClip,
// which then threw the cryptic "Cannot read properties of undefined
// (reading 'time')" at usedFrames[0].time. The controller now destructures;
// the guard below makes the same mistake fail loudly with the fix spelled
// out, instead of the cryptic error.)
{
  let threw = null;
  try { landmarksToClip({ frames: [], report: {} }, { id: 'x', name: 'x' }); } catch (e) { threw = e; }
  check('video: landmarksToClip({frames,report}) -> lỗi rõ "destructure {frames}"', threw && /destructure \{ frames \}/.test(threw.message), threw ? threw.message.slice(0, 80) : 'no throw');
  let threw2 = null;
  try { landmarksToClip([], { id: 'x', name: 'x' }); } catch (e) { threw2 = e; }
  check('video: landmarksToClip([]) -> lỗi rõ "at least 2 frames"', threw2 && /at least 2/.test(threw2.message));
}

// ================= 21. MESHY-FIX (2026-12-01): limbs gap/bones + FBX gate + source clips =================
import {
  limbGapSides, checkLimbsByBones, splitLocalRigErrors,
} from '../js/meshy-cloud.js';
import {
  buildSourceNameMap, remapClipTracks, animationClipToDescriptors, parseTrackName,
} from '../js/meshy-pipeline-sourceclips.js';

// Helper: vị trí rig-space (căn giữa X/Z, chân Y=0) + lấy mẫu kiểu trang
// (mỗi mesh lấy tối đa ~4000 đỉnh) + xương rig-space + track animation.
function loadGLBForFix(path) {
  const g = parseGLB(path);
  const worlds = nodeWorlds(g);
  const perPrim = []; // [{count}] theo thứ tự duyệt — để lấy mẫu như trang
  const worldPts = [];
  let tris = 0;
  g.json.meshes?.forEach((m, mi) => {
    m.primitives.forEach((p) => {
      const pos = readAccessor(g, p.attributes.POSITION);
      const idx = p.indices != null ? readAccessor(g, p.indices) : null;
      tris += (idx ? idx.count : pos.count) / 3;
      const nodeIdx = g.json.nodes.findIndex((n) => n.mesh === mi);
      const M = nodeIdx >= 0 ? worlds[nodeIdx] : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
      for (let i = 0; i < pos.count; i++) worldPts.push(applyMat(M, [pos.data[i * 3], pos.data[i * 3 + 1], pos.data[i * 3 + 2]]));
      perPrim.push({ count: pos.count });
    });
  });
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const p of worldPts) for (let k = 0; k < 3; k++) { if (p[k] < mn[k]) mn[k] = p[k]; if (p[k] > mx[k]) mx[k] = p[k]; }
  const cx = (mn[0] + mx[0]) / 2, cz = (mn[2] + mx[2]) / 2, fy = mn[1];
  const height = mx[1] - mn[1];
  const toRig = (p) => [p[0] - cx, p[1] - fy, p[2] - cz];
  const positions = worldPts.map(toRig);
  let sampled = [];
  let off = 0;
  for (const m of perPrim) {
    const step = Math.max(1, Math.floor(m.count / 4000));
    for (let i = 0; i < m.count; i += step) sampled.push(toRig(worldPts[off + i]));
    off += m.count;
  }
  const bbox = { min: [mn[0] - cx, 0, mn[2] - cz], max: [mx[0] - cx, height, mx[2] - cz], size: [mx[0] - mn[0], height, mx[2] - mn[2]] };
  const joints = {};
  for (const sk of g.json.skins || []) for (const ji of sk.joints || []) {
    const node = g.json.nodes[ji];
    const w = worlds[ji];
    joints[node.name] = toRig([w[12], w[13], w[14]]);
  }
  const animations = (g.json.animations || []).map((a) => ({
    name: a.name || '(unnamed)',
    tracks: (a.channels || []).map((ch) => {
      const nodeName = g.json.nodes[ch.target.node]?.name || `node${ch.target.node}`;
      const property = ch.target.path === 'rotation' ? 'quaternion' : ch.target.path === 'translation' ? 'position' : ch.target.path === 'scale' ? 'scale' : ch.target.path;
      return { node: nodeName, property };
    }),
  }));
  const boneNames = [];
  for (const sk of g.json.skins || []) for (const ji of sk.joints || []) boneNames.push(g.json.nodes[ji].name);
  return { positions, sampled, bbox, height, tris: Math.round(tris), joints, boneNames, animations };
}
function sliceAt(pts, bbox, height, lo, hi) {
  return pts.filter((p) => p[1] >= bbox.min[1] + lo * height && p[1] <= bbox.min[1] + hi * height);
}

{
  // --- 21a. limbGapSides trên biped tổng hợp ---
  const elbowGood = sliceAt(goodBiped.pts, goodBiped.bbox, 1.0, 0.58, 0.68);
  const gA = limbGapSides(elbowGood, 1.0);
  check('fix-limbs: biped tốt — tay tách cả 2 bên (khe hở ~5cm)', gA.leftSeparated && gA.rightSeparated && gA.leftGap >= 0.04 && gA.rightGap >= 0.04, `L gap=${(gA.leftGap * 100).toFixed(1)}cm/${gA.leftVerts}v R gap=${(gA.rightGap * 100).toFixed(1)}cm/${gA.rightVerts}v`);
  const kneeGood = sliceAt(goodBiped.pts, goodBiped.bbox, 1.0, 0.25, 0.35);
  const gL = limbGapSides(kneeGood, 1.0);
  check('fix-limbs: biped tốt — chân tách cả 2 bên (lát gối không có thân vẫn đo được)', gL.leftSeparated && gL.rightSeparated, `L=${gL.leftVerts}v R=${gL.rightVerts}v hasTorso=${gL.hasTorso}`);
  const fused = syntheticBiped({ fused: true });
  const elbowFused = sliceAt(fused.pts, fused.bbox, 1.0, 0.58, 0.68);
  const gAF = limbGapSides(elbowFused, 1.0);
  check('fix-limbs: biped tay dính thân — tay KHÔNG tách (khe hở 0)', !gAF.leftSeparated && !gAF.rightSeparated, `L gap=${gAF.leftGap} R gap=${gAF.rightGap}`);
  const kneeFused = sliceAt(fused.pts, fused.bbox, 1.0, 0.25, 0.35);
  const gLF = limbGapSides(kneeFused, 1.0);
  check('fix-limbs: biped chân dính (1 cột) — chân KHÔNG tách', !gLF.leftSeparated && !gLF.rightSeparated, `centralN=${gLF.centralN}`);
  // --- 21b. checkLimbsSeparated: phương pháp mới ---
  const limbsGood = checkLimbsSeparated(goodBiped.pts, goodBiped.bbox, 1.0, 'humanoid');
  check('fix-limbs: biped tốt pass bằng phép đo khe hở (method=gaps)', limbsGood.separated === true && limbsGood.method === 'gaps', limbsGood.detail);
  const limbsFused = checkLimbsSeparated(fused.pts, fused.bbox, 1.0, 'humanoid');
  check('fix-limbs: biped dính fail đúng (method=gaps, detail nêu tay dính)', limbsFused.separated === false && limbsFused.method === 'gaps' && /DÍNH/.test(limbsFused.detail), limbsFused.detail.slice(0, 120));
  // --- 21c. checkLimbsByBones ---
  const nv2Joints = {
    Hips: [0, 0.48, 0.03], Spine: [0, 0.57, 0.03], Neck: [0, 0.74, 0.02], Head: [0, 0.86, 0.01],
    LeftShoulder: [0.05, 0.70, 0.02], LeftArm: [0.17, 0.70, 0.02], LeftForeArm: [0.19, 0.55, 0.03], LeftHand: [0.24, 0.41, 0.04],
    RightShoulder: [-0.05, 0.70, 0.02], RightArm: [-0.17, 0.70, 0.02], RightForeArm: [-0.19, 0.55, 0.03], RightHand: [-0.24, 0.41, 0.04],
    LeftUpLeg: [0.10, 0.46, 0.03], LeftLeg: [0.11, 0.27, 0.04], LeftFoot: [0.10, 0.08, 0.03],
    RightUpLeg: [-0.10, 0.46, 0.03], RightLeg: [-0.11, 0.27, 0.04], RightFoot: [-0.10, 0.08, 0.03],
  };
  const boneNv2 = checkLimbsByBones(nv2Joints, 1.0);
  check('fix-limbs: xương kiểu nv2_Rigged — tay tách (tay/vai 4.8x), chân tách', boneNv2 && boneNv2.usable && boneNv2.separated === true && Math.abs(boneNv2.arms.ratio - 4.8) < 0.01, boneNv2?.detail);
  const bossJoints = {
    Root: [0, 0, 0], Hips: [0, 0.42, 0.02], Spine: [0, 0.56, 0.03], Chest: [0, 0.66, 0.05], Neck: [0, 0.74, 0.07], Head: [0, 0.78, 0.08],
    'Shoulder.L': [0.04, 0.70, 0.05], 'UpperArm.L': [0.18, 0.68, 0.06], 'LowerArm.L': [0.32, 0.45, 0.11], 'Hand.L': [0.35, 0.27, 0.14],
    'Shoulder.R': [-0.04, 0.70, 0.05], 'UpperArm.R': [-0.18, 0.68, 0.06], 'LowerArm.R': [-0.32, 0.45, 0.11], 'Hand.R': [-0.35, 0.27, 0.14],
    'UpperLeg.L': [0.16, 0.42, 0.07], 'LowerLeg.L': [0.16, 0.20, 0.06], 'Foot.L': [0.16, 0.05, 0.07],
    'UpperLeg.R': [-0.16, 0.42, 0.07], 'LowerLeg.R': [-0.16, 0.20, 0.06], 'Foot.R': [-0.16, 0.05, 0.07],
  };
  const boneBoss = checkLimbsByBones(bossJoints, 1.0);
  check('fix-limbs: xương kiểu boss1 (.L/.R) — tay tách (8.75x), chân tách', boneBoss && boneBoss.separated === true && Math.abs(boneBoss.arms.ratio - 8.75) < 0.01, boneBoss?.detail);
  const fusedJoints = {
    Hips: [0, 0.48, 0], Spine: [0, 0.57, 0], Neck: [0, 0.74, 0], Head: [0, 0.86, 0],
    LeftShoulder: [0.05, 0.70, 0], LeftArm: [0.06, 0.70, 0], LeftForeArm: [0.06, 0.55, 0], LeftHand: [0.06, 0.41, 0],
    RightShoulder: [-0.05, 0.70, 0], RightArm: [-0.06, 0.70, 0], RightForeArm: [-0.06, 0.55, 0], RightHand: [-0.06, 0.41, 0],
    LeftUpLeg: [0.02, 0.46, 0], LeftLeg: [0.02, 0.27, 0], LeftFoot: [0.02, 0.08, 0],
    RightUpLeg: [-0.02, 0.46, 0], RightLeg: [-0.02, 0.27, 0], RightFoot: [-0.02, 0.08, 0],
  };
  const boneFused = checkLimbsByBones(fusedJoints, 1.0);
  check('fix-limbs: xương tay dính thân (tay/vai ~1.2x) — fail đúng', boneFused && boneFused.separated === false && boneFused.arms.ratio < 1.5, boneFused?.detail);
  check('fix-limbs: thiếu xương -> null (rơi về đo khe hở)', checkLimbsByBones({ Hips: [0, 0.5, 0] }, 1.0) === null);
  // Xương thắng hình học dính: file rigged nhưng mesh tay áp thân vẫn pass.
  const limbsBoneWins = checkLimbsSeparated(fused.pts, fused.bbox, 1.0, 'humanoid', { joints: nv2Joints });
  check('fix-limbs: có xương tách thật + mesh dính -> pass bằng xương (method=bones)', limbsBoneWins.separated === true && limbsBoneWins.method === 'bones', limbsBoneWins.detail.slice(0, 100));
  // --- 21d. splitLocalRigErrors: cổng FBX ---
  const fbxOnly = validateRigRequest({ animationType: 'biped', skeletonTemplate: 'meshyrig', includeFingers: false, handType: 'normal', heightMeters: 1.7, tris: 41882, fileFormat: 'fbx', fileSizeBytes: 6531724, faces: 41882, hasDraco: false, hasTexture: true, assetType: 'normal', characterCount: 1, facing: '+z' });
  const splitFbx = splitLocalRigErrors(fbxOnly.errors);
  check('fix-fbx: FBX chỉ lỗi invalid_file_format -> local advisory, không blocking', splitFbx.blocking.length === 0 && splitFbx.advisory.some((e) => e.code === 'invalid_file_format' && /local/.test(e.localNote || '')), `blocking=${splitFbx.blocking.length} advisory=${splitFbx.advisory.map((e) => e.code).join(',')}`);
  const fbxMulti = validateRigRequest({ animationType: 'biped', skeletonTemplate: 'meshyrig', includeFingers: false, handType: 'normal', heightMeters: 1.7, tris: 50000, fileFormat: 'fbx', fileSizeBytes: 1000000, faces: 50000, hasDraco: false, hasTexture: true, assetType: 'multi-character', characterCount: 2, facing: '+z' });
  const splitMulti = splitLocalRigErrors(fbxMulti.errors);
  check('fix-fbx: FBX + multi-character -> multi-char vẫn blocking, FBX vẫn advisory', splitMulti.blocking.some((e) => e.code === 'multiple_characters') && splitMulti.advisory.some((e) => e.code === 'invalid_file_format'), `blocking=${splitMulti.blocking.map((e) => e.code).join(',')}`);
  const relief = validateRigRequest({ animationType: 'biped', skeletonTemplate: 'meshyrig', includeFingers: false, handType: 'normal', heightMeters: 1.7, tris: 50000, fileFormat: 'glb', fileSizeBytes: 1000000, faces: 50000, hasDraco: false, hasTexture: true, assetType: 'bas-relief', characterCount: 1, facing: '+z' });
  check('fix-fbx: bas-relief vẫn blocking local', splitLocalRigErrors(relief.errors).blocking.some((e) => e.code === 'bas_relief_rejected'));
  // --- 21e. runRiggingCheck: advisory-only vs chặn local ---
  const baseFacts = { characterCount: 1, type: 'humanoid', upright: true, limbsSeparated: true, limbsDetail: 'ok', onPlatform: false, platformDetail: 'ok', facing: { axis: '+z', detail: 'ok' }, tris: 50000, triOk: true, triDetail: 'ok' };
  const rcLimbs = runRiggingCheck({ ...baseFacts, limbsSeparated: false, limbsDetail: 'tay dính' });
  check('fix-display: chỉ fail limbs -> advisoryOnly, không chặn local', rcLimbs.riggable === false && rcLimbs.advisoryOnly === true && rcLimbs.localBlocking.length === 0, `advisoryOnly=${rcLimbs.advisoryOnly}`);
  const rcFacing = runRiggingCheck({ ...baseFacts, facing: { axis: '+x', detail: 'x' } });
  check('fix-display: chỉ fail facing -> advisoryOnly', rcFacing.advisoryOnly === true && rcFacing.errorCode === 'facing_wrong');
  const rcMulti = runRiggingCheck({ ...baseFacts, characterCount: 2 });
  check('fix-display: 2 nhân vật -> chặn local (multiple_characters)', rcMulti.advisoryOnly === false && rcMulti.localBlockingCodes.includes('multiple_characters'));
  const rcTris = runRiggingCheck({ ...baseFacts, tris: 400000, triOk: false, triDetail: 'over' });
  check('fix-display: 400k tris -> chặn local (too_many_faces)', rcTris.advisoryOnly === false && rcTris.localBlockingCodes.includes('too_many_faces'));
  // --- 21f. source clips: parse + map tên xương ---
  check('fix-src: parseTrackName("Shoulder.L.quaternion")', (() => { const p = parseTrackName('Shoulder.L.quaternion'); return p.node === 'Shoulder.L' && p.property === 'quaternion'; })());
  check('fix-src: parseTrackName("Hips.position")', (() => { const p = parseTrackName('Hips.position'); return p.node === 'Hips' && p.property === 'position'; })());
  const fakeClip = { name: 'Test', duration: 2, tracks: [{ name: 'Hips.quaternion', times: [0, 1], values: [0, 0, 0, 1, 0, 0, 0, 1] }, { name: 'LeftHand.quaternion', times: [0, 1], values: [0, 0, 0, 1, 0, 0, 0, 1] }] };
  const desc = animationClipToDescriptors(fakeClip);
  check('fix-src: animationClipToDescriptors tách node/property', desc.tracks[0].node === 'Hips' && desc.tracks[0].property === 'quaternion' && desc.tracks.length === 2);
  const mapMixamo = buildSourceNameMap(['Hips', 'Spine', 'LeftArm', 'LeftHand', 'RightHand', 'Root'], MIXAMO_CORE_BONES);
  check('fix-src: map Mixamo->Mixamo giữ tên (Root rớt vì rig mới không có)', mapMixamo.nameMap.Hips === 'Hips' && mapMixamo.nameMap.LeftArm === 'LeftArm' && mapMixamo.droppedSourceBones.includes('Root'), JSON.stringify(mapMixamo.nameMap));
  const remapped = remapClipTracks(desc, mapMixamo.nameMap);
  check('fix-src: remap clip giữ 2 track, 0 rớt', remapped.ok && remapped.keptTracks === 2 && remapped.droppedTracks === 0);
  const remappedDrop = remapClipTracks({ name: 'X', duration: 1, tracks: [{ node: 'Root', property: 'position', times: [0], values: [0, 0, 0] }] }, mapMixamo.nameMap);
  check('fix-src: clip chỉ có track Root -> ok=false (không bịa track)', remappedDrop.ok === false && remappedDrop.droppedNodes.some((d) => d.node === 'Root'));
}

// --- 21g. File thật: limbs + xương + clip gốc ---
if (existsSync(join(MODELS, 'nhanvat2_1.glb'))) {
  const a = loadGLBForFix(join(MODELS, 'nhanvat2_1.glb'));
  const limbs = checkLimbsSeparated(a.positions, a.bbox, a.height, 'humanoid');
  check('fix-real: nv2_1 mesh-only — tay áp thân (0/0 khe hở), chân tách -> limbs fail đúng', limbs.separated === false && limbs.method === 'gaps' && limbs.arms.leftVerts === 0 && limbs.arms.rightVerts === 0 && limbs.legs.leftSeparated && limbs.legs.rightSeparated, limbs.detail.slice(0, 140));
  const limbsS = checkLimbsSeparated(a.sampled, a.bbox, a.height, 'humanoid');
  check('fix-real: nv2_1 bản sampled (như trang) — cùng kết luận limbs fail', limbsS.separated === false && limbsS.method === 'gaps', limbsS.detail.slice(0, 80));
  measured.nv2_1_limbs_fix = { method: limbs.method, arms: limbs.arms, legs: limbs.legs };
}
if (existsSync(join(MODELS, 'nhanvat2_Rigged.glb'))) {
  const a = loadGLBForFix(join(MODELS, 'nhanvat2_Rigged.glb'));
  const bone = checkLimbsByBones(a.joints, a.height);
  check('fix-real: nv2_Rigged — xương chứng minh tay/chân tách -> pass', bone && bone.separated === true, bone?.detail);
  const limbs = checkLimbsSeparated(a.positions, a.bbox, a.height, 'humanoid', { joints: a.joints });
  check('fix-real: nv2_Rigged checkLimbsSeparated dùng xương (method=bones)', limbs.separated === true && limbs.method === 'bones', limbs.detail.slice(0, 100));
  const facts = measureRiggingCheckFacts(a.positions, a.bbox, a.height, a.tris, 1, { joints: a.joints });
  const rc = runRiggingCheck(facts);
  check('fix-real: nv2_Rigged Rigging Check pass hết limbs (chỉ còn check khác nếu có)', facts.limbsSeparated === true && facts.limbsMethod === 'bones' && rc.checks.find((c) => c.id === 'limbs').status === 'pass', `failed=${rc.failedCount} (${rc.checks.filter((c) => c.status === 'fail').map((c) => c.id).join(',')})`);
  measured.nv2_rigged_limbs_fix = { method: facts.limbsMethod, riggable: rc.riggable, failed: rc.checks.filter((c) => c.status === 'fail').map((c) => c.id) };
}
if (existsSync(join(MODELS, 'nhanvat3_NeckFix.glb'))) {
  const a = loadGLBForFix(join(MODELS, 'nhanvat3_NeckFix.glb'));
  const limbs = checkLimbsSeparated(a.positions, a.bbox, a.height, 'humanoid');
  check('fix-real: nv3_NeckFix mesh-only — tay áp thân -> limbs fail đúng (chân tách)', limbs.separated === false && limbs.method === 'gaps' && limbs.legs.leftSeparated && limbs.legs.rightSeparated, limbs.detail.slice(0, 140));
  const limbsS = checkLimbsSeparated(a.sampled, a.bbox, a.height, 'humanoid');
  check('fix-real: nv3_NeckFix bản sampled — cùng kết luận limbs fail', limbsS.separated === false, limbsS.detail.slice(0, 80));
  measured.nv3_limbs_fix = { method: limbs.method, arms: limbs.arms, legs: limbs.legs };
}
const BOSS1_PATH = join(homedir(), 'workspace', 'boss1-smooth', 'boss1_rigged_14clips_SMOOTHED.glb');
if (existsSync(BOSS1_PATH)) {
  const a = loadGLBForFix(BOSS1_PATH);
  const bone = checkLimbsByBones(a.joints, a.height);
  check('fix-real: boss1 — xương chứng minh tay/chân tách -> pass', bone && bone.separated === true, bone?.detail);
  const limbsGap = checkLimbsSeparated(a.positions, a.bbox, a.height, 'humanoid');
  check('fix-real: boss1 hình học thuần — tay áp thân nên limbs fail (đúng, vì không có xương)', limbsGap.separated === false && limbsGap.method === 'gaps', limbsGap.detail.slice(0, 100));
  check('fix-real: boss1 có đúng 14 clip gốc', a.animations.length === 14, `clips=${a.animations.length}`);
  const map = buildSourceNameMap(a.boneNames, MIXAMO_CORE_BONES);
  const remappedAll = a.animations.map((an) => {
    const tracks = an.tracks.map((t) => ({ node: t.node, property: t.property, times: [0, 1], values: [0, 0, 0, 1] }));
    return remapClipTracks({ name: an.name, duration: 1, tracks }, map.nameMap);
  });
  const okCount = remappedAll.filter((r) => r.ok).length;
  check('fix-real: boss1 14/14 clip gốc remap được lên xương Mixamo (Root rớt, xương còn lại map đủ)', okCount === 14, `ok=${okCount}/14 droppedNodes=${JSON.stringify([...new Set(remappedAll.flatMap((r) => r.droppedNodes.map((d) => d.node)))])}`);
  check('fix-real: boss1 map tên xương nguồn -> Mixamo (UpperArm.L->LeftArm, Root rớt)', map.nameMap['UpperArm.L'] === 'LeftArm' && map.droppedSourceBones.includes('Root'), JSON.stringify(map.nameMap));
  measured.boss1_fix = { boneSeparated: bone?.separated, clips: a.animations.length, remappedOk: okCount, droppedBones: map.droppedSourceBones };
}
// thandieu FBX: cần FBXLoader (three) — import động theo đường tuyệt đối như recompute-node.mjs
const THANDIEU_PATH = join(homedir(), 'workspace', 'user', 'files', 'thandieu-Mixamo.fbx');
if (existsSync(THANDIEU_PATH)) {
  const THREE = await import('/home/hatch/workspace/basicrig-human-test/node_modules/three/build/three.module.js');
  const { FBXLoader } = await import('/home/hatch/workspace/basicrig-human-test/node_modules/three/examples/jsm/loaders/FBXLoader.js');
  const { readFileSync } = await import('node:fs');
  const buf = readFileSync(THANDIEU_PATH);
  const group = new FBXLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), THANDIEU_PATH);
  group.updateMatrixWorld(true);
  const worldPts = [];
  const perMesh = [];
  const v = new THREE.Vector3();
  group.traverse((o) => {
    if (!o.isMesh && !o.isSkinnedMesh) return;
    const pos = o.geometry.attributes.position;
    if (!pos) return;
    for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld); worldPts.push([v.x, v.y, v.z]); }
    perMesh.push({ count: pos.count });
  });
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const p of worldPts) for (let k = 0; k < 3; k++) { if (p[k] < mn[k]) mn[k] = p[k]; if (p[k] > mx[k]) mx[k] = p[k]; }
  const cx = (mn[0] + mx[0]) / 2, cz = (mn[2] + mx[2]) / 2, fy = mn[1];
  const height = mx[1] - mn[1];
  const toRig = (p) => [p[0] - cx, p[1] - fy, p[2] - cz];
  const positions = worldPts.map(toRig);
  let sampled = [];
  let off = 0;
  for (const m of perMesh) {
    const step = Math.max(1, Math.floor(m.count / 4000));
    for (let i = 0; i < m.count; i += step) sampled.push(toRig(worldPts[off + i]));
    off += m.count;
  }
  const bbox = { min: [mn[0] - cx, 0, mn[2] - cz], max: [mx[0] - cx, height, mx[2] - cz], size: [mx[0] - mn[0], height, mx[2] - mn[2]] };
  const limbs = checkLimbsSeparated(positions, bbox, height, 'humanoid');
  check('fix-real: thandieu — tay TRÁI tách, tay PHẢI dính -> fail đúng, detail nêu rõ bên', limbs.separated === false && limbs.method === 'gaps' && limbs.arms.leftSeparated === true && limbs.arms.rightSeparated === false && /trái tách/.test(limbs.detail) && /phải DÍNH/.test(limbs.detail), limbs.detail.slice(0, 160));
  const limbsS = checkLimbsSeparated(sampled, bbox, height, 'humanoid');
  check('fix-real: thandieu bản sampled — vẫn 1 tay tách / 1 tay dính', limbsS.separated === false && limbsS.arms.leftSeparated === true && limbsS.arms.rightSeparated === false, limbsS.detail.slice(0, 120));
  check('fix-real: thandieu chân tách cả 2 bên (lỗi limbs KHÔNG phải do áo choàng)', limbs.legs.leftSeparated === true && limbs.legs.rightSeparated === true, JSON.stringify(limbs.legs));
  measured.thandieu_limbs_fix = { method: limbs.method, arms: limbs.arms, legs: limbs.legs };
}

console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
writeFileSync(join(__dirname, 'test-meshy-pipeline.json'), JSON.stringify({ pass, fail, failed, measured }, null, 2) + '\n');
if (fail) process.exitCode = 1;
