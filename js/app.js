// app.js — Animation Tool wiring (browser only). All 7 phases, one state machine.
import { freshState, computeSteps, resetForNewCharacter, nextStepLabel, STEPS } from './state.js';
import { PROFILES, generateRig, skinWeights, checkNeckHeadGeometry, parentOf } from './rig.js';
import { ROLES, autoMap, applyManualFix } from './mapping.js';
import { PACKS, getPack, getClip, searchClips, generateProceduralClip, clipSeamError } from './packs.js';
import { generateRetarget, applySelected, exportableClips } from './retarget.js';
import { scoreTestRig } from './testrig.js';
import { measureTestRig } from './testrig-measure.js';
import { t, applyI18n } from './i18n.js';
import { Viewer } from './viewer.js';
import { loadCharacterFile } from './import.js';
import { exportCharacterGLB, buildManifest, downloadJson, downloadBlob } from './export.js';

const $ = (id) => document.getElementById(id);
const state = freshState();
let viewer = null;
let characterObj = null;      // THREE object
let procClips = new Map();    // clipId -> procedural clip
let reviewConfirmed = false;

function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 3500);
}
function lang() { return state.lang; }

// ---------- render ----------
function renderSteps() {
  computeSteps(state);
  // state.js gates the retarget step on retargetDone (Apply), so Generate
  // alone leaves it 'active' — no display-level correction needed here.
  const wrap = $('steps');
  wrap.innerHTML = '';
  for (const s of STEPS) {
    const st = state.stepStates[s.id];
    const d = document.createElement('div');
    d.className = `step ${st}`;
    d.textContent = `${s.n}. ${lang() === 'vi' ? s.vi : s.en} — ${st === 'done' ? '✓' : st === 'active' ? '●' : '○'}`;
    wrap.appendChild(d);
  }
  const next = nextStepLabel(state);
  // EN map kept verbatim (test-animation-recheck pins the literals);
  // VI comes from the dictionary.
  const NEXT_EN = { character: 'Select a character or an animation', rig: 'Check the rig', animation: 'Select an animation', retarget: 'Generate Retarget', export: 'Export' };
  const NEXT_KEY = { character: 'nextCharacter', rig: 'nextRig', animation: 'nextAnimation', retarget: 'nextRetarget', export: 'nextExport' };
  let nextName = lang() === 'vi' ? t(lang(), NEXT_KEY[next]) : NEXT_EN[next];
  if (next === 'retarget' && state.retargetResults.length > 0 && state.appliedClipIds.size === 0) {
    nextName = 'Apply Selected';
    if (lang() === 'vi') nextName = t(lang(), 'applySelected');
  }
  $('next-label').textContent = `${t(lang(), 'next')}: ${nextName}`;
  // Workflow dialog (Đang xử lý): keep its 5 step rows in sync.
  for (const s of STEPS) {
    const st = state.stepStates[s.id];
    const label = st === 'done' ? t(lang(), 'done') : t(lang(), 'pending');
    const btn = document.querySelector(`.wf-step[data-step="${s.id}"]`);
    if (btn) {
      btn.textContent = `${s.n}. ${lang() === 'vi' ? s.vi : s.en} : ${label}`;
      btn.disabled = !(s.id === 'character' || st === 'done');
    }
    const statusEl = document.querySelector(`.wf-status[data-status="${s.id}"]`);
    if (statusEl) statusEl.textContent = label;
  }
  // Viewport Retarget tab unlocks once the character has a usable rig.
  $('viewport-tab-retarget').disabled = !state.rigUsable;
  $('btn-gen-retarget').disabled = !(state.character && state.rigUsable && state.selectedClipIds.size > 0);
  $('btn-apply-selected').disabled = state.retargetResults.length === 0;
  $('btn-export-glb').disabled = state.acceptedClipIds.size === 0;
  $('btn-export-manifest').disabled = state.acceptedClipIds.size === 0;
}

