// test-advanim-progress.js — AdvProgress bar (js/advanim-progress.js):
// ETA is computed from the measured rate when no etaSec is passed, and
// hidden when no rate is measurable yet (never fabricated).
// Run: node test/test-advanim-progress.js — writes test-advanim-progress.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AdvProgress } from '../js/advanim-progress.js';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-advanim-progress.json');

let pass = 0, fail = 0;
const results = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  results[name] = cond ? 'PASS' : `FAIL — ${detail}`;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// --- Minimal fake DOM: enough for AdvProgress (innerHTML with classes) ---
class FakeEl {
  constructor(tag) {
    this.tagName = tag; this.children = []; this.style = {};
    this._cls = ''; this.textContent = ''; this.hidden = false;
    this.disabled = false; this._listeners = {};
  }
  set className(v) { this._cls = v; }
  get className() { return this._cls; }
  set innerHTML(html) {
    this.children = [];
    for (const m of html.matchAll(/class="([^"]+)"/g)) {
      const el = new FakeEl('div');
      el.className = m[1];
      this.children.push(el);
    }
  }
  querySelector(sel) {
    const cls = sel.startsWith('.') ? sel.slice(1) : sel;
    const walk = (els) => {
      for (const el of els) {
        if ((el.className || '').split(' ').includes(cls)) return el;
        const f = walk(el.children || []);
        if (f) return f;
      }
      return null;
    };
    return walk(this.children);
  }
  appendChild(c) { this.children.push(c); return c; }
  addEventListener(t, fn) { (this._listeners[t] ||= []).push(fn); }
  setAttribute() {}
  click() { (this._listeners.click || []).forEach((f) => f()); }
}

// Controllable clock: AdvProgress reads performance.now().
let nowMs = 0;
globalThis.performance = { now: () => nowMs };
globalThis.document = { createElement: (t) => new FakeEl(t) };

function makeBar() {
  const container = new FakeEl('div');
  const bar = new AdvProgress(container);
  return { container, bar };
}

// ---------- 1. ETA from measured rate (no etaSec passed) ----------
{
  const { bar } = makeBar();
  nowMs = 0;
  bar.start('MM compare');
  nowMs = 10000; // 10 s elapsed
  bar.set(0.5); // 50% in 10 s -> ETA 10 s
  check('ETA computed from measured rate at 50% in 10 s', bar.etaEl.textContent === 'còn ~10 s', `got ${bar.etaEl.textContent}`);
  check('pct + fill painted at 50%', bar.pctEl.textContent === '50%' && bar.fillEl.style.width === '50%');
  nowMs = 30000; // 30 s elapsed
  bar.set(0.25); // 25% in 30 s -> ETA 90 s -> minutes
  check('ETA over 60 s shows minutes', bar.etaEl.textContent === 'còn ~1.5 phút', `got ${bar.etaEl.textContent}`);
  bar.hide();
}

// ---------- 2. No ETA when not measurable ----------
{
  const { bar } = makeBar();
  nowMs = 0;
  bar.start('Test');
  bar.set(0); // 0% -> no rate
  check('no ETA at 0%', bar.etaEl.textContent === '');
  nowMs = 5000;
  bar.set(0.01); // <= 2% -> no ETA
  check('no ETA at 1% (below threshold)', bar.etaEl.textContent === '');
  bar.set(0.02);
  check('no ETA at exactly 2% (threshold is strict)', bar.etaEl.textContent === '');
  bar.hide();
}

// ---------- 3. Explicit etaSec wins ----------
{
  const { bar } = makeBar();
  nowMs = 0;
  bar.start('Test');
  nowMs = 1000;
  bar.set(0.5, 30);
  check('explicit etaSec 30 s shown', bar.etaEl.textContent === 'còn ~30 s', `got ${bar.etaEl.textContent}`);
  bar.set(0.5, 125);
  check('explicit etaSec 125 s shows minutes', bar.etaEl.textContent === 'còn ~2.1 phút', `got ${bar.etaEl.textContent}`);
  bar.hide();
}

// ---------- 4. finish() clears ETA, shows elapsed ----------
{
  const { bar } = makeBar();
  nowMs = 0;
  bar.start('Test');
  nowMs = 12300;
  bar.set(0.5);
  check('ETA visible mid-run before finish', bar.etaEl.textContent.length > 0);
  bar.finish('Xong MM.');
  check('finish clears ETA', bar.etaEl.textContent === '');
  check('finish shows elapsed + label', bar.elapsedEl.textContent === 'Xong trong 12.3 s' && bar.labelEl.textContent === 'Xong MM.', `got ${bar.elapsedEl.textContent} / ${bar.labelEl.textContent}`);
  check('finish paints 100%', bar.pctEl.textContent === '100%');
  bar.hide();
}

// ---------- 5. Cancel button ----------
{
  const { bar } = makeBar();
  bar.start('Test', { cancellable: true });
  check('cancel button enabled when cancellable', bar.cancelBtn.disabled === false);
  bar.cancelBtn.click();
  check('cancel sets flag + label', bar.cancelled === true && bar.labelEl.textContent.startsWith('Đã hủy'));
  bar.hide();
  const { bar: bar2 } = makeBar();
  bar2.start('Test', { cancellable: false });
  check('cancel button disabled when not cancellable', bar2.cancelBtn.disabled === true);
  bar2.hide();
}

fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
