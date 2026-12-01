// test-fbx-retest-builder2.js — builder2 retest: regression tests for the
// two auto-boot guard fixes found by the real-browser scan (2026-12-01).
//
// BUG 1 — js/fbx-viewer-app.js auto-booted initApp() on EVERY page that
// imported it for helpers. fbx-optimizer-app.js and fbx-pose-editor-app.js
// import helpers from it, so the full Viewer app booted on those pages:
// a stray WebGLRenderer on their #viewport + crash at
// $('opt-skeleton')/$('opt-bones') (missing there) + fake toast "Lỗi: ...".
// Measured in headless Chromium on fbx-optimizer: console TypeError at
// initApp (fbx-viewer-app.js:455).
// FIX: boot only when #view-modes exists (unique to tools/fbx-viewer.html).
//
// BUG 2 — js/glb-optimizer-app.js guarded its auto-boot on #opt-results,
// but that id ALSO exists on tools/fbx-optimizer.html (and
// model-optimizer / export-optimizer). Importing it for dedupePositions /
// reductionPercent booted the whole GLB Optimizer app on the FBX Optimizer
// page: second Viewer + second file-input listener + PAGEERROR
// "Cannot set properties of null (setting 'onclick')" at
// $('btn-upload').onclick (no such button on the FBX page) + hijacked
// btn-export / btn-orig / btn-opt / btn-reset-view handlers.
// FIX: guard also requires #opt-dedupe (unique to tools/glb-optimizer.html).
//
// BUG 3 — js/fbx-splitter-app.js attached the file-input / Import-button /
// dropzone listeners only AFTER 5 dynamic three.js imports resolved.
// Setting a file in the first seconds after page load fired `change` with
// no listener — the file was silently dropped, page stayed on
// "Chưa tải file FBX" (measured in headless Chromium 2026-12-01, builder2:
// setInputFiles 5 s after open -> 150 s wait, still "Chưa chọn file nào").
// Same class as the race js/glb-optimizer-app.js already fixed with an
// early listener + queue.
// FIX: attach the import listeners FIRST (before the awaits), queue the
// file if the app is not ready yet, process it once ready. No duplicate
// late listeners (would double-load the file).
//
// Tests: (1) helpers still work after the edits; (2) source-level guard
// assertions; (3) behavioural stub-document tests — dynamic import with a
// fake `document` proves boot does / does not happen depending on the
// marker ids, without a browser. Writes test/test-fbx-retest-builder2.json.
// Run: node test/test-fbx-retest-builder2.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-fbx-retest-builder2.json');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const unhandled = [];
process.on('unhandledRejection', (e) => { unhandled.push(String(e && e.message || e)); });

const viewerSrc = fs.readFileSync(path.join(DIR, '..', 'js', 'fbx-viewer-app.js'), 'utf8');
const glbOptSrc = fs.readFileSync(path.join(DIR, '..', 'js', 'glb-optimizer-app.js'), 'utf8');
const splitterSrc = fs.readFileSync(path.join(DIR, '..', 'js', 'fbx-splitter-app.js'), 'utf8');

// ---------- 1) helpers still work ----------
console.log('=== helpers after fix ===');
{
  const mod = await import('../js/fbx-viewer-app.js');
  const buf = Buffer.alloc(64);
  buf.write('Kaydara FBX Binary  \x00', 0, 'ascii');
  buf.writeUInt32LE(7300, 23);
  const h = mod.parseFBXHeader(buf);
  check('parseFBXHeader: binary v7300 still works', h.format === 'binary' && h.version === 7300);
  check('isFBX: true for binary header', mod.isFBX(buf) === true);
  check('formatBytes: 3923180 -> 3.74 MB', mod.formatBytes(3923180) === '3.74 MB', mod.formatBytes(3923180));
  check('collectFBXStats exported', typeof mod.collectFBXStats === 'function');
  check('buildBoneTree exported', typeof mod.buildBoneTree === 'function');
}
{
  const mod = await import('../js/glb-optimizer-app.js');
  check('reductionPercent(1000, 700) === 30', mod.reductionPercent(1000, 700) === 30, String(mod.reductionPercent(1000, 700)));
  check('reductionPercent bad input -> null', mod.reductionPercent(0, 5) === null && mod.reductionPercent(100, -1) === null);
  const d = mod.dedupePositions(new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 0]), new Uint32Array([0, 1, 2, 3]));
  check('dedupePositions: still dedupes (4 verts -> 3 unique)', d && d.positions && d.positions.length / 3 === 3, d ? `unique=${d.positions.length / 3}` : 'no result');
  check('quantizePositions exported', typeof mod.quantizePositions === 'function');
}

