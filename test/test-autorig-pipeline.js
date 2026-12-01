// test-autorig-pipeline.js — tests for js/autorig-pipeline.js (AUTOMATIC
// sequential runner: run every step with no human step in between, stop on
// the first failure, report the exact failed step, cancel for real).
// Coverage:
//   1) all steps run in order with no manual intervention; results carry
//      each step's real value; completed=true, failedStep=null.
//   2) cancel before the run starts: nothing runs, cancelled=true.
//   3) cancel between steps (flag flipped inside step 2): step 3 never
//      runs, results keep steps 1-2 only, cancelled=true.
//   4) cancel noticed inside a long step via the run's isCancelled:
//      the step returns early and the pipeline stops, later steps never run.
//   5) a step that throws: failedStep is exactly that step's id, later
//      steps never run, results hold only the finished steps, and the
//      failed step has NO fabricated result entry.
//   6) onProgress reports step starts/ends with a monotone percent that
//      reaches 100 only on full completion.
//   7) sub-progress inside a step moves the percent inside that step's band.
//   8) programmer errors throw: empty steps, a step without run, a step
//      without id.
//   9) a throwing onProgress observer never breaks the pipeline.
//  10) module hygiene: pure (no 'three', no DOM), no hard-coded Vietnamese.
// Run: node test/test-autorig-pipeline.js — writes test/test-autorig-pipeline.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAutoPipeline, pipelinePercent } from '../js/autorig-pipeline.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const OUT = path.join(DIR, 'test-autorig-pipeline.json');
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mkSteps = (n) => Array.from({ length: n }, (_, i) => ({
  id: `step${i + 1}`, label: `Step ${i + 1}`,
  run: async () => { await sleep(1); return `v${i + 1}`; },
}));

// ---------- 1) runs everything, in order, untouched ----------
{
  const seen = [];
  const steps = mkSteps(4).map((s) => ({ ...s, run: async () => { seen.push(s.id); return s.id; } }));
  const r = await runAutoPipeline({ steps });
  check('all: completed=true, cancelled=false, failedStep=null', r.completed && !r.cancelled && r.failedStep === null, JSON.stringify({ completed: r.completed, failedStep: r.failedStep }));
  check('all: steps ran in order 1..4', seen.join(',') === 'step1,step2,step3,step4', seen.join(','));
  check('all: results carry each real value in order', r.results.map((x) => x.value).join(',') === 'step1,step2,step3,step4', JSON.stringify(r.results.map((x) => x.value)));
  check('all: error=null', r.error === null);
}

// ---------- 2) cancel before start ----------
{
  const ran = [];
  const steps = mkSteps(3).map((s) => ({ ...s, run: async () => { ran.push(s.id); return s.id; } }));
  const r = await runAutoPipeline({ steps, isCancelled: () => true });
  check('cancel-before: nothing runs', ran.length === 0, `ran=${ran.length}`);
  check('cancel-before: cancelled=true, completed=false', r.cancelled && !r.completed);
  check('cancel-before: results empty, no failedStep', r.results.length === 0 && r.failedStep === null);
}

// ---------- 3) cancel between steps ----------
{
  let cancel = false;
  const ran = [];
  const steps = mkSteps(4).map((s, i) => ({
    ...s,
    run: async () => { ran.push(s.id); if (i === 1) cancel = true; return s.id; },
  }));
  const r = await runAutoPipeline({ steps, isCancelled: () => cancel });
  check('cancel-mid: step 3+4 never run', ran.join(',') === 'step1,step2', ran.join(','));
  check('cancel-mid: cancelled=true, completed=false', r.cancelled && !r.completed);
  check('cancel-mid: results keep only finished steps', r.results.length === 2 && r.results[1].id === 'step2', `results=${r.results.length}`);
  check('cancel-mid: no failedStep on cancel', r.failedStep === null);
}

// ---------- 4) cancel noticed inside a long step ----------
{
  let cancel = false;
  let step3Ran = false;
  const steps = [
    { id: 'a', label: 'A', run: async () => 'a' },
    { id: 'b', label: 'B', run: async ({ isCancelled }) => {
      for (let k = 0; k < 20; k++) { await sleep(1); if (k === 5) cancel = true; if (isCancelled()) return 'stopped-early'; }
      return 'finished';
    } },
    { id: 'c', label: 'C', run: async () => { step3Ran = true; return 'c'; } },
  ];
  const r = await runAutoPipeline({ steps, isCancelled: () => cancel });
  check('cancel-inside: long step returns early', r.results[1] && r.results[1].value === 'stopped-early', JSON.stringify(r.results[1]));
  check('cancel-inside: later step never runs', !step3Ran);
  check('cancel-inside: cancelled=true', r.cancelled === true);
}