function renderStatus() {
  const el = $('char-status');
  if (!state.character) { el.textContent = t(lang(), 'notLoaded'); el.className = 'status bad'; return; }
  el.textContent = t(lang(), 'animCharLoaded', { name: state.character.name, joints: state.character.jointCount, skinned: state.character.skinnedMeshes });
  el.className = 'status ok';
}

function renderPacks() {
  const q = ($('pack-search').value || '').toLowerCase();
  const list = $('pack-list');
  list.innerHTML = '';
  for (const p of PACKS) {
    if (q && !p.name.toLowerCase().includes(q)) continue;
    const b = document.createElement('button');
    b.className = 'pack' + (state.selectedPackId === p.id ? ' active' : '');
    b.innerHTML = `<b>${p.name}</b><span>${p.animations} animations · ${p.sourceSkeletonJoints} joints · ${p.category}</span>`;
    b.onclick = () => { state.selectedPackId = p.id; renderPacks(); renderClips(); };
    list.appendChild(b);
  }
  if (!state.selectedPackId) state.selectedPackId = PACKS[0].id;
}

function renderClips() {
  const pack = getPack(state.selectedPackId);
  const q = $('clip-search').value || '';
  const cards = $('clip-cards');
  cards.innerHTML = '';
  if (!pack) return;
  $('pack-title').textContent = `${pack.name} — Skeleton · ${pack.sourceSkeletonJoints} joints`;
  for (const c of searchClips(pack.id, q)) {
    const sel = state.selectedClipIds.has(c.id);
    const res = state.retargetResults.find((r) => r.clipId === c.id);
    const card = document.createElement('div');
    card.className = 'clip' + (sel ? ' selected' : '');
    card.innerHTML = `
      <label><input type="checkbox" ${sel ? 'checked' : ''} data-clip="${c.id}"> ${c.name}</label>
      <span class="dur">${c.duration.toFixed(2)}s · ${c.kind} · ${t(lang(), 'clipProcedural')}</span>
      <span class="res">${res ? res.status : t(lang(), 'notRun')}</span>
      <button data-play="${c.id}">▶</button>`;
    card.querySelector('input').onchange = (e) => {
      if (e.target.checked) state.selectedClipIds.add(c.id);
      else state.selectedClipIds.delete(c.id);
      renderSteps(); renderClips();
    };
    card.querySelector('[data-play]').onclick = () => previewClip(pack.id, c.id);
    cards.appendChild(card);
  }
}

function boneMapForPlayback() {
  if (!characterObj || !state.mapping) return {};
  const find = (name) => name ? characterObj.getObjectByName(name) : null;
  const m = state.mapping.map;
  return {
    hips: find(m.hips), spine: find(m.spine),
    armL: find(m.upperArmL), armR: find(m.upperArmR),
    legL: find(m.thighL), legR: find(m.thighR), head: find(m.head),
  };
}

function previewClip(packId, clipId) {
  const c = getClip(packId, clipId);
  if (!c) return;
  if (!procClips.has(clipId)) procClips.set(clipId, generateProceduralClip(c));
  const pc = procClips.get(clipId);
  state.previewClipId = clipId;
  // Previewing a clip counts as choosing it for the Animation step.
  state.selectedClipIds.add(clipId);
  $('time-label').textContent = `0.00 / ${c.duration.toFixed(2)}s`;
  if (characterObj && state.mapping) {
    viewer.play(pc, boneMapForPlayback(), { loop: $('opt-loop').checked, speed: parseFloat($('speed-select').value) });
  } else {
    toast(t(lang(), 'previewNeedsMapping'));
  }
  renderSteps();
  renderClips();
}

