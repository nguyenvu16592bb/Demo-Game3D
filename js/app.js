// app.js — Animation Tool wiring (browser only). All 7 phases, one state machine.
import { freshState, computeSteps, resetForNewCharacter, nextStepLabel, STEPS } from './state.js';
import { PROFILES, generateRig, skinWeights, checkNeckHeadGeometry, parentOf } from './rig.js';
import { ROLES, autoMap, applyManualFix } from './mapping.js';
import { PACKS, getPack, getClip, searchClips, generateProceduralClip, clipSeamError, packJointsLabel } from './packs.js';
import { generateRetarget, applySelected, exportableClips, mergeRetargetResults, batchRetargetSummary } from './retarget.js';
import { scoreTestRig } from './testrig.js';
import { measureTestRig } from './testrig-measure.js';
import { autoGenRig, measureClipPeak, weightForFromSkin, weightForFromSegments } from './rig-autogen.js';
import { generateRigAI } from './rig-ai.js';
import { computeNeckAutofix } from './neck-autofix.js';
import { runAutoRigPipeline, runBindOnly, restoreSkinSnapshot, createWeightPaintSession, createJointDragSession, collectCharacterMeshes, characterWorldBBox, recomputeSkinAndRebind, fullRebind, updateBonePositions, applyCalibrateOffset } from './auto-rig.js';
import { createAccuRigWizard } from './accurig-wizard.js';
import { adjustShoulders, canonicalHandJoints, replaceHandJoints, clipUsedBones, maskUnusedBones } from './accurig-core.js';
import { applyCleanupFilters } from './cleanup-filters.js';
import { buildBVH, procClipToBVHFrames } from './bvh-export.js';
import { PRESETS, presetBoneNames, renameJointsToPreset } from './skeleton-presets.js';
import { importMocap, KEY_TO_ROLE, slugify, renameMocapClip, deleteMocapClip, duplicateMocapClip, searchMocapClips } from './mocap-import.js';
import { parseBVH, bvhBoneToRole } from './mocap-bvh.js';
import { trimClip, mirrorClip, reverseClip, setClipLoop, setClipSpeed, setRootMotion, blendClips, zeroHipsBob } from './clip-edit.js';
import { landmarksToClip } from './mediapipe-map.js';
import { loadPoseLandmarker, startCameraCapture, extractFromVideoFile } from './mediapipe-capture.js';
import { classifyVideoError } from './videomocap-utils.js';
import { scoreVideoSimilarity, fixRigWithMocap } from './video-similarity.js';
import * as THREE from 'three';
import { t, applyI18n } from './i18n.js';
import { Viewer } from './viewer.js';
import { loadCharacterFile } from './import.js';
import { exportCharacterGLB, buildManifest, downloadJson, downloadBlob } from './export.js';

const $ = (id) => document.getElementById(id);
const state = freshState();
let viewer = null;
let characterObj = null;      // THREE object
let lastOverlayJoints = null; // generated-rig joints the overlay was built from (rebuild only on change)
let procClips = new Map();    // clipId -> procedural clip
let reviewConfirmed = false;
let autoRigRunning = false;  // Auto Rig pipeline in flight (button disabled meanwhile)
let bindRunning = false;     // standalone Bind in flight (button disabled meanwhile)
let bindUndoSnapshot = null; // previous skin captured by the last Bind (1-time Undo)
let paintSession = null;     // Weight Paint session (created lazily)
let dragSession = null;      // joint-drag session (created lazily)
let accurigWizard = null;    // AccuRIG 5-step wizard instance
let shoulderBaseJoints = null; // joints before any shoulder adjustment (sliders are absolute)
let lastAppliedOffsets = null; // last Calibrate pose offsets applied (deltas, not re-applied)
let lastPaintBonesKey = '';  // bone-list key for the Weight Paint select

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
  $('btn-batch-retarget').disabled = !(state.character && state.rigUsable && state.mocapClips.some((c) => c.mappable));
  $('btn-check-deform').disabled = state.appliedClipIds.size === 0;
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
    b.innerHTML = `<b>${p.name}</b><span>${p.animations} animations · ${packJointsLabel(p)} · ${p.category}</span>`;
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
  renderMocapLibrary();
  if (!pack) return;
  $('pack-title').textContent = `${pack.name} — ${pack.sourceSkeletonJoints ? 'Skeleton · ' : ''}${packJointsLabel(pack)}`;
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

// Resolve a clip id to its definition + its playable (procedural-shape)
// clip. Imported mocap clips already ARE in procedural shape (their
// converted tracks live on the record); pack clips are generated on demand
// and cached in procClips. packId defaults to the selected pack.
function resolveClip(packId, clipId) {
  const m = state.mocapClips.find((c) => c.id === clipId);
  if (m) return { clip: m, procClip: m };
  const c = getClip(packId || state.selectedPackId, clipId);
  if (!c) return null;
  if (!procClips.has(clipId)) procClips.set(clipId, generateProceduralClip(c));
  return { clip: c, procClip: procClips.get(clipId) };
}

function boneMapForPlayback() {
  if (!characterObj || !state.mapping) return {};
  // Prefer REAL skeleton bones over display/canonical nodes with the same
  // name (lesson 2026-11-27: a display joint shadowed the real bone and
  // froze it — findNode hit the display joint first). Index the
  // character's SkinnedMesh skeletons first, fall back to getObjectByName.
  const skeletonBones = new Map();
  characterObj.traverse((o) => {
    if (o.isSkinnedMesh && o.skeleton) {
      for (const b of o.skeleton.bones) if (!skeletonBones.has(b.name)) skeletonBones.set(b.name, b);
    }
  });
  const find = (name) => (name ? (skeletonBones.get(name) || characterObj.getObjectByName(name)) : null);
  const m = state.mapping.map;
  return {
    hips: find(m.hips), spine: find(m.spine),
    armL: find(m.upperArmL), armR: find(m.upperArmR),
    legL: find(m.thighL), legR: find(m.thighR), head: find(m.head),
  };
}

function previewClip(packId, clipId) {
  const r = resolveClip(packId, clipId);
  if (!r) return;
  const { clip: c, procClip: pc } = r;
  state.previewClipId = clipId;
  // Previewing a clip counts as choosing it for the Animation step.
  state.selectedClipIds.add(clipId);
  $('time-label').textContent = `0.00 / ${c.duration.toFixed(2)}s`;
  if (characterObj && state.mapping) {
    // A mocap clip may carry its own loop/speed (M2 editor); pack clips use
    // the global controls. Reflect the clip's values in the controls so the
    // player UI stays consistent with what is playing.
    const loop = c.loop ?? $('opt-loop').checked;
    const speed = c.speed ?? parseFloat($('speed-select').value);
    $('opt-loop').checked = loop;
    $('speed-select').value = String(speed);
    // Foot Lock (M6/Viggle): play with the hips bob zeroed so the feet do
    // not lift/bounce. zeroHipsBob returns a copy — the clip record itself
    // is never mutated by playing it.
    const playable = c.footLock ? zeroHipsBob(pc) : pc;
    viewer.play(playable, boneMapForPlayback(), { loop, speed });
  } else {
    toast(t(lang(), 'previewNeedsMapping'));
  }
  renderSteps();
  renderClips();
}

// ---------- mocap library ("Mocap của tôi", session-only) ----------
function renderMocapLibrary() {
  const list = $('mocap-list');
  if (!list) return;
  // Refresh target-bone bindings against the CURRENT mapping — the user may
  // have loaded a new character or generated a new rig since the import.
  const m = state.mapping ? state.mapping.map : null;
  if (m) {
    for (const c of state.mocapClips) {
      for (const [key, role] of Object.entries(KEY_TO_ROLE)) c.targetBones[key] = m[role] || null;
    }
  }
  list.innerHTML = '';
  if (!state.mocapClips.length) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = t(lang(), 'mocap.empty');
    list.appendChild(p);
    return;
  }
  const shown = searchMocapClips(state.mocapClips, $('mocap-search') ? $('mocap-search').value : '');
  if (!shown.length) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = t(lang(), 'mocap.searchEmpty');
    list.appendChild(p);
    return;
  }
  for (const c of shown) {
    const sel = state.selectedClipIds.has(c.id);
    const res = state.retargetResults.find((r) => r.clipId === c.id);
    const card = document.createElement('div');
    card.className = 'clip' + (sel ? ' selected' : '') + (c.mappable ? '' : ' disabled');
    // File-derived names go through textContent (never innerHTML).
    const label = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = sel;
    cb.disabled = !c.mappable;
    cb.onchange = (e) => {
      if (e.target.checked) state.selectedClipIds.add(c.id);
      else state.selectedClipIds.delete(c.id);
      renderSteps(); renderClips();
    };
    label.append(cb, document.createTextNode(` ${c.name}`));
    const meta = document.createElement('span');
    meta.className = 'dur';
    meta.textContent = t(lang(), 'mocap.meta', {
      file: c.sourceFile, duration: c.duration.toFixed(2), tracks: c.tracks.length,
      joints: c.sourceJointCount, fps: c.fps ?? '—',
    });
    const st = document.createElement('span');
    st.className = 'res';
    st.textContent = res ? res.status : (c.mappable ? t(lang(), 'notRun') : t(lang(), 'mocap.notMappable'));
    const play = document.createElement('button');
    play.textContent = '▶';
    play.disabled = !c.mappable;
    play.onclick = () => previewClip(null, c.id);
    card.append(label, meta, st, play);
    // Library actions (M1): rename (inline input), duplicate, delete (two-step arm).
    const ren = document.createElement('button');
    ren.textContent = t(lang(), 'mocap.rename');
    ren.onclick = () => {
      const input = document.createElement('input');
      input.type = 'text';
      input.value = c.name;
      input.style.maxWidth = '140px';
      label.replaceChildren(cb, input);
      input.focus();
      input.select();
      let done = false;
      const commit = (save) => {
        if (done) return;
        done = true;
        if (save) {
          const r2 = renameMocapClip(state.mocapClips, c.id, input.value);
          if (r2.ok) {
            state.mocapClips = r2.clips;
            toast(t(lang(), 'mocap.renamed', { name: input.value.trim() }));
          } else {
            toast(t(lang(), 'mocap.renameEmpty'));
          }
        }
        renderSteps(); renderClips();
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') commit(true);
        else if (e.key === 'Escape') commit(false);
      });
      input.addEventListener('blur', () => commit(true));
    };
    const dup = document.createElement('button');
    dup.textContent = t(lang(), 'mocap.duplicate');
    dup.onclick = () => {
      const r2 = duplicateMocapClip(state.mocapClips, c.id, { nameSuffix: t(lang(), 'mocap.copySuffix') });
      if (r2.ok) {
        state.mocapClips = r2.clips;
        toast(t(lang(), 'mocap.duplicated', { name: r2.clip.name }));
        renderSteps(); renderClips();
      }
    };
    const del = document.createElement('button');
    del.textContent = t(lang(), 'mocap.delete');
    let armed = false, armTimer = null;
    del.onclick = () => {
      if (!armed) {
        armed = true;
        del.textContent = t(lang(), 'mocap.deleteConfirm');
        armTimer = setTimeout(() => {
          armed = false;
          del.textContent = t(lang(), 'mocap.delete');
        }, 3000);
        return;
      }
      clearTimeout(armTimer);
      const r2 = deleteMocapClip(state.mocapClips, c.id);
      if (r2.ok) {
        // Revoke the side-by-side video blob URL (M6) with the clip.
        if (c.videoURL) { try { URL.revokeObjectURL(c.videoURL); } catch (_) { /* already revoked */ } }
        state.mocapClips = r2.clips;
        state.selectedClipIds.delete(c.id);
        delete state.similarityResults[c.id];
        state.retargetResults = state.retargetResults.filter((r) => r.clipId !== c.id);
        toast(t(lang(), 'mocap.deleted', { name: c.name }));
        renderSteps(); renderClips();
      }
    };
    card.append(ren, dup, del);
    const edit = document.createElement('button');
    edit.textContent = t(lang(), 'mocap.edit');
    edit.onclick = () => {
      editingMocapId = editingMocapId === c.id ? null : c.id;
      renderMocapLibrary();
    };
    card.appendChild(edit);
    const mapLine = document.createElement('span');
    mapLine.className = 'dur';
    mapLine.textContent = t(lang(), 'mocap.mapped', {
      mapped: c.mappedRoles.length, roles: c.mappedRoles.join(', ') || '—',
    }) + (c.unmappedRoles.length ? ` · ${t(lang(), 'mocap.unmapped', { roles: c.unmappedRoles.join(', ') })}` : '');
    card.appendChild(mapLine);
    if (c.rootMotion) {
      const rm = document.createElement('span');
      rm.className = 'dur';
      rm.textContent = `Root motion · x ${c.rootMotionDisp.x} m · y ${c.rootMotionDisp.y} m · z ${c.rootMotionDisp.z} m`;
      card.appendChild(rm);
    }
    for (const w of c.warnings) {
      const wEl = document.createElement('span');
      wEl.className = 'dur';
      wEl.textContent = t(lang(), `mocap.warn.${w.code}`, { detail: w.detail }) || w.code;
      card.appendChild(wEl);
    }
    // Video-mocap receipt (M6 expansion): confidence + static-skipped +
    // outlier-dropped + model/delegate actually used, so a slow or lossy
    // extraction is visible on the card instead of silent.
    if (c.extraction && c.sourceFile === 'video') {
      const vs = document.createElement('span');
      vs.className = 'dur';
      vs.textContent = t(lang(), 'videomocap.videoStats', {
        conf: Math.round((c.meanConfidence || 0) * 100),
        skipped: c.skippedFrames || 0,
        dropped: (c.outlierDropped || []).length,
        model: c.extraction.model || '…',
        delegate: c.extraction.delegate || '…',
      });
      card.appendChild(vs);
    }
    // Re-extract with the current UI settings (no need to pick the file
    // again) — only for video clips whose source File is still held.
    if (c.videoFile) {
      const reBtn = document.createElement('button');
      reBtn.textContent = t(lang(), 'videomocap.reextract');
      reBtn.onclick = () => onMocapVideoReextract(c.id);
      card.appendChild(reBtn);
    }
    // M6: "Kiểm tra giống video" — only video/camera clips carry the raw
    // landmark frames the check needs. The results panel (score, side-by-
    // side video, Viggle-style Mix Settings, Auto Gen fix) is rendered
    // under the card when a result exists.
    if (c.landmarkFrames && c.landmarkFrames.length) {
      const checkBtn = document.createElement('button');
      checkBtn.textContent = t(lang(), 'm6.checkBtn');
      checkBtn.onclick = () => onCheckSimilarity(c.id);
      card.appendChild(checkBtn);
    }
    list.appendChild(card);
    const m6 = buildM6Panel(c);
    if (m6) list.appendChild(m6);
    // Inline clip editor (M2), shown under the card being edited.
    if (editingMocapId === c.id) list.appendChild(buildMocapEditor(c));
  }
}

