// test-finish-p1.js — tests for P1 (3 placeholder pages rebuilt 2026-11-30).
// 1) Pure logic (Node, no DOM/THREE): js/landscape-core.js, js/physics-core.js,
//    js/pipeline-core.js (+ js/lod.js decimate reused by the pipeline).
//    Every physics lab: simulated value vs closed-form analytic within
//    tolerance. Every pipeline step helper: ordering + cleaning.
// 2) Static page checks (read the HTML as text): the 3 pages contain the
//    real controls (no "coming soon" / "đang xây dựng" placeholder text),
//    index.html cards no longer say "đang xây dựng", i18n homeCloneNote
//    no longer says "đang xây dựng".
// Browser behaviour (three.js render, clicks, GLB import/export) is NOT
// covered here — it is verified by the real-browser probe in
// ~/workspace/finish-leftovers-test/p1/ (see REPORT.md there).
// Writes test/test-finish-p1.json. Run: node test/test-finish-p1.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRESETS, PRESET_IDS, presetParams, generateHeightfield, heightAtWorld,
  colorize, buildTerrainGeometry, placeTrees, mulberry32 } from '../js/landscape-core.js';
import { LABS, LAB_IDS, DEFAULTS, G,
  projectileState, projectileStep, projectileAnalytic,
  pendulumState, pendulumStep, pendulumAnalytic,
  springState, springStep, springAnalytic, springEnergy,
  collisionAnalytic, collisionState, collisionStep,
  freefallState, freefallStep, freefallAnalytic,
  inclineState, inclineStep, inclineAnalytic,
  waveY, waveAnalytic, lensAnalytic, circuitAnalytic,
  circularState, circularStep, circularAnalytic,
  frictionState, frictionStep, frictionAnalytic,
  forcesAnalytic } from '../js/physics-core.js';
import { PIPELINE_STEPS, STEP_IDS, stepUnlocked, nextStep, cleanGeometry,
  summarizeStats, diffStats } from '../js/pipeline-core.js';
import { decimate, generateLODs } from '../js/lod.js';
import { I18N } from '../js/i18n.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const OUT = path.join(DIR, 'test-finish-p1.json');
let pass = 0, fail = 0;
const results = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, tol) => Math.abs(a - b) <= tol;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// ---------- Landscape core ----------
{
  check('landscape: 5 presets', PRESET_IDS.length === 5, PRESET_IDS.join(','));
  const p = presetParams('mountain');
  check('landscape: preset mountain heightScale=26', p.heightScale === 26);
  const hf1 = generateHeightfield({ ...presetParams('hills'), size: 32 });
  const hf2 = generateHeightfield({ ...presetParams('hills'), size: 32 });
  check('landscape: same seed => identical heightfield', hf1.heights.every((v, i) => v === hf2.heights[i]));
  const hf3 = generateHeightfield({ ...presetParams('hills'), size: 32, seed: 7 });
  check('landscape: different seed => different heightfield', !hf1.heights.every((v, i) => v === hf3.heights[i]));
  check('landscape: heights finite, min<max', Number.isFinite(hf1.min) && Number.isFinite(hf1.max) && hf1.min < hf1.max, `min=${hf1.min.toFixed(2)} max=${hf1.max.toFixed(2)}`);
  check('landscape: mountain taller than plain',
    generateHeightfield({ ...presetParams('mountain'), size: 32 }).max > generateHeightfield({ ...presetParams('plain'), size: 32 }).max);
  const geo = buildTerrainGeometry(hf1.heights, 32, 120);
  check('landscape: geometry 32x32 => 2048 tris, 1089 verts', geo.triangles === 2048 && geo.vertices === 1089, `${geo.triangles} tris`);
  check('landscape: indices in range', geo.indices.every((i) => i >= 0 && i < geo.vertices));
  const colors = colorize(hf1.heights, 32, presetParams('hills'), hf1);
  check('landscape: colors 0..1', colors.length === 1089 * 3 && colors.every((c) => c >= 0 && c <= 1));
  const trees = placeTrees(hf1.heights, 32, { ...presetParams('hills'), treeCount: 120 });
  check('landscape: trees placed above water, inside world', trees.length > 0 && trees.length <= 120
    && trees.every((t) => t.y > presetParams('hills').waterLevel && Math.abs(t.x) <= 60 && Math.abs(t.z) <= 60),
    `${trees.length} trees`);
  const trees2 = placeTrees(hf1.heights, 32, { ...presetParams('hills'), treeCount: 120 });
  check('landscape: tree placement deterministic', JSON.stringify(trees) === JSON.stringify(trees2));
  const h = heightAtWorld(0, 0, hf1.heights, 32, 120);
  check('landscape: heightAtWorld finite', Number.isFinite(h), `h(0,0)=${h.toFixed(2)}`);
  const rnd = mulberry32(1);
  check('landscape: mulberry32 in [0,1)', rnd() >= 0 && rnd() < 1);
  results.landscape = { presets: PRESET_IDS.length, hillsMin: +hf1.min.toFixed(2), hillsMax: +hf1.max.toFixed(2), trees: trees.length };
}