// ---------- inspector ----------
function renderInspector() {
  // Details
  const d = $('panel-details');
  if (!state.character) {
    d.innerHTML = `<h3>${t(lang(), 'inspectorOverview')}</h3><p>${t(lang(), 'inspectorEmpty')}</p><p class="muted">${t(lang(), 'inspectorLocalNote')}</p>`;
  } else {
    const c = state.character;
    d.innerHTML = `<h3>${t(lang(), 'inspectorOverview')}</h3>
      <p><b>${c.name}</b> — ${(c.size / 1024).toFixed(0)} KB</p>
      <p>Meshes: ${c.meshes} · Skinned meshes: ${c.skinnedMeshes} · Tris: ${c.tris.toLocaleString()} · Verts: ${c.verts.toLocaleString()}</p>
      <p>Height: ${c.height.toFixed(2)} m · Feet min Y: ${c.feetMinY.toFixed(3)} m · Joints: ${c.jointCount}</p>
      <p>${t(lang(), 'inspectorRigStatus', { status: `<b>${state.rigStatus}</b>${state.rigProfile ? ` · profile ${state.rigProfile}` : ''}` })}</p>
      <p class="muted">${t(lang(), 'inspectorLocalNote')}</p>`;
  }
  // Rig (dynamic area only — search/profile/buttons stay static in the HTML)
  const r = $('rig-dynamic');
  const bones = state.character ? state.character.bones : [];
  const q = ($('bone-search').value || '').toLowerCase();
  const shown = bones.filter((b) => !q || b.toLowerCase().includes(q)).slice(0, 200);
  r.innerHTML = `
    <h3>${t(lang(), 'rigTargetHeading', { n: bones.length })}</h3>
    ${state.generatedRig ? `<p>Generated rig: <b>${state.generatedRig.label}</b> — ${state.generatedRig.jointCount} joints (height-ratio placement, nearest-bone skin).</p>` : ''}
    ${bones.length === 0 ? `<p>${t(lang(), 'noSkeleton')}</p>` : `<ul class="bones">${shown.map((b) => `<li>${b}</li>`).join('')}</ul>`}
    <h4>Mapping — ${state.mapping ? state.mapping.summary : t(lang(), 'mappingNone')}</h4>
    <div id="mapping-list"></div>
    <div id="mapping-warnings"></div>`;
  renderMapping();
  // Validation
  const v = $('panel-validation');
  if (!state.testRig) {
    v.innerHTML = `<h3>${t(lang(), 'validationNotTestedTitle')}</h3><p>${t(lang(), 'validationNotTestedBody')}</p>
      <p>${t(lang(), 'validationIssuesLine', { n: 0, c: 0, h: 0, m: 0, l: 0 })}</p>
      <p class="muted">${t(lang(), 'validationTechNote')}</p>`;
  } else {
    const tr = state.testRig;
    v.innerHTML = `<h3>${t(lang(), 'validationHeading', { score: tr.score, result: tr.passed ? 'PASS' : 'FAIL' })}</h3>
      <p>${t(lang(), 'validationIssuesLine', { n: tr.issueCount, c: tr.severity.Critical, h: tr.severity.High, m: tr.severity.Medium, l: tr.severity.Low })}</p>
      <ul>${tr.tests.map((x) => `<li>${x.passed ? '✓' : '✗'} ${x.label}: ${x.points}/${x.max}${x.passed ? '' : ` — ${x.fix}`}</li>`).join('')}</ul>
      ${state.poseChecks ? `<p>${t(lang(), 'poseCheck', { p: state.poseChecks.passed, t: state.poseChecks.total })}</p>
      <ul>${state.poseChecks.results.filter((r) => !r.passed).map((r) => `<li>✗ ${r.label}: p95=${r.p95 == null ? '—' : r.p95.toFixed(2)} max=${r.max == null ? '—' : r.max.toFixed(2)}${r.reason ? ` — ${r.reason}` : ''}</li>`).join('') || `<li>${t(lang(), 'poseAllPass')}</li>`}</ul>` : ''}
      ${state.testRigUnmeasured && state.testRigUnmeasured.length ? `<p class="muted">${t(lang(), 'testRigUnmeasured', { list: state.testRigUnmeasured.join('; ') })}</p>` : `<p class="muted">${t(lang(), 'testRigMeasuredAll', { skinNote: state.testRigSkinSource === 'nearest-bone' ? t(lang(), 'skinNearestBone') : '' })}</p>`}
      ${state.rigAccepted
        ? `<p>${t(lang(), 'rigAcceptedNote', { score: tr.score })}</p>`
        : (!tr.passed ? `<p>${t(lang(), 'rigAcceptNeeded')}</p>` : '')}
      <p class="muted">${t(lang(), 'validationScoreNote')}</p>`;
  }
}