// ---------- 5) step throws: exact failedStep, nothing fabricated ----------
{
  const ran = [];
  const steps = [
    { id: 'import', label: 'Import', run: async () => { ran.push('import'); return 'ok'; } },
    { id: 'measure', label: 'Measure', run: async () => { ran.push('measure'); throw new Error('no neck geometry'); } },
    { id: 'place', label: 'Place', run: async () => { ran.push('place'); return 'never'; } },
  ];
  const r = await runAutoPipeline({ steps });
  check('fail: failedStep is exactly the throwing step', r.failedStep === 'measure', `failedStep=${r.failedStep}`);
  check('fail: failedIndex is 1', r.failedIndex === 1, `failedIndex=${r.failedIndex}`);
  check('fail: later step never runs', ran.join(',') === 'import,measure', ran.join(','));
  check('fail: results hold only the finished step', r.results.length === 1 && r.results[0].id === 'import', `results=${r.results.length}`);
  check('fail: no fabricated result for the failed step', !r.results.some((x) => x.id === 'measure'));
  check('fail: completed=false, cancelled=false', !r.completed && !r.cancelled);
  check('fail: error carries the real message', r.error && r.error.step === 'measure' && /no neck geometry/.test(r.error.message), JSON.stringify(r.error));
}

// ---------- 6) onProgress: monotone, 100 only on completion ----------
{
  const percents = [];
  const steps = mkSteps(3);
  const r = await runAutoPipeline({ steps, onProgress: (p) => percents.push(p.percent) });
  const monotone = percents.every((v, i) => i === 0 || v >= percents[i - 1] - 1e-9);
  check('progress: percent never goes backwards', monotone, JSON.stringify(percents));
  check('progress: reaches 100 on completion', r.completed && percents[percents.length - 1] === 100, `last=${percents[percents.length - 1]}`);
  const bad = await runAutoPipeline({ steps: [{ id: 'x', label: 'X', run: async () => { throw new Error('boom'); } }], onProgress: (p) => percents.push(p.percent) });
  check('progress: failed run never reports 100', !bad.completed && percents[percents.length - 1] !== 100, `last=${percents[percents.length - 1]}`);
}

// ---------- 7) sub-progress moves percent inside the step band ----------
{
  const seen = [];
  const steps = [{ id: 's1', label: 'S1', run: async ({ progress }) => { progress(0.5); await sleep(1); return 1; } }, { id: 's2', label: 'S2', run: async () => 2 }];
  const r = await runAutoPipeline({ steps, onProgress: (p) => seen.push(p.percent) });
  check('sub-progress: mid-step report lands at 25% (step 1 of 2, half done)', seen.includes(25), JSON.stringify(seen));
  check('sub-progress: run still completes', r.completed);
}

// ---------- 8) programmer errors throw ----------
{
  let threw = 0;
  try { await runAutoPipeline({ steps: [] }); } catch (e) { threw++; check('throw: empty steps throws TypeError', e instanceof TypeError, e.message); }
  try { await runAutoPipeline({ steps: [{ id: 'x', label: 'X' }] }); } catch (e) { threw++; check('throw: step without run throws TypeError', e instanceof TypeError, e.message); }
  try { await runAutoPipeline({ steps: [{ label: 'X', run: async () => 1 }] }); } catch (e) { threw++; check('throw: step without id throws TypeError', e instanceof TypeError, e.message); }
  check('throw: all three bad inputs threw', threw === 3, `threw=${threw}`);
}

// ---------- 9) throwing observer never breaks the pipeline ----------
{
  const r = await runAutoPipeline({ steps: mkSteps(2), onProgress: () => { throw new Error('observer boom'); } });
  check('observer: throwing onProgress does not break the run', r.completed && r.results.length === 2);
}

// ---------- 10) hygiene + percent math ----------
{
  const src = fs.readFileSync(path.join(ROOT, 'js', 'autorig-pipeline.js'), 'utf8');
  check('hygiene: no three import', !src.includes("'three'") && !src.includes('"three"'));
  check('hygiene: no DOM access', !/document\.|window\.|localStorage/.test(src));
  check('hygiene: no hard-coded Vietnamese strings', !/[àáâãèéêìíòóôõùúýăđĩũơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/.test(src));
  check('percent: pipelinePercent(1, 0.5, 2) = 75', pipelinePercent(1, 0.5, 2) === 75);
  check('percent: pipelinePercent clamps frac > 1', pipelinePercent(0, 2, 2) === 50);
  check('percent: pipelinePercent(0, 0, 0) = 0', pipelinePercent(0, 0, 0) === 0);
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Auto Rig Pro Gen AI pipeline runner (js/autorig-pipeline.js): sequential, no human step, stop on first failure with the exact failedStep, real cancel between/inside steps, no fabricated results.',
  checks: { pass, fail },
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) { console.log('Failures:\n' + failures.join('\n')); process.exit(1); }
