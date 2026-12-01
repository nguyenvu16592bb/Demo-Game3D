// test-clip-form-gate.js — lỗi 13 (builder 13, 2026-12-01): clip người bị
// chặn nhầm thành "clip thú 4 chân" trên rig người boss1.
// Regression for the clip-form gate (js/packs.js clipForm / canPlayClip)
// + the rig-form detection of the two real files involved.
// (Node, no browser — the browser driver that replays the same verdicts
// live is ~/workspace/fix-boss1-walk-test/clipform13/probe{7,9}.mjs.)
//
// What is measured here:
//   A) clipForm unit cases (form field wins; kind-prefix fallback;
//      imported mocap kind 'mocap' -> 'human'; null -> 'human').
//   B) canPlayClip matrix incl. the boss1 cases: human clip + human rig
//      ALLOWED; quad clip + human rig BLOCKED with the exact reason the
//      user photographed; human clip + quadruped rig BLOCKED with the
//      exact opposite reason; unknown rig allows; exotic forms need
//      their own form (or extraForms).
//   C) Pack regression: TOTAL_CLIPS stays 81 before registration; after
//      registering the quadruped + other-forms packs EVERY clip in EVERY
//      pack classifies to its pack's form, and generateProceduralClip
//      round-trips the form (clipForm(proc) === expected).
//   D) Real files: the user's exact file
//      boss1_rigged_14clips_17_fz18.glb is NOT quadruped by bbox
//      (ratio 0.87) and detectBodyForm (proper {min,max,size} bbox)
//      says monster-biped (rock-armored), never quadruped; soidown IS
//      quadruped by both (ratio 1.23). The gate verdicts for those rig
//      forms are then asserted (boss1 rig allows human, blocks quad;
//      soidown rig blocks human, allows quad).
//   E) The boss1 file's own 14 animations, run through the REAL
//      importMocap (tracks rebuilt from the GLB accessors): every
//      imported record has kind 'mocap', NO form field, and clipForm
//      says 'human' — so the file's own Walk/Attack/Idle can never be
//      mistaken for a quadruped clip.
//   F) Source-level: both pages wrap Viewer.prototype.play, carry the
//      guard banner, register both packs, call the builder detector as
//      (positions, {bbox}), AND measureModelBox returns a bbox WITH a
//      size array (the 2026-12-01 finding: the pages used to pass
//      {min,max} without size, so detectBodyForm threw TypeError on
//      bb.size[1] and the guard silently fell back to the bbox detector
//      on every play — the detector integration was dead code).
// Run: node test/test-clip-form-gate.js — writes test-clip-form-gate.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';
import { PACKS, TOTAL_CLIPS, QUADRUPED_PACK, OTHER_FORMS_PACK,
  registerQuadrupedPack, registerOtherFormsPack, getClip,
  generateProceduralClip, clipForm, canPlayClip } from '../js/packs.js';
import { detectQuadruped } from '../js/rig-quadruped.js';
import * as rigMod from '../js/rig.js';
import { autoMap } from '../js/mapping.js';
import { importMocap } from '../js/mocap-import.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const OUT = path.join(DIR, 'test-clip-form-gate.json');
const BOSS1 = '/home/hatch/workspace/user/files/boss1_rigged_14clips_17_fz18.glb';
const SOIDOWN = '/home/hatch/workspace/UniRig/results/soidown_run/tripo_convert_soidown_rigged.glb';
let pass = 0, fail = 0;
const failures = [];
const report = { measured: {} };
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// ---------- A) clipForm ----------
check('clipForm: null -> human', clipForm(null) === 'human');
check('clipForm: {} -> human', clipForm({}) === 'human');
check('clipForm: {kind:walk} -> human', clipForm({ kind: 'walk' }) === 'human');
check('clipForm: {kind:mocap} (imported clip) -> human', clipForm({ kind: 'mocap' }) === 'human');
check('clipForm: {kind:quad-walk} -> quadruped (kind-prefix fallback)', clipForm({ kind: 'quad-walk' }) === 'quadruped');
check('clipForm: {form:quadruped} -> quadruped (form field wins)', clipForm({ form: 'quadruped' }) === 'quadruped');
check('clipForm: {form:human} -> human', clipForm({ form: 'human' }) === 'human');
check('clipForm: {form:winged} -> winged', clipForm({ form: 'winged' }) === 'winged');
check('clipForm: {form:centaur} -> centaur', clipForm({ form: 'centaur' }) === 'centaur');
check('clipForm: {form:floating} -> floating', clipForm({ form: 'floating' }) === 'floating');
check('clipForm: {form:quadruped, kind:walk} -> quadruped (form beats kind)', clipForm({ form: 'quadruped', kind: 'walk' }) === 'quadruped');