function renderMapping() {
  const host = $('mapping-list');
  if (!host) return;
  if (!state.mapping) { host.innerHTML = `<p class="muted">${t(lang(), 'mappingEmpty')}</p>`; return; }
  host.innerHTML = ROLES.map((role) => {
    const bone = state.mapping.map[role.id];
    const warn = state.mapping.warnings.find((w) => w.role === role.id);
    return `<div class="map-row ${bone ? '' : 'missing'}">
      <span>${role.label}</span>
      <select data-role="${role.id}">
        <option value="">— ${warn ? warn.text : t(lang(), 'mappingMissing')} —</option>
        ${(state.character ? state.character.bones : []).map((b) => `<option ${b === bone ? 'selected' : ''} value="${b}">${b}</option>`).join('')}
      </select></div>`;
  }).join('');
  host.querySelectorAll('select').forEach((sel) => {
    sel.onchange = () => {
      if (!sel.value) return;
      state.mapping = applyManualFix(state.mapping, sel.dataset.role, sel.value);
      state.mappingComplete = state.mapping.ready;
      renderInspector(); renderSteps();
    };
  });
  const w = $('mapping-warnings');
  if (w) w.innerHTML = state.mapping.warnings.map((x) => `<p class="warn ${x.level}">[${x.level}] ${x.text}</p>`).join('');
}

function renderRetarget() {
  const host = $('retarget-results');
  if (!state.retargetResults.length) { host.innerHTML = `<p class="muted">${t(lang(), 'retargetNoResults')}</p>`; return; }
  host.innerHTML = state.retargetResults.map((r) => {
    const applied = state.appliedClipIds.has(r.clipId);
    return `<div class="ret ${r.status}"><b>${r.clipId}</b> — ${r.status}${applied ? ' · Applied ✓' : ''}
      <br><span class="muted">${r.notes.join(' ')}</span></div>`;
  }).join('');
}

// ---------- phase actions ----------
// Phase 1 — Import
async function onImportFile(file) {
  try {
    const { object, stats } = await loadCharacterFile(file);
    if (state.character) toast(t(lang(), 'importResets'));
    resetForNewCharacter(state);
    characterObj = object;
    state.character = stats;
    viewer.setObject(object);
    // Phase 2 — inspect rig
    const neck = checkNeckHeadGeometry(stats.positions, stats.height);
    if (stats.rigUsable) {
      state.rigUsable = true;
      state.rigStatus = 'RIGGED_NEEDS_MAPPING';
    } else if (!neck.usable) {
      state.rigUsable = false;
      state.rigStatus = 'NOT_USABLE';
      toast(neck.error);
    } else {
      state.rigUsable = false;
      state.rigStatus = 'NOT_LOADED';
    }
    state.neckCheck = neck;
    // Phase 3 — mapping
    state.mapping = autoMap(stats.bones);
    state.mappingComplete = state.mapping.ready;
    renderAll();
  } catch (e) {
    toast(t(lang(), 'importFailed', { msg: e.message }));
  }
}

