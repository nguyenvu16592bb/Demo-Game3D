// test-autogen-progress.js — shared Auto Gen progress module (js/autogen-progress.js).
// Pure math + runSteps sequencing + wireAutoGenBar with a fake DOM.
// Run: node test/test-autogen-progress.js — writes test/test-autogen-progress.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  stepPercent, stepLabel, runSteps, wireAutoGenBar, computeETA, clampPercent,
} from '../js/autogen-progress.js';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-autogen-progress.json');

let pass = 0, fail = 0;
const results = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
function approx(a, b, eps = 1e-6) { return Math.abs(a - b) <= eps; }

// ---------- minimal fake DOM: only what ProgressBar touches ----------
class FakeEl {
  constructor(tag) {
    this.tagName = tag;
    this.className = '';
    this.textContent = '';
    this.style = {};
    this.children = [];
    this.disabled = false;
    this.type = '';
    this.hidden = false;
    this._listeners = {};
    this.classList = {
      _s: new Set(),
      add: (c) => { this.classList._s.add(c); },
      remove: (c) => { this.classList._s.delete(c); },
      contains: (c) => this.classList._s.has(c),
    };
    this.parentNode = null;
  }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  addEventListener(t, fn) { (this._listeners[t] ??= []).push(fn); }
  click() { (this._listeners.click || []).forEach((fn) => fn()); }
  remove() {
    if (this.parentNode) {
      const i = this.parentNode.children.indexOf(this);
      if (i >= 0) this.parentNode.children.splice(i, 1);
      this.parentNode = null;
    }
  }
  querySelector(sel) {
    // Only class selectors are used by the code under test.
    const cls = sel.startsWith('.') ? sel.slice(1) : null;
    const walk = (el) => {
      for (const c of el.children) {
        if (cls && c.className.split(' ').includes(cls)) return c;
        const hit = walk(c);
        if (hit) return hit;
      }
      return null;
    };
    return walk(this);
  }
}
const fakeDoc = { createElement: (tag) => new FakeEl(tag) };
function findByClass(root, cls) {
  const walk = (el) => {
    for (const c of el.children) {
      if (c.className.split(' ').includes(cls)) return c;
      const hit = walk(c);
      if (hit) return hit;
    }
    return null;
  };
  return walk(root);
}

// ---------- 1. stepPercent: % is always (done steps + measured frac) / total ----------
check('stepPercent 0/6 = 0', stepPercent(0, 0, 6) === 0);
check('stepPercent 3/6 = 50', stepPercent(3, 0, 6) === 50);
check('stepPercent step 3/6 at frac 0.5 = 41.67', approx(stepPercent(2, 0.5, 6), 41.6667, 1e-3), `got ${stepPercent(2, 0.5, 6)}`);
check('stepPercent 6/6 = 100', stepPercent(6, 0, 6) === 100);
check('stepPercent total 0 = 0 (not 100)', stepPercent(0, 0, 0) === 0);
check('stepPercent clamps above 100', stepPercent(9, 1, 6) === 100);
check('stepPercent clamps below 0', stepPercent(-2, -1, 6) === 0);
check('stepPercent NaN inputs = 0', stepPercent(NaN, NaN, 6) === 0);
check('stepPercent frac is clamped to 0..1', approx(stepPercent(1, 2, 4), 50), `got ${stepPercent(1, 2, 4)}`);

// ---------- 2. stepLabel ----------
check('stepLabel "Bước 3/6: Bind da"', stepLabel('Bind da', 2, 6) === 'Bước 3/6: Bind da');
check('stepLabel empty label = counter only', stepLabel('', 0, 4) === 'Bước 1/4');
check('stepLabel total 0 = label only', stepLabel('Xong', 0, 0) === 'Xong');

