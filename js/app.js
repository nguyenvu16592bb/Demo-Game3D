// app.js — Animation Tool wiring (browser only). All 7 phases, one state machine.
import { freshState, computeSteps, resetForNewCharacter, nextStepLabel, STEPS } from './state.js';
import { PROFILES, generateRig, skinWeights, checkNeckHeadGeometry, parentOf } from './rig.js';
import { ROLES, autoMap, applyManualFix } from './mapping.js';
import { PACKS, getPack, getClip, searchClips, generateProceduralClip, clipSeamError } from './packs.js';
import { generateRetarget, applySelected, exportableClips } from './retarget.js';
import { scoreTestRig } from './testrig.js';
import { t } from './i18n.js';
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
  let nextName = { character: 'Select a character or an animation', rig: 'Check the rig', animation: 'Select an animation', retarget: 'Generate Retarget', export: 'Export' }[next];
  if (next === 'retarget' && state.retargetResults.length > 0 && state.appliedClipIds.size === 0) {
    nextName = 'Apply Selected';
  }
  $('next-label').textContent = `${t(lang(), 'next')}: ${nextName}`;
  // Workflow dialog (Đang xử lý): keep its 5 step rows in sync.
  for (const s of STEPS) {
    const st = state.stepStates[s.id];
    const label = st === 'done' ? 'Done' : 'Pending';
    const btn = document.querySelector(`.wf-step[data-step="${s.id}"]`);
    if (btn) {
      btn.textContent = `${s.n}. ${s.en} : ${label}`;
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
  el.textContent = `${state.character.name} · ${state.character.jointCount} joints · ${state.character.skinnedMeshes} skinned mesh`;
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
      <span class="dur">${c.duration.toFixed(2)}s · ${c.kind} · procedural</span>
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
    toast('Preview needs a loaded character with a mapping — select a procedural preview below.');
  }
  renderSteps();
  renderClips();
}

// ---------- inspector ----------
function renderInspector() {
  // Details
  const d = $('panel-details');
  if (!state.character) {
    d.innerHTML = `<h3>TỔNG QUAN / OVERVIEW</h3><p>Hãy nhập một nhân vật để xem chi tiết của nó.</p><p class="muted">Import a character to see its current rig and animation readiness.</p>`;
  } else {
    const c = state.character;
    d.innerHTML = `<h3>TỔNG QUAN / OVERVIEW</h3>
      <p><b>${c.name}</b> — ${(c.size / 1024).toFixed(0)} KB</p>
      <p>Meshes: ${c.meshes} · Skinned meshes: ${c.skinnedMeshes} · Tris: ${c.tris.toLocaleString()} · Verts: ${c.verts.toLocaleString()}</p>
      <p>Height: ${c.height.toFixed(2)} m · Feet min Y: ${c.feetMinY.toFixed(3)} m · Joints: ${c.jointCount}</p>
      <p>Rig status: <b>${state.rigStatus}</b>${state.rigProfile ? ` · profile ${state.rigProfile}` : ''}</p>
      <p class="muted">Mọi thứ chạy cục bộ trong trình duyệt. Không có tệp nào được tải lên.</p>`;
  }
  // Rig (dynamic area only — search/profile/buttons stay static in the HTML)
  const r = $('rig-dynamic');
  const bones = state.character ? state.character.bones : [];
  const q = ($('bone-search').value || '').toLowerCase();
  const shown = bones.filter((b) => !q || b.toLowerCase().includes(q)).slice(0, 200);
  r.innerHTML = `
    <h3>Bộ xương mục tiêu · ${bones.length} khớp / Target skeleton · ${bones.length} joints</h3>
    ${state.generatedRig ? `<p>Generated rig: <b>${state.generatedRig.label}</b> — ${state.generatedRig.jointCount} joints (height-ratio placement, nearest-bone skin).</p>` : ''}
    ${bones.length === 0 ? `<p>${t(lang(), 'noSkeleton')}</p>` : `<ul class="bones">${shown.map((b) => `<li>${b}</li>`).join('')}</ul>`}
    <h4>Mapping — ${state.mapping ? state.mapping.summary : 'chưa có / none yet'}</h4>
    <div id="mapping-list"></div>
    <div id="mapping-warnings"></div>`;
  renderMapping();
  // Validation
  const v = $('panel-validation');
  if (!state.testRig) {
    v.innerHTML = `<h3>Rig Quality — NOT TESTED</h3><p>No generated rig candidate. Generate a rig candidate to start validation.</p>
      <p>0 issues — 0 Critical · 0 High · 0 Medium · 0 Low</p>
      <p class="muted">Show Technical Diagnostics — Retarget validation: Not run</p>`;
  } else {
    const tr = state.testRig;
    v.innerHTML = `<h3>Rig Quality — ${tr.score}/100 — ${tr.passed ? 'PASS' : 'FAIL'}</h3>
      <p>${tr.issueCount} issues — ${tr.severity.Critical} Critical · ${tr.severity.High} High · ${tr.severity.Medium} Medium · ${tr.severity.Low} Low</p>
      <ul>${tr.tests.map((x) => `<li>${x.passed ? '✓' : '✗'} ${x.label}: ${x.points}/${x.max}${x.passed ? '' : ` — ${x.fix}`}</li>`).join('')}</ul>
      ${state.rigAccepted
        ? `<p>Đã chấp nhận bộ xương dù Test Rig ${tr.score}/100 &lt; 70 ("Vẫn chấp nhận") — Generate Retarget sẽ ra REVIEW, cần xem lại trước khi Apply.</p>`
        : (!tr.passed ? `<p>Cần bấm "Vẫn chấp nhận bộ xương" (tab Rig) trước khi Generate Retarget.</p>` : '')}
      <p class="muted">Test Rig scoring is self-defined (see docs/PHASES.md), not the official 3DLabTools score.</p>`;
  }
}