// Phase 2 — Generate rig candidate
function onGenerateRig() {
  if (!state.character) { toast(t(lang(), 'importFirst')); return; }
  const profileId = $('rig-profile-select').value;
  const rig = generateRig(profileId, state.character.height);
  state.generatedRig = rig;
  state.rigProfile = profileId;
  // Skin the sampled positions with the generated rig (nearest-bone, 2 bones).
  const posByName = {};
  rig.joints.forEach((j) => { posByName[j.name] = j.position; });
  const segments = rig.joints.filter((j) => j.parent && posByName[j.parent])
    .map((j) => ({ a: posByName[j.parent], b: j.position }));
  const skin = skinWeights(state.character.positions.slice(0, 4000), segments);
  const neck = checkNeckHeadGeometry(state.character.positions, state.character.height);
  state.neckCheck = neck;
  if (!neck.usable) {
    state.rigUsable = false;
    state.rigStatus = 'NOT_USABLE';
    // neck.error is English data (js/rig.js); neck.fix is VI data — in EN
    // mode the dictionary translation is used instead.
    toast(neck.error + ' ' + (lang() === 'en' ? t(lang(), 'neckFixHint') : (neck.fix || '')));
  } else {
    state.rigUsable = true;
    state.rigStatus = 'RIGGED_NEEDS_MAPPING';
    // Replace the character bone list with the generated rig for mapping.
    state.character = { ...state.character, bones: rig.joints.map((j) => j.name), jointCount: rig.jointCount, skinnedMeshes: 1 };
    state.mapping = autoMap(state.character.bones);
    state.mappingComplete = state.mapping.ready;
    toast(t(lang(), 'generatedRigToast', { label: rig.label, n: rig.jointCount, dev: skin.maxDev.toFixed(4), u: skin.unweighted }));
  }
  renderAll();
}

// Phase 6 — Test Rig (round 4: REAL measurement, no constants).
// Assembles the same plain data the Node harness feeds js/testrig-measure.js
// (full world positions + triangle indices + skinIndex/skinWeight from the
// SkinnedMesh, bone world positions from the skeleton) and scores it with
// the shared module — the number on the phone IS the harness number.
// With a generated rig (no real skeleton in the THREE object) the joints
// come from the rig (model space: feet y=0, centred x=0, same placement
// the Node harness measures) and the skin is nearest-bone from the rig
// segments. Anything truly unmeasurable comes back null in
// m.unmeasured and the UI says so instead of faking a number.
function collectTestRigInput() {
  const c = state.character;
  const positions = [];
  const indices = [];
  const skinJoints = [];
  const skinWeights = [];
  let hasSkin = false;
  let vertBase = 0;
  let skelNames = [];
  const skelPositions = {};
  if (characterObj) {
    characterObj.updateMatrixWorld(true);
    characterObj.traverse((o) => {
      if ((o.isMesh || o.isSkinnedMesh) && o.geometry) {
        const g = o.geometry;
        const pos = g.attributes.position;
        if (!pos) return;
        const e = o.matrixWorld.elements;
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
          positions.push(
            e[0]*x + e[4]*y + e[8]*z + e[12],
            e[1]*x + e[5]*y + e[9]*z + e[13],
            e[2]*x + e[6]*y + e[10]*z + e[14]);
        }
        if (g.index) {
          for (let i = 0; i < g.index.count; i++) indices.push(vertBase + g.index.getX(i));
        } else {
          for (let i = 0; i < pos.count; i++) indices.push(vertBase + i);
        }
        const si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
        if (o.isSkinnedMesh && si && sw) {
          hasSkin = true;
          for (let i = 0; i < pos.count; i++) {
            skinJoints.push(si.getX(i), si.getY(i), si.getZ(i), si.getW(i));
            skinWeights.push(sw.getX(i), sw.getY(i), sw.getZ(i), sw.getW(i));
          }
        } else {
          for (let i = 0; i < pos.count; i++) { skinJoints.push(0, 0, 0, 0); skinWeights.push(0, 0, 0, 0); }
        }
        vertBase += pos.count;
        // First skeleton wins (a character has one).
        if (o.isSkinnedMesh && o.skeleton && !skelNames.length) {
          skelNames = o.skeleton.bones.map((b) => b.name);
          for (const b of o.skeleton.bones) {
            const me = b.matrixWorld.elements;
            skelPositions[b.name] = [me[12], me[13], me[14]];
          }
        }
      }
    });
  }
  let jointNames = skelNames;
  let jointPositions = skelPositions;
  let segments = null;
  let useRealSkin = hasSkin;
  if (state.generatedRig) {
    // The generated rig is the candidate under test: its joints + its
    // nearest-bone skin, exactly like the Node harness on NeckFix.
    const posByName = {};
    state.generatedRig.joints.forEach((j) => { posByName[j.name] = j.position; });
    segments = state.generatedRig.joints.filter((j) => j.parent && posByName[j.parent])
      .map((j) => ({ a: posByName[j.parent], b: j.position, joint: j.name }));
    jointNames = state.generatedRig.joints.map((j) => j.name);
    jointPositions = posByName;
    useRealSkin = false;
  }
  const neck = state.neckCheck || checkNeckHeadGeometry(c.positions, c.height);
  return {
    positions, indices: indices.length ? indices : null,
    skinJoints: useRealSkin ? skinJoints : null,
    skinWeights: useRealSkin ? skinWeights : null,
    jointNames, jointPositions, segments,
    height: c.height, feetMinY: c.feetMinY,
    neckVertsNear: neck.neck.max, headVertsNear: neck.head.max,
    mapping: state.mapping ? state.mapping.map : null,
  };
}