// M6 results panel for one video/camera mocap clip (rendered under its
// card when a similarity result exists for it).
// Side-by-side view: the source video plays in this panel while the 3D
// character plays the extracted clip in the main viewport — press Play on
// both at the same time, with the same Loop/speed (the viewer has no seek,
// so there is no shared seekable timeline; the docs say so). Viggle-style
// Mix Settings that CAN be done locally: aspect ratio (the video element),
// background (the viewport), Foot Lock (hips bob suppressed at playback),
// Smooth Motion is set at import time. What is NOT here (needs a server /
// credits): AI video generation, watermark, ready-made motion templates.
let m6Background = 0x1a1d24; // viewport background, session-only
const M6_ASPECTS = { auto: 'auto', '1:1': '1 / 1', '16:9': '16 / 9', '4:3': '4 / 3', '9:16': '9 / 16' };
const M6_BACKGROUNDS = { default: 0x1a1d24, green: 0x00ff00, white: 0xffffff, black: 0x000000 };
function buildM6Panel(c) {
  const res = state.similarityResults[c.id];
  if (!res) return null;
  const L = lang();
  const panel = document.createElement('div');
  panel.className = 'mocap-editor';
  panel.style.cssText = 'border:1px solid var(--border,#ccc);border-radius:6px;padding:8px;margin:4px 0 10px;display:flex;flex-direction:column;gap:6px';
  const title = document.createElement('strong');
  title.textContent = `${t(L, 'm6.panelTitle')}: ${c.name}`;
  panel.appendChild(title);
  const line = document.createElement('span');
  if (res.status === 'UNMEASURED') {
    line.textContent = t(L, 'm6.unmeasured', { reason: res.reason || '' });
  } else {
    line.textContent = t(L, 'm6.resultLine', {
      score: res.score, status: res.status,
      mean: (res.meanErr * 100).toFixed(2), p95: (res.p95 * 100).toFixed(2),
      worstFrame: res.worstFrame ? res.worstFrame.time.toFixed(2) : '—',
      worstJoint: res.worstJoint ? res.worstJoint.role : '—',
      conf: res.meanConfidence != null ? Math.round(res.meanConfidence * 100) : '—',
      low: res.lowConfidenceFrames ?? 0,
    });
  }
  panel.appendChild(line);
  const note = document.createElement('span');
  note.className = 'dur';
  note.textContent = t(L, 'm6.thresholdsNote');
  panel.appendChild(note);
  if (res.fix) {
    const fixLine = document.createElement('span');
    fixLine.textContent = t(L, 'm6.fixLine', {
      simBefore: res.fix.beforeSimilarity && res.fix.beforeSimilarity.score != null ? res.fix.beforeSimilarity.score : '—',
      simAfter: res.fix.afterSimilarity && res.fix.afterSimilarity.score != null ? res.fix.afterSimilarity.score : '—',
      meanBefore: res.fix.beforeSimilarity ? (res.fix.beforeSimilarity.meanErr * 100).toFixed(2) : '—',
      meanAfter: res.fix.afterSimilarity ? (res.fix.afterSimilarity.meanErr * 100).toFixed(2) : '—',
      testRigBefore: res.fix.testRigBefore ?? '—',
      iterations: res.fix.iterations,
      bothPass: res.fix.bothPass ? t(L, 'm6.bothPass') : t(L, 'm6.notBothPass'),
    });
    panel.appendChild(fixLine);
  }
  // Side-by-side: the source video (video clips only — camera clips have
  // no recorded video to replay).
  if (c.videoURL) {
    const vid = document.createElement('video');
    vid.src = c.videoURL;
    vid.controls = true;
    vid.loop = $('opt-loop') ? $('opt-loop').checked : true;
    vid.style.cssText = 'width:100%;border-radius:6px;background:#000';
    if (c.videoAspect && M6_ASPECTS[c.videoAspect]) vid.style.aspectRatio = M6_ASPECTS[c.videoAspect];
    panel.appendChild(vid);
    const syncNote = document.createElement('span');
    syncNote.className = 'dur';
    syncNote.textContent = t(L, 'm6.syncNote');
    panel.appendChild(syncNote);
  }
  // Mix Settings (Viggle-style, local-only): aspect ratio, background,
  // Foot Lock. Smooth Motion lives at import time (see the import box).
  const mixRow = document.createElement('div');
  mixRow.style.cssText = 'display:flex;gap:10px;align-items:center;flex-wrap:wrap';
  if (c.videoURL) {
    const aspLab = document.createElement('label');
    aspLab.textContent = `${t(L, 'm6.aspect')} `;
    const aspSel = document.createElement('select');
    for (const k of Object.keys(M6_ASPECTS)) {
      const o = document.createElement('option');
      o.value = k; o.textContent = k === 'auto' ? t(L, 'm6.aspectAuto') : k;
      if ((c.videoAspect || 'auto') === k) o.selected = true;
      aspSel.appendChild(o);
    }
    aspSel.onchange = () => {
      c.videoAspect = aspSel.value;
      renderMocapLibrary();
    };
    aspLab.appendChild(aspSel);
    mixRow.appendChild(aspLab);
  }
  const bgLab = document.createElement('label');
  bgLab.textContent = `${t(L, 'm6.background')} `;
  const bgSel = document.createElement('select');
  for (const k of Object.keys(M6_BACKGROUNDS)) {
    const o = document.createElement('option');
    o.value = k; o.textContent = t(L, `m6.bg.${k}`);
    if (M6_BACKGROUNDS[k] === m6Background) o.selected = true;
    bgSel.appendChild(o);
  }
  bgSel.onchange = () => {
    m6Background = M6_BACKGROUNDS[bgSel.value];
    if (viewer) viewer.setBackground(m6Background);
  };
  bgLab.appendChild(bgSel);
  mixRow.appendChild(bgLab);
  const flLab = document.createElement('label');
  const flCb = document.createElement('input');
  flCb.type = 'checkbox';
  flCb.checked = !!c.footLock;
  flCb.onchange = () => {
    c.footLock = flCb.checked;
    renderMocapLibrary();
  };
  flLab.append(flCb, document.createTextNode(` ${t(L, 'm6.footLock')}`));
  mixRow.appendChild(flLab);
  panel.appendChild(mixRow);
  const flNote = document.createElement('span');
  flNote.className = 'dur';
  flNote.textContent = t(L, 'm6.footLockNote');
  panel.appendChild(flNote);
  // Auto Gen with mocap (only when the check did not pass — it re-fits the
  // rig prioritising the joints the clip moves most, then re-measures both
  // scores, up to 3 iterations).
  if (res.status === 'FAIL' || res.status === 'REVIEW') {
    const fixBtn = document.createElement('button');
    fixBtn.textContent = t(L, 'm6.fixBtn');
    fixBtn.setAttribute('data-m6fix', c.id);
    fixBtn.onclick = () => onAutoGenWithMocap(c.id);
    panel.appendChild(fixBtn);
  }
  return panel;
}

// Which mocap clip (if any) has its inline editor open.
let editingMocapId = null;

// Replace one mocap record after an edit. The clip id stays the same, but
// its content changed, so any retarget result for it is stale and dropped.
function replaceMocapClip(id, next) {
  state.mocapClips = state.mocapClips.map((c) => (c.id === id ? next : c));
  state.retargetResults = state.retargetResults.filter((r) => r.clipId !== id);
  renderSteps(); renderClips();
}

