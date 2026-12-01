// test-blend-import-animation.js — BOSS1-BLEND-FIX (lỗi 5): .blend import
// on tools/animation.html + js/app.js, backed by js/blend-import.js.
//
// Unlike test-blend-import.js (synthetic fixtures only), THIS test parses
// the REAL .blend file the user sent:
//   ~/workspace/user/files/nhanvat2_rig_armfix_16_4byh.blend
//   (8,563,479 B, Blender 5.1, format version 1, 17-byte header)
// and asserts the exact values measured from it (header, block counts,
// ID names, SDNA struct count). If that file is absent the real-file
// checks FAIL with a clear message — they must never silently pass.
// It also checks, statically, that the old "Only .glb / .fbx are
// accepted" toast can no longer block a .blend file (every import entry
// point routes .blend to onBlendFile before loadCharacterFile), that the
// four file inputs accept .blend, that the info panel + export-script
// download links are wired, and that every blend.* i18n key the panel
// uses exists in both the vi and en dicts.
// Writes test/test-blend-import-animation.json.
// Run: node test/test-blend-import-animation.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BLEND_LIMITS,
  analyzeBlend,
  isZstdBlend,
} from '../js/blend-import.js';
import { I18N } from '../js/i18n.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(DIR, 'test-blend-import-animation.json');
// Real .blend fixture: lives outside the repo (user upload), referenced
// by path so the test fails loudly instead of passing silently if moved.
const REAL_BLEND = path.resolve(DIR, '../../user/files/nhanvat2_rig_armfix_16_4byh.blend');
const APP = fs.readFileSync(path.resolve(DIR, '../js/app.js'), 'utf8');
const HTML = fs.readFileSync(path.resolve(DIR, '../tools/animation.html'), 'utf8');
const IMPORT_JS = fs.readFileSync(path.resolve(DIR, '../js/import.js'), 'utf8');

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++;
  else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

console.log('=== real .blend file (Blender 5.1, format 1) ===');
if (!fs.existsSync(REAL_BLEND)) {
  check(`real .blend fixture exists at ${REAL_BLEND}`, false, 'MISSING — cannot verify the parser against a real file');
} else {
  const buf = new Uint8Array(fs.readFileSync(REAL_BLEND));
  check('real file size is 8,563,479 B', buf.length === 8563479, `${buf.length} B`);
  check('real file header is BLENDER17-01v0501',
    Buffer.from(buf.slice(0, 17)).toString('latin1') === 'BLENDER17-01v0501',
    Buffer.from(buf.slice(0, 17)).toString('latin1'));
  const r = await analyzeBlend(buf);
  check('analyzeBlend(real file): ok true', r.ok === true, `ok=${r.ok} code=${r.code || '-'}`);
  check('header: formatVersion 1, headerSize 17, pointerSize 8, little-endian',
    r.header && r.header.formatVersion === 1 && r.header.headerSize === 17
    && r.header.pointerSize === 8 && r.header.littleEndian === true,
    JSON.stringify(r.header));
  check('header: version 0501 -> Blender 5.1',
    r.header && r.header.version === '0501' && r.header.versionLabel === '5.1',
    r.header ? r.header.versionLabel : 'no header');
  check('header: not compressed (plain BLENDER magic, no gzip/zstd)',
    r.compressed === false && isZstdBlend(buf) === false);
  check('totalBlocks is 38,848', r.totalBlocks === 38848, `total=${r.totalBlocks}`);
  check('counts: OB 2, ME 1, AR 1, AC 0, DATA 38,812, DNA1 1, ENDB 1',
    r.counts.OB === 2 && r.counts.ME === 1 && r.counts.AR === 1
    && (r.counts.AC || 0) === 0 && r.counts.DATA === 38812
    && r.counts.DNA1 === 1 && r.counts.ENDB === 1,
    JSON.stringify(r.counts));
  check('objectNames = OBArmature + OBtripo_node_52747180-…',
    r.names.objectNames.length === 2
    && r.names.objectNames[0] === 'OBArmature'
    && r.names.objectNames[1] === 'OBtripo_node_52747180-d43e-416f-9652-52727ac2c87f',
    r.names.objectNames.join(', '));
  check('meshNames = MEtripo_mesh_52747180-…',
    r.names.meshNames.length === 1
    && r.names.meshNames[0] === 'MEtripo_mesh_52747180-d43e-416f-9652-52727ac2c87f',
    r.names.meshNames.join(', '));
  check('armatureNames = [ARArmature]',
    r.names.armatureNames.join(',') === 'ARArmature', r.names.armatureNames.join(','));
  check('actionNames is empty (file has 0 clips)',
    r.names.actionNames.length === 0, `actions=${r.names.actionNames.length}`);
  check('SDNA found, structCount is 981',
    r.names.sdnaFound === true && r.names.structCount === 981,
    `sdnaFound=${r.names.sdnaFound} structCount=${r.names.structCount}`);
  check('readable = header + block-list + id-names',
    r.readable.join(',') === 'header,block-list,id-names', r.readable.join(','));
  check('unreadable = BLEND_LIMITS (6 codes, geometry/rig/animation NOT claimed)',
    r.unreadable.length === 6 && r.unreadable.every((c) => BLEND_LIMITS.includes(c)),
    r.unreadable.join(','));
  check('no warnings on the real file (complete file, ENDB + DNA1 present)',
    r.warnings.length === 0, r.warnings.join(' | '));
  check('fileSize reported matches the buffer', r.fileSize === buf.length);
}