function onTestRig() {
  if (!state.character) { toast(t(lang(), 'importFirst')); return; }
  const m = measureTestRig(collectTestRigInput());
  state.testRig = scoreTestRig(m);
  state.poseChecks = m.poseChecks;
  state.testRigUnmeasured = m.unmeasured;
  state.testRigSkinSource = m.skinSource;
  // A fresh Test Rig measurement supersedes any earlier accept.
  state.rigAccepted = false;
  renderAll();
}

// "Vẫn chấp nhận bộ xương" — explicit accept, shown ONLY after a failing
// Test Rig (< 70) and only until it is pressed. A fresh Test Rig or a new
// character resets rigAccepted, so the button comes back if it still fails.
function syncAcceptRigButton() {
  const btn = $('btn-accept-rig');
  if (!btn) return;
  const show = !!(state.testRig && !state.testRig.passed && !state.rigAccepted);
  btn.hidden = !show;
  btn.disabled = !show;
}

function onAcceptRig() {
  if (!state.testRig || state.testRig.passed || state.rigAccepted) return;
  state.rigAccepted = true;
  toast(t(lang(), 'rigAcceptedToast', { score: state.testRig.score }));
  renderAll();
}

// Phase 5 — Retarget
function onGenerateRetarget() {
  const clips = [...state.selectedClipIds].map((id) => getClip(state.selectedPackId, id)).filter(Boolean);
  const coverage = state.mapping ? state.mapping.coverage : 0;
  // H6: NO auto-accept. After a failing Test Rig (< 70) the user must press
  // "Vẫn chấp nhận bộ xương" first; Generate is blocked until then.
  if (state.testRig && !state.testRig.passed && !state.rigAccepted) {
    toast(t(lang(), 'testRigAcceptFirst', { score: state.testRig.score }));
    return;
  }
  state.retargetResults = generateRetarget(clips, {
    coverage,
    rigUsable: state.rigUsable,
    mapping: state.mapping, // unresolved REQUIRED roles (High) -> FAIL
    testRigScore: state.testRig ? state.testRig.score : null,
    rigAccepted: state.rigAccepted,
  });
  const failed = state.retargetResults.filter((r) => r.status === 'FAIL').length;
  if (failed) toast(t(lang(), 'retargetFailToast', { count: failed }));
  reviewConfirmed = false;
  renderRetarget(); renderSteps(); renderClips();
}
function onApplySelected() {
  const hasReview = state.retargetResults.some((r) => r.status === 'REVIEW');
  if (hasReview && !reviewConfirmed) {
    $('review-dialog').showModal();
    return;
  }
  const res = applySelected(state.retargetResults, { confirmedReview: reviewConfirmed });
  state.appliedClipIds = new Set(res.applied);
  state.acceptedClipIds = new Set(res.accepted);
  if (res.blocked.length) toast(res.blocked.map((b) => `${b.clipId}: ${b.reason}`).join(' '));
  renderRetarget(); renderSteps();
}