// ---------- B) canPlayClip matrix ----------
const QUAD_REASON = 'Clip thú 4 chân không dùng cho rig người 2 chân — hãy chọn gói Basic States / Combat / Wuxia.';
const HUMAN_ON_QUAD_REASON = 'Clip người 2 chân không dùng cho thú 4 chân — hãy chọn gói Quadruped (quad_idle / quad_walk / quad_run / quad_attack).';
check('gate: boss1 — human clip + human rig ALLOWED', canPlayClip('human', 'human').allowed === true);
check('gate: boss1 — human clip + monster-biped rig ALLOWED', canPlayClip('human', 'monster-biped').allowed === true);
{
  const v = canPlayClip('quadruped', 'human');
  check('gate: boss1 — quad clip + human rig BLOCKED', v.allowed === false);
  check('gate: boss1 — quad-on-human reason is the exact user message', v.reason === QUAD_REASON, v.reason);
}
{
  const v = canPlayClip('human', 'quadruped');
  check('gate: soidown — human clip + quadruped rig BLOCKED', v.allowed === false);
  check('gate: soidown — human-on-quad reason is exact', v.reason === HUMAN_ON_QUAD_REASON, v.reason);
}
check('gate: quad clip + quadruped rig ALLOWED', canPlayClip('quadruped', 'quadruped').allowed === true);
check('gate: unknown rig allows human clip', canPlayClip('human', 'unknown').allowed === true);
check('gate: unknown rig allows quad clip', canPlayClip('quadruped', 'unknown').allowed === true);
check('gate: no rig form (empty) allows', canPlayClip('human', '').allowed === true);
check('gate: winged clip BLOCKED on human rig', canPlayClip('winged', 'human').allowed === false);
check('gate: winged clip ALLOWED on winged rig', canPlayClip('winged', 'winged').allowed === true);
check('gate: winged clip ALLOWED on human rig with extraForms [winged]', canPlayClip('winged', 'human', ['winged']).allowed === true);
check('gate: winged clip BLOCKED on human rig with extraForms [spider]', canPlayClip('winged', 'human', ['spider']).allowed === false);

// ---------- C) pack regression ----------
check('packs: TOTAL_CLIPS is 81 before registration', TOTAL_CLIPS === 81, `TOTAL_CLIPS=${TOTAL_CLIPS}`);
registerQuadrupedPack();
registerOtherFormsPack();
{
  const expected = new Map();
  for (const p of PACKS) {
    const form = p.id === 'quadruped-4' ? 'quadruped' : p.id === 'other-forms-9' ? null : 'human';
    for (const c of p.clips) expected.set(c.id, form === null ? c.form : form);
  }
  let bad = [];
  for (const p of PACKS) {
    for (const c of p.clips) {
      const got = clipForm(c);
      const want = expected.get(c.id);
      if (got !== want) bad.push(`${c.id}: got ${got}, want ${want}`);
      const proc = generateProceduralClip(c);
      if (clipForm(proc) !== want) bad.push(`${c.id} proc: got ${clipForm(proc)}, want ${want}`);
      if (proc.form !== want) bad.push(`${c.id} proc.form: got ${proc.form}, want ${want}`);
    }
  }
  check(`packs: all ${expected.size} clips (+procedural) classify to their pack form`, bad.length === 0, bad.slice(0, 5).join('; '));
  report.measured.packClipCount = expected.size;
}

