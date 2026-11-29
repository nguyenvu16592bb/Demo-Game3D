// test-anim-layout-mobile.js — mobile layout v2 for tools/animation.html:
// bottom tab bar (Xem / Gói / Trạng thái / Menu) switching panels in
// portrait, tab + 2 columns in landscape, zero page scroll at 390x844,
// 844x390, 1280x800, 1919x998. Static checks (markup, CSS, i18n keys,
// neck-autofix button intact, app.js untouched) + a vm sandbox run of
// js/anim-mobile-tabs.js with a stubbed document/sessionStorage.
// Run: node test/test-anim-layout-mobile.js (writes
// test/test-anim-layout-mobile.json). The real-browser measurements live in
// docs/TOOLS-ROUND6-ANIM-LAYOUT-MOBILE.md (headless Chromium + CDP).
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const OUT = path.join(DIR, 'test-anim-layout-mobile.json');

let pass = 0, fail = 0;
const results = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

const html = fs.readFileSync(path.join(ROOT, 'tools/animation.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'css/main.css'), 'utf8');
const tabsJs = fs.readFileSync(path.join(ROOT, 'js/anim-mobile-tabs.js'), 'utf8');
const i18n = fs.readFileSync(path.join(ROOT, 'js/i18n.js'), 'utf8');
const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');

// ---------- markup: tab bar present, all old hooks intact ----------
check('html: body starts with data-mtab="view"',
  html.includes('<body class="anim-page" data-mtab="view">'));
check('html: mobile tab bar with 4 tabs (view/packs/state/nav)',
  ['data-mtab="view"', 'data-mtab="packs"', 'data-mtab="state"', 'data-mtab="nav"']
    .every((s) => html.includes(s)) && html.includes('class="mobile-tabbar"'));
check('html: tab bar labels have i18n keys (mtabView/mtabPacks/mtabState/mtabNav)',
  ['mtabView', 'mtabPacks', 'mtabState', 'mtabNav'].every((k) => html.includes(`data-i18n="${k}"`)));
check('html: anim-mobile-tabs.js is loaded',
  html.includes('<script src="../js/anim-mobile-tabs.js"></script>'));
check('html: neck-autofix button intact (id + hidden)',
  html.includes('id="btn-neck-autofix" hidden'));
const oldHooks = ['id="viewport"', 'id="btn-gen-rig"', 'id="btn-rig-ai"', 'id="btn-test-rig"',
  'id="pack-list"', 'id="clip-cards"', 'class="workflow-sticky"', 'id="btn-export-glb"',
  'id="mocap-video-input"', 'id="btn-mocap-video"', 'class="layout anim-layout"'];
check('html: all pre-existing hooks intact (viewport/rig/packs/clips/workflow/export/mocap)',
  oldHooks.every((s) => html.includes(s)), `${oldHooks.filter((s) => !html.includes(s)).join(', ') || 'all present'}`);

// ---------- CSS: v2 rules present, desktop 4-column shell intact ----------
check('css: mobile tab bar hidden on desktop',
  css.includes('body.anim-page .mobile-tabbar { display: none; }'));
check('css: mobile shell media query (<=900px, or short landscape)',
  css.includes('@media (max-width: 900px), (max-height: 500px) and (orientation: landscape)'));
check('css: one panel per tab in portrait (data-mtab rules)',
  ['body.anim-page[data-mtab="view"] .layout.anim-layout > main.workspace { display: flex; }',
   'body.anim-page[data-mtab="packs"] .layout.anim-layout > aside.packs { display: block; }',
   'body.anim-page[data-mtab="state"] .layout.anim-layout > aside.state { display: block; }',
   'body.anim-page[data-mtab="nav"] .layout.anim-layout > nav.side { display: flex; }']
    .every((s) => css.includes(s)));
check('css: header compacts to one scrollable row on mobile',
  css.includes('body.anim-page header.top { flex: none; flex-wrap: nowrap; overflow-x: auto;'));
check('css: landscape 2-column grid (280px side + workspace)',
  css.includes('@media (max-height: 500px) and (orientation: landscape)') &&
  css.includes('grid-template-columns: 280px minmax(0, 1fr)'));
check('css: landscape side tabs show workspace too (display:flex + grid-column: 2)',
  css.includes('body.anim-page[data-mtab="packs"] .layout.anim-layout > main.workspace,') &&
  css.includes('{ display: flex; grid-column: 2; }'));
check('css: desktop 4-column shell untouched (240/300/1fr/340, 100dvh)',
  css.includes('grid-template-columns: 240px 300px minmax(0, 1fr) 340px') &&
  css.includes('body.anim-page { height: 100vh; height: 100dvh; display: flex; flex-direction: column; overflow: hidden; }'));
check('css: v1 stacked mobile block is gone (no order: 1..4 column stacking)',
  !css.includes('> nav.side { order: 1;') && !css.includes('> aside.packs { order: 4;'));
check('css: tab bar pinned with safe-area padding',
  css.includes('env(safe-area-inset-bottom'));

// ---------- i18n: 4 tab keys in both languages, non-empty ----------
function dictBlock(src, lang) {
  const start = src.indexOf(`${lang}: {`);
  const end = src.indexOf('en: {', start);
  return src.slice(start, lang === 'vi' ? end : undefined);
}
const viBlock = dictBlock(i18n, 'vi');
const enBlock = dictBlock(i18n, 'en');
const mtabKeys = { mtabView: ['Xem', 'View'], mtabPacks: ['Gói hoạt ảnh', 'Animation packs'], mtabState: ['Trạng thái', 'Status'], mtabNav: ['Menu', 'Menu'] };
for (const [key, [vi, en]] of Object.entries(mtabKeys)) {
  check(`i18n: ${key} exists in VI ("${vi}") and EN ("${en}")`,
    viBlock.includes(`${key}: '${vi}'`) && enBlock.includes(`${key}: '${en}'`));
}

// ---------- app.js untouched by the tab feature ----------
check('app.js: no mobile-tab logic leaked in (tabs live in anim-mobile-tabs.js)',
  !appJs.includes('mobile-tabbar') && !appJs.includes('data-mtab'));

// ---------- vm sandbox: tab switching logic ----------
function makeEnv(storedTab) {
  const store = storedTab ? { 'demo3d-anim-mtab': storedTab } : {};
  const buttons = ['view', 'packs', 'state', 'nav'].map((t) => {
    const el = {
      _tab: t, _cls: new Set(t === 'view' ? ['active'] : []), _attrs: {},
      getAttribute: (k) => (k === 'data-mtab' ? el._tab : el._attrs[k] || null),
      setAttribute: (k, v) => { el._attrs[k] = v; },
      classList: {
        toggle: (c, on) => { if (on) el._cls.add(c); else el._cls.delete(c); },
        contains: (c) => el._cls.has(c),
      },
      addEventListener: (ev, fn) => { el._click = fn; },
      click() { if (el._click) el._click.call(el); },
    };
    return el;
  });
  const listeners = {};
  const body = {
    _mtab: 'view',
    getAttribute: (k) => (k === 'data-mtab' ? body._mtab : null),
    setAttribute: (k, v) => { body._mtab = v; },
  };
  const document = {
    body,
    addEventListener: (ev, fn) => { listeners[ev] = fn; },
    querySelectorAll: (sel) => (sel.includes('.mobile-tabbar') ? buttons : []),
  };
  const sessionStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
  };
  return { document, sessionStorage, buttons, body, listeners, store };
}
function runTabs(storedTab) {
  const env = makeEnv(storedTab);
  vm.createContext(env);
  vm.runInContext(tabsJs, env);
  env.listeners.DOMContentLoaded();
  return env;
}
{
  const env = runTabs(null);
  check('tabs js: default tab is view, Xem button active',
    env.body._mtab === 'view' && env.buttons[0].classList.contains('active'));
  env.buttons[2].click(); // Trạng thái
  check('tabs js: clicking Trạng thái sets body[data-mtab]=state + active class',
    env.body._mtab === 'state' && env.buttons[2].classList.contains('active') &&
    !env.buttons[0].classList.contains('active'));
  check('tabs js: choice is remembered in sessionStorage',
    env.store['demo3d-anim-mtab'] === 'state');
  env.buttons[3].click(); // Menu
  check('tabs js: clicking Menu sets body[data-mtab]=nav',
    env.body._mtab === 'nav' && env.buttons[3].classList.contains('active'));
  env.buttons[1].click(); // Gói
  check('tabs js: clicking Gói sets body[data-mtab]=packs',
    env.body._mtab === 'packs');
}
{
  const env = runTabs('packs');
  check('tabs js: stored tab packs is restored on load',
    env.body._mtab === 'packs' && env.buttons[1].classList.contains('active'));
}
{
  const env = runTabs('bogus');
  check('tabs js: invalid stored tab falls back to view',
    env.body._mtab === 'view' && env.buttons[0].classList.contains('active'));
}
results.tabsJs = { sandbox: 'vm with stubbed document/sessionStorage' };

fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