// ---------- 3. runSteps: runs in order, real progress, all results ----------
{
  const paints = [];
  const bar = {
    setProgress: (done, total, label) => paints.push({ done, total, label }),
    complete: () => {}, fail: () => {}, cancel: () => {},
  };
  const order = [];
  const out = await runSteps([
    { label: 'Bước A', run: async () => { order.push('A'); return 'a'; } },
    { label: 'Bước B', run: async () => { order.push('B'); return 'b'; } },
    { label: 'Bước C', run: async () => { order.push('C'); return 'c'; } },
  ], { bar });
  check('runSteps runs all 3 steps in order', out.cancelled === false && order.join('') === 'ABC' && out.completedSteps === 3);
  check('runSteps returns results in order', JSON.stringify(out.results) === '["a","b","c"]');
  check('runSteps paints 0%, then 1/3, 2/3, 3/3 (real fractions only)', paints.length === 6
    && paints[0].done === 0 && paints[1].done === 1 && paints[5].done === 3,
    `paints=${JSON.stringify(paints.map((p) => p.done))}`);
  check('runSteps paints the step label', paints[0].label === 'Bước A' && paints[2].label === 'Bước B');
}

// ---------- 4. runSteps: pre-aborted signal runs nothing ----------
{
  const controller = new AbortController();
  controller.abort();
  let ran = 0;
  const out = await runSteps([
    { label: 'A', run: async () => { ran++; } },
    { label: 'B', run: async () => { ran++; } },
  ], { signal: controller.signal });
  check('runSteps pre-aborted: cancelled, 0 steps run', out.cancelled === true && out.completedSteps === 0 && ran === 0);
}

// ---------- 5. runSteps: abort mid-run stops after the current step ----------
{
  const controller = new AbortController();
  const ran = [];
  const out = await runSteps([
    { label: 'A', run: async () => { ran.push('A'); } },
    { label: 'B', run: async () => { ran.push('B'); controller.abort(); } },
    { label: 'C', run: async () => { ran.push('C'); } },
  ], { signal: controller.signal });
  check('runSteps abort in step B: stops, C never runs', out.cancelled === true && ran.join('') === 'AB' && out.completedSteps === 2,
    `ran=${ran.join('')} completed=${out.completedSteps}`);
  check('runSteps keeps finished steps results on cancel', JSON.stringify(out.results) === '[null,null]' || out.results.length === 2);
}

// ---------- 6. runSteps: sub-progress is reported as a real fraction ----------
{
  const paints = [];
  const bar = { setProgress: (done, total) => paints.push(done / total), complete: () => {}, fail: () => {}, cancel: () => {} };
  await runSteps([
    { label: 'A', run: async ({ progress }) => { progress(0.5); } },
    { label: 'B', run: async () => {} },
  ], { bar });
  check('runSteps sub-progress 0.5 inside step 1/2 paints 25%', paints.some((p) => approx(p, 0.25)),
    `paints=${paints.map((p) => p.toFixed(2)).join(',')}`);
  check('runSteps never paints a value the steps did not report', paints.every((p) => p >= 0 && p <= 1));
}

// ---------- 7. runSteps: a failing step stops the pipeline, later steps never run ----------
{
  const failed = [];
  const bar = { setProgress: () => {}, complete: () => {}, fail: (m) => failed.push(m), cancel: () => {} };
  const ran = [];
  const out = await runSteps([
    { label: 'A', run: async () => { ran.push('A'); } },
    { label: 'B', run: async () => { throw new Error('boom'); } },
    { label: 'C', run: async () => { ran.push('C'); } },
  ], { bar });
  check('runSteps failing step: error returned, C never runs', out.error?.message === 'boom' && ran.join('') === 'A' && out.completedSteps === 1);
  check('runSteps failing step: bar.fail called with the step label', failed.length === 1 && failed[0].includes('B'));
}