// Inline editor for one imported clip (M2): trim, loop, speed, mirror,
// reverse, root motion on/off, blend with another clip.
function buildMocapEditor(c) {
  const L = lang();
  const ed = document.createElement('div');
  ed.className = 'mocap-editor';
  ed.style.cssText = 'border:1px solid var(--border,#ccc);border-radius:6px;padding:8px;margin:4px 0 10px;display:flex;flex-direction:column;gap:6px';
  const title = document.createElement('strong');
  title.textContent = `${t(L, 'mocap.editTitle')}: ${c.name}`;
  ed.appendChild(title);

  // Trim: in/out points in seconds.
  const trimRow = document.createElement('div');
  trimRow.style.cssText = 'display:flex;gap:6px;align-items:center;flex-wrap:wrap';
  const inLab = document.createElement('label');
  inLab.textContent = t(L, 'mocap.trimIn');
  const inIn = document.createElement('input');
  inIn.type = 'number'; inIn.min = '0'; inIn.max = String(c.duration); inIn.step = '0.01'; inIn.value = '0';
  inIn.style.width = '70px';
  const outLab = document.createElement('label');
  outLab.textContent = t(L, 'mocap.trimOut');
  const outIn = document.createElement('input');
  outIn.type = 'number'; outIn.min = '0'; outIn.max = String(c.duration); outIn.step = '0.01'; outIn.value = c.duration.toFixed(2);
  outIn.style.width = '70px';
  const trimBtn = document.createElement('button');
  trimBtn.textContent = t(L, 'mocap.trimApply');
  trimBtn.onclick = () => {
    const r = trimClip(c, parseFloat(inIn.value), parseFloat(outIn.value));
    if (!r.ok) { toast(t(L, 'mocap.trimInvalid')); return; }
    replaceMocapClip(c.id, r.clip);
    toast(t(L, 'mocap.edited', { name: c.name }));
  };
  trimRow.append(inLab, inIn, outLab, outIn, trimBtn);
  ed.appendChild(trimRow);

  // Loop + speed (per clip; previewClip applies them and mirrors the
  // global player controls).
  const psRow = document.createElement('div');
  psRow.style.cssText = 'display:flex;gap:10px;align-items:center;flex-wrap:wrap';
  const loopLab = document.createElement('label');
  const loopCb = document.createElement('input');
  loopCb.type = 'checkbox';
  loopCb.checked = c.loop ?? $('opt-loop').checked;
  loopCb.onchange = () => {
    const r = setClipLoop(c, loopCb.checked);
    if (r.ok) { replaceMocapClip(c.id, r.clip); $('opt-loop').checked = loopCb.checked; }
  };
  loopLab.append(loopCb, document.createTextNode(` ${t(L, 'mocap.loop')}`));
  const speedLab = document.createElement('label');
  speedLab.textContent = `${t(L, 'mocap.speed')} `;
  const speedSel = document.createElement('select');
  for (const v of ['0.25', '0.5', '1', '1.5', '2']) {
    const o = document.createElement('option');
    o.value = v; o.textContent = `${v}×`;
    speedSel.appendChild(o);
  }
  speedSel.value = String(c.speed ?? parseFloat($('speed-select').value));
  speedSel.onchange = () => {
    const r = setClipSpeed(c, parseFloat(speedSel.value));
    if (r.ok) { replaceMocapClip(c.id, r.clip); $('speed-select').value = speedSel.value; }
    else toast(t(L, 'mocap.speedInvalid'));
  };
  speedLab.appendChild(speedSel);
  psRow.append(loopLab, speedLab);
  ed.appendChild(psRow);

  // Mirror / reverse (one click, immediate).
  const mrRow = document.createElement('div');
  mrRow.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap';
  const mirBtn = document.createElement('button');
  mirBtn.textContent = t(L, 'mocap.mirror');
  mirBtn.onclick = () => {
    const r = mirrorClip(c);
    if (r.ok) { replaceMocapClip(c.id, r.clip); toast(t(L, 'mocap.mirrored', { name: c.name })); }
  };
  const revBtn = document.createElement('button');
  revBtn.textContent = t(L, 'mocap.reverse');
  revBtn.onclick = () => {
    const r = reverseClip(c);
    if (r.ok) { replaceMocapClip(c.id, r.clip); toast(t(L, 'mocap.reversed', { name: c.name })); }
  };
  mrRow.append(mirBtn, revBtn);
  ed.appendChild(mrRow);

  // Root motion on/off (only when the clip has root motion data).
  if (c.rootMotion) {
    const rmLab = document.createElement('label');
    const rmCb = document.createElement('input');
    rmCb.type = 'checkbox';
    rmCb.checked = c.rootMotionEnabled ?? true;
    rmCb.onchange = () => {
      const r = setRootMotion(c, rmCb.checked);
      if (r.ok) {
        replaceMocapClip(c.id, r.clip);
        toast(t(L, rmCb.checked ? 'mocap.rootMotionOn' : 'mocap.rootMotionOff'));
      }
    };
    rmLab.append(rmCb, document.createTextNode(` ${t(L, 'mocap.rootMotion')}`));
    ed.appendChild(rmLab);
  }

  // Foot Lock (same toggle as the M6 panel): suppress the hips vertical
  // bob at playback so the feet stay planted. The M6 panel only shows it
  // after a similarity check; the editor shows it always, so the option
  // is reachable on any clip.
  const flLab = document.createElement('label');
  const flCb = document.createElement('input');
  flCb.type = 'checkbox';
  flCb.checked = !!c.footLock;
  flCb.onchange = () => { c.footLock = flCb.checked; renderMocapLibrary(); };
  flLab.append(flCb, document.createTextNode(` ${t(L, 'm6.footLock')}`));
  ed.appendChild(flLab);

  // Blend with another clip (crossfade in seconds).
  const others = state.mocapClips.filter((x) => x.id !== c.id && x.mappable);
  if (others.length) {
    const blRow = document.createElement('div');
    blRow.style.cssText = 'display:flex;gap:6px;align-items:center;flex-wrap:wrap';
    const blLab = document.createElement('label');
    blLab.textContent = `${t(L, 'mocap.blendWith')} `;
    const blSel = document.createElement('select');
    for (const o of others) {
      const opt = document.createElement('option');
      opt.value = o.id; opt.textContent = o.name;
      blSel.appendChild(opt);
    }
    blLab.appendChild(blSel);
    const cfLab = document.createElement('label');
    cfLab.textContent = `${t(L, 'mocap.crossfade')} `;
    const cfIn = document.createElement('input');
    cfIn.type = 'number'; cfIn.min = '0.05'; cfIn.step = '0.1'; cfIn.value = '0.3';
    cfIn.style.width = '60px';
    cfLab.appendChild(cfIn);
    const blBtn = document.createElement('button');
    blBtn.textContent = t(L, 'mocap.blend');
    blBtn.onclick = () => {
      const other = state.mocapClips.find((x) => x.id === blSel.value);
      if (!other) return;
      const baseId = `mocap-blend-${slugify(c.name)}-${slugify(other.name)}`;
      let newId = baseId, n = 2;
      const used = new Set(state.mocapClips.map((x) => x.id));
      while (used.has(newId)) newId = `${baseId}-${n++}`;
      const r = blendClips(c, other, parseFloat(cfIn.value), { id: newId, name: `${c.name} + ${other.name}` });
      if (!r.ok) { toast(t(L, 'mocap.blendInvalid')); return; }
      state.mocapClips.push(r.clip);
      toast(t(L, 'mocap.blended', { name: r.clip.name }));
      renderSteps(); renderClips();
    };
    blRow.append(blLab, cfLab, blBtn);
    ed.appendChild(blRow);
  }

  const closeBtn = document.createElement('button');
  closeBtn.textContent = t(L, 'mocap.close');
  closeBtn.onclick = () => { editingMocapId = null; renderMocapLibrary(); };
  ed.appendChild(closeBtn);
  return ed;
}

// Import real mocap clips from FBX/GLB/BVH files. Only the ANIMATION is kept —
// the character in the file is never shown or swapped in (loadCharacterFile
// is reused for its loaders; the parsed mesh is discarded with the object).
// BVH has no mesh at all: it is parsed as text (js/mocap-bvh.js) and plays
// on the target character that already has a rig.
// Clips live in state.mocapClips for this session only (reload loses them).
// One file -> per-file toast (as before); several files -> one batch summary.
async function onMocapImport(files) {
  const list = [...files];
  const batch = list.length > 1;
  let batchClips = 0;
  const batchFailed = [];
  for (const file of list) {
    try {
      let parsed, fuzzy = [];
      if (/\.bvh$/i.test(file.name)) {
        const bvh = parseBVH(await file.text(), file.name);
        parsed = bvh.parsed;
        fuzzy = bvh.fuzzy;
      } else {
        const { object, stats, animations } = await loadCharacterFile(file);
        if (!animations.length) {
          if (batch) { batchFailed.push(file.name); continue; }
          toast(t(lang(), 'mocap.noAnim', { file: file.name }));
          continue;
        }
        const restPose = {};
        object.traverse((o) => {
          if (o.isBone) {
            restPose[o.name] = {
              quaternion: [o.quaternion.x, o.quaternion.y, o.quaternion.z, o.quaternion.w],
              position: [o.position.x, o.position.y, o.position.z],
            };
          }
        });
        parsed = {
          fileName: file.name,
          restPose,
          sourceBones: stats.bones,
          animations: animations.map((a) => ({
            name: a.name,
            duration: a.duration,
            tracks: a.tracks.map((tr) => ({ name: tr.name, times: [...tr.times], values: [...tr.values] })),
          })),
        };
      }
      const isBvh = /\.bvh$/i.test(file.name);
      const res = importMocap(parsed, {
        targetMapping: state.mapping ? state.mapping.map : null,
        existingIds: state.mocapClips.map((c) => c.id),
        ...(isBvh ? { boneToRole: bvhBoneToRole } : {}),
      });
      if (fuzzy.length) {
        const detail = fuzzy.map((f) => `${f.bone} → ${f.role}`).join(', ');
        for (const clip of res.clips) clip.warnings.push({ code: 'fuzzy-bone-match', detail });
      }
      state.mocapClips.push(...res.clips);
      if (batch) {
        batchClips += res.imported;
        if (res.failed.length) batchFailed.push(`${file.name} (${res.failed.map((f) => f.name).join(', ')})`);
      } else if (res.failed.length) {
        toast(t(lang(), 'mocap.importPartial', { n: res.imported, file: file.name, failed: res.failed.map((f) => f.name).join(', ') }));
      } else {
        toast(t(lang(), 'mocap.importOk', { n: res.imported, file: file.name }));
      }
    } catch (err) {
      const reason = err && err.message ? err.message : String(err);
      if (batch) batchFailed.push(`${file.name} (${reason})`);
      else toast(t(lang(), 'mocap.importFail', { file: file.name, reason }));
    }
  }
  if (batch) {
    toast(batchFailed.length
      ? t(lang(), 'mocap.batchPartial', { n: batchClips, f: list.length, e: batchFailed.length, names: batchFailed.join('; ') })
      : t(lang(), 'mocap.batchOk', { n: batchClips, f: list.length }));
  }
  renderSteps(); renderClips();
}

// ---------- MediaPipe camera / video mocap (M3, local in the browser) ----------
// The clip is built from the Pose Landmarker WORLD landmarks by
// js/mediapipe-map.js (pure, Node-tested); this part only captures frames.
// The raw landmark frames are kept on the clip record (clip.landmarkFrames)
// for the M6 video-similarity check.
let cameraCapture = null;
let cameraFrames = [];

function mocapClipId(prefix) {
  const id = `${prefix}-${Date.now()}`;
  return state.mocapClips.some((c) => c.id === id) ? `${id}-2` : id;
}

function addLandmarkClip(frames, { source, name, smooth = true, smoothMode = null, videoURL = null, videoFile = null, videoSettings = null, extraction = null } = {}) {
  if (!frames || frames.length < 2) {
    toast(t(lang(), 'mocap.noPoseFrames'));
    return null;
  }
  // Video/camera imports run the outlier filter (0.25 m — single-frame
  // detector glitches) and the UI smoothing mode (default One Euro);
  // direct callers keep the old defaults (moving-average, no filter).
  const clip = landmarksToClip(frames, {
    id: mocapClipId(`mocap-${source}`), name, fps: extraction ? extraction.fps : 15, source,
    smooth, smoothMode, outlierThreshold: source === 'video' || source === 'camera' ? 0.25 : null,
    extraction,
  });
  // videoURL: a blob URL of the source video file (video clips only) — the
  // side-by-side view in the M6 check plays it next to the 3D character.
  // Session-only, like the clip itself; revoked when the clip is deleted.
  if (videoURL) clip.videoURL = videoURL;
  // videoFile + videoSettings: kept so the clip can be re-extracted with
  // different settings without picking the file again (the File object
  // survives duplicateMocapClip's shallow copy).
  if (videoFile) clip.videoFile = videoFile;
  if (videoSettings) clip.videoSettings = videoSettings;
  state.mocapClips.push(clip);
  toast(t(lang(), 'mocap.saved', { name: clip.name, n: clip.frames, conf: Math.round(clip.meanConfidence * 100) }));
  renderSteps(); renderClips();
  return clip;
}

async function onMocapCameraOpen() {
  const box = $('mocap-camera-box');
  box.hidden = !box.hidden;
  if (box.hidden) return;
  const status = $('mocap-camera-status');
  status.textContent = t(lang(), 'mocap.loadingMediapipe');
  try {
    await loadPoseLandmarker();
    status.textContent = t(lang(), 'mocap.mediapipeReady');
  } catch (err) {
    status.textContent = t(lang(), 'mocap.mediapipeFail', { reason: err && err.message ? err.message : String(err) });
  }
}

async function onMocapRecStart() {
  const status = $('mocap-camera-status');
  cameraFrames = [];
  $('btn-mocap-rec-start').disabled = true;
  $('btn-mocap-rec-stop').disabled = false;
  try {
    cameraCapture = await startCameraCapture($('mocap-camera-preview'), (frame) => {
      cameraFrames.push(frame);
      status.textContent = t(lang(), 'mocap.recording', { n: cameraFrames.length });
    });
  } catch (err) {
    $('btn-mocap-rec-start').disabled = false;
    $('btn-mocap-rec-stop').disabled = true;
    const msg = err && err.name === 'NotAllowedError' ? t(lang(), 'mocap.cameraDenied') : (err && err.message ? err.message : String(err));
    status.textContent = t(lang(), 'mocap.mediapipeFail', { reason: msg });
  }
}

function onMocapRecStop() {
  if (cameraCapture) cameraCapture.stop();
  cameraCapture = null;
  $('btn-mocap-rec-start').disabled = false;
  $('btn-mocap-rec-stop').disabled = true;
  const status = $('mocap-camera-status');
  const clip = addLandmarkClip(cameraFrames, {
    source: 'camera',
    name: `Camera ${new Date().toLocaleTimeString()}`,
  });
  cameraFrames = [];
  status.textContent = clip ? '' : t(lang(), 'mocap.noPoseFrames');
}

// Video-mocap extraction state (module scope — one run at a time).
let videoExtractController = null; // AbortController for the running file
let videoExtractRunning = false;