// ---------- 2) source-level guard assertions ----------
console.log('\n=== guard source ===');
check('viewer-app boots only with #view-modes marker',
  /getElementById\('view-modes'\)/.test(viewerSrc) &&
  viewerSrc.includes("typeof document !== 'undefined' && document.getElementById('view-modes')"),
  'guard line present');
check('viewer-app guard does NOT boot on bare document check alone',
  !/^if \(typeof document !== 'undefined'\) \{$/m.test(viewerSrc));
check('glb-optimizer guard requires #opt-dedupe',
  /getElementById\('opt-dedupe'\)/.test(glbOptSrc) &&
  glbOptSrc.includes("document.getElementById('opt-results') && document.getElementById('opt-dedupe')"),
  'guard line present');
{
  // Marker uniqueness on disk: #view-modes only in fbx-viewer.html,
  // #opt-dedupe only in glb-optimizer.html (among tools/*.html).
  const toolsDir = path.join(DIR, '..', 'tools');
  const withViewModes = fs.readdirSync(toolsDir).filter((f) => f.endsWith('.html') && fs.readFileSync(path.join(toolsDir, f), 'utf8').includes('id="view-modes"'));
  const withOptDedupe = fs.readdirSync(toolsDir).filter((f) => f.endsWith('.html') && fs.readFileSync(path.join(toolsDir, f), 'utf8').includes('id="opt-dedupe"'));
  check('#view-modes is unique to tools/fbx-viewer.html', withViewModes.length === 1 && withViewModes[0] === 'fbx-viewer.html', withViewModes.join(','));
  check('#opt-dedupe is unique to tools/glb-optimizer.html', withOptDedupe.length === 1 && withOptDedupe[0] === 'glb-optimizer.html', withOptDedupe.join(','));
  const fbxOptHtml = fs.readFileSync(path.join(toolsDir, 'fbx-optimizer.html'), 'utf8');
  check('fbx-optimizer.html has #opt-results (old guard fired there) but NO #opt-dedupe / #btn-upload',
    fbxOptHtml.includes('id="opt-results"') && !fbxOptHtml.includes('id="opt-dedupe"') && !fbxOptHtml.includes('id="btn-upload"'));
  const poseEdHtml = fs.readFileSync(path.join(toolsDir, 'fbx-pose-editor.html'), 'utf8');
  check('fbx-pose-editor.html has NO #view-modes (viewer boot must stay off there)', !poseEdHtml.includes('id="view-modes"'));
  // B3: splitter early import listeners.
  const firstImportIdx = splitterSrc.indexOf("await import('three')");
  const listenerIdx = splitterSrc.indexOf("file-input').addEventListener('change'");
  check('splitter: file-input listener is attached BEFORE the first dynamic import',
    listenerIdx !== -1 && firstImportIdx !== -1 && listenerIdx < firstImportIdx,
    `listener@${listenerIdx} import@${firstImportIdx}`);
  check('splitter: handlePicked + queuedFile queue pattern present',
    splitterSrc.includes('queuedFile') && splitterSrc.includes('handlePicked') && splitterSrc.includes('appReady = true'));
  check('splitter: exactly ONE file-input change listener (no double-load)',
    (splitterSrc.match(/file-input'\)\.addEventListener\('change'/g) || []).length === 1);
  check('splitter: queued file is processed once ready',
    splitterSrc.includes('if (queuedFile) { const f = queuedFile; queuedFile = null; loadFile(f); }'));
}

// ---------- 3) behavioural stub-document tests ----------
console.log('\n=== stub-document boot behaviour ===');
function stubEl() {
  return {
    textContent: '', innerHTML: '', value: '', disabled: false, checked: false,
    classList: { add() {}, remove() {}, toggle() {} },
    style: {}, dataset: {},
    addEventListener() {}, removeEventListener() {},
    appendChild() {}, setAttribute() {}, click() {},
    querySelectorAll: () => [], querySelector: () => null,
    getContext: () => null, getBoundingClientRect: () => ({ width: 800, height: 420 }),
  };
}
function installDoc(presentIds) {
  const els = new Map();
  const calls = { fileInputListeners: 0, toastWrites: [] };
  const toastEl = stubEl();
  Object.defineProperty(toastEl, 'textContent', {
    get() { return this._t || ''; },
    set(v) { this._t = v; calls.toastWrites.push(v); },
  });
  els.set('toast', toastEl);
  globalThis.document = {
    getElementById(id) {
      if (!presentIds.has(id)) return null;
      if (!els.has(id)) {
        const el = stubEl();
        if (id === 'file-input') {
          el.addEventListener = () => { calls.fileInputListeners++; };
        }
        els.set(id, el);
      }
      return els.get(id);
    },
    querySelectorAll: () => [],
    querySelector: () => null,
    createElement: () => stubEl(),
  };
  return calls;
}
function uninstallDoc() { delete globalThis.document; }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 3a. viewer-app: no #view-modes -> must NOT boot (no console.error, no toast).
{
  const origErr = console.error; let errCalls = 0;
  console.error = () => { errCalls++; };
  const calls = installDoc(new Set(['toast']));
  try {
    await import(pathToFileURL(path.join(DIR, '..', 'js', 'fbx-viewer-app.js')).href + '?b2-neg1');
    await sleep(1500);
  } finally { uninstallDoc(); console.error = origErr; }
  check('viewer-app: no boot without #view-modes (no console.error)', errCalls === 0, `${errCalls} console.error calls`);
  check('viewer-app: no boot without #view-modes (no toast write)', calls.toastWrites.length === 0, `${calls.toastWrites.length} toast writes`);
}
// 3b. viewer-app: WITH #view-modes -> boot IS attempted (initApp runs, fails
// on import('three') under Node, catch writes toast "Lỗi: ...").
{
  const origErr = console.error; console.error = () => {};
  const calls = installDoc(new Set(['toast', 'view-modes']));
  try {
    await import(pathToFileURL(path.join(DIR, '..', 'js', 'fbx-viewer-app.js')).href + '?b2-pos1');
    await sleep(2500);
  } finally { uninstallDoc(); console.error = origErr; }
  check('viewer-app: boot attempted WITH #view-modes (toast gets "Lỗi: ...")',
    calls.toastWrites.some((t) => typeof t === 'string' && t.startsWith('Lỗi: ')),
    JSON.stringify(calls.toastWrites.slice(0, 1)));
}
// 3c. glb-optimizer-app: #opt-results present but NO #opt-dedupe (FBX page)
// -> must NOT boot (no file-input listener attached).
{
  const calls = installDoc(new Set(['toast', 'opt-results', 'file-input']));
  try {
    await import(pathToFileURL(path.join(DIR, '..', 'js', 'glb-optimizer-app.js')).href + '?b2-neg2');
    await sleep(1500);
  } finally { uninstallDoc(); }
  check('glb-optimizer-app: no boot on #opt-results without #opt-dedupe (0 file-input listeners)', calls.fileInputListeners === 0, `${calls.fileInputListeners} listeners`);
}
// 3d. glb-optimizer-app: neither marker -> must NOT boot either.
{
  const calls = installDoc(new Set(['toast', 'file-input']));
  try {
    await import(pathToFileURL(path.join(DIR, '..', 'js', 'glb-optimizer-app.js')).href + '?b2-neg3');
    await sleep(1000);
  } finally { uninstallDoc(); }
  check('glb-optimizer-app: no boot without markers (0 file-input listeners)', calls.fileInputListeners === 0, `${calls.fileInputListeners} listeners`);
}
// 3e. splitter: import listeners are attached SYNCHRONOUSLY at import
// time (before any dynamic import resolves) — the fix for B3.
{
  const counts = { fileInput: 0, btnImport: 0, btnImport2: 0, dropzone: 0 };
  const mkEl = (key) => {
    const el = stubEl();
    el.addEventListener = () => { counts[key]++; };
    return el;
  };
  const els = {
    'file-input': mkEl('fileInput'),
    'btn-import': mkEl('btnImport'),
    'btn-import2': mkEl('btnImport2'),
    dropzone: mkEl('dropzone'),
    'char-status': stubEl(),
    toast: stubEl(),
  };
  globalThis.document = {
    getElementById: (id) => els[id] || null,
    querySelectorAll: () => [],
    querySelector: () => null,
    createElement: () => stubEl(),
  };
  try {
    await import(pathToFileURL(path.join(DIR, '..', 'js', 'fbx-splitter-app.js')).href + '?b2-split1');
    await sleep(800); // let the (expected) import('three') rejection surface
  } finally { uninstallDoc(); }
  check('splitter: file-input change listener attached at import time', counts.fileInput >= 1, `${counts.fileInput} listeners`);
  check('splitter: btn-import / btn-import2 click listeners attached at import time', counts.btnImport >= 1 && counts.btnImport2 >= 1, `import=${counts.btnImport} import2=${counts.btnImport2}`);
  check('splitter: dropzone listeners attached at import time (click/dragover/dragleave/drop)', counts.dropzone >= 4, `${counts.dropzone} listeners`);
}
const unexpectedRejections = unhandled.filter((m) => !/Cannot find package 'three'/.test(m));
check('no UNEXPECTED unhandled rejections during stub tests (the splitter import-three rejection under Node is expected)',
  unexpectedRejections.length === 0, unexpectedRejections.join(' | ').slice(0, 200));

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'builder2 retest regression: auto-boot guard fixes in js/fbx-viewer-app.js (#view-modes) and js/glb-optimizer-app.js (#opt-dedupe). Stub-document behavioural tests use dynamic import with cache-busting query.',
  unhandledRejections: unhandled,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