// ---------- 7b. VIDEOMOCAP-ALLPAGES 2026-12-01 (a): Hủy giữa bước là cancel, không phải lỗi ----------
// User bấm Hủy giữa trích xuất: step ném lỗi CANCELLED ("extraction
// cancelled by user") — runSteps phải ghi bar.cancel (không phải bar.fail
// "— lỗi: ..."), trả cancelled=true, giữ kết quả các bước đã xong.
{
  const calls = [];
  const bar = {
    setProgress: () => {}, complete: () => {},
    fail: (m) => calls.push(['fail', m]), cancel: () => calls.push(['cancel']),
  };
  const err = new Error('extraction cancelled by user');
  err.code = 'CANCELLED';
  const out = await runSteps([
    { label: 'Trích pose', run: async () => 'frame-1' },
    { label: 'Trích pose', run: async () => { throw err; } },
    { label: 'Làm mượt', run: async () => 'smooth' },
  ], { bar });
  check('cancel-as-cancel: CANCELLED -> cancelled=true, giữ kết quả bước trước, không error',
    out.cancelled === true && out.completedSteps === 1 && out.results.length === 1 && out.error === undefined,
    `cancelled=${out.cancelled} completed=${out.completedSteps}`);
  check('cancel-as-cancel: bar.cancel được gọi, bar.fail KHÔNG được gọi',
    calls.some((c) => c[0] === 'cancel') && !calls.some((c) => c[0] === 'fail'),
    JSON.stringify(calls));
  check('cancel-as-cancel: bước sau (Làm mượt) không chạy',
    out.completedSteps === 1, `completed=${out.completedSteps}`);
}
{
  // Đối chứng: lỗi thật vẫn là lỗi — bar.fail ghi "— lỗi:", cancelled=false.
  const calls = [];
  const bar = {
    setProgress: () => {}, complete: () => {},
    fail: (m) => calls.push(['fail', m]), cancel: () => calls.push(['cancel']),
  };
  const out = await runSteps([
    { label: 'Trích pose', run: async () => { throw new Error('model load failed'); } },
  ], { bar });
  check('cancel-as-cancel: lỗi thật -> cancelled=false, error giữ, bar.fail ghi đúng',
    out.cancelled === false && out.error && /model load failed/.test(out.error.message)
    && calls.length === 1 && calls[0][0] === 'fail' && /— lỗi: model load failed/.test(calls[0][1]),
    JSON.stringify(calls));
}

// ---------- 8. runSteps with no bar: pure sequencing + cancel still works ----------
{
  const controller = new AbortController();
  const ran = [];
  const out = await runSteps([
    { label: 'A', run: async () => { ran.push('A'); controller.abort(); } },
    { label: 'B', run: async () => { ran.push('B'); } },
  ], { signal: controller.signal });
  check('runSteps without a bar still cancels between steps', out.cancelled === true && ran.join('') === 'A');
}

// ---------- 9. ETA: only when a real rate exists (computeETA contract) ----------
check('computeETA null when nothing done yet', computeETA({ elapsedMs: 5000, done: 0, total: 8 }) === null);
check('computeETA null when no elapsed time', computeETA({ elapsedMs: 0, done: 2, total: 8 }) === null);
check('computeETA 0 when done', computeETA({ elapsedMs: 4000, done: 8, total: 8 }) === 0);
check('computeETA halves remaining time at 50%', computeETA({ elapsedMs: 4000, done: 4, total: 8 }) === 4000,
  `got ${computeETA({ elapsedMs: 4000, done: 4, total: 8 })}`);
check('clampPercent guards NaN/Infinity (non-finite -> 0) and clamps 0..100', clampPercent(NaN) === 0 && clampPercent(Infinity) === 0 && clampPercent(150) === 100 && clampPercent(-5) === 0);

// ---------- 10. wireAutoGenBar: Vietnamese texts + Cancel aborts the signal ----------
{
  const container = new FakeEl('div');
  const { bar, controller, signal } = wireAutoGenBar(container, { doc: fakeDoc });
  check('wireAutoGenBar creates one bar inside the container', container.children.length === 1);
  const cancelBtn = findByClass(container, 'apb-cancel');
  check('wireAutoGenBar Cancel button says Hủy', cancelBtn?.textContent === 'Hủy', `got ${cancelBtn?.textContent}`);
  check('wireAutoGenBar signal starts un-aborted', signal.aborted === false);
  cancelBtn.click();
  check('wireAutoGenBar Cancel click aborts the signal (cancel is real)', signal.aborted === true && controller.signal.aborted === true);
  check('wireAutoGenBar bar shows the cancelled label', findByClass(container, 'apb-label')?.textContent === 'Đã hủy');
  bar.destroy();
  check('wireAutoGenBar destroy removes the bar', container.children.length === 0);
}

