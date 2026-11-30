// test-blender-import.js — Node tests for the blender-addons silent-import fix
// (user report 2026-12-01 ~00:08–00:17: FBX + GLB attached on the LIVE page
// but the page stayed "Chưa tải mô hình", no error shown).
//
// Root cause: js/blender-addons.js statically imported ../js/quadruped-rig.js,
// which was never pushed to GitHub (404 on Pages). A failed static import
// aborts the WHOLE module before the file-input listener is ever attached,
// so attaching a file does nothing, silently.
//
// Coverage (Node, no browser needed):
//  1) js/blender-addons.js has NO static import of quadruped-rig.js.
//  2) a lazy loader quadModule() exists: dynamic import() inside try/catch,
//     cached, returns null on failure.
//  3) runQuadrupedRig() awaits quadModule(), handles null with the i18n
//     error keys, and destructures the module's REAL export names
//     (detectQuadruped + buildQuadrupedRig aliased to buildQuadrupedRigFromMesh).
//  4) the file-input wiring is intact: #ba-file change -> importAndRig.
//  5) i18n keys baQuadModuleMissing / baQuadModuleMissingDetail exist in
//     BOTH vi and en, non-empty, and t() returns the right language.
//  6) tools/blender-addons.html has the boot-check: hidden #ba-boot-error
//     div + classic script that reports a blender-addons.js load failure
//     into #ba-status (error listener on the script element + 30 s poll
//     for window.__blenderaddons), scoped to blender-addons.js only.
//  7) js/quadruped-rig.js exists locally and exports detectQuadruped +
//     buildQuadrupedRig (the lazy import has something to load).
//  8) no NEW hard Vietnamese string was added by this fix in
//     js/blender-addons.js (the error path uses t() keys only).
// Run: node test/test-blender-import.js — writes test/test-blender-import.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { I18N, t } from '../js/i18n.js';
import { detectQuadruped, buildQuadrupedRig } from '../js/quadruped-rig.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'test', 'test-blender-import.json');
let pass = 0, fail = 0;
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail: String(detail).slice(0, 200) });
  if (ok) pass++; else { fail++; console.log(`FAIL: ${name} — ${detail}`); }
}

