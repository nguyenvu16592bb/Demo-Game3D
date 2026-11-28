// test-animation-recheck.js — Round 2 Animation re-check (no browser here).
// Asserts by reading tools/animation.html + js/app.js as text, and by importing
// the pure modules js/state.js, js/packs.js, js/retarget.js.
// Run: node test/test-animation-recheck.js   (run twice; counts must match)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PACKS, TOTAL_CLIPS } from '../js/packs.js';
import { freshState, computeSteps, nextStepLabel, resetForNewCharacter } from '../js/state.js';
import { generateRetarget, applySelected } from '../js/retarget.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(ROOT, 'tools', 'animation.html'), 'utf8');
const appJs = fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8');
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
for (const item of ['Import character', 'Check skeleton', 'Choose animation', 'Apply and export']) {
  check(`dialog flow: "${item}"`, html.includes(`<li>${item}</li>`));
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

// ---- 5. Right inspector tabs + TỔNG QUAN empty text (verified unchanged) ----
check('inspector: Details tab selected', /class="insp-tab active" data-tab="details"/.test(html));
check('inspector: Rig tab present', html.includes('data-tab="rig"'));
check('inspector: Validation tab present', html.includes('data-tab="validation"'));
check('inspector: TỔNG QUAN empty text in app.js', appJs.includes('TỔNG QUAN / OVERVIEW'));

// ---- Packs intact (45 clips) ----
check('packs: 2 packs', PACKS.length === 2);
check('packs: total 45 clips (5+40)', TOTAL_CLIPS === 45);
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
s.selectedClipIds.add('idle_relaxed');
computeSteps(s);
check('state: Animation done after clip selected',
  s.stepStates.animation === 'done' && nextStepLabel(s) === 'retarget');
const r = generateRetarget([{ id: 'idle_relaxed', duration: 2.6, kind: 'idle' }], { coverage: 0.97, rigUsable: true });
s.retargetResults = r;
const applied = applySelected(r, { confirmedReview: true });
s.appliedClipIds = new Set(applied.applied);
s.acceptedClipIds = new Set(applied.accepted);
computeSteps(s);
check('state: all steps done after Apply (accepted clip)',
  Object.values(s.stepStates).every((v) => v === 'done'));
resetForNewCharacter(s);
check('state: new character resets dependents', !s.rigUsable && s.selectedClipIds.size === 0 && s.acceptedClipIds.size === 0);

// ---- app.js display-level corrections (state.js gate left untouched) ----
check('app.js: Retarget step held at active until Apply (not done on Generate)',
  appJs.includes("if (state.retargetResults.length > 0 && state.appliedClipIds.size === 0)") &&
  appJs.includes("state.stepStates.retarget = 'active'"));
check('app.js: next label becomes "Apply Selected" after Generate, before Apply',
  appJs.includes("nextName = 'Apply Selected'"));
check('app.js: previewing a clip marks the Animation step (adds to selection)',
  appJs.includes('state.selectedClipIds.add(clipId)') && appJs.includes('Previewing a clip counts as choosing it'));
check('app.js: workflow dialog open/close wired',
  appJs.includes("$('workflow-dialog').showModal()") && appJs.includes("$('workflow-dialog').close()"));

console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) { console.log('Failures:\n' + failures.join('\n')); process.exit(1); }