// ---------- Physics core: 12 labs ----------
{
  check('physics: exactly 12 labs', LABS.length === 12 && LAB_IDS.length === 12, LAB_IDS.join(','));
  check('physics: lab ids unique', new Set(LAB_IDS).size === 12);
  // 1 projectile: simulate to landing, compare range/maxH with analytic.
  const pp = DEFAULTS.projectile, pa = projectileAnalytic(pp);
  let s = projectileState(pp);
  for (let i = 0; i < 20000 && !s.landed; i++) projectileStep(s, pp, 1 / 240);
  check('physics projectile: simulated range ~= analytic', approx(s.x, pa.range, pa.range * 0.02 + 0.5), `sim=${s.x.toFixed(2)} analytic=${pa.range.toFixed(2)}`);
  check('physics projectile: simulated maxH ~= analytic', approx(s.maxY, pa.maxH, 0.3), `sim=${s.maxY.toFixed(2)} analytic=${pa.maxH.toFixed(2)}`);
  check('physics projectile: 45deg is max range', projectileAnalytic({ ...pp, angle: 45 }).range > projectileAnalytic({ ...pp, angle: 30 }).range);
  // 2 pendulum: measured period ~= 2*pi*sqrt(L/g).
  const pe = DEFAULTS.pendulum, pea = pendulumAnalytic(pe);
  s = pendulumState(pe);
  for (let i = 0; i < 200000 && s.measuredPeriod == null; i++) pendulumStep(s, pe, 1 / 480);
  check('physics pendulum: measured period ~= analytic', s.measuredPeriod != null && approx(s.measuredPeriod, pea.period, 0.05), `measured=${s.measuredPeriod?.toFixed(3)} analytic=${pea.period.toFixed(3)}`);
  check('physics pendulum: longer wire => longer period', pendulumAnalytic({ ...pe, length: 2 }).period > pea.period);
  // 3 spring: energy conserved (damping 0), period formula.
  const sp = { ...DEFAULTS.spring, damping: 0 }, spa = springAnalytic(sp);
  s = springState(sp);
  const e0 = springEnergy(s, sp);
  for (let i = 0; i < 4800; i++) springStep(s, sp, 1 / 480);
  check('physics spring: energy conserved (damping 0)', approx(springEnergy(s, sp), e0, e0 * 0.02), `E=${springEnergy(s, sp).toFixed(3)} E0=${e0.toFixed(3)}`);
  check('physics spring: period = 2pi*sqrt(m/k)', approx(spa.period, 2 * Math.PI * Math.sqrt(sp.m / sp.k), 1e-9));
  // 4 collision: momentum + KE conserved; equal masses swap velocities.
  const ca = collisionAnalytic(DEFAULTS.collision);
  check('physics collision: momentum conserved', approx(ca.pBefore, ca.pAfter, 1e-9), `${ca.pBefore} vs ${ca.pAfter}`);
  check('physics collision: KE conserved (elastic)', approx(ca.keBefore, ca.keAfter, 1e-9));
  const eq = collisionAnalytic({ m1: 1, v1: 3, m2: 1, v2: 0 });
  check('physics collision: equal masses swap v', approx(eq.v1p, 0, 1e-9) && approx(eq.v2p, 3, 1e-9));
  s = collisionState(DEFAULTS.collision);
  for (let i = 0; i < 5000 && !s.collided; i++) collisionStep(s, DEFAULTS.collision, 1 / 240);
  check('physics collision: step detects collision + swaps to analytic v', s.collided && approx(s.v1, ca.v1p, 1e-9) && approx(s.v2, ca.v2p, 1e-9));
  // 5 freefall: sim time/vHit vs analytic.
  const ff = DEFAULTS.freefall, ffa = freefallAnalytic(ff);
  s = freefallState(ff);
  for (let i = 0; i < 20000 && !s.landed; i++) freefallStep(s, ff, 1 / 480);
  check('physics freefall: sim time ~= sqrt(2h/g)', approx(s.t, ffa.time, 0.02), `sim=${s.t.toFixed(3)} analytic=${ffa.time.toFixed(3)}`);
  check('physics freefall: vHit = sqrt(2gh)', approx(ffa.vHit, Math.sqrt(2 * G * ff.h), 1e-9));
  // 6 incline: slides only when tan(angle) > mu; accel formula.
  const ia = inclineAnalytic(DEFAULTS.incline);
  check('physics incline: accel = g(sin-mu cos)', approx(ia.accel, G * (Math.sin((30 * Math.PI) / 180) - 0.1 * Math.cos((30 * Math.PI) / 180)), 1e-9));
  check('physics incline: flat-ish slope with high mu does not slide', inclineAnalytic({ angle: 5, mu: 0.9, g: G }).slides === false);
  s = inclineState(DEFAULTS.incline);
  for (let i = 0; i < 20000 && !s.done; i++) inclineStep(s, DEFAULTS.incline, 1 / 240);
  check('physics incline: reaches foot of 10m slope', s.done && approx(s.s, 10, 1e-9));
  // 7 wave: in-phase doubles, opposite cancels; speed = lambda*f.
  const wa = waveAnalytic({ ...DEFAULTS.wave, phase2: 0 });
  check('physics wave: in-phase max = 2A', approx(wa.maxSum, 2 * DEFAULTS.wave.amplitude, 1e-9));
  check('physics wave: opposite phase cancels', approx(waveAnalytic({ ...DEFAULTS.wave, phase2: 180 }).maxSum, 0, 1e-9));
  check('physics wave: y(x,t) at crest', approx(waveY(Math.PI / 2 / ((2 * Math.PI) / 4), 0, { ...DEFAULTS.wave, showSecond: false }).y, 1, 1e-9));
  check('physics wave: speed = lambda*f', approx(wa.speed, DEFAULTS.wave.wavelength * DEFAULTS.wave.frequency, 1e-9));
  // 8 lens: 1/f formula; object beyond f => real image.
  const la = lensAnalytic(DEFAULTS.lens);
  check('physics lens: di from 1/f=1/do+1/di', approx(1 / la.di, 1 / DEFAULTS.lens.f - 1 / DEFAULTS.lens.do, 1e-9), `di=${la.di}`);
  check('physics lens: object inside f => virtual image', lensAnalytic({ f: 10, do: 5 }).di < 0 && lensAnalytic({ f: 10, do: 5 }).real === false);
  check('physics lens: magnification -di/do', approx(la.m, -la.di / DEFAULTS.lens.do, 1e-9));
  // 9 circuit: series R sum; parallel R; P = V*I.
  const cSeries = circuitAnalytic({ ...DEFAULTS.circuit, mode: 'series' });
  const cPar = circuitAnalytic({ ...DEFAULTS.circuit, mode: 'parallel' });
  check('physics circuit: series R = R1+R2', approx(cSeries.R, 30, 1e-9));
  check('physics circuit: parallel R = R1*R2/(R1+R2)', approx(cPar.R, 200 / 30, 1e-9));
  check('physics circuit: parallel V1 = V2 = V', approx(cPar.V1, 12, 1e-9) && approx(cPar.V2, 12, 1e-9));
  check('physics circuit: P = V*I', approx(cSeries.P, 12 * cSeries.I, 1e-9));
  // 10 circular: v=wr, a=w^2 r, period 2pi/w.
  const ci = circularAnalytic(DEFAULTS.circular);
  check('physics circular: v=wr, a=w^2r, F=mw^2r', approx(ci.v, 3, 1e-9) && approx(ci.a, 4.5, 1e-9) && approx(ci.F, 4.5, 1e-9));
  s = circularState();
  circularStep(s, DEFAULTS.circular, 1);
  check('physics circular: theta advances by omega*dt', approx(s.theta, 1.5, 1e-9));
  // 11 friction: below threshold no move; above moves with a=(F-fK)/m.
  const fr = frictionAnalytic(DEFAULTS.friction);
  check('physics friction: F=12 < fSmax => no move', fr.moves === false, `fSmax=${fr.fSmax.toFixed(1)}`);
  check('physics friction: F=40 moves with a=(F-fK)/m', approx(frictionAnalytic({ ...DEFAULTS.friction, F: 40 }).accel, (40 - 0.3 * 5 * G) / 5, 1e-9));
  s = frictionState({ ...DEFAULTS.friction, F: 40 });
  frictionStep(s, { ...DEFAULTS.friction, F: 40 }, 1);
  check('physics friction: step moves the block', s.moved && s.x > 0);
  // 12 forces: opposite equal forces balance; R from components.
  const fo = forcesAnalytic(DEFAULTS.forces);
  check('physics forces: R = hypot(Rx,Ry)', approx(fo.R, Math.hypot(fo.fx, fo.fy), 1e-9));
  check('physics forces: opposite equal forces balance', forcesAnalytic({ F1: 10, a1: 0, F2: 10, a2: 180 }).balanced === true);
  check('physics forces: single force => R = F1', approx(forcesAnalytic({ F1: 7, a1: 90, F2: 0, a2: 0 }).R, 7, 1e-9));
  results.physics = { labs: LABS.length };
}