// ---------- D) real files: rig-form detection ----------
function loadRig(file) {
  const g = parseGLB(file);
  const worlds = nodeWorlds(g);
  const nodes = g.json.nodes;
  const mesh = g.json.meshes[0];
  const acc = readAccessor(g, mesh.primitives[0].attributes.POSITION);
  const meshNodeIdx = nodes.findIndex((n) => n.mesh === 0);
  const mw = worlds[meshNodeIdx];
  const pts = [];
  const step = Math.max(1, Math.floor(acc.count / 4000));
  for (let i = 0; i < acc.count; i += step) pts.push(applyMat(mw, [acc.data[i * 3], acc.data[i * 3 + 1], acc.data[i * 3 + 2]]));
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const p of pts) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], p[k]); mx[k] = Math.max(mx[k], p[k]); }
  const bbox = { min: mn, max: mx, size: [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]] };
  return { file, bbox, positions: pts };
}
{
  const boss = loadRig(BOSS1);
  const soi = loadRig(SOIDOWN);
  const detB = detectQuadruped(boss.bbox, boss.positions);
  const detS = detectQuadruped(soi.bbox, soi.positions);
  report.measured.boss1 = { ratio: +detB.ratio.toFixed(2), isQuadruped: detB.isQuadruped };
  report.measured.soidown = { ratio: +detS.ratio.toFixed(2), isQuadruped: detS.isQuadruped };
  check('detect: boss1 file is NOT quadruped by bbox (ratio 0.87)', detB.isQuadruped === false, `ratio=${detB.ratio.toFixed(2)}`);
  check('detect: soidown file IS quadruped by bbox (ratio 1.23)', detS.isQuadruped === true, `ratio=${detS.ratio.toFixed(2)}`);
  const formB = rigMod.detectBodyForm(boss.positions, { bbox: boss.bbox });
  const formS = rigMod.detectBodyForm(soi.positions, { bbox: soi.bbox });
  report.measured.boss1.detectBodyForm = { form: formB.form, variantId: formB.variantId };
  report.measured.soidown.detectBodyForm = { form: formS.form, variantId: formS.variantId };
  check('detect: detectBodyForm(boss1) is human/monster-biped, never quadruped',
    formB.form === 'human' || formB.form === 'monster-biped', `form=${formB.form} (${formB.variantId})`);
  check('detect: detectBodyForm(soidown) is quadruped', formS.form === 'quadruped', `form=${formS.form}`);
  // Gate verdicts for those measured rig forms.
  check('gate: boss1 measured form allows human clip', canPlayClip('human', formB.form).allowed === true);
  check('gate: boss1 measured form blocks quad clip', canPlayClip('quadruped', formB.form).allowed === false);
  check('gate: soidown measured form blocks human clip', canPlayClip('human', formS.form).allowed === false);
  check('gate: soidown measured form allows quad clip', canPlayClip('quadruped', formS.form).allowed === true);
}

// ---------- E) boss1's own 14 animations through the real importMocap ----------
{
  const g = parseGLB(BOSS1);
  const nodes = g.json.nodes;
  const animNames = (g.json.animations || []).map((a) => a.name);
  report.measured.boss1Animations = animNames;
  check('mocap: boss1 file carries exactly its 14 animations', animNames.length === 14, animNames.join(', '));
  // Rebuild THREE-shaped tracks from the GLB accessors.
  const boneNames = (g.json.skins && g.json.skins[0] ? g.json.skins[0].joints : []).map((i) => nodes[i].name);
  const restPose = {};
  for (const n of nodes) {
    if (!n.name) continue;
    restPose[n.name] = {
      quaternion: n.rotation || [0, 0, 0, 1],
      position: n.translation || [0, 0, 0],
    };
  }
  const animations = (g.json.animations || []).map((a) => {
    const tracks = [];
    for (const ch of a.channels || []) {
      const sampler = a.samplers[ch.sampler];
      const input = readAccessor(g, sampler.input);
      const output = readAccessor(g, sampler.output);
      const nodeName = nodes[ch.target.node].name;
      const prop = ch.target.path === 'rotation' ? 'quaternion' : ch.target.path;
      tracks.push({ name: `${nodeName}.${prop}`, times: [...input.data], values: [...output.data] });
    }
    // Duration: max track end time.
    let duration = 0;
    for (const t of tracks) if (t.times.length) duration = Math.max(duration, t.times[t.times.length - 1]);
    return { name: a.name, duration, tracks };
  });
  const targetMapping = autoMap(boneNames).map;
  const res = importMocap({ fileName: 'boss1_rigged_14clips_17_fz18.glb', restPose, sourceBones: boneNames, animations },
    { targetMapping, existingIds: [] });
  report.measured.boss1MocapImport = { imported: res.imported, total: res.totalAnimations, failed: res.failed.map((f) => f.name) };
  check('mocap: importMocap imports all 14 boss1 animations', res.imported === 14, `imported=${res.imported} failed=${res.failed.map((f) => f.name).join(',')}`);
  let bad = [];
  for (const c of res.clips) {
    if (c.kind !== 'mocap') bad.push(`${c.name}: kind=${c.kind}`);
    if (c.form !== undefined) bad.push(`${c.name}: form=${c.form}`);
    if (clipForm(c) !== 'human') bad.push(`${c.name}: clipForm=${clipForm(c)}`);
    if (!canPlayClip(clipForm(c), 'human').allowed) bad.push(`${c.name}: blocked on human rig`);
    if (!canPlayClip(clipForm(c), 'monster-biped').allowed) bad.push(`${c.name}: blocked on monster-biped rig`);
  }
  check('mocap: all 14 boss1 clips are kind mocap, no form, clipForm human, playable on human/monster-biped rigs',
    bad.length === 0, bad.slice(0, 5).join('; '));
  for (const want of ['Walk', 'Attack_Punch', 'Idle']) {
    const found = res.clips.some((c) => c.name === want);
    check(`mocap: boss1 clip ${want} is present and human-form`, found);
  }
}