const ba = fs.readFileSync(path.join(ROOT, 'js', 'blender-addons.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'tools', 'blender-addons.html'), 'utf8');

// --- 1) no static import of quadruped-rig.js --------------------------
check('no static import of quadruped-rig.js',
  !/^import\s+[^;]*quadruped-rig\.js/m.test(ba),
  'a static import would kill the whole module on a 404');
check('no other static import mentions quadruped-rig',
  !ba.includes("from '../js/quadruped-rig.js'") && !ba.includes('from "../js/quadruped-rig.js"'));

// --- 2) lazy loader ----------------------------------------------------
check('quadModule() defined', /async function quadModule\(\)/.test(ba));
check('quadModule uses dynamic import() of quadruped-rig.js',
  /await import\(['"]\.\.\/js\/quadruped-rig\.js['"]\)/.test(ba));
check('quadModule try/catch returns null on failure',
  /try\s*\{\s*_quadMod\s*=\s*await import\(['"]\.\.\/js\/quadruped-rig\.js['"]\)[^}]*\}\s*catch\s*\([^)]*\)\s*\{\s*_quadMod\s*=\s*null/.test(ba));
check('quadModule result is cached (_quadTried guard)',
  /if\s*\(_quadTried\)\s*return _quadMod/.test(ba));
check('quadModule is only called from runQuadrupedRig',
  (ba.match(/quadModule\(\)/g) || []).length === 2, // definition + 1 call site
  `calls: ${(ba.match(/quadModule\(\)/g) || []).length}`);

// --- 3) runQuadrupedRig handles the missing module ---------------------
const rq = ba.slice(ba.indexOf('async function runQuadrupedRig()'));
check('runQuadrupedRig awaits quadModule()',
  /await quadModule\(\)/.test(rq));
check('runQuadrupedRig null branch uses baQuadModuleMissing key',
  /t\(getLang\(\),\s*'baQuadModuleMissing'\)/.test(rq));
check('runQuadrupedRig null branch uses baQuadModuleMissingDetail key',
  /t\(getLang\(\),\s*'baQuadModuleMissingDetail'\)/.test(rq));
check('runQuadrupedRig null branch shows the error (Prog.finish + setResult)',
  /if\s*\(!quad\)[\s\S]{0,400}Prog\.finish\(errMsg\)/.test(rq)
  && /if\s*\(!quad\)[\s\S]{0,400}setResult\('ba-modular-result'/.test(rq));
check('destructures the real export names (buildQuadrupedRig aliased)',
  /const\s*\{\s*detectQuadruped,\s*buildQuadrupedRig:\s*buildQuadrupedRigFromMesh\s*\}\s*=\s*quad/.test(rq),
  'module exports buildQuadrupedRig, not buildQuadrupedRigFromMesh');
check('detectQuadruped still called with { bbox, positions }',
  /detectQuadruped\(\{\s*bbox,\s*positions\s*\}\)/.test(rq));
check('buildQuadrupedRigFromMesh still called with { bbox, positions }',
  /buildQuadrupedRigFromMesh\(\{\s*bbox,\s*positions\s*\}\)/.test(rq));

// --- 4) file-input wiring intact ---------------------------------------
check('#ba-file change listener calls importAndRig',
  /\$\('ba-file'\)\.addEventListener\('change'[\s\S]{0,200}importAndRig\(f\)/.test(ba));
check('importAndRig catch still surfaces errors (Prog.finish + setStatus)',
  /catch\s*\(e\)\s*\{\s*Prog\.finish\('Lỗi nhập: '\s*\+\s*e\.message\)/.test(ba));

// --- 5) i18n keys --------------------------------------------------------
for (const key of ['baQuadModuleMissing', 'baQuadModuleMissingDetail']) {
  check(`i18n vi has ${key}`, typeof I18N.vi[key] === 'string' && I18N.vi[key].length > 10,
    String(I18N.vi[key]).slice(0, 80));
  check(`i18n en has ${key}`, typeof I18N.en[key] === 'string' && I18N.en[key].length > 10,
    String(I18N.en[key]).slice(0, 80));
  check(`t('vi', ${key}) returns the VI string`, t('vi', key) === I18N.vi[key]);
  check(`t('en', ${key}) returns the EN string`, t('en', key) === I18N.en[key]);
  check(`t('vi', ${key}) mentions the module file`, /quadruped-rig\.js/.test(I18N.vi[key]));
}

// --- 6) HTML boot-check --------------------------------------------------
check('html has hidden #ba-boot-error div with a message',
  /<div id="ba-boot-error" hidden>[^<]{20,}<\/div>/.test(html));
check('boot-check is a classic (non-module) script',
  /<script>\s*\(function \(\) \{\s*\/\/ Boot-check/.test(html));
check('boot-check listens for script load errors (capture phase)',
  /window\.addEventListener\('error', function \(ev\)[\s\S]{0,200}tagName === 'SCRIPT'/.test(html));
check('boot-check error listener is scoped to blender-addons.js only',
  /blender-addons\\\.js\$/.test(html) && !/rigbiendang\.js\$/.test(html),
  'must not fire for the separate rigbiendang inline module');
check('boot-check polls window.__blenderaddons up to 30 s',
  /setInterval\(function \(\) \{\s*if \(window\.__blenderaddons\)[\s\S]{0,120}\+\+n >= 30/.test(html));
check('boot-check writes the message into #ba-status',
  /document\.getElementById\('ba-status'\)/.test(html)
  && /st\.textContent = msg\.textContent/.test(html));

// --- 7) quadruped module exists + exports --------------------------------
check('js/quadruped-rig.js exists on disk',
  fs.existsSync(path.join(ROOT, 'js', 'quadruped-rig.js')));
check('quadruped-rig.js exports detectQuadruped (function)',
  typeof detectQuadruped === 'function');
check('quadruped-rig.js exports buildQuadrupedRig (function)',
  typeof buildQuadrupedRig === 'function');

// --- 8) no new hard VI string in the fix ---------------------------------
// The only new user-visible strings this fix adds in JS are the two t()
// keys; the lazy-loader comment + code must not contain a hard VI literal
// that reaches the UI (Prog.finish / setResult / setStatus with a literal).
const newBlock = ba.slice(ba.indexOf('// Lazy load js/quadruped-rig.js'), ba.indexOf('import { computeNeckAutofix }'));
check('lazy-loader block adds no UI string literal',
  !/Prog\.(finish|step|start)\('[^']*[à-ỹ]/.test(newBlock)
  && !/set(Result|Status)\([^)]*'[^']*[à-ỹ]/.test(newBlock));
check('blender-addons.js imports t/getLang from i18n',
  /import \{ t, getLang \} from '\.\.\/js\/i18n\.js';/.test(ba));

fs.writeFileSync(OUT, JSON.stringify({ pass, fail, results }, null, 2));
console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