// ---------- Pipeline core ----------
{
  check('pipeline: 6 steps in order', STEP_IDS.join(',') === 'analyze,clean,retopo,lod,texture,export');
  check('pipeline: step 1 unlocked with nothing done', stepUnlocked('analyze', []) === true);
  check('pipeline: step 2 locked until step 1 done', stepUnlocked('clean', []) === false && stepUnlocked('clean', ['analyze']) === true);
  check('pipeline: step 6 locked until 1-5 done', stepUnlocked('export', ['analyze', 'clean', 'retopo', 'lod']) === false
    && stepUnlocked('export', ['analyze', 'clean', 'retopo', 'lod', 'texture']) === true);
  check('pipeline: nextStep walks the order', nextStep([]) === 'analyze' && nextStep(['analyze', 'clean']) === 'retopo' && nextStep(STEP_IDS) === null);
  // cleanGeometry: degenerate + zero-area + unused verts removed.
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 5, 5, 5, 2, 0, 0, 3, 0, 0, 2, 1, 0, 9, 9, 9, 8, 8, 8]);
  // triangles: [0,1,2] good, [3,3,3] degenerate, [0,0,2] degenerate,
  // [4,5,6] good, [6,6,7] degenerate, [0,1,2] good (duplicate of T1).
  const idx2 = new Uint32Array([0, 1, 2, 3, 3, 3, 0, 0, 2, 4, 5, 6, 6, 6, 7, 0, 1, 2]);
  const c = cleanGeometry(pos, idx2);
  check('pipeline clean: keeps only good triangles', c.triangles === 3 && c.removedTris === 3, `kept=${c.triangles} removed=${c.removedTris}`);
  check('pipeline clean: drops unused verts (3,7,8)', c.vertices === 6 && c.removedVerts === 3, `verts=${c.vertices}`);
  check('pipeline clean: output indices in range', c.indices.every((i) => i >= 0 && i < c.vertices));
  // decimate (reused by clean/retopo/LOD steps) on a grid mesh.
  const N = 12;
  const gpos = new Float32Array((N + 1) * (N + 1) * 3);
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
    const k = j * (N + 1) + i;
    gpos[k * 3] = i; gpos[k * 3 + 1] = 0; gpos[k * 3 + 2] = j;
  }
  const gidx = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const a = j * (N + 1) + i, b = a + 1, cc = a + N + 1, d = cc + 1;
    gidx.push(a, cc, b, b, cc, d);
  }
  const dec = decimate(gpos, new Uint32Array(gidx), 72);
  check('pipeline decimate: 288 -> ~72 tris', dec.triangles >= 60 && dec.triangles <= 84, `${dec.triangles} tris`);
  const lods = generateLODs(gpos, new Uint32Array(gidx), [{ name: 'LOD1', keep: 0.5 }, { name: 'LOD2', keep: 0.25 }, { name: 'LOD3', keep: 0.1 }]);
  check('pipeline LOD: levels decrease 50/25/10%', lods[0].triangles > lods[1].triangles && lods[1].triangles > lods[2].triangles,
    lods.map((l) => l.triangles).join('/'));
  const before = summarizeStats({ meshes: 2, triangles: 10000, vertices: 5000, materials: 3, textures: 2, animations: 0, skinned: false, sizeBytes: 1000000 });
  const after = summarizeStats({ meshes: 2, triangles: 5000, vertices: 2600, materials: 3, textures: 2, animations: 0, skinned: false, sizeBytes: 600000 });
  const d = diffStats(before, after);
  check('pipeline diffStats: -50% tris', approx(d.triPct, -50, 1e-9) && d.triDelta === -5000);
  results.pipeline = { steps: STEP_IDS.length, lodTris: lods.map((l) => l.triangles) };
}