// ---------- F) source-level: pages + detector call shape ----------
for (const [file, banner] of [['tools/animation.html', 'quad-guard-msg'], ['tools/advanced-animation.html', 'aa-quad-guard-msg']]) {
  const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
  check(`page: ${file} wraps Viewer.prototype.play (form gate)`, src.includes('Viewer.prototype.play = function'));
  check(`page: ${file} carries guard banner #${banner}`, src.includes(`id="${banner}"`));
  check(`page: ${file} registers the quadruped pack`, src.includes('registerQuadrupedPack()'));
  check(`page: ${file} registers the other-forms pack`, src.includes('registerOtherFormsPack()'));
  check(`page: ${file} calls the detector as (positions, {bbox})`, src.includes('builderDetect.fn(positions, { bbox })'));
  // The bbox-shape fix (lỗi 13): measureModelBox must return a bbox WITH
  // a size array, because detectBodyForm reads bb.size[1].
  const mm = src.match(/function measureModelBox[\s\S]*?return \{ bbox, positions \};/);
  const hasSize = !!mm && /size\s*:\s*\[/.test(mm[0]);
  check(`page: ${file} measureModelBox builds a bbox WITH size (detectBodyForm needs bb.size)`,
    hasSize, mm ? (hasSize ? 'bbox has size array' : 'bbox literal has NO size — detector throws, guard falls back') : 'measureModelBox shape not found');
  // Banner ratio (lỗi 13, hậu sửa): the detector branches in rigFormOf
  // must carry the bbox ratio (same formula as detectQuadruped:
  // max(sx,sz)/sy) — previously they hard-coded ratio: 0, so the guard
  // banner showed "tỉ lệ dài/cao —" instead of e.g. 0.87.
  const rf = src.match(/function rigFormOf[\s\S]*?formCache\.set\(model, res\);/);
  const hasBboxRatio = !!rf && /bboxRatio\s*=\s*Math\.max\(bbox\.size\[0\], bbox\.size\[2\]\)/.test(rf[0]);
  // The no-model early return legitimately keeps ratio: 0 — strip it
  // before checking that no detector branch hard-codes ratio: 0.
  const rfBody = rf ? rf[0].replace(/if \(!model\) return \{[^}]*\};/, '') : '';
  const noZeroRatio = !!rf && !/ratio:\s*0[,}]/.test(rfBody);
  check(`page: ${file} rigFormOf detector branches carry bboxRatio (banner shows 0.87, not —)`,
    hasBboxRatio && noZeroRatio, rf ? (hasBboxRatio ? (noZeroRatio ? 'bboxRatio used, no ratio: 0 left' : 'a detector branch still hard-codes ratio: 0') : 'bboxRatio not computed') : 'rigFormOf shape not found');
}

// ---------- summary ----------
fs.writeFileSync(OUT, JSON.stringify({ generated: new Date().toISOString(), pass, fail, failures, measured: report.measured }, null, 2));
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (failures.length) console.log('FAILED: ' + failures.join(' | '));