console.log('\n=== format-0 regression (synthetic, no real old file) ===');
{
  const enc = new TextEncoder();
  const concat = (...parts) => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let off = 0;
    for (const p of parts) { out.set(p, off); off += p.length; }
    return out;
  };
  const u32 = (v) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v, true); return b; };
  const pad4 = (b) => { const o = new Uint8Array(Math.ceil(b.length / 4) * 4); o.set(b); return o; };
  const idData = (name) => {
    const d = new Uint8Array(4 * 8 + 66);
    d.set(enc.encode(name), 4 * 8);
    return d;
  };
  const block = (code, data) => concat(enc.encode(code), u32(data.length), new Uint8Array(8), u32(0), u32(1), data);
  const file = concat(
    enc.encode('BLENDER_v510'),
    block('OB  ', idData('OBCube')),
    block('ENDB', new Uint8Array(0)),
  );
  const r = await analyzeBlend(file);
  check('v0 synthetic still parses: ok, formatVersion 0, version 5.1',
    r.ok === true && r.header.formatVersion === 0 && r.header.versionLabel === '5.1',
    JSON.stringify(r.header));
  check('v0 synthetic: OB name still extracted via 4-pointer offset',
    r.names.objectNames.join(',') === 'OBCube', r.names.objectNames.join(','));
}

console.log('\n=== zstd-compressed .blend (Blender 5.0+ default) ===');
{
  const zstd = new Uint8Array([0x28, 0xb5, 0x2f, 0xfd, 0, 0, 0, 0]);
  check('isZstdBlend detects the zstd magic', isZstdBlend(zstd) === true);
  const r = await analyzeBlend(zstd);
  check('analyzeBlend(zstd): ok false, code ZSTD_COMPRESSED (not misread as NOT_BLEND)',
    r.ok === false && r.code === 'ZSTD_COMPRESSED', `ok=${r.ok} code=${r.code}`);
}