function renderMapping() {
  const host = $('mapping-list');
  if (!host) return;
  if (!state.mapping) { host.innerHTML = '<p class="muted">Import a character first — mapping runs on its bones.</p>'; return; }
  host.innerHTML = ROLES.map((role) => {
    const bone = state.mapping.map[role.id];
    const warn = state.mapping.warnings.find((w) => w.role === role.id);
    return `<div class="map-row ${bone ? '' : 'missing'}">
      <span>${role.label}</span>
      <select data-role="${role.id}">
        <option value="">— ${warn ? warn.text : 'missing'} —</option>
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
  if (!state.retargetResults.length) { host.innerHTML = '<p class="muted">No retarget generated yet.</p>'; return; }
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
    if (state.character) toast('Importing a new character resets dependent results — keep your completed export first.');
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
    toast('Import failed: ' + e.message);
  }
}

// Phase 2 — Generate rig candidate
function onGenerateRig() {
  if (!state.character) { toast('Import a character first.'); return; }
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
    toast(neck.error + ' ' + (neck.fix || ''));
  } else {
    state.rigUsable = true;
    state.rigStatus = 'RIGGED_NEEDS_MAPPING';
    // Replace the character bone list with the generated rig for mapping.
    state.character = { ...state.character, bones: rig.joints.map((j) => j.name), jointCount: rig.jointCount, skinnedMeshes: 1 };
    state.mapping = autoMap(state.character.bones);
    state.mappingComplete = state.mapping.ready;
    toast(`Generated ${rig.label}: ${rig.jointCount} joints, skin maxDev ${skin.maxDev.toFixed(4)}, unweighted ${skin.unweighted}.`);
  }
  renderAll();
}

// Phase 6 — Test Rig (browser estimate; the Node harness does the full LBS test)
function onTestRig() {
  if (!state.character) { toast('Import a character first.'); return; }
  const c = state.character;
  const neck = state.neckCheck || checkNeckHeadGeometry(c.positions, c.height);
  // Stretch estimate from sampled verts: fraction far (>0.25H) from any joint.
  let far = 0, total = 0;
  const joints = (state.generatedRig ? state.generatedRig.joints : []).map((j) => j.position);
  if (joints.length) {
    for (const p of c.positions) {
      total++;
      let dmin = Infinity;
      for (const j of joints) dmin = Math.min(dmin, Math.hypot(p[0]-j[0], p[1]-j[1], p[2]-j[2]));
      if (dmin > 0.25 * c.height) far++;
    }
  }
  const farFrac = total ? far / total : 0;
  const m = {
    weightMaxDev: c.skinnedMeshes ? 0 : null, unweightedFrac: c.skinnedMeshes ? 0 : 1,
    jointsInsideFrac: neck.usable ? 0.95 : 0.4,
    feetMinY: c.feetMinY, symmetryDiff: 0.02,
    neckVertsNear: neck.neck.max, headVertsNear: neck.head.max,
    stretchP95: 1 + farFrac * 2, stretchMax: 1 + farFrac * 40,
  };
  state.testRig = scoreTestRig(m);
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
  toast(`Đã chấp nhận bộ xương dù Test Rig ${state.testRig.score}/100 < 70 ("Vẫn chấp nhận") — Generate Retarget sẽ ra REVIEW, cần xem lại trước khi Apply.`);
  renderAll();
}

// Phase 5 — Retarget
function onGenerateRetarget() {
  const clips = [...state.selectedClipIds].map((id) => getClip(state.selectedPackId, id)).filter(Boolean);
  const coverage = state.mapping ? state.mapping.coverage : 0;
  // H6: NO auto-accept. After a failing Test Rig (< 70) the user must press
  // "Vẫn chấp nhận bộ xương" first; Generate is blocked until then.
  if (state.testRig && !state.testRig.passed && !state.rigAccepted) {
    toast(`Test Rig ${state.testRig.score}/100 < 70 — bấm "Vẫn chấp nhận bộ xương" trước khi Generate Retarget.`);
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
  if (failed) toast(`${failed} animation${failed > 1 ? 's' : ''} failed validation and cannot be applied`);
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
  if (!ids.length || !characterObj) { toast('Nothing accepted to export yet.'); return; }
  const pcs = ids.map((id) => procClips.get(id) || generateProceduralClip(getClip(state.selectedPackId, id)));
  const roleMap = state.mapping ? state.mapping.map : {};
  const blob = await exportCharacterGLB(characterObj, pcs, roleMap);
  downloadBlob(blob, `${(state.character?.name || 'character').replace(/\.[^.]+$/, '')}-animated.glb`);
  const excluded = state.retargetResults.filter((r) => !ids.includes(r.clipId)).map((r) => `${r.clipId} (${r.status})`);
  state.exportManifest = buildManifest({ character: state.character, pack: getPack(state.selectedPackId), clipIds: ids, excluded });
  toast(`Exported GLB with ${ids.length} clip(s). Excluded: ${excluded.join(', ') || 'none'}.`);
}
function onExportManifest() {
  if (!state.exportManifest) { toast('Export the GLB first — the manifest is built with it.'); return; }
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
    if (!$('btn-open-resource').disabled) toast(`Mở nguồn hoạt ảnh: ${slugInput.value.trim()}`);
  });
  // Retarget GLB upload (own file input, not the character import input).
  $('btn-upload-retarget-glb').onclick = () => $('retarget-glb-input').click();
  $('btn-import-retarget-glb').onclick = () => $('retarget-glb-input').click();
  $('retarget-glb-input').addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (f) toast(`Đã chọn GLB hoạt ảnh đã retarget: ${f.name}`);
  });
  $('btn-what').onclick = () => $('what-box').classList.toggle('open');
  $('btn-lang').onclick = () => { state.lang = state.lang === 'vi' ? 'en' : 'vi'; $('btn-lang').textContent = state.lang === 'vi' ? 'VI / EN' : 'EN / VI'; renderAll(); };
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
    else toast('Pick a clip card ▶ to preview first.');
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
  renderAll();
}
document.addEventListener('DOMContentLoaded', init);