// Phase 7 — Export
async function onExportGLB() {
  const ids = exportableClips(state.retargetResults, state.acceptedClipIds);
  if (!ids.length || !characterObj) { toast(t(lang(), 'nothingToExport')); return; }
  const pcs = ids.map((id) => procClips.get(id) || generateProceduralClip(getClip(state.selectedPackId, id)));
  const roleMap = state.mapping ? state.mapping.map : {};
  const blob = await exportCharacterGLB(characterObj, pcs, roleMap);
  downloadBlob(blob, `${(state.character?.name || 'character').replace(/\.[^.]+$/, '')}-animated.glb`);
  const excluded = state.retargetResults.filter((r) => !ids.includes(r.clipId)).map((r) => `${r.clipId} (${r.status})`);
  state.exportManifest = buildManifest({ character: state.character, pack: getPack(state.selectedPackId), clipIds: ids, excluded });
  toast(t(lang(), 'exportedGlb', { n: ids.length, ex: excluded.join(', ') || t(lang(), 'none') }));
}
function onExportManifest() {
  if (!state.exportManifest) { toast(t(lang(), 'exportManifestFirst')); return; }
  downloadJson(state.exportManifest, 'export-manifest.json');
}

function renderAll() { renderStatus(); renderSteps(); renderPacks(); renderClips(); renderInspector(); renderRetarget(); syncAcceptRigButton(); }