console.log('\n=== .blend routing: old toast can no longer block .blend ===');
{
  check('js/import.js still rejects non-GLB/FBX (safety net for other extensions)',
    IMPORT_JS.includes('Only .glb / .fbx are accepted'));
  check('js/app.js does NOT contain the old toast string',
    !APP.includes('Only .glb / .fbx are accepted'));
  check('app.js imports analyzeBlend from ./blend-import.js',
    APP.includes("import { analyzeBlend, BLEND_LIMITS } from './blend-import.js'"));
  check('app.js defines isBlendFile + onBlendFile + renderBlendPanel',
    APP.includes('const isBlendFile') && APP.includes('async function onBlendFile')
    && APP.includes('function renderBlendPanel'));
  const fnBody = (name) => {
    const start = APP.indexOf(`async function ${name}(`);
    if (start < 0) return '';
    return APP.slice(start, start + 4000);
  };
  const routesBeforeLoad = (name) => {
    const body = fnBody(name);
    const route = body.indexOf('isBlendFile(file)');
    const load = body.indexOf('loadCharacterFile(file)');
    return route >= 0 && load > 0 && route < load;
  };
  check('onImportFile routes .blend before loadCharacterFile', routesBeforeLoad('onImportFile'));
  check('onImportTargetFile routes .blend before loadCharacterFile', routesBeforeLoad('onImportTargetFile'));
  check('onMocapImport routes .blend before loadCharacterFile',
    (() => {
      const body = fnBody('onMocapImport');
      const route = body.indexOf('isBlendFile(file)');
      const load = body.indexOf('loadCharacterFile(file)');
      return route >= 0 && load > 0 && route < load;
    })());
  check('retarget-glb handler routes .blend to onBlendFile, not onMocapImport',
    /retarget-glb-input'\)\.addEventListener\('change'[\s\S]{0,400}isBlendFile\(f\)[\s\S]{0,120}onBlendFile\(f\)/.test(APP));
  check('init wires the dedicated .blend button + input',
    APP.includes("$('btn-import-blend').onclick") && APP.includes("$('blend-file-input').addEventListener"));
  check('target input accept includes .blend',
    APP.includes("targetInput.accept = '.glb,.gltf,.fbx,.blend'"));
}

console.log('\n=== animation.html: inputs + button + panel ===');
{
  const acceptOf = (id) => {
    const m = HTML.match(new RegExp(`id="${id}"[^>]*accept="([^"]+)"`))
      || HTML.match(new RegExp(`accept="([^"]+)"[^>]*id="${id}"`));
    return m ? m[1] : null;
  };
  check('#file-input accepts .blend', (acceptOf('file-input') || '').split(',').includes('.blend'), acceptOf('file-input'));
  check('#mocap-file-input accepts .blend', (acceptOf('mocap-file-input') || '').split(',').includes('.blend'), acceptOf('mocap-file-input'));
  check('#retarget-glb-input accepts .blend', (acceptOf('retarget-glb-input') || '').split(',').includes('.blend'), acceptOf('retarget-glb-input'));
  check('#blend-file-input exists and accepts only .blend',
    HTML.includes('id="blend-file-input"') && acceptOf('blend-file-input') === '.blend',
    acceptOf('blend-file-input'));
  check('#btn-import-blend exists with data-i18n="blend.importBtn"',
    HTML.includes('id="btn-import-blend"') && HTML.includes('data-i18n="blend.importBtn"'));
  check('#blend-info-panel section exists (hidden until a .blend is read)',
    HTML.includes('id="blend-info-panel"') && /id="blend-info-panel"[^>]*hidden/.test(HTML));
  check('panel CSS is scoped to #blend-info-panel (no layout change elsewhere)',
    HTML.includes('#blend-info-panel {') && HTML.includes('#blend-info-panel .blend-actions'));
}

console.log('\n=== info panel: limit text + export-script downloads ===');
{
  check('renderBlendPanel shows the limit notice (blend.limitNotice)',
    APP.includes("t(L, 'blend.limitNotice')"));
  check('renderBlendPanel states bone count is unreadable (blend.bonesUnknown)',
    APP.includes("t(L, 'blend.bonesUnknown')"));
  check('renderBlendPanel links the repo GLB export script',
    APP.includes("'../scripts/export_blend_to_glb.py'"));
  check('renderBlendPanel links the repo FBX export script',
    APP.includes("'../scripts/export_blend_to_fbx.py'"));
  check('export scripts exist in the repo',
    fs.existsSync(path.resolve(DIR, '../scripts/export_blend_to_glb.py'))
    && fs.existsSync(path.resolve(DIR, '../scripts/export_blend_to_fbx.py')));
  check('renderBlendPanel lists the 4 export steps',
    ['blend.step1', 'blend.step2', 'blend.step3', 'blend.step4'].every((k) => APP.includes(`'${k}'`)));
  check('renderBlendPanel exposes the report on window.__demo3dBlendReport (browser-test hook)',
    APP.includes('window.__demo3dBlendReport'));
  check('renderBlendPanel builds the panel with textContent (no innerHTML with file data)',
    !/renderBlendPanel[\s\S]{0,6000}\.innerHTML/.test(APP.slice(APP.indexOf('function renderBlendPanel'))));
}

console.log('\n=== i18n: every blend.* key used exists in vi and en ===');
{
  const used = [...new Set([...APP.matchAll(/'blend\.([a-zA-Z]+)'/g)].map((m) => `blend.${m[1]}`))];
  check(`blend.* keys used by app.js: ${used.length} found`, used.length > 0, used.join(', '));
  for (const key of used) {
    check(`i18n vi + en both define '${key}'`,
      typeof I18N.vi[key] === 'string' && I18N.vi[key].length > 0
      && typeof I18N.en[key] === 'string' && I18N.en[key].length > 0);
  }
  check('HTML button label key blend.importBtn exists in both dicts',
    typeof I18N.vi['blend.importBtn'] === 'string' && typeof I18N.en['blend.importBtn'] === 'string');
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'BOSS1-BLEND-FIX: .blend import on tools/animation.html (real Blender 5.1 file parsed + .blend routing + info panel + i18n). Real fixture: ~/workspace/user/files/nhanvat2_rig_armfix_16_4byh.blend (8,563,479 B).',
  realBlend: {
    path: 'user/files/nhanvat2_rig_armfix_16_4byh.blend',
    fileSize: 8563479,
    version: '0501',
    versionLabel: '5.1',
    formatVersion: 1,
    totalBlocks: 38848,
    counts: { OB: 2, ME: 1, AR: 1, AC: 0, DATA: 38812, DNA1: 1, ENDB: 1 },
    objectNames: ['OBArmature', 'OBtripo_node_52747180-d43e-416f-9652-52727ac2c87f'],
    meshNames: ['MEtripo_mesh_52747180-d43e-416f-9652-52727ac2c87f'],
    armatureNames: ['ARArmature'],
    actionNames: [],
    sdnaStructs: 981,
  },
  pass, fail, failures,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
