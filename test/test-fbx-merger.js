// test-fbx-merger.js — test js/fbx-merger-app.js (pure helpers, Node-safe).
// 1) Synthetic unit tests (rename planning, track-name rewriting, layout
//    offsets, offset parsing, clip selection, merge stats, size delta,
//    export file name, group-name sanitising, input validation, node-name
//    collect/apply/restore on fake traverse trees).
// 2) REAL FBX files (READ-ONLY, never copied into the repo): header magic
//    + version of the files the browser probe merges — the Mixamo file in
//    ~/workspace/user/files, nv2/nv3_Rigged_Anims.fbx in
//    ~/workspace/nhanvat23, and thieulam-Mixamo.fbx in
//    ~/workspace/.test-fbx. NOTE: the Mixamo file does NOT live in
//    ~/workspace/nhanvat23 (its real path is ~/workspace/user/files/).
// Writes test/test-fbx-merger.json. Run: node test/test-fbx-merger.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatBytes, formatNumber, formatClipTime,
  parseFBXHeader, isFBX,
  MERGE_LAYOUTS, CLIP_MODES, MERGE_LAYOUT_LABELS, CLIP_MODE_LABELS,
  NO_FBX_EXPORT_NOTE,
  planRenames, planClipNames, renameTrackName,
  collectNodeNames, applyRenamePlan, restoreOriginalNames, buildRenameMap,
  defaultGap, computeSideOffsets, computeLayoutOffsets, parseOffsetList,
  computeNormalizeFactors,
  selectClipKeys, mergeStatsSummary, sizeDeltaLabel,
  buildExportFileName, sanitizeGroupName, validateMergeInput, logLine,
} from '../js/fbx-merger-app.js';

const HOME = process.env.HOME;
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-fbx-merger.json');
const REAL_FILES = [
  { key: 'mixamo', path: path.resolve(HOME, 'workspace/user/files/nhanvat2_1_mixamo_202228-28230600.fbx'), size: 4727888 },
  { key: 'nv2anims', path: path.resolve(HOME, 'workspace/nhanvat23/nhanvat2_Rigged_Anims.fbx'), size: 3134124 },
  { key: 'nv3anims', path: path.resolve(HOME, 'workspace/nhanvat23/nhanvat3_Rigged_Anims.fbx'), size: 3239036 },
  { key: 'thieulam', path: path.resolve(HOME, 'workspace/.test-fbx/thieulam-Mixamo.fbx'), size: 9056956 },
];
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// Fake traverse tree for Node tests (duck-typed like a three Object3D).
function fakeNode(name, children = []) {
  return {
    name,
    userData: {},
    children,
    traverse(fn) {
      fn(this);
      for (const c of this.children) c.traverse(fn);
    },
  };
}

console.log('=== constants / labels ===');
check('MERGE_LAYOUTS: side + stack', MERGE_LAYOUTS.join(',') === 'side,stack');
check('CLIP_MODES: all + first + manual', CLIP_MODES.join(',') === 'all,first,manual');
check('labels are Vietnamese', /Xếp cạnh nhau/.test(MERGE_LAYOUT_LABELS.side) && /Chồng lên nhau/.test(MERGE_LAYOUT_LABELS.stack));
check('NO_FBX_EXPORT_NOTE says browsers cannot export FBX directly',
  /không xuất FBX trực tiếp/.test(NO_FBX_EXPORT_NOTE) && /GLB/.test(NO_FBX_EXPORT_NOTE));
check('re-exported formatBytes works', formatBytes(4727888) === '4.51 MB');
check('re-exported formatNumber works', formatNumber(50000) === '50,000');
check('re-exported formatClipTime works', formatClipTime(67) === '1:07');

