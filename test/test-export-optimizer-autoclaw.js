// test-export-optimizer-autoclaw.js — test js/export-optimizer-autoclaw.js
// (pure AutoClaw loop: measure -> optimize -> re-measure -> rollback).
// 1) Synthetic fixtures (full default pipeline, tight-gate rollback,
//    mesh step via lod.js decimate, unknown/hook steps).
// 2) REAL boss1 GLB (READ-ONLY): constant step over all 14 clips +
//    full default pipeline on the real Walk clip with FK wrist gate.
// Writes test/test-export-optimizer-autoclaw.json. Run: node test/test-export-optimizer-autoclaw.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_GATES, DEFAULT_STEPS, checkGates, optimizeWithGates,
} from '../js/export-optimizer-autoclaw.js';
import { analyzeGLB, estimateClipsBytes } from '../js/export-optimizer-core.js';

const HOME = process.env.HOME;
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-export-optimizer-autoclaw.json');
const BOSS1 = path.resolve(HOME, 'workspace/user/files/boss1_rigged_14clips_14_1ua3.glb');

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

function quatZ(deg) {
  const r = (deg * Math.PI) / 180 / 2;
  return [0, 0, Math.sin(r), Math.cos(r)];
}
function makeSwingClip() {
  const times = [];
  const rot = [];
  for (let i = 0; i <= 30; i++) {
    times.push(i / 30);
    rot.push(...quatZ(90 * Math.sin((i / 30) * Math.PI)));
  }
  return {
    name: 'Swing', duration: 1,
    rest: {
      'UpperArm.R': { translation: [0.2, 0.4, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      Hips: { translation: [0, 1, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    },
    tracks: [
      { node: 'UpperArm.R', path: 'rotation', times: [...times], values: rot, itemSize: 4 },
      { node: 'Hips', path: 'translation', times: [...times], values: times.flatMap((t) => [0, 0.05 * Math.sin(t * Math.PI * 2), 0]), itemSize: 3 },
      { node: 'UpperArm.R', path: 'scale', times: [...times], values: times.flatMap(() => [1, 1, 1]), itemSize: 3 },
      { node: 'Hips', path: 'scale', times: [...times], values: times.flatMap(() => [1, 1, 1]), itemSize: 3 },
    ],
  };
}
const SKELETON = {
  nodes: [
    { name: 'Root', parent: null, translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    { name: 'Hips', parent: 'Root', translation: [0, 1, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    { name: 'UpperArm.R', parent: 'Hips', translation: [0.2, 0.4, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    { name: 'Hand.R', parent: 'UpperArm.R', translation: [0, -0.5, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  ],
  wristNodes: ['Hand.R'],
};
const stepById = (rep, id) => rep.report.steps.find((s) => s.id === id);

// ---------- checkGates ----------
console.log('=== checkGates ===');
{
  const ok = checkGates({ maxAngleErrDeg: 0.1, maxPosErrMm: 0.5, wristMeasured: true, wristTravelKeptPct: 99.5 });
  check('checkGates: inside gates -> pass, wrist checked', ok.pass === true && ok.wristChecked === true);
  const bad = checkGates({ maxAngleErrDeg: 0.6, maxPosErrMm: 0.5, wristMeasured: true, wristTravelKeptPct: 99.5 });
  check('checkGates: angle over gate -> fail with reason', bad.pass === false && /0.6/.test(bad.failures.join('')));
  const noWrist = checkGates({ maxAngleErrDeg: 0.1, maxPosErrMm: 0.5, wristMeasured: false, wristTravelKeptPct: null });
  check('checkGates: no skeleton -> wrist NOT claimed as passed (wristChecked=false)',
    noWrist.pass === true && noWrist.wristChecked === false);
  const lowWrist = checkGates({ maxAngleErrDeg: 0.1, maxPosErrMm: 0.5, wristMeasured: true, wristTravelKeptPct: 90 });
  check('checkGates: wrist kept 90% < 98% -> fail', lowWrist.pass === false && /cổ tay/.test(lowWrist.failures.join('')));
}

// ---------- full default pipeline (synthetic) ----------
console.log('=== optimizeWithGates: full default pipeline (synthetic) ===');
{
  const clip = makeSwingClip();
  const before = estimateClipsBytes([clip]);
  const out = optimizeWithGates({ clips: [clip], skeleton: SKELETON }, DEFAULT_STEPS, {});
  check('pipeline: returns same clip count', out.clips.length === 1);
  check('pipeline: constant step passes and removes 2 channels',
    stepById(out, 'constant').status === 'pass' && stepById(out, 'constant').detail.removedChannels === 2);
  // NOTE: quantize honestly ROLLS BACK here — after reduce the cumulative
  // error is already 0.493 deg, and float16 adds 0.027 deg, pushing the
  // total over the 0.5 deg gate. The loop measures against the ORIGINAL,
  // so it refuses to stack errors past the gate. That is the feature.
  check('pipeline: constant/reduce/resample pass, quantize rolls back (cumulative error over gate)',
    stepById(out, 'constant').status === 'pass' && stepById(out, 'reduce').status === 'pass'
    && stepById(out, 'resample').status === 'pass' && stepById(out, 'quantize').status === 'rollback',
    out.report.steps.map((s) => `${s.id}:${s.status}`).join(', '));
  check('pipeline: total bytes saved > 0', out.report.bytesSaved > 0, `saved ${out.report.bytesSaved} B of ${before} B`);
  check('pipeline: final quality inside default gates (0.5 deg / 1 mm)',
    out.qualityVsOriginal.maxAngleErrDeg <= 0.5 && out.qualityVsOriginal.maxPosErrMm <= 1,
    `angle=${out.qualityVsOriginal.maxAngleErrDeg.toFixed(4)} deg pos=${out.qualityVsOriginal.maxPosErrMm.toFixed(3)} mm`);
  check('pipeline: wrist gate measured and kept >= 98%',
    out.qualityVsOriginal.wristTravelKeptPct >= 98, `${out.qualityVsOriginal.wristTravelKeptPct?.toFixed(2)}%`);
  check('pipeline: qualityPreserved true + verdict says so honestly',
    out.report.qualityPreserved === true && /Giữ chất lượng trong cổng/.test(out.report.verdict));
}

// ---------- tight gates -> rollback ----------
console.log('=== optimizeWithGates: tight gates force rollback ===');
{
  const clip = makeSwingClip();
  const out = optimizeWithGates({ clips: [clip], skeleton: SKELETON }, DEFAULT_STEPS, { maxAngleErrDeg: 0.01, maxPosErrMm: 0.01 });
  const red = stepById(out, 'reduce');
  check('tight gates (0.01 deg): reduce step ROLLS BACK', red.status === 'rollback', `status=${red.status}`);
  check('tight gates: rollback reason names the gate + measured value',
    /rớt cổng/.test(red.reason) && /0.0/.test(red.reason), red.reason);
  check('tight gates: constant step still passes (exactly 0 error)',
    stepById(out, 'constant').status === 'pass');
  check('tight gates: final quality is inside the tight gates (rollback restored it)',
    out.qualityVsOriginal.maxAngleErrDeg <= 0.01 && out.qualityVsOriginal.maxPosErrMm <= 0.01,
    `angle=${out.qualityVsOriginal.maxAngleErrDeg.toFixed(4)} deg pos=${out.qualityVsOriginal.maxPosErrMm.toFixed(4)} mm`);
  check('tight gates: report lists reduce in rolledBackSteps',
    out.report.rolledBackSteps.includes('reduce'), out.report.rolledBackSteps.join(','));
  check('tight gates: verdict admits rollbacks instead of claiming full success',
    /rollback/.test(out.report.verdict), out.report.verdict.slice(0, 120));
  check('tight gates: quantize step also rolls back (float16 error 0.027 deg > 0.01)',
    stepById(out, 'quantize').status === 'rollback');
}

// ---------- mesh step: REAL boss1 mesh (reused lod.js decimate) ----------
// A flat toy grid trips lod.js's own deviation gate (p95 25% on a 50-tri
// plane), so the mesh step is tested on the real boss1 mesh instead:
// 50,000 -> ~25,000 tris, deviation mean 0.045% / p95 0.329% of height.
console.log('=== optimizeWithGates: mesh step (real boss1 mesh) ===');
if (fs.existsSync(BOSS1)) {
  const { parseGLBBytes, readAccessorValues } = await import('../js/export-optimizer-core.js');
  const g = parseGLBBytes(fs.readFileSync(BOSS1));
  const prim = g.json.meshes[0].primitives[0];
  const pos = readAccessorValues(g, prim.attributes.POSITION).data;
  const idx = readAccessorValues(g, prim.indices).data;
  let mn = Infinity, mx = -Infinity;
  for (let i = 1; i < pos.length; i += 3) { mn = Math.min(mn, pos[i]); mx = Math.max(mx, pos[i]); }
  const height = mx - mn;
  const mesh = { positions: new Float32Array(pos), indices: new Uint32Array(idx), triangles: idx.length / 3, vertices: pos.length / 3, hasNormals: true, hasUVs: true, hasSkin: true };
  const out = optimizeWithGates(
    { clips: [], mesh },
    [{ id: 'mesh', label: 'Decimate mesh 50%', params: { keep: 0.5, height } }],
  );
  const m = stepById(out, 'mesh');
  check('mesh step (boss1): passes deviation gate', m.status === 'pass', `status=${m.status} ${m.reason || ''}`);
  check('mesh step (boss1): triangles 50,000 -> ~25,000',
    out.mesh.triangles > 20000 && out.mesh.triangles < 30000, `-> ${out.mesh.triangles}`);
  check('mesh step (boss1): deviation p95 within lod threshold (<= 0.5% of height)',
    m.detail.deviation.p95Pct <= 0.5, `p95=${m.detail.deviation.p95Pct.toFixed(4)}% mean=${m.detail.deviation.meanPct.toFixed(4)}%`);
  check('mesh step (boss1): bytes saved > 0', out.report.bytesSaved > 0, `saved ${out.report.bytesSaved} B`);
} else {
  console.log('SKIP mesh step: boss1 file missing');
}

// ---------- unknown + hook steps ----------
console.log('=== optimizeWithGates: unknown / hook steps ===');
{
  const out = optimizeWithGates({ clips: [makeSwingClip()] },
    [{ id: 'draco', label: 'Draco (not available)' }],
  );
  check('unknown step without hook/mesh: skipped, not a crash',
    stepById(out, 'draco').status === 'skipped' && out.clips.length === 1);
  const out2 = optimizeWithGates({ clips: [makeSwingClip()] },
    [{ id: 'texture', label: 'Texture resize' }],
    {},
    { texture: () => ({ skipped: true, skipReason: 'cần canvas trình duyệt — không chạy trong Node' }) },
  );
  check('hook step that skips: status skipped with hook reason',
    stepById(out2, 'texture').status === 'skipped' && /canvas/.test(stepById(out2, 'texture').reason));
  const out3 = optimizeWithGates({ clips: [makeSwingClip()] },
    [{ id: 'explode', label: 'Step that throws' }],
    {},
    { explode: () => { throw new Error('boom'); } },
  );
  check('hook step that throws: rolls back, clips intact',
    stepById(out3, 'explode').status === 'rollback' && out3.clips[0].tracks.length === 4);
}

// ---------- real boss1 GLB ----------
console.log('=== optimizeWithGates: real boss1 GLB ===');
if (fs.existsSync(BOSS1)) {
  const a = analyzeGLB(fs.readFileSync(BOSS1));
  // (a) constant step over ALL 14 clips — fast, no keyframe work.
  const all = optimizeWithGates({ clips: a.clips, skeleton: a.skeleton }, [{ id: 'constant' }]);
  check('boss1 all 14 clips: constant step passes, saves 488,888 B of animation bytes',
    stepById(all, 'constant').status === 'pass' && all.report.bytesSaved === 488888,
    `saved=${all.report.bytesSaved} B (anim 583,440 -> ${583440 - all.report.bytesSaved})`);
  check('boss1 all 14 clips: final quality exactly 0 (rest-equal removals only)',
    all.qualityVsOriginal.maxAngleErrDeg === 0 && all.qualityVsOriginal.maxPosErrMm === 0);
  check('boss1 all 14 clips: verdict honest (quality preserved, no rollback)',
    all.report.qualityPreserved === true && all.report.rolledBackSteps.length === 0);
  // (b) full default pipeline on the real Walk clip, FK wrist gate on.
  const walk = a.clips.find((c) => c.name === 'Walk');
  const w = optimizeWithGates({ clips: [walk], skeleton: a.skeleton }, DEFAULT_STEPS, {});
  console.log('    Walk pipeline:', w.report.steps.map((s) => `${s.id}:${s.status}`).join(' | '),
    `| bytes ${w.report.totalBytesBefore} -> ${w.report.totalBytesAfter} (saved ${w.report.bytesSaved})`,
    `| angle ${w.qualityVsOriginal.maxAngleErrDeg.toFixed(4)} deg pos ${w.qualityVsOriginal.maxPosErrMm.toFixed(3)} mm`,
    `| wrist kept ${w.qualityVsOriginal.wristTravelKeptPct?.toFixed(2)}%`);
  check('boss1 Walk full pipeline: quality preserved, wrist kept >= 98%',
    w.report.qualityPreserved === true && (w.qualityVsOriginal.wristTravelKeptPct || 0) >= 98);
  check('boss1 Walk full pipeline: bytes saved > 28,644 (constant step alone)',
    w.report.bytesSaved > 28644, `saved ${w.report.bytesSaved} B`);
  check('boss1 Walk full pipeline: verdict does not claim what numbers deny',
    /Giữ chất lượng trong cổng/.test(w.report.verdict) === w.report.qualityPreserved);
} else {
  console.log('SKIP real boss1: file missing');
}

console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
fs.writeFileSync(OUT, JSON.stringify({ pass, fail, date: new Date().toISOString() }, null, 2));
console.log('Wrote ' + OUT);
if (fail) process.exitCode = 1;