function readVideoSettings() {
  // M6/Viggle "Trim video": the start/end inputs (seconds) limit the
  // extracted segment. Smoothing mode: One Euro (default) / moving average
  // / off. fps default 10 (was 15 — ~50% fewer detect calls on weak GPUs).
  // Model: auto (probe lite, upgrade to full when the GPU is fast) /
  // lite / full / heavy. Static skip reuses the previous landmarks when
  // the frame barely changed.
  const trimIn = parseFloat($('mocap-trim-in') ? $('mocap-trim-in').value : '') || 0;
  const trimOut = parseFloat($('mocap-trim-out') ? $('mocap-trim-out').value : '');
  const fpsSel = $('mocap-video-fps') ? parseInt($('mocap-video-fps').value, 10) : 10;
  const model = $('mocap-video-model') ? $('mocap-video-model').value : 'auto';
  const smoothMode = $('mocap-smooth-mode') ? $('mocap-smooth-mode').value : 'one-euro';
  const skipStatic = $('mocap-skip-static') ? $('mocap-skip-static').checked : true;
  return {
    startTime: trimIn,
    endTime: Number.isFinite(trimOut) ? trimOut : null,
    fps: [5, 10, 15, 24].includes(fpsSel) ? fpsSel : 10,
    model: ['auto', 'lite', 'full', 'heavy'].includes(model) ? model : 'auto',
    smoothMode: ['one-euro', 'moving-average', 'none'].includes(smoothMode) ? smoothMode : 'one-euro',
    skipStatic,
  };
}

function videoStatusDetail(detail) {
  const status = $('mocap-camera-status');
  if (!status) return;
  if (!detail) { status.textContent = ''; return; }
  if (detail.stage === 'model') {
    const pct = detail.modelFrac == null ? '…' : `${Math.round(detail.modelFrac * 100)}%`;
    status.textContent = t(lang(), 'videomocap.loadingModel', { model: detail.model, pct });
    return;
  }
  const eta = detail.etaSec == null ? '…' : `${Math.round(detail.etaSec)}s`;
  const rate = (detail.ratePerSec || 0).toFixed(1);
  status.textContent = t(lang(), 'videomocap.extractingDetail', {
    file: detail.file, done: detail.sampled, total: detail.total,
    rate, eta, model: detail.model || '…', delegate: detail.delegate || '…',
    skipped: detail.skippedStatic || 0, failed: detail.seekFailed || 0,
  });
}

function videoErrorText(err) {
  const { code, detail } = classifyVideoError(err);
  const msg = t(lang(), `videomocap.err.${code}`) || t(lang(), 'videomocap.err.UNKNOWN');
  return detail ? `${msg} (${detail})` : msg;
}

async function extractOneVideo(file, settings, queueLabel) {
  const controller = new AbortController();
  videoExtractController = controller;
  const status = $('mocap-camera-status');
  $('mocap-camera-box').hidden = false;
  const cancelBtn = $('btn-mocap-video-cancel');
  if (cancelBtn) cancelBtn.hidden = false;
  status.textContent = t(lang(), 'mocap.extracting', { file: file.name, pct: 0 });
  try {
    const { frames, report } = await extractFromVideoFile(file, (frac, detail) => {
      if (detail) videoStatusDetail({ ...detail, file: queueLabel ? `${queueLabel} ${file.name}` : file.name });
      else status.textContent = t(lang(), 'mocap.extracting', { file: file.name, pct: Math.round(frac * 100) });
    }, { ...settings, signal: controller.signal });
    const base = file.name.replace(/\.[^.]+$/, '');
    const clip = addLandmarkClip(frames, {
      source: 'video', name: `Video ${base}`,
      smoothMode: settings.smoothMode,
      videoURL: URL.createObjectURL(file),
      videoFile: file, videoSettings: settings, extraction: report,
    });
    return { clip, report };
  } catch (err) {
    if (err && err.code === 'CANCELLED' && err.partialFrames && err.partialFrames.length >= 2) {
      // Cancel keeps what was already extracted: save it as a draft clip
      // (same name + "nháp") instead of throwing the work away.
      const base = file.name.replace(/\.[^.]+$/, '');
      const clip = addLandmarkClip(err.partialFrames, {
        source: 'video', name: `Video ${base} (${t(lang(), 'videomocap.draft')})`,
        smoothMode: settings.smoothMode,
        videoURL: URL.createObjectURL(file),
        videoFile: file, videoSettings: settings,
        extraction: { ...settings, cancelled: true, frames: err.partialFrames.length },
      });
      toast(t(lang(), 'videomocap.draftSaved', { name: clip ? clip.name : base }));
      return { clip, report: null, cancelled: true };
    }
    throw err;
  } finally {
    if (videoExtractController === controller) videoExtractController = null;
  }
}

async function onMocapVideoImport(files) {
  const queue = [...files];
  if (!queue.length || videoExtractRunning) return;
  videoExtractRunning = true;
  const settings = readVideoSettings();
  const status = $('mocap-camera-status');
  $('mocap-camera-box').hidden = false;
  let done = 0, failed = [];
  try {
    for (let i = 0; i < queue.length; i++) {
      const file = queue[i];
      const label = queue.length > 1 ? `[${i + 1}/${queue.length}]` : '';
      try {
        const { clip } = await extractOneVideo(file, settings, label);
        if (clip) done++;
        else failed.push(file.name);
      } catch (err) {
        failed.push(file.name);
        status.textContent = videoErrorText(err);
        if (err && err.code === 'CANCELLED') break;
      }
    }
    if (done && !failed.length) status.textContent = '';
    else if (done) status.textContent = t(lang(), 'videomocap.queuePartial', { done, failed: failed.join(', ') });
  } finally {
    videoExtractRunning = false;
    const cancelBtn = $('btn-mocap-video-cancel');
    if (cancelBtn) cancelBtn.hidden = true;
  }
}

function onMocapVideoCancel() {
  if (videoExtractController) videoExtractController.abort();
}

// Re-extract an existing video clip with the CURRENT UI settings (fps /
// model / smooth / trim) without picking the file again. The clip keeps
// its id, name and videoURL (same file) so the M6 side-by-side view keeps
// working; the similarity + retarget results are cleared because they
// were measured on the old extraction.
async function onMocapVideoReextract(clipId) {
  const c = state.mocapClips.find((x) => x.id === clipId);
  if (!c || !c.videoFile || videoExtractRunning) return;
  videoExtractRunning = true;
  const settings = readVideoSettings();
  const status = $('mocap-camera-status');
  $('mocap-camera-box').hidden = false;
  const cancelBtn = $('btn-mocap-video-cancel');
  if (cancelBtn) cancelBtn.hidden = false;
  const controller = new AbortController();
  videoExtractController = controller;
  status.textContent = t(lang(), 'videomocap.reextracting', { name: c.name });
  try {
    const { frames, report } = await extractFromVideoFile(c.videoFile, (frac, detail) => {
      if (detail) videoStatusDetail({ ...detail, file: c.name });
    }, { ...settings, signal: controller.signal });
    if (!frames || frames.length < 2) { toast(t(lang(), 'mocap.noPoseFrames')); return; }
    const next = landmarksToClip(frames, {
      id: c.id, name: c.name, fps: report.fps, source: 'video',
      smoothMode: settings.smoothMode, outlierThreshold: 0.25, extraction: report,
    });
    next.videoURL = c.videoURL;
    next.videoFile = c.videoFile;
    next.videoSettings = settings;
    const idx = state.mocapClips.findIndex((x) => x.id === c.id);
    if (idx >= 0) state.mocapClips[idx] = next;
    delete state.similarityResults[c.id];
    state.retargetResults = state.retargetResults.filter((r) => r.clipId !== c.id);
    state.selectedClipIds.delete(c.id);
    toast(t(lang(), 'mocap.saved', { name: next.name, n: next.frames, conf: Math.round(next.meanConfidence * 100) }));
    renderSteps(); renderClips();
    status.textContent = '';
  } catch (err) {
    status.textContent = videoErrorText(err);
  } finally {
    if (videoExtractController === controller) videoExtractController = null;
    videoExtractRunning = false;
    if (cancelBtn) cancelBtn.hidden = true;
  }
}

// ---------- M6: video-similarity check + Auto Gen with mocap ----------
// The check compares the extracted clip against the video it came from:
// for every landmark frame it poses the CURRENT rig with the clip (FK with
// the rig's rest offsets), projects the joints to 2D and compares them with
// the video's image landmarks. Thresholds are self-defined (see
// js/video-similarity.js) — not a 3DLabTools standard. The result depends
// on the current rig, so it is cleared whenever the rig is replaced.
function onCheckSimilarity(clipId) {
  const c = state.mocapClips.find((x) => x.id === clipId);
  if (!c || !c.landmarkFrames || !c.landmarkFrames.length) { toast(t(lang(), 'm6.noLandmarks')); return; }
  if (!state.character) { toast(t(lang(), 'importFirst')); return; }
  const joints = currentRigJoints();
  if (!joints || !joints.length) { toast(t(lang(), 'autoGenNeedRig')); return; }
  if (!state.mapping) { toast(t(lang(), 'previewNeedsMapping')); return; }
  const res = scoreVideoSimilarity(c, joints, state.mapping.map);
  state.similarityResults[clipId] = res || { status: 'UNMEASURED', reason: 'no frames' };
  renderSteps(); renderClips();
}

function onAutoGenWithMocap(clipId) {
  const c = state.mocapClips.find((x) => x.id === clipId);
  if (!c) return;
  if (!state.character) { toast(t(lang(), 'importFirst')); return; }
  const joints = currentRigJoints();
  if (!joints || !joints.length) { toast(t(lang(), 'autoGenNeedRig')); return; }
  const before = state.similarityResults[clipId];
  const btn = document.querySelector(`[data-m6fix="${clipId}"]`);
  if (btn) { btn.disabled = true; btn.textContent = t(lang(), 'm6.fixRunning'); }
  // Let the "running" label paint before the (synchronous, seconds-long)
  // fix loop blocks the main thread — same pattern as onAutoGen.
  setTimeout(() => {
    try {
      const input = collectTestRigInput();
      const fix = fixRigWithMocap({
        positions: input.positions, indices: input.indices,
        joints,
        skinJoints: input.skinJoints, skinWeights: input.skinWeights,
        jointNames: input.jointNames, segments: input.segments,
        height: input.height, feetMinY: input.feetMinY,
        neckVertsNear: input.neckVertsNear, headVertsNear: input.headVertsNear,
        mapping: input.mapping,
      }, c, { scoreSimilarity: (j2) => scoreVideoSimilarity(c, j2, state.mapping.map) });
      const last = fix.iterations[fix.iterations.length - 1];
      // Apply the fixed rig exactly like onAutoGen does, then re-measure
      // the Test Rig through the normal path (onTestRig).
      state.autogenOriginal = state.autogenOriginal || {
        joints: joints.map((j) => ({ ...j, position: [...j.position] })),
        skinJoints: input.skinJoints ? [...input.skinJoints] : null,
        skinWeights: input.skinWeights ? [...input.skinWeights] : null,
      };
      applyRigToViewer(fix.final.joints, fix.final.skinJoints, fix.final.skinWeights);
      state.similarityResults = {};
      state.similarityResults[clipId] = {
        ...(last.similarity || { status: 'UNMEASURED', reason: 'no frames' }),
        fix: {
          beforeSimilarity: before && before.meanErr != null ? { score: before.score, meanErr: before.meanErr } : null,
          afterSimilarity: last.similarity && last.similarity.meanErr != null ? { score: last.similarity.score, meanErr: last.similarity.meanErr } : null,
          testRigBefore: state.testRig ? state.testRig.score : null,
          iterations: fix.iterations.length,
          bothPass: fix.bothPass,
        },
      };
      onTestRig();
      toast(t(lang(), 'm6.fixDoneToast', {
        simBefore: before && before.score != null ? before.score : '—',
        simAfter: last.similarity && last.similarity.score != null ? last.similarity.score : '—',
        iterations: fix.iterations.length,
      }));
    } catch (e) {
      toast(t(lang(), 'importFailed', { msg: e.message }));
    }
    if (btn) { btn.disabled = false; btn.textContent = t(lang(), 'm6.fixBtn'); }
    renderAll();
  }, 50);
}