// ---------- 11. wireAutoGenBar + runSteps together: cancel stops the pipeline ----------
{
  const container = new FakeEl('div');
  const { bar } = wireAutoGenBar(container, { doc: fakeDoc });
  bar.start(3, 'Auto Gen — kiểm tra hủy');
  // NOTE: the abort signal must be read AFTER start() — start() mints a
  // fresh signal per run (section 13). A signal captured before start()
  // is stale and its abort is never seen by runSteps.
  const signal = bar.signal;
  const ran = [];
  const outP = runSteps([
    { label: 'A', run: async () => { ran.push('A'); await new Promise((r) => setTimeout(r, 5)); } },
    { label: 'B', run: async () => { ran.push('B'); await new Promise((r) => setTimeout(r, 5)); } },
    { label: 'C', run: async () => { ran.push('C'); } },
  ], { bar, signal });
  // Cancel while step A/B is running (bar timer + user click).
  await new Promise((r) => setTimeout(r, 8));
  findByClass(container, 'apb-cancel')?.click();
  const out = await outP;
  check('bar + runSteps: cancel mid-run stops the pipeline', out.cancelled === true && ran.length < 3, `ran=${ran.join('')}`);
  bar.destroy();
}

// ---------- 12. Page wiring shape: the wrapper is NOT the bar ----------
// Regression (2026-11-30): js/lod-app.js + js/texture-app.js first called
// .start()/.setProgress()/.complete()/.fail() on the wireAutoGenBar return
// value itself. wireAutoGenBar returns {bar, controller, signal}, so those
// calls threw "… is not a function" on the first click and the bar sat
// constructed-but-never-started (timer ticking, pct "…%"). Call sites must
// use .bar for methods and .signal for the abort check.
{
  const container = new FakeEl('div');
  const w = wireAutoGenBar(container, { doc: fakeDoc });
  check('wireAutoGenBar return has NO .start (call sites must use .bar)',
    typeof w.start !== 'function' && typeof w.setProgress !== 'function' && typeof w.complete !== 'function');
  check('wireAutoGenBar return exposes .bar + .signal',
    w.bar && typeof w.bar.start === 'function' && w.signal && typeof w.signal.aborted === 'boolean');
  // Page-style usage, exactly as js/lod-app.js / js/texture-app.js do it:
  w.bar.start(3, 'Áp dụng tối ưu');
  check('page pattern: w.bar.start paints 0% + label',
    findByClass(container, 'apb-pct')?.textContent === '0%' && findByClass(container, 'apb-label')?.textContent === 'Áp dụng tối ưu');
  w.bar.setProgress(1.5, 3, 'Texture 2/3');
  check('page pattern: w.bar.setProgress paints real %',
    findByClass(container, 'apb-pct')?.textContent === '50%');
  check('page pattern: w.signal stays un-aborted until Cancel is clicked', w.signal.aborted === false);
  findByClass(container, 'apb-cancel')?.click();
  check('page pattern: Cancel aborts w.signal', w.signal.aborted === true);
  w.bar.destroy();
}

// ---------- 13. Signal refresh: a re-run after a cancel gets a fresh signal ----------
// Regression (2026-11-30): the AbortSignal from createPipelineBar stayed
// aborted forever, so the SECOND run on a reused bar threw "cancelled"
// instantly (Texture full run after a cancel: stuck at 33%, timer ticking,
// never completing). reset() (via start()) must mint a fresh controller.
{
  const container = new FakeEl('div');
  const w = wireAutoGenBar(container, { doc: fakeDoc });
  const sigBeforeStart = w.signal;
  w.bar.start(3, 'Run 1');
  check('signal refresh: start() mints a NEW signal object (pre-start capture is stale)',
    w.signal !== sigBeforeStart && w.signal.aborted === false);
  check('signal refresh: fresh signal un-aborted at start', w.signal.aborted === false);
  findByClass(container, 'apb-cancel')?.click();
  check('signal refresh: cancel aborts the run-1 signal', w.signal.aborted === true);
  const sig1 = w.signal;
  w.bar.start(3, 'Run 2');
  check('signal refresh: start() mints a fresh un-aborted signal', w.signal.aborted === false && w.signal !== sig1);
  check('signal refresh: old signal stays aborted (it belongs to run 1)', sig1.aborted === true);
  w.bar.setProgress(3, 3, 'Run 2 xong');
  w.bar.complete();
  check('signal refresh: run 2 completes after a cancelled run 1',
    findByClass(container, 'apb-pct')?.textContent === '100%');
  w.bar.destroy();
}

fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