// ---------- init ----------
function init() {
  viewer = new Viewer($('viewport'));
  $('file-input').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) onImportFile(f); });
  $('btn-import').onclick = () => $('file-input').click();
  $('btn-import-target').onclick = () => $('file-input').click();
  // Workflow dialog (Đang xử lý — 5 steps)
  $('btn-workflow').onclick = () => { renderSteps(); $('workflow-dialog').showModal(); };
  $('btn-close-workflow').onclick = () => $('workflow-dialog').close();
  document.querySelectorAll('.wf-step').forEach((b) => {
    b.onclick = () => $('workflow-dialog').close();
  });
  // Viewport tablist: Character / Animation / Retarget
  const vpTabs = ['character', 'animation', 'retarget'];
  vpTabs.forEach((id) => {
    $(`viewport-tab-${id}`).onclick = () => {
      vpTabs.forEach((x) => {
        $(`viewport-tab-${x}`).classList.toggle('active', x === id);
        $(`viewport-tab-${x}`).setAttribute('aria-selected', String(x === id));
      });
    };
  });
  // Animation resource form: "Mở nguồn hoạt ảnh" stays disabled while the slug is empty.
  const slugInput = $('anim-resource-slug');
  const syncResourceBtn = () => { $('btn-open-resource').disabled = !(slugInput.value || '').trim(); };
  slugInput.addEventListener('input', syncResourceBtn);
  $('anim-resource-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!$('btn-open-resource').disabled) toast(t(lang(), 'openResourceToast', { slug: slugInput.value.trim() }));
  });
  // Retarget GLB upload (own file input, not the character import input).
  $('btn-upload-retarget-glb').onclick = () => $('retarget-glb-input').click();
  $('btn-import-retarget-glb').onclick = () => $('retarget-glb-input').click();
  $('retarget-glb-input').addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (f) toast(t(lang(), 'retargetGlbChosen', { name: f.name }));
  });
  $('btn-what').onclick = () => $('what-box').classList.toggle('open');
  $('btn-lang').onclick = () => { state.lang = state.lang === 'vi' ? 'en' : 'vi'; $('btn-lang').textContent = state.lang === 'vi' ? 'VI / EN' : 'EN / VI'; applyI18n(state.lang); renderAll(); };
  $('btn-signin').onclick = () => alert(t(lang(), 'signinDemo'));
  $('pack-search').oninput = renderPacks;
  $('clip-search').oninput = renderClips;
  $('btn-select-all').onclick = () => {
    const pack = getPack(state.selectedPackId);
    if (pack) pack.clips.forEach((c) => state.selectedClipIds.add(c.id));
    renderSteps(); renderClips();
  };
  $('btn-deselect').onclick = () => { state.selectedClipIds.clear(); renderSteps(); renderClips(); };
  $('btn-gen-rig').onclick = onGenerateRig;
  $('btn-test-rig').onclick = onTestRig;
  $('btn-accept-rig').onclick = onAcceptRig;
  $('bone-search').oninput = renderInspector;
  $('btn-gen-retarget').onclick = onGenerateRetarget;
  $('btn-apply-selected').onclick = onApplySelected;
  $('btn-export-glb').onclick = onExportGLB;
  $('btn-export-manifest').onclick = onExportManifest;
  $('btn-confirm-review').onclick = () => { reviewConfirmed = true; $('review-dialog').close(); onApplySelected(); };
  $('btn-cancel-review').onclick = () => $('review-dialog').close();
  // Viewport toolbar
  $('tb-reset').onclick = () => viewer.resetCamera();
  $('tb-fit').onclick = () => viewer.fitModel();
  $('tb-grid').onclick = (e) => { const v = !viewer.grid.visible; viewer.setGrid(v); e.target.classList.toggle('on', v); };
  $('tb-axes').onclick = (e) => { const v = !viewer.axes.visible; viewer.setAxes(v); e.target.classList.toggle('on', v); };
  $('tb-skeleton').onclick = (e) => { const on = !e.target.classList.contains('on'); viewer.setSkeletonVisible(on); e.target.classList.toggle('on', on); };
  $('tb-display').onclick = (e) => {
    const next = viewer.displayMode === 'material' ? 'wireframe' : 'material';
    viewer.setDisplayMode(next); e.target.textContent = `Display: ${next}`;
  };
  $('tb-fullscreen').onclick = () => {
    const el = $('viewport');
    if (document.fullscreenElement) document.exitFullscreen();
    else el.requestFullscreen?.();
  };
  // Playback
  $('btn-play').onclick = () => {
    if (state.previewClipId) previewClip(state.selectedPackId, state.previewClipId);
    else toast(t(lang(), 'pickClipFirst'));
  };
  $('btn-stop').onclick = () => viewer.stop();
  $('btn-replay').onclick = () => {
    if (state.previewClipId) { viewer.stop(); previewClip(state.selectedPackId, state.previewClipId); }
  };
  $('speed-select').onchange = (e) => { if (viewer.playing) viewer.playing.speed = parseFloat(e.target.value); };
  $('opt-loop').onchange = (e) => { if (viewer.playing) viewer.playing.loop = e.target.checked; };
  // Inspector tabs
  document.querySelectorAll('.insp-tab').forEach((tab) => {
    tab.onclick = () => {
      document.querySelectorAll('.insp-tab').forEach((x) => x.classList.remove('active'));
      document.querySelectorAll('.insp-panel').forEach((x) => x.classList.remove('active'));
      tab.classList.add('active');
      $(`panel-${tab.dataset.tab}`).classList.add('active');
    };
  });
  // Timeline readout
  setInterval(() => {
    const p = viewer.playing;
    if (!p) return;
    const c = p.clip;
    $('time-label').textContent = `${p.time.toFixed(2)} / ${c.duration.toFixed(2)}s`;
    $('timeline').value = Math.round((p.time / c.duration) * 100);
  }, 100);
  $('timeline').oninput = (e) => {
    if (viewer.playing) viewer.playing.time = (e.target.value / 100) * viewer.playing.clip.duration;
  };
  applyI18n(state.lang);
  renderAll();
}
document.addEventListener('DOMContentLoaded', init);