// ---------- inspector ----------
// Auto Rig report (per-step results + measured numbers) in the Rig tab.
function autoRigReportHtml(report) {
  const stepIcon = (s) => s.status === 'ok' ? '✓' : s.status === 'fail' ? '✗' : s.status === 'skip' ? '–' : '●';
  const rows = report.steps.map((s) => `<li>${stepIcon(s)} <b>${escHtml(s.label)}</b>${s.detail ? ` — ${escHtml(s.detail)}` : ''}</li>`).join('');
  return `<h4>Auto Rig — ${report.ok ? '✓ ' + t(lang(), 'autoRigDoneShort') : '✗ ' + t(lang(), 'autoRigFailedShort')}</h4><ul>${rows}</ul>`;
}
// Standalone Bind report (same per-step shape as the Auto Rig report).
function bindReportHtml(report) {
  const stepIcon = (s) => s.status === 'ok' ? '✓' : s.status === 'fail' ? '✗' : s.status === 'skip' ? '–' : '●';
  const rows = report.steps.map((s) => `<li>${stepIcon(s)} <b>${escHtml(s.label)}</b>${s.detail ? ` — ${escHtml(s.detail)}` : ''}</li>`).join('');
  return `<h4>Bind — ${report.ok ? '✓ ' + t(lang(), 'bindDoneShort') : '✗ ' + t(lang(), 'bindFailedShort')}</h4><ul>${rows}</ul>`;
}
function escHtml(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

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
    ${state.generatedRig ? `<p>Generated rig: <b>${state.generatedRig.label}</b> — ${state.generatedRig.jointCount} joints (${state.autoRigBound ? t(lang(), 'rigBoundNote') : 'height-ratio placement, nearest-bone skin'}).</p>` : ''}
    ${state.generatedRig && !state.autoRigBound ? `<p class="muted">${t(lang(), 'rigOverlayStaticNote')}</p>` : ''}
    ${state.autoRigReport ? autoRigReportHtml(state.autoRigReport) : ''}
    ${state.bindReport ? bindReportHtml(state.bindReport) : ''}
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
      ${state.autogen ? `<h4>${t(lang(), 'autogenHeading')}</h4>
      <p>${t(lang(), 'autogenBeforeAfter', { bs: state.autogen.before.score, bp: state.autogen.before.poses, as: state.autogen.after.score, ap: state.autogen.after.poses })}</p>
      <p>${t(lang(), 'autogenRounds', { n: state.autogen.rounds.length })}</p>
      <p>${t(lang(), 'autogenFixes')}</p>
      <ul>${state.autogen.fixes.map((f) => `<li>${autogenFixLabel(f)}</li>`).join('')}</ul>
      ${state.autogen.fullPass ? `<p>${t(lang(), 'autogenFullPass')}</p>` : `<p>${t(lang(), 'autogenNotFull')}</p>`}
      ${state.autogen.remaining.poses.length ? `<p>${t(lang(), 'autogenRemaining', { list: state.autogen.remaining.poses.map((id) => (state.poseChecks?.results.find((r) => r.id === id)?.label || id)).join(', ') })}</p>` : ''}
      <p class="muted">${t(lang(), 'autogenNote')}</p>` : ''}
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
  host.innerHTML = '';
  if (!state.retargetResults.length) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = t(lang(), 'retargetNoResults');
    host.appendChild(p);
    return;
  }
  for (const r of state.retargetResults) {
    const applied = state.appliedClipIds.has(r.clipId);
    const row = document.createElement('div');
    row.className = `ret ${r.status}`;
    const head = document.createElement('div');
    // clipId is user/file-derived: textContent, never innerHTML.
    head.appendChild(document.createTextNode(`${r.clipId} — ${r.status}${applied ? ' · Applied ✓' : ''}`));
    row.appendChild(head);
    const notes = document.createElement('span');
    notes.className = 'muted';
    notes.textContent = r.notes.join(' ');
    row.appendChild(notes);
    // M4: peak-frame deformation measured after retarget (if checked).
    const d = state.deformationResults.find((x) => x.clipId === r.clipId);
    if (d) {
      const dLine = document.createElement('div');
      dLine.className = 'muted';
      dLine.textContent = d.measured
        ? t(lang(), 'deformResult', { p95: d.p95.toFixed(2), max: d.max.toFixed(2), verdict: d.passed ? t(lang(), 'deformOk') : t(lang(), 'deformBad') })
        : t(lang(), 'deformUnmeasured', { reason: d.reason });
      row.appendChild(dLine);
    }
    // M4: export this one clip alone (only when it was applied).
    if (applied) {
      const exp = document.createElement('button');
      exp.textContent = t(lang(), 'exportSingleClip');
      exp.onclick = () => onExportSingleClip(r.clipId);
      row.appendChild(exp);
    }
    host.appendChild(row);
  }
}

// ---------- M4: batch retarget + deformation check + single-clip export ----------
function retargetOpts() {
  return {
    coverage: state.mapping ? state.mapping.coverage : 0,
    rigUsable: state.rigUsable,
    mapping: state.mapping,
    testRigScore: state.testRig ? state.testRig.score : null,
    rigAccepted: state.rigAccepted,
  };
}

// Retarget ALL mappable imported mocap clips at once, one clip at a time
// (same generateRetarget validation as the single Generate button — nothing
// is loosened), with a per-clip progress line. A failing clip keeps its
// reason in its result row (batchRetargetSummary counts them).
async function onBatchRetarget() {
  const clips = state.mocapClips.filter((c) => c.mappable);
  if (!clips.length) { toast(t(lang(), 'batchRetargetNone')); return; }
  if (state.testRig && !state.testRig.passed && !state.rigAccepted) {
    toast(t(lang(), 'testRigAcceptFirst', { score: state.testRig.score }));
    return;
  }
  const status = $('batch-retarget-status');
  reviewConfirmed = false;
  for (let i = 0; i < clips.length; i++) {
    status.textContent = t(lang(), 'batchRetargetProgress', { i: i + 1, n: clips.length, name: clips[i].name });
    // Let the progress line repaint between clips.
    await new Promise((r) => setTimeout(r, 0));
    const res = generateRetarget([clips[i]], retargetOpts());
    state.retargetResults = mergeRetargetResults(state.retargetResults, res);
    renderRetarget();
  }
  const s = batchRetargetSummary(state.retargetResults.filter((r) => clips.some((c) => c.id === r.clipId)));
  status.textContent = t(lang(), 'batchRetargetDone', { ready: s.ready, review: s.review, fail: s.fail });
  if (s.fail) toast(t(lang(), 'batchRetargetFail', { fail: s.fail, reasons: s.failedReasons.map((f) => `${f.clipId}: ${f.reason}`).join('; ') }));
  renderRetarget(); renderSteps(); renderClips();
}

// Measure the peak-frame stretch of every APPLIED clip on the current rig
// (js/rig-autogen.js measureClipPeak, same thresholds as the Test Rig
// poses: p95 <= 2.0, max <= 20) and report which clips deform.
function onCheckDeformation() {
  if (!characterObj || !state.mapping) { toast(t(lang(), 'importFirst')); return; }
  const ids = [...state.appliedClipIds];
  if (!ids.length) { toast(t(lang(), 'deformNoneApplied')); return; }
  const input = collectTestRigInput();
  const weightFor = input.skinJoints
    ? weightForFromSkin(input.skinJoints, input.skinWeights, input.jointNames)
    : weightForFromSegments(input.positions, input.segments || []);
  const out = [];
  for (const id of ids) {
    const pc = resolveClip(null, id)?.procClip;
    if (!pc) { out.push({ clipId: id, measured: false, reason: t(lang(), 'deformNoClip') }); continue; }
    const m = measureClipPeak(input.positions, weightFor, input.jointPositions, input.mapping, pc);
    if (!m) out.push({ clipId: id, measured: false, reason: t(lang(), 'deformNoTracks') });
    else out.push({ clipId: id, measured: true, ...m });
  }
  state.deformationResults = out;
  const bad = out.filter((d) => d.measured && !d.passed).length;
  toast(t(lang(), 'deformDone', { n: out.length, bad }));
  renderRetarget();
}

async function onExportSingleClip(clipId) {
  if (!characterObj) { toast(t(lang(), 'nothingToExport')); return; }
  const pc = resolveClip(null, clipId)?.procClip;
  if (!pc) { toast(t(lang(), 'nothingToExport')); return; }
  const roleMap = state.mapping ? state.mapping.map : {};
  const blob = await exportCharacterGLB(characterObj, [pc], roleMap);
  downloadBlob(blob, `${(state.character?.name || 'character').replace(/\.[^.]+$/, '')}-${clipId}.glb`);
  toast(t(lang(), 'exportedSingleGlb', { clip: clipId }));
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
  // A new generated rig supersedes any earlier Auto Gen result, and any
  // M6 similarity result (it was measured on the old rig), and any Rig AI
  // region skin (the old button's rig uses nearest-bone skin).
  state.autogen = null;
  state.autogenOriginal = null;
  state.rigAISkin = null;
  state.similarityResults = {};
  // The old button's rig is virtual (no THREE bones) — it supersedes any
  // earlier Auto Rig bind for measurement purposes.
  state.autoRigBound = false;
  state.autoRigReport = null;
  state.bindReport = null;
  bindUndoSnapshot = null;
  shoulderBaseJoints = null;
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
    state.rigOverlayOn = true; // the new rig shows itself in the viewport right away
  }
  renderAll();
}

// ---------- Neck Autofix (clone-only: the real site has no such button) ----------
// One button press fixes the "Skeleton not usable: Neck has no surrounding
// geometry" error: js/neck-autofix.js computes a hidden neck cylinder +
// head core from the mesh itself (same recipe as the proven Blender
// NeckFix), the geometry is added to the loaded character (so the viewer,
// Test Rig and the GLB export all see it), then rig generation runs
// automatically with the selected profile.
function syncNeckAutofixButton() {
  const btn = $('btn-neck-autofix');
  if (!btn) return;
  // Shown ONLY when the rig failed because the neck/head has no surrounding
  // geometry (NOT_USABLE + neck check failed). Rigged characters never get
  // NOT_USABLE, so they never see this button.
  const neck = state.neckCheck;
  const show = !!(state.character && state.rigStatus === 'NOT_USABLE' && neck && !neck.usable);
  btn.hidden = !show;
  btn.disabled = !show;
}

function applyNeckAutofixToViewer(res) {
  // Build the fix mesh from the pure module's vertices/indices (world
  // coords -> characterObj local coords; the loader root is identity in
  // practice, but the inverse transform keeps it correct in general).
  characterObj.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(characterObj.matrixWorld).invert();
  const pos = new Float32Array(res.vertices.length * 3);
  const v = new THREE.Vector3();
  res.vertices.forEach((p, i) => {
    v.set(p[0], p[1], p[2]).applyMatrix4(inv);
    pos[i*3] = v.x; pos[i*3+1] = v.y; pos[i*3+2] = v.z;
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(res.indices);
  geo.computeVertexNormals();
  // Material: the first mesh's colour, darkened (the fix has no UVs, so no
  // map) — if it ever shows in a neck gap it reads as a dark neck shadow,
  // not a bright patch. The fix is designed to stay inside the shell.
  let color = 0x666666;
  let srcMat = null;
  characterObj.traverse((o) => { if (!srcMat && (o.isMesh || o.isSkinnedMesh) && o.material) srcMat = o.material; });
  if (srcMat && srcMat.color) color = srcMat.color.clone().multiplyScalar(0.55).getHex();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 0.95, metalness: 0 }));
  mesh.name = 'NeckAutofix';
  characterObj.add(mesh);
  characterObj.updateMatrixWorld(true);
  // Update the sampled stats so every consumer sees the new geometry: the
  // neck check + skinning (state.character.positions), the Test Rig
  // (collectTestRigInput reads characterObj directly), and the GLB export
  // (exportCharacterGLB exports the whole characterObj, fix mesh included).
  state.character = { ...state.character,
    positions: [...state.character.positions, ...res.vertices],
    verts: state.character.verts + res.addedVerts,
    tris: state.character.tris + res.addedTris,
    meshes: state.character.meshes + 1,
  };
}

function onNeckAutofix() {
  if (!state.character || !characterObj) { toast(t(lang(), 'importFirst')); return; }
  const btn = $('btn-neck-autofix');
  btn.disabled = true;
  btn.textContent = t(lang(), 'neckAutofixRunning');
  // Let the "running" label paint before the (synchronous) fix blocks the
  // main thread — same pattern as onAutoGen / onRigAI.
  setTimeout(() => {
    try {
      const res = computeNeckAutofix(state.character.positions, state.character.height, {
        check: state.neckCheck || undefined,
        hasRig: (state.character.skinnedMeshes || 0) > 0,
      });
      if (!res.ok) {
        toast(t(lang(), 'neckAutofixRefused', { reason: res.reason }));
        btn.disabled = false;
        btn.textContent = t(lang(), 'neckAutofixBtn');
        renderAll();
        return;
      }
      const before = res.countsBefore;
      applyNeckAutofixToViewer(res);
      // Re-measure on the merged mesh, then auto-continue into rig
      // generation with the selected profile (the user asked for one press).
      const neck = checkNeckHeadGeometry(state.character.positions, state.character.height);
      state.neckCheck = neck;
      if (!neck.usable) {
        toast(t(lang(), 'neckAutofixStillNotUsable', {
          neck: neck.neck.counts.join('/'), head: neck.head.counts.join('/') }));
        btn.disabled = false;
        btn.textContent = t(lang(), 'neckAutofixBtn');
        renderAll();
        return;
      }
      onGenerateRig(); // toasts + renderAll itself
      const rig = state.generatedRig;
      toast(t(lang(), 'neckAutofixDoneToast', {
        neckBefore: Math.max(...before.neck), neckAfter: Math.max(...neck.neck.counts),
        headBefore: Math.max(...before.head), headAfter: Math.max(...neck.head.counts),
        label: rig ? rig.label : '', n: rig ? rig.jointCount : 0 }));
    } catch (e) {
      toast(t(lang(), 'importFailed', { msg: e.message }));
      btn.disabled = false;
      btn.textContent = t(lang(), 'neckAutofixBtn');
    }
    renderAll();
  }, 50);
}