// ---------- Static page checks ----------
{
  const land = read('tools/landscape.html');
  const phys = read('tools/physics.html');
  const pipe = read('tools/pipeline.html');
  const index = read('index.html');
  const bad = /coming soon|đang xây dựng|placeholder, vòng sau/i;
  check('pages: landscape has no placeholder text', !bad.test(land));
  check('pages: physics has no placeholder text', !bad.test(phys));
  check('pages: pipeline has no placeholder text', !bad.test(pipe));
  check('pages: landscape has generate + PNG + GLB buttons', /btn-generate/.test(land) && /btn-png/.test(land) && /btn-glb/.test(land));
  check('pages: landscape has 5 presets', (land.match(/data-preset="/g) || []).length === 5);
  check('pages: physics has 12-lab nav container', /id="lab-nav"/.test(phys) && /12 phòng/.test(phys));
  check('pages: pipeline has 6-step list + import + resume', /id="step-list"/.test(pipe) && /btn-import/.test(pipe) && /btn-resume/.test(pipe));
  check('pages: pipeline states real limits (QuadriFlow, re-import)', /QuadriFlow/.test(pipe) && /nhập lại/.test(pipe));
  check('pages: physics lists all 12 lab names', ['Ném xiên', 'Con lắc', 'Lò xo', 'Va chạm', 'Rơi tự do', 'Mặt phẳng nghiêng', 'Sóng', 'Thấu kính', 'Mạch điện', 'Chuyển động tròn', 'Ma sát', 'Cân bằng lực'].every((n) => phys.includes(n)));
  check('index: physics card no longer "đang xây dựng"', !/physics\.html[\s\S]{0,400}đang xây dựng/.test(index));
  check('index: pipeline card no longer "đang xây dựng"', !/pipeline\.html[\s\S]{0,400}đang xây dựng/.test(index));
  check('index: clone note no longer "đang xây dựng"', !index.includes('đang xây dựng'));
  check('i18n: homeCloneNote VI/EN no longer "đang xây dựng"/"under construction"',
    !I18N.vi.homeCloneNote.includes('đang xây dựng') && !I18N.en.homeCloneNote.includes('under construction'));
  check('i18n: homeCloneNote mentions the 3 finished tools',
    I18N.vi.homeCloneNote.includes('Landscape Studio') && I18N.vi.homeCloneNote.includes('Asset Pipeline')
    && I18N.en.homeCloneNote.includes('Landscape Studio'));
  check('apps: landscape-app imports landscape-core + autogen-progress',
    read('js/landscape-app.js').includes('./landscape-core.js') && read('js/landscape-app.js').includes('./autogen-progress.js'));
  check('apps: physics-app imports physics-core',
    read('js/physics-app.js').includes('./physics-core.js'));
  check('apps: pipeline-app imports pipeline-core + lod decimate + IndexedDB',
    read('js/pipeline-app.js').includes('./pipeline-core.js') && read('js/pipeline-app.js').includes("from './lod.js'") && read('js/pipeline-app.js').includes('indexedDB'));
  results.pages = { landscapeBytes: land.length, physicsBytes: phys.length, pipelineBytes: pipe.length };
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'P1: 3 placeholder pages rebuilt. Pure-logic checks run in Node; browser behaviour (three.js render, clicks, GLB import/export) is verified by the real-browser probe in ~/workspace/finish-leftovers-test/p1/REPORT.md.',
  results,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