console.log('\n=== planRenames ===');
{
  const p = planRenames([['Hips', 'Spine', 'Head'], ['Hips', 'Spine', 'LeftArm']]);
  check('first file keeps names', p.renamed[0].join(',') === 'Hips,Spine,Head');
  check('second file dupes renamed _2', p.renamed[1].join(',') === 'Hips_2,Spine_2,LeftArm');
  check('collisions counted (2)', p.collisions === 2, `${p.collisions}`);
  check('renames log lists from->to + fileIndex',
    p.renames.length === 2 && p.renames[0].from === 'Hips' && p.renames[0].to === 'Hips_2' && p.renames[0].fileIndex === 1);
}
{
  const p = planRenames([['A', 'A', 'A'], ['A']]);
  check('triple dupe in one file -> A, A_2, A_3, then A_4',
    p.renamed[0].join(',') === 'A,A_2,A_3' && p.renamed[1][0] === 'A_4', JSON.stringify(p.renamed));
  check('triple dupe: 3 collisions', p.collisions === 3);
}
{
  const p = planRenames([['Hips_2'], ['Hips', 'Hips']]);
  check('rename target already taken -> skips to _3',
    p.renamed[1].join(',') === 'Hips,Hips_3', JSON.stringify(p.renamed));
}
{
  const p = planRenames([['A', '', 'B'], []]);
  check('empty names skipped, no collision', p.collisions === 0 && p.renamed[0][1] === '');
  const p2 = planRenames([]);
  check('no files -> no renames', p2.collisions === 0 && p2.renamed.length === 0);
}

console.log('\n=== planClipNames ===');
{
  const p = planClipNames([
    { fileIndex: 0, name: 'Idle' }, { fileIndex: 0, name: 'Run' },
    { fileIndex: 1, name: 'Idle' }, { fileIndex: 1, name: 'Attack' },
    { fileIndex: 2, name: 'Idle' },
  ]);
  check('clip dupes renamed in input order',
    p.names.join(',') === 'Idle,Run,Idle_2,Attack,Idle_3', p.names.join(','));
  check('clip collisions counted (2)', p.collisions === 2);
}

console.log('\n=== renameTrackName ===');
{
  const map = { Hips: 'Hips_2', LeftArm: 'LeftArm_2' };
  check('Hips.position -> Hips_2.position', renameTrackName('Hips.position', map) === 'Hips_2.position');
  check('mixamorig:Hips.quaternion -> mixamorig:Hips_2.quaternion',
    renameTrackName('mixamorig:Hips.quaternion', map) === 'mixamorig:Hips_2.quaternion');
  check('untouched bone keeps name', renameTrackName('Head.scale', map) === 'Head.scale');
  check('no dot -> unchanged', renameTrackName('Hips', map) === 'Hips');
  check('empty -> unchanged', renameTrackName('', map) === '');
  check('Map input works', renameTrackName('LeftArm.position', new Map([['LeftArm', 'LeftArm_2']])) === 'LeftArm_2.position');
  check('property suffix kept verbatim', renameTrackName('Hips.position.x', map) === 'Hips_2.position.x');
}

console.log('\n=== collect / apply / restore node names (fake trees) ===');
{
  const root = fakeNode('Root', [fakeNode('Hips', [fakeNode('Spine')]), fakeNode('Head')]);
  check('collectNodeNames traversal order',
    collectNodeNames(root).join(',') === 'Root,Hips,Spine,Head');
  const changed = applyRenamePlan(root, ['Root', 'Hips_2', 'Spine', 'Head_2']);
  check('applyRenamePlan renames 2 nodes', changed === 2);
  check('names applied', collectNodeNames(root).join(',') === 'Root,Hips_2,Spine,Head_2');
  check('originals remembered in userData',
    root.children[0].userData._fbxMergerOrigName === 'Hips');
  const restored = restoreOriginalNames(root);
  check('restoreOriginalNames restores 2 nodes', restored === 2);
  check('names back to original', collectNodeNames(root).join(',') === 'Root,Hips,Spine,Head');
  check('restore is idempotent (second call 0)', restoreOriginalNames(root) === 0);
  // Re-merge after restore must plan from originals, not renames.
  const plan = planRenames([collectNodeNames(root), ['Hips', 'Spine']]);
  check('re-merge plans from originals (Hips collides again)',
    plan.renamed[1][0] === 'Hips_2', JSON.stringify(plan.renamed));
}
{
  check('collectNodeNames(null) -> []', collectNodeNames(null).length === 0);
  check('applyRenamePlan(null) -> 0', applyRenamePlan(null, ['x']) === 0);
  const map = buildRenameMap(['Hips', 'Spine', 'Head'], ['Hips_2', 'Spine', 'Head_2']);
  check('buildRenameMap only changed names',
    JSON.stringify(map) === JSON.stringify({ Hips: 'Hips_2', Head: 'Head_2' }), JSON.stringify(map));
  check('buildRenameMap first occurrence wins on dupes',
    buildRenameMap(['A', 'A'], ['A_2', 'A_3']).A === 'A_2');
}