// ---------- Rig AI (newest rig technology, local pipeline) ----------
// Button "Rig AI — Công nghệ mới nhất" next to "Tạo Bộ xương & Skin".
// HONEST: this is NOT the real UniRig model (GPU-only, Colab) — it is the
// best rig pipeline achievable locally (mesh-fit joint placement + region
// skinning, calibrated on the hand-rigged v2 rig). The UI + docs say so.
// Two modes: if the character already has an IMPORTED rig (and no generated
// rig), the Rig AI REFITS those joints (names kept); otherwise it GENERATES
// a new rig with the selected profile. After generating it runs the Test
// Rig immediately and shows the score + poses.
function onRigAI() {
  if (!state.character) { toast(t(lang(), 'importFirst')); return; }
  const btn = $('btn-rig-ai');
  btn.disabled = true;
  btn.textContent = t(lang(), 'rigAiRunning');
  // Rig AI's rig is virtual like the old button's — it supersedes any
  // earlier Auto Rig bind for measurement purposes.
  state.autoRigBound = false;
  state.autoRigReport = null;
  state.bindReport = null;
  bindUndoSnapshot = null;
  shoulderBaseJoints = null;
  // Let the "running" label paint before the (synchronous, seconds-long)
  // generation blocks the main thread — same pattern as onAutoGen.
  setTimeout(() => {
    try {
      const profileId = $('rig-profile-select').value;
      const input = collectTestRigInput();
      // Refit mode: an imported skeleton exists and no generated rig does.
      const joints = currentRigJoints();
      const refit = !state.generatedRig && joints && joints.length ? joints : null;
      const res = generateRigAI({
        positions: input.positions, indices: input.indices,
        profileId, height: input.height, feetMinY: input.feetMinY,
        neckVertsNear: input.neckVertsNear, headVertsNear: input.headVertsNear,
        mapping: input.mapping,
      }, refit ? { refitJoints: refit } : {});
      if (!res.ok) {
        // The real site's exact Neck error — no fabricated neck.
        toast(res.error);
        return;
      }
      // A new Rig AI rig supersedes any earlier Auto Gen / generated rig.
      state.autogen = null;
      state.autogenOriginal = null;
      state.similarityResults = {};
      if (refit) {
        // Refit: update the imported skeleton's bones + skin in the viewer.
        state.rigAISkin = null;
        applyRigToViewer(res.joints, res.skinJoints, res.skinWeights);
        state.rigUsable = true;
        state.rigStatus = 'RIGGED_NEEDS_MAPPING';
        state.rigOverlayOn = true; // the refit bones show right away (SkeletonHelper)
        viewer.setSkeletonVisible(true);
        state.character = { ...state.character, bones: res.joints.map((j) => j.name), jointCount: res.joints.length };
        state.mapping = autoMap(state.character.bones);
        state.mappingComplete = state.mapping.ready;
      } else {
        // Generate: the Rig AI rig becomes the generated rig; its region
        // skin is stored so the app's Test Rig uses it (not nearest-bone).
        state.generatedRig = { profile: profileId, label: `Rig AI — ${PROFILES[profileId].label}`, jointCount: res.joints.length, height: input.height, joints: res.joints };
        state.rigAISkin = { skinJoints: res.skinJoints, skinWeights: res.skinWeights };
        state.rigProfile = profileId;
        state.rigOverlayOn = true; // the new rig shows itself in the viewport right away
        const neck = state.neckCheck || checkNeckHeadGeometry(state.character.positions, state.character.height);
        state.neckCheck = neck;
        state.rigUsable = true;
        state.rigStatus = 'RIGGED_NEEDS_MAPPING';
        state.character = { ...state.character, bones: res.joints.map((j) => j.name), jointCount: res.joints.length, skinnedMeshes: 1 };
        state.mapping = autoMap(state.character.bones);
        state.mappingComplete = state.mapping.ready;
      }
      // The module already measured the Test Rig (same shared module), so
      // the state takes it directly — then onTestRig re-measures through
      // the normal path to confirm the number the app shows.
      onTestRig();
      toast(t(lang(), 'rigAiDoneToast', {
        score: res.testRig.score, poses: res.testRig.poses, total: res.testRig.posesTotal,
        joints: res.joints.length, mode: refit ? t(lang(), 'rigAiRefit') : t(lang(), 'rigAiGenerate'),
      }));
    } catch (e) {
      toast(t(lang(), 'importFailed', { msg: e.message }));
    }
    btn.disabled = false;
    btn.textContent = t(lang(), 'rigAiBtn');
    renderAll();
  }, 50);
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
  // AUTO RIG: a bound rig has REAL THREE bones + real skin attributes — the
  // Test Rig must measure those (jointsInside from the real bone positions,
  // stretch from the real skin weights), NOT the generated rig's virtual
  // joints + nearest-bone skin. The generated-rig override below is skipped
  // while autoRigBound is set; state.generatedRig still holds the joint
  // list (for the overlay when dragging, mapping, Auto Gen input).
  if (state.generatedRig && !state.autoRigBound) {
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
  // RIG-AI: a generated rig with a region skin uses THAT skin (not the
  // nearest-bone skin from the segments) — otherwise the Test Rig the app
  // measures after Rig AI would not match the score the button showed.
  const aiSkin = state.generatedRig && state.rigAISkin;
  return {
    positions, indices: indices.length ? indices : null,
    skinJoints: aiSkin ? state.rigAISkin.skinJoints : (useRealSkin ? skinJoints : null),
    skinWeights: aiSkin ? state.rigAISkin.skinWeights : (useRealSkin ? skinWeights : null),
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

// ---------- Auto Gen (clone-only: the real site has no such button) ----------
// Regenerates the rig (fit joints + mirror + destack + region re-skin) so
// it passes Test Rig without deformation. Runs on the same plain data
// collectTestRigInput() builds for onTestRig, so the score it reports is
// the score onTestRig would report. Applies the new rig to the viewer:
// generated rigs are virtual (state only); imported rigs get their THREE
// bone positions + skin attributes rewritten.
function currentRigJoints() {
  if (state.generatedRig) {
    return state.generatedRig.joints.map((j) => ({ name: j.name, parent: j.parent || null, position: [...j.position] }));
  }
  if (characterObj) {
    let skel = null;
    characterObj.traverse((o) => { if (!skel && o.isSkinnedMesh && o.skeleton) skel = o.skeleton; });
    if (skel) {
      characterObj.updateMatrixWorld(true);
      return skel.bones.map((b) => {
        const me = b.matrixWorld.elements;
        return { name: b.name, parent: (b.parent && b.parent.isBone) ? b.parent.name : null, position: [me[12], me[13], me[14]] };
      });
    }
  }
  return null;
}

function applyRigToViewer(joints, skinJoints, skinWeights) {
  if (state.generatedRig) {
    state.generatedRig = { ...state.generatedRig, joints: joints.map((j) => ({ name: j.name, parent: j.parent, position: [...j.position] })) };
    state.character = { ...state.character, bones: joints.map((j) => j.name), jointCount: joints.length };
    return;
  }
  if (!characterObj) return;
  const posByName = {};
  joints.forEach((j) => { posByName[j.name] = j.position; });
  characterObj.updateMatrixWorld(true);
  const inv = new THREE.Matrix4();
  characterObj.traverse((o) => {
    if (o.isBone) {
      const p = posByName[o.name];
      if (!p) return;
      if (o.parent) inv.copy(o.parent.matrixWorld).invert();
      else inv.identity();
      const v = new THREE.Vector3(p[0], p[1], p[2]).applyMatrix4(inv);
      o.position.set(v.x, v.y, v.z);
    }
  });
  characterObj.updateMatrixWorld(true);
  // Rewrite skinIndex/skinWeight attributes from the new arrays, sliced
  // per mesh in traversal order — the same order collectTestRigInput()
  // concatenates the vertices in (non-skinned meshes count toward the
  // offset, they just get no attributes written).
  if (skinJoints && skinWeights) {
    let offset = 0;
    characterObj.traverse((o) => {
      if ((!o.isMesh && !o.isSkinnedMesh) || !o.geometry) return;
      const g = o.geometry;
      const count = g.attributes.position.count;
      if (o.isSkinnedMesh) {
        const si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
        if (si && sw) {
          for (let i = 0; i < count; i++) {
            si.setXYZW(i, skinJoints[(offset+i)*4], skinJoints[(offset+i)*4+1], skinJoints[(offset+i)*4+2], skinJoints[(offset+i)*4+3]);
            sw.setXYZW(i, skinWeights[(offset+i)*4], skinWeights[(offset+i)*4+1], skinWeights[(offset+i)*4+2], skinWeights[(offset+i)*4+3]);
          }
          si.needsUpdate = true; sw.needsUpdate = true;
        }
      }
      offset += count;
    });
  }
}

function autogenFixLabel(f) {
  const L = lang();
  if (f.type === 'joint-fit') return t(L, 'autogenFixJointFit', { count: f.count, joints: (f.joints || []).join(', ') });
  if (f.type === 'mirror') return t(L, 'autogenFixMirror', { count: f.count });
  if (f.type === 'destack') return t(L, 'autogenFixDestack', { count: f.count, joints: (f.joints || []).join(', ') });
  if (f.type === 'reskin') return t(L, 'autogenFixReskin');
  if (f.type === 'no-improve') return t(L, 'autogenFixNoImprove', { round: f.round });
  return f.type;
}

function onAutoGen() {
  if (!state.character) { toast(t(lang(), 'importFirst')); return; }
  if (!state.testRig) { toast(t(lang(), 'autoGenNeedTestRig')); return; }
  const joints = currentRigJoints();
  if (!joints || !joints.length) { toast(t(lang(), 'autoGenNeedRig')); return; }
  const btn = $('btn-autogen');
  btn.disabled = true;
  btn.textContent = t(lang(), 'autoGenRunning');
  // Let the "running" label paint before the (synchronous, seconds-long)
  // regeneration blocks the main thread.
  setTimeout(() => {
    try {
      const input = collectTestRigInput();
      const res = autoGenRig({
        positions: input.positions, indices: input.indices,
        joints,
        skinJoints: input.skinJoints, skinWeights: input.skinWeights,
        jointNames: input.jointNames, segments: input.segments,
        height: input.height, feetMinY: input.feetMinY,
        neckVertsNear: input.neckVertsNear, headVertsNear: input.headVertsNear,
        mapping: input.mapping,
      });
      state.autogenOriginal = {
        joints: res.originalJoints,
        skinJoints: input.skinJoints ? [...input.skinJoints] : null,
        skinWeights: input.skinWeights ? [...input.skinWeights] : null,
      };
      state.autogen = res;
      applyRigToViewer(res.joints, res.skinJoints, res.skinWeights);
      // The rig changed, so any M6 similarity result (measured on the old
      // rig) is stale — clear it; the user re-runs the check on the new rig.
      state.similarityResults = {};
      // The module's after-measurement IS the Test Rig measurement (same
      // shared module), so the state takes it directly, no re-measure.
      state.testRig = res.afterFull.tr;
      state.poseChecks = res.afterFull.m.poseChecks;
      state.testRigUnmeasured = res.afterFull.m.unmeasured;
      state.testRigSkinSource = res.afterFull.m.skinSource;
      state.rigAccepted = false;
      toast(t(lang(), 'autoGenDoneToast', { before: res.before.score, after: res.after.score, pb: res.before.poses, pa: res.after.poses, rounds: res.rounds.length }));
    } catch (e) {
      toast(t(lang(), 'importFailed', { msg: e.message }));
    }
    btn.disabled = false;
    btn.textContent = t(lang(), 'autoGenBtn');
    renderAll();
  }, 50);
}

function onRestoreAutogen() {
  const orig = state.autogenOriginal;
  if (!orig) return;
  applyRigToViewer(orig.joints, orig.skinJoints, orig.skinWeights);
  state.autogen = null;
  state.autogenOriginal = null;
  state.similarityResults = {}; // the restored rig is not the measured one
  onTestRig(); // re-measure the restored rig through the normal path
  toast(t(lang(), 'autoGenRestoredToast'));
}

function syncAutogenButtons() {
  const btn = $('btn-autogen');
  if (!btn) return;
  btn.hidden = !(state.character && state.testRig);
  const rb = $('btn-autogen-restore');
  if (rb) rb.hidden = !state.autogen;
}

// ---------- Auto Rig (clone-only: one-press full pipeline) ----------
// One click: neck check (+auto-fix) -> pre-bind checks -> generate rig +
// Bone Heat skin (ALL vertices) -> BIND MESH (real THREE bones +
// SkinnedMesh) -> verify skin follows bones -> Test Rig (real bound skin)
// -> Auto Gen + rebind if needed -> mapping 23 roles -> smoke play ->
// done. The pipeline lives in js/auto-rig.js; this section is only the
// UI glue (progress, report, Weight Paint, drag, Calibrate, wizard).
function autoRigApi() {
  return {
    state, characterObj, viewer,
    profileId: $('rig-profile-select').value,
    fingerCount: parseInt(($('autorig-fingers').value || '5'), 10) || 5,
    progress: (s) => {
      const el = $('auto-rig-status');
      if (el) el.textContent = `${s.label}: ${s.detail || ''}`;
    },
    collectTestRigInput,
    applyNeckAutofix: applyNeckAutofixToViewer,
    toast,
  };
}
async function onAutoRig() {
  if (!state.character || !characterObj) { toast(t(lang(), 'importFirst')); return null; }
  if (autoRigRunning) return null;
  autoRigRunning = true;
  shoulderBaseJoints = null;
  lastAppliedOffsets = null;
  const btn = $('btn-auto-rig');
  btn.disabled = true;
  state.autoRigReport = null;
  state.bindReport = null;
  bindUndoSnapshot = null;
  state.autoRigFinalized = false;
  let report = null;
  try {
    report = await runAutoRigPipeline(autoRigApi());
    state.autoRigReport = report;
    if (report.ok) toast(t(lang(), 'autoRigDone', { score: state.testRig?.score ?? report.testRig?.score ?? '?', n: report.bones }));
    else toast(t(lang(), 'autoRigFailed', { reason: report.reason || '' }));
  } catch (e) {
    toast(t(lang(), 'autoRigError', { error: e.message }));
  } finally {
    autoRigRunning = false;
    btn.disabled = false;
    renderAll();
  }
  return report;
}

// ---------- Standalone Bind (AccuRIG-style "Bind Mesh") ----------
// Runs ONLY the Bind step on the current rig + current marker positions
// (js/auto-rig.js runBindOnly). Unlike Auto Rig it does NOT run Test Rig,
// Auto Gen or mapping — it is the re-runnable skin-to-bone step: after
// dragging markers, changing profile, or painting weights, press Bind
// again and the new skin replaces the old one (old bones removed first,
// never duplicated). The previous skin is snapshotted for a 1-time Undo.
async function onBindMesh() {
  if (!state.character || !characterObj) { toast(t(lang(), 'importFirst')); return null; }
  if (bindRunning) return null;
  bindRunning = true;
  const btn = $('btn-bind-mesh');
  btn.disabled = true;
  state.bindReport = null;
  let report = null;
  try {
    report = await runBindOnly({
      state, characterObj, viewer,
      profileId: $('rig-profile-select').value,
      fingerCount: parseInt(($('autorig-fingers').value || '5'), 10) || 5,
      weightMode: $('bind-weight-mode').value || 'bone-heat',
      progress: (s) => {
        const el = $('bind-status');
        if (el) el.textContent = `${s.label}: ${s.detail || ''}`;
      },
      applyNeckAutofix: applyNeckAutofixToViewer,
      toast,
    });
    // Keep the report in state (rendered in the Rig tab) but hold the Undo
    // snapshot outside state — it carries the full previous skin arrays.
    bindUndoSnapshot = report.snapshot || null;
    const { snapshot, ...reportNoSnapshot } = report;
    state.bindReport = reportNoSnapshot;
    if (report.ok) {
      toast(t(lang(), 'bindDone', {
        n: report.bones, v: report.skin.verts.toLocaleString(), u: report.skin.unweighted,
        ms: report.bind.bindMs, bone: report.verify.bone || '?',
        mm: (report.verify.maxDisp * 1000).toFixed(1),
      }));
    } else toast(t(lang(), 'bindFailed', { reason: report.reason || '' }));
  } catch (e) {
    toast(t(lang(), 'bindError', { error: e.message }));
  } finally {
    bindRunning = false;
    btn.disabled = false;
    renderAll();
  }
  return report;
}

// 1-time Undo: restore the skin (and state slice) captured before the last
// Bind. After undo the snapshot is cleared — a second press has nothing to
// restore, so the button hides.
function onBindUndo() {
  if (!bindUndoSnapshot) { toast(t(lang(), 'bindNoUndo')); return false; }
  const snap = bindUndoSnapshot;
  bindUndoSnapshot = null;
  try {
    const res = restoreSkinSnapshot(characterObj, snap);
    state.generatedRig = snap.generatedRig;
    state.autoRigBound = snap.autoRigBound;
    state.rigStatus = snap.rigStatus;
    state.rigUsable = snap.rigUsable;
    state.character = { ...state.character, bones: snap.characterBones, jointCount: snap.characterJointCount };
    state.bindReport = null;
    viewer.setSkeletonVisible(snap.autoRigBound);
    state.rigOverlayOn = snap.autoRigBound;
    toast(t(lang(), res.restored === 'skin' ? 'bindUndone' : 'bindUndoneUnbound'));
    renderAll();
    return true;
  } catch (e) {
    toast(t(lang(), 'bindError', { error: e.message }));
    return false;
  }
}
function syncBindUndoButton() {
  const b = $('btn-bind-undo');
  if (b) b.hidden = !bindUndoSnapshot;
}

// Re-sample the character stats from the live model (used after the
// wizard rotates the character to face forward).
function samplePositions() {
  if (!characterObj || !state.character) return;
  const meshes = collectCharacterMeshes(characterObj);
  const positions = [];
  let verts = 0, tris = 0;
  for (const m of meshes) { positions.push(...m.world); verts += m.vertCount; tris += Math.round(m.indices.length / 3); }
  const bbox = characterWorldBBox(characterObj);
  state.character = { ...state.character, positions, verts, tris, height: bbox.size[1], feetMinY: bbox.min[1] };
  state.neckCheck = null;
}

// Rig-frame -> world-frame offset (bbox centre X/Z, feet Y) — the same
// offset the pipeline adds to the generated joints.
function getRigOffset() {
  if (state.autoRigReport?.generate?.offset) return state.autoRigReport.generate.offset;
  if (!characterObj) return [0, 0, 0];
  const b = characterWorldBBox(characterObj);
  return [b.center[0], b.min[1], b.center[2]];
}

// ---------- Weight Paint (Blender-style, after bind) ----------
function ensurePaintSession() {
  if (!paintSession) paintSession = createWeightPaintSession(viewer, () => characterObj);
  return paintSession;
}
function syncWeightPaintBones() {
  const sel = $('wp-bone-select');
  if (!sel) return;
  const bones = state.character?.bones || [];
  const key = bones.join(',');
  if (key === lastPaintBonesKey) return;
  lastPaintBonesKey = key;
  const prev = sel.value;
  sel.innerHTML = bones.map((b) => `<option value="${b}">${b}</option>`).join('');
  if (bones.includes(prev)) sel.value = prev;
}
function onWeightPaintToggle() {
  const s = ensurePaintSession();
  const btn = $('btn-weight-paint');
  if (s.active) {
    s.disable();
    btn.textContent = t(lang(), 'weightPaintBtn');
    btn.classList.remove('on');
    toast(t(lang(), 'weightPaintOff', { n: s.totalPainted }));
    // Painted skin invalidates the Auto Gen measurement (it was measured
    // on the old skin) — re-run Test Rig to get the new score.
    state.autogen = null;
    renderAll();
    return;
  }
  if (!state.autoRigBound && !(state.character?.skinnedMeshes > 0)) { toast(t(lang(), 'weightPaintNeedRig')); return; }
  try {
    s.radius = parseFloat($('wp-brush-size').value) || 0.05;
    s.strength = parseFloat($('wp-strength').value) || 0.5;
    s.mode = $('wp-mode').value || 'add';
    const bone = $('wp-bone-select').value;
    s.enable(bone);
    btn.textContent = t(lang(), 'weightPaintStop');
    btn.classList.add('on');
    toast(t(lang(), 'weightPaintOn', { bone }));
  } catch (e) { toast(e.message); }
}

// ---------- Joint drag (AccuRIG-style marker dragging) ----------
function ensureDragSession() {
  if (!dragSession) {
    dragSession = createJointDragSession(viewer, {
      getJoints: () => (state.generatedRig ? state.generatedRig.joints : null),
      onJointsChanged: (joints, info) => {
        if (state.generatedRig) state.generatedRig = { ...state.generatedRig, joints };
        if (state.autoRigBound && characterObj) updateBonePositions(characterObj, joints);
        viewer.setRigOverlay(joints, state.character ? state.character.height : 1);
        lastOverlayJoints = joints;
        if (info.undo || info.reset) renderAll();
      },
    });
  }
  return dragSession;
}

// ---------- Calibrate (AccuRIG-style) ----------
// Runs the 14 Test Rig poses and lists the failing ones with their worst
// joint — the user then nudges a region's Pose Offset and re-binds.
function runCalibrate() {
  if (!state.character) { toast(t(lang(), 'importFirst')); return null; }
  const m = measureTestRig(collectTestRigInput());
  const poses = m.poseChecks.results;
  return { poses, failing: poses.filter((p) => !p.passed), score: scoreTestRig(m).score };
}
// Pose offsets are ABSOLUTE slider values — apply only the delta from the
// last application, so pressing "Apply" twice does not double-apply.
async function applyOffsets(poseOffsets) {
  if (!state.generatedRig) return false;
  const prev = lastAppliedOffsets || {};
  let joints = state.generatedRig.joints;
  for (const [region, off] of Object.entries(poseOffsets)) {
    const p = prev[region] || { x: 0, y: 0, z: 0 };
    const delta = [off.x - p.x, off.y - p.y, off.z - p.z];
    if (!delta[0] && !delta[1] && !delta[2]) continue;
    joints = applyCalibrateOffset(joints, region, delta).joints;
  }
  lastAppliedOffsets = JSON.parse(JSON.stringify(poseOffsets));
  state.generatedRig = { ...state.generatedRig, joints };
  await recomputeSkinAndRebind({ state, characterObj });
  renderAll();
  return true;
}
// Shoulder sliders are ABSOLUTE too — apply them to the joints as they
// were before any shoulder adjustment, not on top of the last one.
async function applyShoulders(shoulders) {
  if (!state.generatedRig) return false;
  if (!shoulderBaseJoints) shoulderBaseJoints = state.generatedRig.joints.map((j) => ({ ...j, position: [...j.position] }));
  const cx = getRigOffset()[0];
  const res = adjustShoulders(shoulderBaseJoints, shoulders, cx);
  state.generatedRig = { ...state.generatedRig, joints: res.joints };
  await recomputeSkinAndRebind({ state, characterObj });
  renderAll();
  return true;
}
// Finger count for one hand: replace that hand's chain with the canonical
// one for the count, then FULL rebind (the joint list changed, so the old
// skeleton cannot just be moved — new bones + new skin).
async function applyFingerCount(side, n) {
  if (!state.generatedRig) return null;
  const profileId = state.rigProfile || 'standard64';
  const canon = canonicalHandJoints(profileId, state.character.height, side, n);
  const off = getRigOffset();
  const worldHand = canon.map((j) => ({ ...j, position: [j.position[0] + off[0], j.position[1] + off[1], j.position[2] + off[2]] }));
  const res = replaceHandJoints(state.generatedRig.joints, side, worldHand);
  await fullRebind({ state, characterObj, viewer }, res.joints);
  shoulderBaseJoints = null;
  renderAll();
  return res;
}
// Stylized posing preview (Calibrate): set the arm bones to a fixed pose
// for inspection; 'tpose' restores the bind pose.
function previewPose(poseId) {
  if (!characterObj) return;
  viewer.stop();
  let skel = null;
  characterObj.traverse((o) => { if (!skel && o.isSkinnedMesh && o.skeleton) skel = o.skeleton; });
  if (!skel) { toast(t(lang(), 'weightPaintNeedRig')); return; }
  for (const b of skel.bones) {
    b.rotation.set(0, 0, 0);
    delete b.userData.baseRot;
    delete b.userData.baseY;
  }
  const byName = new Map(skel.bones.map((b) => [b.name, b]));
  const set = (name, axis, deg) => { const b = byName.get(name); if (b) b.rotation[axis] = (deg * Math.PI) / 180; };
  const m = state.mapping?.map || {};
  if (poseId === 'raise') { set(m.upperArmL, 'z', 120); set(m.upperArmR, 'z', -120); }
  else if (poseId === 'forward') { set(m.upperArmL, 'x', -90); set(m.upperArmR, 'x', -90); }
  characterObj.updateMatrixWorld(true);
  skel.update();
}
function finalizeRig() {
  state.autoRigFinalized = true;
  if (dragSession) dragSession.disable();
  toast(t(lang(), 'calibrateFinalized'));
  renderAll();
}

// ---------- AccuRIG wizard glue ----------
function clipUsedBonesFor(clipId) {
  const pack = PACKS.find((p) => p.clips.some((c) => c.id === clipId));
  if (!pack || !state.generatedRig) return [];
  const clip = getClip(pack.id, clipId);
  if (!clip) return [];
  const proc = generateProceduralClip(clip);
  return clipUsedBones(proc, state.mapping ? state.mapping.map : {}, state.generatedRig.joints);
}
function selectClip(packId, clipId) {
  state.selectedPackId = packId;
  state.selectedClipIds = new Set([clipId]);
  state.previewClipId = clipId;
  renderAll();
  previewClip(packId, clipId);
}
// BVH export (Rokoko-style): the clip's frames + the (preset-renamed,
// masked) joint hierarchy, as plain text. FBX export is NOT possible in a
// browser — GLB is the only binary export (see docs).
function onExportBVH(clipId, maskedBones = []) {
  const pack = PACKS.find((p) => p.clips.some((c) => c.id === clipId));
  if (!pack) { toast(t(lang(), 'pickClipFirst')); return; }
  const clip = getClip(pack.id, clipId);
  if (!clip) { toast(t(lang(), 'pickClipFirst')); return; }
  let joints = state.generatedRig ? state.generatedRig.joints : currentRigJoints();
  if (!joints || !joints.length) { toast(t(lang(), 'autoGenNeedRig')); return; }
  const presetId = ($('export-preset')?.value) || 'mixamo';
  let roleMap = state.mapping ? state.mapping.map : {};
  if (presetId !== 'mixamo') {
    joints = renameJointsToPreset(joints, roleMap, presetId);
    roleMap = presetBoneNames(presetId);
  }
  if (maskedBones.length) {
    const keep = joints.map((j) => j.name).filter((n) => !maskedBones.includes(n));
    joints = maskUnusedBones(joints, keep).joints;
  }
  const proc = generateProceduralClip(clip);
  const sampled = procClipToBVHFrames(proc, roleMap, joints);
  const bvh = buildBVH(joints, sampled.frames, { frameTime: sampled.dt });
  downloadBlob(new Blob([bvh.text], { type: 'text/plain' }), `${clip.id}-${presetId}.bvh`);
  toast(t(lang(), 'bvhExported', { frames: bvh.frames, joints: joints.length }));
}
// Load a saved Bone Definition (JSON) — replaces the joint list and fully
// rebinds (new bones + new skin).
async function loadBoneDefinitionFromWizard(res) {
  if (!state.character || !characterObj) return false;
  await fullRebind({ state, characterObj, viewer }, res.joints);
  if (res.meta?.profile) state.rigProfile = res.meta.profile;
  shoulderBaseJoints = null;
  renderAll();
  return true;
}
// Cleanup filters (Rokoko-style) for a clip: apply, add the cleaned clip
// to the mocap library, and preview it immediately.
function onApplyCleanup() {
  const clipId = $('cleanup-clip-select')?.value;
  const pack = PACKS.find((p) => p.clips.some((c) => c.id === clipId));
  if (!pack) { toast(t(lang(), 'pickClipFirst')); return; }
  const clip = getClip(pack.id, clipId);
  const proc = generateProceduralClip(clip);
  const strength = parseFloat($('cleanup-strength')?.value) || 0.5;
  const opts = {
    rootLock: $('cleanup-rootlock')?.checked || false,
    footLock: $('cleanup-footlock')?.checked || false,
    kneePop: $('cleanup-kneepop')?.checked || false,
    smoothing: $('cleanup-smoothing')?.checked || false,
    kneePopStrength: strength,
    smoothingStrength: strength,
  };
  // applyCleanupFilters returns {clip, applied} — the clip is the cleaned
  // one (id suffixed '-cleaned'), applied lists per-filter {filter, changed, maxDelta}.
  const { clip: cleaned, applied } = applyCleanupFilters(proc, opts);
  state.mocapClips.push(cleaned);
  state.selectedPackId = pack.id;
  state.selectedClipIds = new Set([cleaned.id]);
  state.previewClipId = cleaned.id;
  previewClip(pack.id, cleaned.id);
  const appliedText = applied.map((f) => `${f.filter} ${t(lang(), 'cleanupFilterDelta', { delta: f.maxDelta.toFixed(1) })}`).join(', ');
  toast(t(lang(), 'cleanupApplied', { filters: appliedText || t(lang(), 'none') }));
  renderAll();
}
function accurigApi() {
  // characterObj/viewer are getters, not snapshot values: accurigApi() is
  // called once at init (when characterObj is still null — the character is
  // imported later), so a plain `characterObj` property would stay null
  // forever and the wizard's runChecks() would throw on open. The getters
  // read the live module-level variables on every access.
  return {
    state,
    get characterObj() { return characterObj; },
    get viewer() { return viewer; },
    runPipeline: () => onAutoRig(),
    recomputeSkinAndRebind: () => recomputeSkinAndRebind({ state, characterObj }),
    enableDrag: (joints) => { const s = ensureDragSession(); s.enable(joints); viewer.setRigOverlay(joints, state.character.height); },
    disableDrag: () => { if (dragSession) dragSession.disable(); syncRigOverlay(); },
    dragSession: ensureDragSession(),
    runCalibrate,
    applyOffset: applyOffsets,
    applyShoulders,
    applyFingerCount,
    selectClip,
    generateRetarget: onGenerateRetarget,
    exportGLB: onExportGLB,
    exportBVH: (clipId, masked) => onExportBVH(clipId, masked),
    downloadJson,
    loadBoneDefinition: (res) => loadBoneDefinitionFromWizard(res),
    clipUsedBonesFor,
    previewPose,
    finalizeRig,
    samplePositions,
    getRigOffset,
    toast,
    renderAll,
  };
}

// Phase 5 — Retarget
function onGenerateRetarget() {
  const clips = [...state.selectedClipIds].map((id) => resolveClip(null, id)?.clip).filter(Boolean);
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
  const pcs = ids.map((id) => resolveClip(null, id)?.procClip).filter(Boolean);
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

// ---------- generated-rig viewport overlay ----------
// The "Bộ xương" button shows BOTH skeleton displays, following one flag
// (state.rigOverlayOn): the overlay for a generated rig (no THREE bones in
// the scene) and SkeletonHelper for an imported rig. Called from renderAll
// so every rig change (generate / Rig AI / Auto Gen / restore / new import)
// refreshes it; the overlay itself rebuilds only when the joints changed.
function syncRigOverlay() {
  if (!viewer) return;
  // AUTO RIG: a bound rig's bones MOVE (SkeletonHelper follows them live).
  // The static overlay would show a stale T-pose, so it is hidden while
  // bound — EXCEPT while the drag session is active (the user needs the
  // joint dots to grab; the session rebuilds them from the live joints).
  const dragging = dragSession && dragSession.active;
  const joints = state.generatedRig ? state.generatedRig.joints : null;
  if (!joints || (state.autoRigBound && !dragging)) {
    viewer.clearRigOverlay();
    lastOverlayJoints = null;
  } else {
    if (joints !== lastOverlayJoints) {
      viewer.setRigOverlay(joints, state.character ? state.character.height : 1);
      lastOverlayJoints = joints;
    }
    viewer.setRigOverlayVisible(state.rigOverlayOn);
  }
  const btn = $('tb-skeleton');
  if (btn) btn.classList.toggle('on', !!state.rigOverlayOn);
}

function renderAll() { renderStatus(); renderSteps(); renderPacks(); renderClips(); renderInspector(); renderRetarget(); syncAcceptRigButton(); syncAutogenButtons(); syncNeckAutofixButton(); syncRigOverlay(); syncWeightPaintBones(); syncBindUndoButton(); }

// ---------- init ----------
function init() {
  viewer = new Viewer($('viewport'));
  window.__demo3dViewer = viewer; // debug/test hook (browser tests read the overlay state)
  $('file-input').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) onImportFile(f); });
  $('btn-import').onclick = () => $('file-input').click();
  $('btn-import-target').onclick = () => $('file-input').click();
  $('btn-mocap-import').onclick = () => $('mocap-file-input').click();
  $('mocap-search').addEventListener('input', renderMocapLibrary);
  $('btn-mocap-camera').onclick = onMocapCameraOpen;
  $('btn-mocap-rec-start').onclick = onMocapRecStart;
  $('btn-mocap-rec-stop').onclick = onMocapRecStop;
  $('btn-mocap-video').onclick = () => $('mocap-video-input').click();
  $('mocap-video-input').addEventListener('change', (e) => {
    onMocapVideoImport(e.target.files);
    e.target.value = '';
  });
  $('btn-mocap-video-cancel').onclick = onMocapVideoCancel;
  $('mocap-file-input').addEventListener('change', (e) => {
    const fs = e.target.files;
    if (fs && fs.length) onMocapImport(fs);
    e.target.value = ''; // allow re-importing the same file
  });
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
  $('btn-neck-autofix').onclick = onNeckAutofix;
  $('btn-rig-ai').onclick = onRigAI;
  $('btn-test-rig').onclick = onTestRig;
  $('btn-accept-rig').onclick = onAcceptRig;
  $('btn-autogen').onclick = onAutoGen;
  $('btn-autogen-restore').onclick = onRestoreAutogen;
  // Auto Rig: one-press full pipeline (real bone bind + Bone Heat skin).
  $('btn-auto-rig').onclick = onAutoRig;
  // Standalone Bind: only the skin-to-bone step, re-runnable (same Bind
  // step the pipeline runs internally) + 1-time Undo to the previous skin.
  $('btn-bind-mesh').onclick = onBindMesh;
  $('btn-bind-undo').onclick = onBindUndo;
  // Weight Paint: select bone / brush size / strength / mode, then paint.
  $('btn-weight-paint').onclick = onWeightPaintToggle;
  $('wp-bone-select').onchange = (e) => { if (paintSession?.active) paintSession.setBone(e.target.value); };
  $('wp-brush-size').onchange = (e) => { if (paintSession) paintSession.radius = parseFloat(e.target.value) || 0.05; };
  $('wp-strength').onchange = (e) => { if (paintSession) paintSession.strength = parseFloat(e.target.value) || 0.5; };
  $('wp-mode').onchange = (e) => { if (paintSession) paintSession.mode = e.target.value; };
  // AccuRIG 5-step wizard (own panel inside the Rig tab).
  accurigWizard = createAccuRigWizard(accurigApi(), $('accurig-panel'));
  $('btn-accurig').onclick = () => accurigWizard.open();
  // Cleanup filters (Rokoko-style): clip select is filled once from PACKS.
  const cleanupSel = $('cleanup-clip-select');
  if (cleanupSel) {
    cleanupSel.innerHTML = PACKS.map((p) => `<optgroup label="${p.label}">${p.clips.map((c) => `<option value="${c.id}">${c.name}</option>`).join('')}</optgroup>`).join('');
  }
  $('btn-apply-cleanup').onclick = onApplyCleanup;
  $('btn-export-bvh').onclick = () => onExportBVH($('cleanup-clip-select').value, []);
  window.__autoRig = { state, getReport: () => state.autoRigReport, getBindReport: () => state.bindReport, getBindUndo: () => bindUndoSnapshot, viewer: () => viewer, characterObj: () => characterObj, accurigWizard: () => accurigWizard, paintSession: () => paintSession, dragSession: () => dragSession };
  $('bone-search').oninput = renderInspector;
  $('btn-gen-retarget').onclick = onGenerateRetarget;
  $('btn-apply-selected').onclick = onApplySelected;
  $('btn-batch-retarget').onclick = onBatchRetarget;
  $('btn-check-deform').onclick = onCheckDeformation;
  $('btn-export-glb').onclick = onExportGLB;
  $('btn-export-manifest').onclick = onExportManifest;
  $('btn-confirm-review').onclick = () => { reviewConfirmed = true; $('review-dialog').close(); onApplySelected(); };
  $('btn-cancel-review').onclick = () => $('review-dialog').close();
  // Viewport toolbar
  $('tb-reset').onclick = () => viewer.resetCamera();
  $('tb-fit').onclick = () => viewer.fitModel();
  $('tb-grid').onclick = (e) => { const v = !viewer.grid.visible; viewer.setGrid(v); e.target.classList.toggle('on', v); };
  $('tb-axes').onclick = (e) => { const v = !viewer.axes.visible; viewer.setAxes(v); e.target.classList.toggle('on', v); };
  $('tb-skeleton').onclick = (e) => {
    const on = !e.target.classList.contains('on');
    state.rigOverlayOn = on;
    viewer.setSkeletonVisible(on); // imported rigs: real THREE bones
    viewer.setRigOverlayVisible(on); // generated rigs: overlay dots + segments
    e.target.classList.toggle('on', on);
  };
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
