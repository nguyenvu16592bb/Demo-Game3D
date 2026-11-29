// test-animation-recheck.js — Round 2 Animation re-check (no browser here).
// Asserts by reading tools/animation.html + js/app.js as text, and by importing
// the pure modules js/state.js, js/packs.js, js/retarget.js.
// Run: node test/test-animation-recheck.js   (run twice; counts must match)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PACKS, TOTAL_CLIPS, getClip } from '../js/packs.js';
import { PROFILES } from '../js/rig.js';
import { autoMap } from '../js/mapping.js';
import { freshState, computeSteps, nextStepLabel, resetForNewCharacter } from '../js/state.js';
import { generateRetarget, applySelected, exportableClips } from '../js/retarget.js';
import { I18N } from '../js/i18n.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(ROOT, 'tools', 'animation.html'), 'utf8');
const appJs = fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8');
const stateJs = fs.readFileSync(path.join(ROOT, 'js', 'state.js'), 'utf8');
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++;
  else { fail++; failures.push(`${name} ${detail}`); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

// ---- 1. Workflow dialog "Đang xử lý" + 5 waiting texts ----
check('dialog: workflow-dialog exists', html.includes('id="workflow-dialog"'));
check('dialog: title "Đang xử lý — Nhân vật → Bộ xương → Hoạt ảnh → Retarget → Xuất"',
  html.includes('Đang xử lý — Nhân vật → Bộ xương → Hoạt ảnh → Retarget → Xuất'));
check('dialog: waiting text 1 "Import a character"', html.includes('Import a character'));
check('dialog: waiting text 2 "Waiting for character"', html.includes('Waiting for character'));
check('dialog: waiting text 3 "Waiting for rig"', html.includes('Waiting for rig'));
check('dialog: waiting text 4 "Waiting for animation"', html.includes('Waiting for animation'));
check('dialog: waiting text 5 "Available after Apply"', html.includes('Available after Apply'));
check('dialog: 5 wf-step rows', (html.match(/class="wf-step-row"/g) || []).length === 5);
check('dialog: step list "1. Character : Pending" (clickable, no disabled)',
  /<button class="wf-step" data-step="character">1\. Character : Pending<\/button>/.test(html));
for (const [n, name] of [[2, 'Rig'], [3, 'Animation'], [4, 'Retarget'], [5, 'Export']]) {
  check(`dialog: step ${n}. ${name} : Pending disabled`,
    new RegExp(`<button class="wf-step" data-step="${name.toLowerCase()}" disabled>${n}\\. ${name} : Pending</button>`).test(html));
}
check('dialog: app.js syncs wf-step labels + statuses',
  appJs.includes('.wf-step[data-step=') && appJs.includes('.wf-status[data-status='));

// ---- 6. Dialog flow: 4 steps ----
// M5 (2026-11-29): the <li> items carry data-i18n attributes now, so the
// match allows attributes on the tag (initial visible text unchanged).
for (const item of ['Import character', 'Check skeleton', 'Choose animation', 'Apply and export']) {
  check(`dialog flow: "${item}"`, new RegExp(`<li[^>]*>${item}</li>`).test(html));
}

// ---- 2. Next label ----
check('next-label: "Tiếp theo: Select a character or an animation" present in HTML',
  html.includes('Tiếp theo: Select a character or an animation'));
check('next-label: app.js maps character step to "Select a character or an animation"',
  appJs.includes("character: 'Select a character or an animation'"));
check('next-label: old "Select a character" alone is gone from app.js nextName',
  !/character: 'Select a character'[^ ]/.test(appJs));

// ---- 3. Left packs panel ----
check('packs: "Tải lên" corner button', html.includes('id="btn-upload-retarget-glb"') && html.includes('>Tải lên</button>'));
check('packs: "Nhập GLB hoạt ảnh đã retarget" button', html.includes('id="btn-import-retarget-glb"'));
check('packs: separate retarget GLB file input (not the character input)',
  html.includes('id="retarget-glb-input"') && appJs.includes("$('retarget-glb-input')"));
check('packs: retarget upload no longer reuses character file-input',
  !html.includes("onclick=\"document.getElementById('file-input').click()\""));
check('packs: "Duyệt các gói" search label', html.includes('Duyệt các gói'));
check('packs: "Nguồn Tài nguyên hoạt ảnh" form',
  html.includes('id="anim-resource-form"') && html.includes('Nguồn Tài nguyên hoạt ảnh'));
check('packs: slug textbox + "Mở nguồn hoạt ảnh" button',
  html.includes('id="anim-resource-slug"') && html.includes('id="btn-open-resource"') && html.includes('Mở nguồn hoạt ảnh'));
check('packs: resource button disabled in initial HTML',
  /<button id="btn-open-resource"[^>]*disabled/.test(html));
check('packs: app.js enables resource button only when slug is non-empty',
  appJs.includes("syncResourceBtn") && appJs.includes("$('btn-open-resource').disabled = !(slugInput.value || '').trim()"));
check('packs: app.js wires upload button to retarget input',
  appJs.includes("$('btn-upload-retarget-glb').onclick = () => $('retarget-glb-input').click()"));

// ---- 4. Viewport tablist ----
check('viewport: tablist role present', html.includes('role="tablist"'));
check('viewport: Character tab selected', /id="viewport-tab-character"[^>]*aria-selected="true"/.test(html));
check('viewport: Animation tab present', html.includes('id="viewport-tab-animation"'));
check('viewport: Retarget tab disabled', /id="viewport-tab-retarget"[^>]*disabled/.test(html));
check('viewport: Retarget note "Available once the character has a usable rig."',
  html.includes('Available once the character has a usable rig.'));
check('viewport: app.js unlocks Retarget tab when rig is usable',
  appJs.includes("$('viewport-tab-retarget').disabled = !state.rigUsable"));

// ---- 5. Right inspector tabs + TỔNG QUAN empty text ----
// M5 (2026-11-29): the inspector heading is no longer a hard literal in
// app.js — it goes through t(lang(), 'inspectorOverview'); VI shows
// 'TỔNG QUAN', EN shows 'OVERVIEW' (was the combined 'TỔNG QUAN / OVERVIEW').
check('inspector: Details tab selected', /class="insp-tab active" data-tab="details"/.test(html));
check('inspector: Rig tab present', html.includes('data-tab="rig"'));
check('inspector: Validation tab present', html.includes('data-tab="validation"'));
check('inspector: TỔNG QUAN empty text via t() in app.js + i18n.js (M5)',
  appJs.includes("t(lang(), 'inspectorOverview')") && appJs.includes("t(lang(), 'inspectorEmpty')") &&
  I18N.vi.inspectorOverview === 'TỔNG QUAN' && I18N.en.inspectorOverview === 'OVERVIEW');

// ---- Packs intact (81 clips) ----
check('packs: 5 packs', PACKS.length === 5);
check('packs: total 81 clips (5+40+12+12+12)', TOTAL_CLIPS === 81);
const melee = PACKS.find((p) => p.id === 'attack-melee');
const motif = PACKS.find((p) => p.id === 'motifect-daily');
check('packs: Attack Melee 5 clips / 161 joints', melee.clips.length === 5 && melee.sourceSkeletonJoints === 161);
check('packs: Motifect 40 clips / 76 joints', motif.clips.length === 40 && motif.sourceSkeletonJoints === 76);

// ---- State machine transitions (state.js, intact) ----
const s = freshState();
computeSteps(s);
check('state: fresh — Character active, next=character',
  s.stepStates.character === 'active' && nextStepLabel(s) === 'character');
s.character = { name: 'x.glb' };
computeSteps(s);
check('state: Character done after import, Rig is next',
  s.stepStates.character === 'done' && nextStepLabel(s) === 'rig');
s.rigUsable = true;
computeSteps(s);
check('state: Rig done after usable rig, Animation is next',
  s.stepStates.rig === 'done' && nextStepLabel(s) === 'animation');
s.selectedClipIds.add('wave_hello');
computeSteps(s);
check('state: Animation done after clip selected',
  s.stepStates.animation === 'done' && nextStepLabel(s) === 'retarget');
const r = generateRetarget([{ id: 'wave_hello', duration: 5.97, kind: 'wave' }], { coverage: 0.97, rigUsable: true });
s.retargetResults = r;
const applied = applySelected(r, { confirmedReview: true });
s.appliedClipIds = new Set(applied.applied);
s.acceptedClipIds = new Set(applied.accepted);
computeSteps(s);
check('state: all steps done after Apply (accepted clip)',
  Object.values(s.stepStates).every((v) => v === 'done'));
resetForNewCharacter(s);
check('state: new character resets dependents', !s.rigUsable && s.selectedClipIds.size === 0 && s.acceptedClipIds.size === 0);

// ---- Round 3: retarget validation FAIL on unresolved REQUIRED roles ----
// Real rigged nv2 file (nhanvat2_Rigged.glb, 21 bones): mapping 19/23,
// Spine ambiguous + Chest missing (the only 2 High warnings).
const MIXAMO21 = ['Hips', 'Spine', 'Spine1', 'Neck', 'Head', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase', 'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase'];
const wave = getClip('motifect-daily', 'wave_hello');
const mRigged = autoMap(MIXAMO21);
check('retarget FAIL: rigged mapping is 19/23 with 2 High warnings (Spine + Chest)',
  mRigged.mapped === 19 && mRigged.warnings.filter((w) => w.level === 'High').length === 2, mRigged.summary);
const rFail = generateRetarget([wave], { coverage: mRigged.coverage, rigUsable: true, mapping: mRigged });
check('retarget FAIL: rigged + wave_hello -> FAIL even though coverage 82.6% >= 80%',
  rFail[0].status === 'FAIL', `status=${rFail[0].status}`);
check('retarget FAIL: exactly 3 High issues',
  rFail[0].issues.length === 3 && rFail[0].issues.every((i) => i.severity === 'High'),
  JSON.stringify(rFail[0].issues));
check('retarget FAIL: issues are Spine ambiguous + Chest missing + validation failed',
  rFail[0].issues.some((i) => i.text.includes('Spine ambiguous')) &&
  rFail[0].issues.some((i) => i.text.includes('Chest missing')) &&
  rFail[0].issues.some((i) => i.text.includes('Retarget validation failed')));
check('retarget FAIL: message "1 animation failed validation and cannot be applied"',
  rFail[0].notes.join(' ').includes('1 animation failed validation and cannot be applied'));
const aFail = applySelected(rFail, { confirmedReview: true });
check('retarget FAIL: cannot be applied even after confirm', aFail.applied.length === 0 && aFail.blocked.length === 1);
check('retarget FAIL: not exportable', exportableClips(rFail, new Set(aFail.accepted)).length === 0);
const rFail2 = generateRetarget([wave], { coverage: 0.97, rigUsable: true,
  unresolvedRequired: [{ role: 'spine', text: 'Spine ambiguous (2 candidates: Spine, Spine1). Pick one manually.' }] });
check('retarget FAIL: explicit unresolvedRequired list also FAILs (2 High issues)',
  rFail2[0].status === 'FAIL' && rFail2[0].issues.length === 2);

// ---- Round 3: REVIEW when skeleton accepted but Test Rig < 70 ----
// Real NeckFix file: Standard 64 rig, mapping 23/23, Test Rig 68/100.
const m64 = autoMap(PROFILES.standard64.bones);
check('retarget REVIEW: NeckFix mapping is 23/23, no High warnings',
  m64.mapped === 23 && m64.warnings.filter((w) => w.level === 'High').length === 0, m64.summary);
const rReview = generateRetarget([wave], { coverage: m64.coverage, rigUsable: true, mapping: m64, testRigScore: 68, rigAccepted: true });
check('retarget REVIEW: NeckFix 23/23 + Test Rig 68 + accepted -> REVIEW (0 Ready, 1 review)',
  rReview[0].status === 'REVIEW' &&
  rReview.filter((r) => r.status === 'Ready').length === 0 &&
  rReview.filter((r) => r.status === 'REVIEW').length === 1, `status=${rReview[0].status}`);
const aReview0 = applySelected(rReview, { confirmedReview: false });
check('retarget REVIEW: blocked without deformation-review confirm', aReview0.applied.length === 0 && aReview0.blocked.length === 1);
const aReview1 = applySelected(rReview, { confirmedReview: true });
check('retarget REVIEW: applies after confirm (APPLIED)', aReview1.applied.length === 1 && aReview1.accepted.length === 1);
check('retarget REVIEW: exportable after Apply', JSON.stringify(exportableClips(rReview, new Set(aReview1.accepted))) === JSON.stringify(['wave_hello']));
const s2 = freshState();
s2.character = { name: 'x.glb' }; s2.rigUsable = true; s2.selectedClipIds.add('wave_hello');
s2.retargetResults = rReview;
computeSteps(s2);
check('state: retarget NOT done after Generate (REVIEW, not applied)', s2.stepStates.retarget === 'active' && nextStepLabel(s2) === 'retarget');
s2.appliedClipIds = new Set(aReview1.applied);
s2.acceptedClipIds = new Set(aReview1.accepted);
computeSteps(s2);
check('state: retarget done + Export open after Apply (SẴN SÀNG PHÁT)',
  s2.stepStates.retarget === 'done' && s2.stepStates.export === 'done' && nextStepLabel(s2) === 'export');
const rReady = generateRetarget([wave], { coverage: m64.coverage, rigUsable: true, mapping: m64, testRigScore: 85, rigAccepted: true });
check('retarget Ready: 23/23 + Test Rig >= 70 still Ready', rReady[0].status === 'Ready', `status=${rReady[0].status}`);

// ---- Round 3 H6: explicit "Vẫn chấp nhận bộ xương" button (no auto-accept) ----
// The real tool blocks Generate after a failing Test Rig until the user
// presses "Vẫn chấp nhận bộ xương". The clone used to auto-accept inside
// onGenerateRetarget; that is gone — the gate now lives in app.js and the
// button is the only way to set rigAccepted.
check('H6: HTML has "Vẫn chấp nhận bộ xương" button, hidden by default',
  html.includes('id="btn-accept-rig"') && html.includes('>Vẫn chấp nhận bộ xương</button>') && /<button id="btn-accept-rig"[^>]*hidden/.test(html));
check('H6: app.js no longer auto-accepts on Generate',
  !appJs.includes('if (state.testRig && !state.testRig.passed) state.rigAccepted = true;') && !appJs.includes('generating is the accept'));
check('H6: app.js blocks Generate when Test Rig < 70 and not accepted',
  appJs.includes('if (state.testRig && !state.testRig.passed && !state.rigAccepted)') &&
  appJs.includes("t(lang(), 'testRigAcceptFirst'") &&
  I18N.vi.testRigAcceptFirst.includes('Vẫn chấp nhận bộ xương') &&
  I18N.en.testRigAcceptFirst.includes('Accept skeleton anyway'));
check('H6: app.js wires the accept button to onAcceptRig',
  appJs.includes("$('btn-accept-rig').onclick = onAcceptRig") && appJs.includes('function onAcceptRig()'));
check('H6: onAcceptRig sets rigAccepted = true and logs the decision',
  appJs.includes('state.rigAccepted = true;') && appJs.includes("t(lang(), 'rigAcceptedToast'") &&
  I18N.vi.rigAcceptedToast.includes('Đã chấp nhận bộ xương'));
check('H6: accept button only shows when Test Rig failed and not yet accepted',
  appJs.includes('function syncAcceptRigButton()') && appJs.includes('state.testRig && !state.testRig.passed && !state.rigAccepted') && appJs.includes('renderRetarget(); syncAcceptRigButton();'));
check('H6: fresh Test Rig resets rigAccepted',
  appJs.includes('A fresh Test Rig measurement supersedes any earlier accept.'));
check('H6: new character resets rigAccepted',
  stateJs.includes('state.rigAccepted = false;'));
check('H6: accepted state is shown in the Validation panel',
  appJs.includes("t(lang(), 'rigAcceptedNote'") && I18N.vi.rigAcceptedNote.includes('Đã chấp nhận bộ xương'));
const rNoAccept = generateRetarget([wave], { coverage: m64.coverage, rigUsable: true, mapping: m64, testRigScore: 68, rigAccepted: false });
check('H6: Test Rig 68 WITHOUT explicit accept is BLOCKED at the pure level (not Ready, not REVIEW)',
  rNoAccept[0].status === 'BLOCKED', `status=${rNoAccept[0].status}`);
check('H6: BLOCKED never applies or exports',
  applySelected(rNoAccept, { confirmedReview: true }).applied.length === 0 &&
  exportableClips(rNoAccept, new Set(['wave_hello'])).length === 0);
check('H6: Test Rig 68 WITH explicit accept -> REVIEW (same input, only rigAccepted differs)',
  rReview[0].status === 'REVIEW' && rNoAccept[0].status !== rReview[0].status);

// ---- Round 3: retarget gate lives in state.js (Apply required), app.js no longer patches ----
check('state.js: retarget step gated on retargetDone (Apply), not retargetGenerated',
  stateJs.includes("gate: 'retargetDone'") && stateJs.includes('retargetDone: state.appliedClipIds.size > 0'));
check('app.js: no display-level patch of stepStates.retarget (state.js owns the gate)',
  !appJs.includes("state.stepStates.retarget = 'active'"));
check('app.js: Generate passes mapping + Test Rig score + rigAccepted to generateRetarget',
  appJs.includes('mapping: state.mapping') && appJs.includes('testRigScore: state.testRig') && appJs.includes('rigAccepted: state.rigAccepted'));
check('app.js: FAIL toasts "failed validation and cannot be applied"',
  appJs.includes("t(lang(), 'retargetFailToast'") &&
  I18N.en.retargetFailToast.includes('failed validation and cannot be applied'));

// ---- app.js display wiring (unchanged) ----
check('app.js: next label becomes "Apply Selected" after Generate, before Apply',
  appJs.includes("nextName = 'Apply Selected'"));
check('app.js: previewing a clip marks the Animation step (adds to selection)',
  appJs.includes('state.selectedClipIds.add(clipId)') && appJs.includes('Previewing a clip counts as choosing it'));
check('app.js: workflow dialog open/close wired',
  appJs.includes("$('workflow-dialog').showModal()") && appJs.includes("$('workflow-dialog').close()"));

console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) { console.log('Failures:\n' + failures.join('\n')); process.exit(1); }