console.log('\n=== layout offsets ===');
{
  check('defaultGap: 25% of widest, min 0.2', defaultGap([1.8, 1.0]) === 0.45 && defaultGap([0.4]) === 0.2);
  check('defaultGap: empty -> 0.5', defaultGap([]) === 0.5);
  const offs = computeSideOffsets([2, 2, 2], 0.5);
  check('side offsets 3x width-2 gap-0.5 -> -2.5, 0, 2.5',
    offs.map((o) => o.toFixed(2)).join(',') === '-2.50,0.00,2.50', offs.join(','));
  const offs2 = computeSideOffsets([1, 3], 1);
  check('unequal widths centred', offs2.map((o) => o.toFixed(2)).join(',') === '-2.00,1.00', offs2.join(','));
  check('single file -> offset 0', computeSideOffsets([2], 0.5)[0] === 0);
  const lay = computeLayoutOffsets('stack', [2, 2], 0.5);
  check('stack -> all zeros', lay.join(',') === '0,0');
  const manual = computeLayoutOffsets('side', [2, 2], 0.5, [0, 2.5]);
  check('manual offsets win over auto', manual.join(',') === '0,2.5');
  const badManual = computeLayoutOffsets('side', [2, 2], 0.5, [0]);
  check('manual with wrong length falls back to auto', badManual.length === 2 && badManual[0] !== 0);
}
{
  const p = parseOffsetList('0, 2.5, -2', 3);
  check('parseOffsetList ok', JSON.stringify(p.offsets) === JSON.stringify([0, 2.5, -2]) && p.error === null);
  const p2 = parseOffsetList('', 3);
  check('parseOffsetList empty -> auto (null)', p2.offsets === null && p2.error === null);
  const p3 = parseOffsetList('0, 2', 3);
  check('parseOffsetList wrong count -> error', p3.offsets === null && /Cần đúng 3 số/.test(p3.error), p3.error);
  const p4 = parseOffsetList('0, abc', 2);
  check('parseOffsetList non-number -> error', p4.offsets === null && /không phải là số/.test(p4.error), p4.error);
}
{
  // Real-world case from the browser probe: Mixamo ~1.8 units tall next
  // to nv2 ~180 units tall (100:1) — without normalisation the small
  // file is an invisible speck in the merged preview.
  const f = computeNormalizeFactors([1.8, 180, 180], true);
  check('normalize [1.8, 180, 180] -> [1, 0.01, 0.01]',
    f[0] === 1 && Math.abs(f[1] - 0.01) < 1e-9 && Math.abs(f[2] - 0.01) < 1e-9, f.join(','));
  check('normalize disabled -> all 1',
    computeNormalizeFactors([1.8, 180], false).join(',') === '1,1');
  check('normalize zero height -> 1 for that file',
    computeNormalizeFactors([2, 0, 4], true).join(',') === '1,1,0.5');
  check('normalize first height 0 -> all 1',
    computeNormalizeFactors([0, 180], true).join(',') === '1,1');
  check('normalize equal heights -> all 1',
    computeNormalizeFactors([1.8, 1.8], true).join(',') === '1,1');
}

console.log('\n=== clip selection ===');
{
  const files = [{ clips: ['Idle', 'Run'] }, { clips: ['Idle', 'Attack'] }];
  check('all: 4 clips', selectClipKeys('all', files).length === 4);
  const first = selectClipKeys('first', files);
  check('first: only file 0 clips', first.length === 2 && first.every((s) => s.fileIndex === 0));
  const manual = selectClipKeys('manual', files, new Set(['1:1']));
  check('manual: only ticked clip', manual.length === 1 && manual[0].name === 'Attack' && manual[0].fileIndex === 1);
  check('manual empty set -> none', selectClipKeys('manual', files, new Set()).length === 0);
  check('unknown mode -> none', selectClipKeys('bogus', files).length === 0);
}

console.log('\n=== merge stats / sizes / names ===');
{
  const total = mergeStatsSummary([
    { meshes: 1, bones: 41, clips: 1, verts: 37613, tris: 50000, fileSize: 4727888 },
    { meshes: 1, bones: 21, clips: 3, verts: 37613, tris: 50000, fileSize: 3134124 },
  ]);
  check('mergeStatsSummary sums all fields',
    total.files === 2 && total.meshes === 2 && total.bones === 62 && total.clips === 4 &&
    total.tris === 100000 && total.fileSize === 7862012, JSON.stringify(total));
  check('mergeStatsSummary empty -> zeros', mergeStatsSummary([]).files === 0);
  const d = sizeDeltaLabel(7862012, 5000000);
  check('sizeDeltaLabel smaller output has negative pct', d.pct === -36 && /→/.test(d.label), d.label);
  const d2 = sizeDeltaLabel(1000, 1500);
  check('sizeDeltaLabel bigger output has +pct', d2.pct === 50, d2.label);
  check('buildExportFileName(3)', buildExportFileName(3) === 'merged-3-files.glb');
  check('buildExportFileName(0) -> merged.glb', buildExportFileName(0) === 'merged.glb');
  check('sanitizeGroupName strips extension',
    sanitizeGroupName('nhanvat2_Rigged_Anims.fbx') === 'nhanvat2_Rigged_Anims');
  check('sanitizeGroupName strips spaces/symbols',
    sanitizeGroupName('my file (1).fbx') === 'my_file_1', sanitizeGroupName('my file (1).fbx'));
  check('validateMergeInput(0) errors', /ít nhất 2 file/.test(validateMergeInput(0)));
  check('validateMergeInput(1) errors', /ít nhất 2 file/.test(validateMergeInput(1)));
  check('validateMergeInput(2) ok', validateMergeInput(2) === null);
  check('logLine format [HH:MM:SS] text',
    /^\[\d{2}:\d{2}:\d{2}\] test$/.test(logLine('test', new Date(2026, 10, 30, 19, 23, 46))));
}

// ---------- real FBX headers (read-only) ----------
console.log('\n=== real FBX headers (read-only) ===');
const realResults = {};
for (const spec of REAL_FILES) {
  const exists = fs.existsSync(spec.path);
  check(`${spec.key}: file exists`, exists, spec.path);
  if (!exists) { realResults[spec.key] = { exists: false }; continue; }
  const buf = fs.readFileSync(spec.path);
  const size = buf.length;
  check(`${spec.key}: size matches expected (${formatBytes(spec.size)})`, size === spec.size,
    `${formatBytes(size)} at ${spec.path}`);
  const head = Buffer.from(buf.subarray(0, 256));
  check(`${spec.key}: isFBX(header)`, isFBX(head) === true);
  const parsed = parseFBXHeader(head);
  check(`${spec.key}: binary FBX version ${parsed.version}`,
    parsed.format === 'binary' && Number.isInteger(parsed.version) && parsed.version >= 7000,
    `${parsed.format} v${parsed.version}`);
  realResults[spec.key] = { path: spec.path, size, format: parsed.format, version: parsed.version };
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Pure-helper tests for js/fbx-merger-app.js + read-only FBX header checks on the real files the browser probe merges. No files were copied into the repo. NOTE: the Mixamo file nhanvat2_1_mixamo_202228-28230600.fbx lives in ~/workspace/user/files, not ~/workspace/nhanvat23.',
  realFiles: realResults,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
