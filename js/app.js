// app.js — Animation Tool wiring (browser only). All 7 phases, one state machine.
import { freshState, computeSteps, resetForNewCharacter, nextStepLabel, STEPS } from './state.js';
import { PROFILES, generateRig, skinWeights, checkNeckHeadGeometry, parentOf } from './rig.js';
import { ROLES, autoMap, applyManualFix } from './mapping.js';
import { PACKS, getPack, getClip, searchClips, generateProceduralClip, clipSeamError, packJointsLabel } from './packs.js';
import { generateRetarget, applySelected, exportableClips, mergeRetargetResults, batchRetargetSummary } from './retarget.js';
// BOSS1-REVIEW-SCRUB (lỗi 7 + 9): pure REVIEW-preview + timeline-scrub
// helpers — the playback mechanism itself (tick / advancePlaybackTime)
// is error 3's and is reused, never rewritten.
import { seekTimeFromFrac, sliderValueFromTime, formatTimeLabel, firstReviewClipId, isReviewClip, clipCardStatus, resolvePlayStartTime, bumpPlayGeneration } from './review-scrub.js';
import { scoreTestRig } from './testrig.js';
import { measureTestRig, measureTestRigAsync } from './testrig-measure.js';
import { autoGenRig, measureClipPeak, weightForFromSkin, weightForFromSegments } from './rig-autogen.js';
import { generateRigAI } from './rig-ai.js';
import { computeNeckAutofix, canRigWithoutNeckFix } from './neck-autofix.js';
import { runAutoRigPipeline, runBindOnly, restoreSkinSnapshot, createWeightPaintSession, createJointDragSession, collectCharacterMeshes, characterWorldBBox, recomputeSkinAndRebind, fullRebind, updateBonePositions, applyCalibrateOffset } from './auto-rig.js';
// BOSS1-ACCURIG-FIX (lỗi 11): nối nút Hủy của thanh tiến độ vào Bone Heat
// (js/auto-weights.js) — xem ensureProgressBar + onAutoRig/onBindMesh.
import { requestBoneHeatCancel, clearBoneHeatCancel } from './auto-weights.js';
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
import { runVideoMocapAutoGen, formatElapsed } from './videomocap-autogen.js';
// === AUTO-GEN SUITE === (new one-click automations)
import { pickBestProfile, profileComparisonRows, winnerMargin } from './autogen-profile.js';
import { rankCandidates, pickMappingFix } from './autogen-mapping.js';
import { measureWeightsFix } from './autogen-weights.js';
import { chooseLODLevelAsync, chooseTextureSetting } from './autogen-budget.js';
import { locomotionParams, generateLocomotionClip, measureFootSlide } from './autogen-locomotion.js';
import { autoGenFaceAndFingers } from './autogen-face.js';
import { MASTER_STEPS, DEFORM_STEP, masterSteps, runRigbiendangStep, autoApplyDecision, createMasterPipeline, correctedSkinnedMeshCount, rigGateJoints } from './autogen-master.js';
import { ProgressBar } from './progress-bar.js';
import { scoreVideoSimilarity, fixRigWithMocap } from './video-similarity.js';
// BOSS1-AUTOGEN89 (lỗi 9): phát clip trên rig ảo (không THREE bones) —
// resolve role -> joint ảo + pose overlay; advancePlaybackTime là bước
// thời gian wall-clock của lỗi 3, dùng lại, không viết lại.
import { virtualBoneMap, poseVirtualJoints, virtualPlaybackDiag } from './virtual-playback.js';
import { advancePlaybackTime } from './playback.js';
import * as THREE from 'three';
import { t, applyI18n } from './i18n.js';
import { Viewer } from './viewer.js';
import { loadCharacterFile } from './import.js';
// BOSS1-BLEND-FIX (lỗi 5): .blend files cannot be loaded as characters —
// the browser cannot decode .blend geometry/rig/animation. analyzeBlend
// reads only what is really measurable (header, block list, ID names) and
// the UI shows that info plus how to export GLB/FBX from Blender.
import { analyzeBlend, BLEND_LIMITS } from './blend-import.js';
import { exportCharacterGLB, buildManifest, downloadJson, downloadBlob } from './export.js';
// Xuất FBX + xuất tối ưu (nối UI): module thật do builder khác sở hữu;
// file trên đĩa hiện là STUB tạm — xem đầu mỗi file.
import { exportCharacterFBX } from './export-fbx.js';
import { exportOptimized } from './export-optimized.js';
import { runSteps } from './autogen-progress.js';
// === RIG EXTRA === (Rig nâng cao: IK/FK, 4 chân, chuẩn hoá, Blender, mirror, tư thế, preset, sức khoẻ, lò xo, root motion)
import { CHAINS, detectChainStyle, applyIKToJoints, fkToIkPose, ikToFkPose } from './rig-ik.js';
import { buildControlRig, footRollAngles } from './rig-control.js';
import { detectQuadruped, generateQuadrupedRig, quadrupedRoleMap } from './rig-quadruped.js';
import { normalizeToPose, normalizeHeight } from './rig-normalize.js';
import { buildBlenderScript, buildWeightsJson, blenderUsageSteps } from './rig-blender-export.js';
import { findMidPlane, mirrorJoints, mirrorWeights } from './rig-mirror.js';
import { applyPose, snapshotPose, applySnapshot, savePose, loadAllPoses, listPoses, getPoseAngles } from './rig-poses.js';
import { renameJointsToStandard } from './rig-presets-extra.js';
import { diagnoseRig, autoFixRig } from './rig-health.js';
import { addSpringChain, estimateSwing } from './rig-spring.js';
import { extractRootMotion, bakeRootMotionOff } from './rig-rootmotion.js';

const $ = (id) => document.getElementById(id);
const state = freshState();
// Rigbiendang — công tắc "Tích vào Auto Gen" (js/rigbiendang.js mount ghi
// vào đây qua onAutoGenChange). Không có trong freshState() (js/state.js
// không thuộc phạm vi vòng này) nên gắn trực tiếp lên object state của
// trang; resetForNewCharacter không xóa nó (đây là tùy chọn của trang,
// không phải trạng thái của nhân vật).
state.rigbiendangInAutoGen = false;
let viewer = null;
let characterObj = null;      // THREE object
let lastOverlayJoints = null; // generated-rig joints the overlay was built from (rebuild only on change)
let procClips = new Map();    // clipId -> procedural clip
let reviewConfirmed = false;
// BOSS1-REVIEW-SCRUB (lỗi 7 + 9): scrubbed resume position, set by the
// #timeline handler when the clip is stopped (viewer.playing is null
// then, so there is no p.time to hold it) and consumed by previewClip()
// — Phát resumes FROM the scrubbed position instead of restarting at 0.
// {clipId, time} | null. Cleared by Stop / Phát lại (both mean "from 0").
let pendingSeek = null;
// BOSS1-AUTOGEN89 (lỗi 9): trạng thái phát trên RIG ẢO (generated rig,
// không có THREE bones nên viewer.play() không có gì để xoay). Giữ riêng
// khỏi viewer.playing: {clip, joints (tư thế nghỉ), mapping, time, loop,
// speed, diag, lastPoseMs}. null = không phát ảo. Dừng khi rig đổi
// (tick kiểm tra joints còn là rig hiện tại không).
let virtualPlaying = null;
// True while the user is dragging the timeline (pointer down until
// release/change): syncTimelineUI() must not fight the drag by
// overwriting the slider value from p.time mid-drag.
let timelineScrubbing = false;
let autoRigRunning = false;  // Auto Rig pipeline in flight (button disabled meanwhile)
// BOSS1-ACCURIG-FIX (lỗi 11): lần chạy Auto Rig gần nhất có bị hủy giữa
// chừng không (đọc bởi wizard AccuRIG để báo đúng "Đã hủy" thay vì
// "Chưa chạy được" khi onAutoRig trả null sau khi hủy).
let lastAutoRigCancelled = false;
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
  // Nút xuất FBX / tối ưu: cùng điều kiện với nút GLB (có clip đã chấp nhận).
  // Khi khóa, title ghi rõ lý do; khi mở, title trả về nhãn phụ (data-sub).
  $('btn-export-fbx').disabled = state.acceptedClipIds.size === 0;
  $('btn-export-glb-opt').disabled = state.acceptedClipIds.size === 0;
  $('btn-export-fbx-opt').disabled = state.acceptedClipIds.size === 0;
  for (const id of ['btn-export-fbx', 'btn-export-glb-opt', 'btn-export-fbx-opt']) {
    const b = $(id);
    if (!b) continue;
    b.title = b.disabled
      ? (lang() === 'vi' ? 'Chưa có clip đã chấp nhận — Apply + Accept clip trước' : 'No accepted clip yet — Apply + Accept a clip first')
      : (b.dataset.sub || '');
  }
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
    card.dataset.clipId = c.id; // BOSS1-REVIEW-SCRUB: card status sync ("Đang chạy")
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
  // BOSS1-WALK-FIX: a mapped role can still resolve to null — the role
  // was left unmapped while the rig HAS the bone under a dotted/cased
  // variant (boss1 'UpperArm.L' vs 'UpperArm_L'), or the stored name does
  // not match the live bone name byte-for-byte. A null bone silently
  // drops every track on that limb (Walk lost 4/5 tracks that way), so
  // fall back to a normalised-name search over the REAL skeleton bones
  // (strip non-alphanumerics, lowercase). Mapping data itself is never
  // touched — this only repairs the playback wiring. Candidates are
  // ordered most-specific first; direct mapped-name match always wins.
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const allBones = [...skeletonBones.values()];
  if (!allBones.length) characterObj.traverse((o) => { if (o.isBone) allBones.push(o); });
  const normIndex = new Map();
  for (const b of allBones) { const k = norm(b.name); if (!normIndex.has(k)) normIndex.set(k, b); }
  const roleCandidates = {
    hips: ['Hips', 'Pelvis'],
    spine: ['Spine', 'Spine1'],
    armL: ['UpperArm.L', 'UpperArmL', 'LeftArm'],
    armR: ['UpperArm.R', 'UpperArmR', 'RightArm'],
    foreArmL: ['LowerArm.L', 'LowerArmL', 'LeftForeArm', 'ForeArm.L'],
    foreArmR: ['LowerArm.R', 'LowerArmR', 'RightForeArm', 'ForeArm.R'],
    legL: ['UpperLeg.L', 'UpperLegL', 'LeftUpLeg', 'Thigh.L'],
    legR: ['UpperLeg.R', 'UpperLegR', 'RightUpLeg', 'Thigh.R'],
    calfL: ['LowerLeg.L', 'LowerLegL', 'LeftLeg', 'Calf.L'],
    calfR: ['LowerLeg.R', 'LowerLegR', 'RightLeg', 'Calf.R'],
    handL: ['Hand.L', 'HandL', 'LeftHand'],
    handR: ['Hand.R', 'HandR', 'RightHand'],
    shoulderL: ['Shoulder.L', 'ShoulderL', 'LeftShoulder'],
    shoulderR: ['Shoulder.R', 'ShoulderR', 'RightShoulder'],
    head: ['Head'],
  };
  const findRole = (role, mappedName) => {
    const direct = find(mappedName);
    if (direct) return direct;
    for (const cand of roleCandidates[role] || []) {
      const hit = normIndex.get(norm(cand));
      if (hit) return hit;
    }
    return null;
  };
  const m = state.mapping.map;
  return {
    hips: findRole('hips', m.hips), spine: findRole('spine', m.spine),
    armL: findRole('armL', m.upperArmL), armR: findRole('armR', m.upperArmR),
    foreArmL: findRole('foreArmL', m.foreArmL), foreArmR: findRole('foreArmR', m.foreArmR),
    legL: findRole('legL', m.thighL), legR: findRole('legR', m.thighR),
    calfL: findRole('calfL', m.calfL), calfR: findRole('calfR', m.calfR),
    handL: findRole('handL', m.handL), handR: findRole('handR', m.handR),
    shoulderL: findRole('shoulderL', m.shoulderL), shoulderR: findRole('shoulderR', m.shoulderR),
    head: findRole('head', m.head),
  };
}

// ---------- BOSS1-AUTOGEN89 (lỗi 9): phát clip trên rig ảo ----------
// Rig ảo không có THREE bones: boneMapForPlayback() trả toàn null, nên
// Viewer.applyClipPose skip hết track (coverage 0 đã đo trên clip
// monkform thật: 0/22) dù timeline vẫn chạy. Mesh mesh-only cũng không
// có skin nên không thể biến dạng — phần nhìn thấy được là overlay rig
// (dots + segments, viewer.setRigOverlay). Vì vậy phát ảo KHÔNG đi qua
// viewer.play() (nó dereference .userData/.rotation trên bone — joint ảo
// là dữ liệu thuần, đưa vào đó sẽ throw) mà tự giữ thời gian + pose
// overlay theo clip bằng FK có sẵn (poseJointsAtTime). js/viewer.js
// KHÔNG bị chạm: lệnh skip ở viewer.js:441 giữ nguyên cho đường THREE.
function poseVirtualOverlayAt(time, force = false) {
  const vp = virtualPlaying;
  if (!vp || !viewer || !state.generatedRig) return;
  const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  // setRigOverlay rebuild toàn bộ InstancedMesh mỗi lần gọi — pose tối đa
  // ~15 fps cho đỡ churn, vẫn nhìn thấy chuyển động rõ.
  if (!force && now - (vp.lastPoseMs || 0) < 66) return;
  vp.lastPoseMs = now;
  const posed = poseVirtualJoints(vp.joints, vp.clip, vp.mapping, time);
  viewer.setRigOverlay(posed, state.character ? state.character.height : 1);
}
function startVirtualPlayback(procClip, { loop, speed, startAt = 0 }) {
  stopVirtualPlayback();
  if (viewer.playing) viewer.stop();
  const joints = state.generatedRig.joints;
  const mapping = state.mapping.map;
  const diag = virtualPlaybackDiag(procClip, joints, mapping);
  virtualPlaying = {
    clip: procClip, joints, mapping,
    time: Math.min(Math.max(startAt || 0, 0), procClip.duration),
    loop, speed, diag, lastPoseMs: 0,
  };
  // Overlay phải đang hiện thì chuyển động mới thấy được (mặc định đã bật
  // sau "Tạo bộ xương & Skin", nhưng user có thể đã tắt bằng nút Bộ xương).
  state.rigOverlayOn = true;
  viewer.setRigOverlayVisible(true);
  poseVirtualOverlayAt(virtualPlaying.time, true);
  // Nói rõ giới hạn thật: xương cử động, mesh đứng yên tới khi Bind.
  toast(t(lang(), 'virtualPlaybackMeshNote'));
}
function stopVirtualPlayback() {
  if (!virtualPlaying) return;
  virtualPlaying = null;
  if (viewer && state.generatedRig) {
    viewer.setRigOverlay(state.generatedRig.joints, state.character ? state.character.height : 1);
  }
}
// Một tick rAF cho phát ảo (nối vào chuỗi viewer.onTick ở init, sau
// syncTimelineUI): tiến thời gian wall-clock như đường THREE (lỗi 3),
// pose overlay, hết clip không lặp thì dừng + trả overlay về tư thế nghỉ.
function tickVirtualPlayback(dt) {
  const vp = virtualPlaying;
  if (!vp) return;
  if (!state.generatedRig || state.generatedRig.joints !== vp.joints) { stopVirtualPlayback(); return; }
  const next = advancePlaybackTime(
    { time: vp.time, duration: vp.clip.duration, speed: vp.speed, loop: vp.loop }, dt);
  vp.time = next.time;
  if (next.ended) { stopVirtualPlayback(); return; }
  poseVirtualOverlayAt(vp.time);
}

function previewClip(packId, clipId) {
  const r = resolveClip(packId, clipId);
  if (!r) return;
  const { clip: c, procClip: pc } = r;
  state.previewClipId = clipId;
  // BOSS1-REVIEW-SCRUB (lỗi 7): record whether this preview IS the
  // retargeted REVIEW playback (source tracks through the current
  // target bone map — retarget.js returns status only, there is no
  // baked clip) or an ordinary clip, so the browser re-check can tell
  // the two apart instead of trusting the button label.
  state.lastPreview = { clipId, review: isReviewClip(clipId, state.retargetResults), at: Date.now() };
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
    // BOSS1-AUTOGEN89 (lỗi 9): rig ảo (không THREE bones) thì phát qua
    // overlay (startVirtualPlayback) thay vì viewer.play() — viewer.play
    // với bone map toàn null sẽ skip hết track mà không báo gì (coverage
    // 0/22 đã đo). Chỉ đi đường ảo khi clip thật sự resolve được trên
    // rig ảo (coverage > 0); clip lạ (vd. quadruped) thì giữ đường THREE
    // cũ để không hồi quy.
    const bm = boneMapForPlayback();
    const hasThreeBones = Object.values(bm).some(Boolean);
    const startAt = resolvePlayStartTime({ clipId, pendingSeek });
    if (!hasThreeBones && state.generatedRig && !state.autoRigBound
      && virtualPlaybackDiag(playable, state.generatedRig.joints, state.mapping.map).coverage > 0) {
      pendingSeek = null;
      startVirtualPlayback(playable, { loop, speed, startAt });
    } else {
      stopVirtualPlayback();
      viewer.play(playable, bm, { loop, speed });
      // BOSS1-REVIEW-SCRUB (lỗi 9): resume from the scrubbed position
      // when the user dragged the timeline before pressing Phát — 0 when
      // there is no pending seek for this clip (fresh play restarts at 0).
      // viewer.play() already resumes from a seek stored inside the
      // viewer (same clip id); this covers the seek made before ANY play,
      // when the viewer had no lastPlayed to remember it.
      if (startAt > 0) viewer.seekTo(startAt);
      pendingSeek = null;
    }
  } else {
    toast(t(lang(), 'previewNeedsMapping'));
  }
  renderSteps();
  renderClips();
}

// BOSS1-REVIEW-SCRUB (lỗi 7): the REVIEW dialog's preview button.
// generateRetarget() returns status only, so the "retargeted clip" is
// the source clip's tracks played through the CURRENT target bone map
// — exactly what previewClip() does. The dialog is modal, so it must
// CLOSE first (otherwise the viewport behind it stays covered and the
// user cannot see the mesh); the user gets back to Accept via Apply
// Selected, which re-opens the dialog while reviewConfirmed is false.
function onPreviewReview() {
  const clipId = firstReviewClipId(state.retargetResults);
  if (!clipId) { toast(t(lang(), 'reviewNoReview')); return; }
  $('review-dialog').close();
  state.reviewPreviewedClipId = clipId;
  // The clip may live in a pack other than the currently selected one
  // (user switched packs after Generate); find its pack so resolveClip
  // does not look it up in the wrong pack.
  let packId = state.selectedPackId;
  for (const p of PACKS) { if (getClip(p.id, clipId)) { packId = p.id; break; } }
  previewClip(packId, clipId);
}

// BOSS1-REVIEW-SCRUB (lỗi 9): timeline + card-status sync.
// syncTimelineUI() runs EVERY rAF tick (viewer.onTick chain, installed
// in init — chained after the deform guard's handler, never replacing
// it) so the knob moves with p.time even when the 100 ms interval is
// throttled; the interval below keeps calling it as a fallback. While
// the user drags the slider (timelineScrubbing) the slider value is
// left alone — overwriting it from p.time mid-drag is what made the
// knob fight the drag — but the label still follows the scrub.
function syncTimelineUI() {
  const tl = $('timeline'), label = $('time-label');
  if (!tl || !label || !viewer) return;
  const p = viewer.playing;
  if (p) {
    label.textContent = formatTimeLabel(p.time, p.clip.duration);
    if (!timelineScrubbing) tl.value = String(sliderValueFromTime(p.time, p.clip.duration));
    return;
  }
  // BOSS1-AUTOGEN89 (lỗi 9): timeline cũng chạy theo phát ảo.
  if (virtualPlaying) {
    label.textContent = formatTimeLabel(virtualPlaying.time, virtualPlaying.clip.duration);
    if (!timelineScrubbing) tl.value = String(sliderValueFromTime(virtualPlaying.time, virtualPlaying.clip.duration));
    return;
  }
  if (pendingSeek && state.previewClipId === pendingSeek.clipId) {
    const r = resolveClip(null, state.previewClipId);
    if (r) {
      label.textContent = formatTimeLabel(pendingSeek.time, r.clip.duration);
      if (!timelineScrubbing) tl.value = String(sliderValueFromTime(pendingSeek.time, r.clip.duration));
    }
  }
}

// Card status: the playing clip's ".res" reads "Đang chạy"
// (i18n clipPlaying); every other card keeps its retarget status (or
// "Chưa chạy"). Called from the 100 ms interval, not every frame —
// text churn every frame is pointless. renderClips() rebuilds the
// cards from the retarget status, so this re-applies after each render.
function syncClipCardStatus() {
  const p = viewer ? viewer.playing : null;
  // BOSS1-AUTOGEN89 (lỗi 9): thẻ clip đang phát ảo cũng đọc "Đang chạy".
  const playingId = p ? (state.previewClipId || p.clip.id)
    : virtualPlaying ? (state.previewClipId || virtualPlaying.clip.id) : null;
  document.querySelectorAll('.clip').forEach((card) => {
    const res = card.querySelector('.res');
    const id = card.dataset ? card.dataset.clipId : null;
    if (!res || !id) return;
    const r = state.retargetResults.find((x) => x.clipId === id);
    const st = clipCardStatus({ clipId: id, playingClipId: playingId, isPlaying: !!(p || virtualPlaying), result: r });
    res.textContent = st === 'playing' ? t(lang(), 'clipPlaying') : st === 'notRun' ? t(lang(), 'notRun') : st;
  });
}

// BOSS1-REVIEW-SCRUB (lỗi 9): the ONE scrub entry point — slider
// input/change and the Home/End keys all come here. frac is the
// slider fraction (0..1). SEEK IS REAL: viewer.seekTo(t) sets p.time
// (or the stopped resume point) AND poses the mesh at frame t
// immediately, so label + pose change whether playing or stopped;
// the label is updated here too, not left to the next tick.
function scrubToTimeline(frac) {
  const r = resolveClip(null, state.previewClipId);
  const dur = (r && r.clip && r.clip.duration)
    || (viewer && viewer.playing && viewer.playing.clip.duration)
    || (virtualPlaying && virtualPlaying.clip.duration) || 0;
  if (!(dur > 0)) return;
  const t = seekTimeFromFrac(frac, dur);
  // BOSS1-AUTOGEN89 (lỗi 9): tua khi đang phát ảo thì pose overlay tại
  // frame đó (không qua viewer.seekTo — viewer không có phát ảo để tua).
  if (virtualPlaying) {
    virtualPlaying.time = t;
    poseVirtualOverlayAt(t, true);
    pendingSeek = { clipId: state.previewClipId, time: t };
    const label = $('time-label');
    if (label) label.textContent = formatTimeLabel(t, dur);
    syncClipCardStatus();
    return;
  }
  const applied = viewer ? viewer.seekTo(t) : null;
  // seekTo() returns null only when nothing has ever played (no
  // lastPlayed to pose from); keep the seek pending in app state so
  // the next Phát still resumes from it.
  pendingSeek = { clipId: state.previewClipId, time: applied == null ? t : applied };
  const label = $('time-label');
  if (label) label.textContent = formatTimeLabel(pendingSeek.time, dur);
  syncClipCardStatus();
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
      // A clip built outside the mocap importer (locomotion, cleanup) may
      // lack targetBones — normalise it here so the refresh below can never
      // throw "Cannot set properties of undefined (setting 'hips')".
      if (!c.targetBones) c.targetBones = {};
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
    card.dataset.clipId = c.id; // BOSS1-REVIEW-SCRUB: card status sync ("Đang chạy")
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
      file: c.sourceFile || '—', duration: c.duration.toFixed(2), tracks: c.sourceChannelCount ?? c.tracks.length,
      joints: c.sourceJointCount ?? '—', fps: c.fps ?? '—',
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
    // Clips built outside the mocap importer (locomotion, cleanup) may
    // lack these fields — default to empty instead of throwing on
    // `.length` of undefined (the crash that surfaced once targetBones
    // was fixed: the render assumed every library clip is an importMocap
    // record).
    // BOSS1-WALK-FIX: the Map line reads the CURRENT character mapping,
    // not the import-time snapshot stored on the clip (c.mappedRoles):
    // after a manual fix the card must show the new count. Retarget uses
    // state.mapping for every clip, so the card shows its coverage.
    // No mapping yet -> fall back to the stored import-time values.
    const mappedRoles = state.mapping
      ? ROLES.filter((r) => state.mapping.map[r.id]).map((r) => r.id)
      : (c.mappedRoles || []);
    const unmappedRoles = state.mapping
      ? ROLES.filter((r) => !state.mapping.map[r.id]).map((r) => r.id)
      : (c.unmappedRoles || []);
    mapLine.textContent = t(lang(), 'mocap.mapped', {
      mapped: mappedRoles.length, roles: mappedRoles.join(', ') || '—',
    }) + (unmappedRoles.length ? ` · ${t(lang(), 'mocap.unmapped', { roles: unmappedRoles.join(', ') })}` : '');
    card.appendChild(mapLine);
    if (c.rootMotion) {
      const rm = document.createElement('span');
      rm.className = 'dur';
      rm.textContent = `Root motion · x ${c.rootMotionDisp.x} m · y ${c.rootMotionDisp.y} m · z ${c.rootMotionDisp.z} m`;
      card.appendChild(rm);
    }
    for (const w of (c.warnings || [])) {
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
  renderTrackTable();
}

// ---------- BOSS1-WALK-FIX: track table of the selected mocap clip ----------
// Shows EVERY source channel of the clip (not just the converted 7-key
// tracks): bone, type, keyframes, amplitude, converted/dropped + reason.
// Only the selected mocap clip (previewed, or the single checked one);
// hidden otherwise. Called from renderMocapLibrary(), which renderClips()
// runs after every selection/preview change — no other hook needed.
// Pure DOM (textContent only — bone names come from files); no layout
// change elsewhere. The table lives in #track-table-wrap (main column,
// tools/animation.html) with its own horizontal scroll, so it cannot
// overflow or cover buttons at 390/768/1280/1919px.
function renderTrackTable() {
  const wrap = $('track-table-wrap');
  if (!wrap) return;
  const clipId = state.previewClipId
    || (state.selectedClipIds.size === 1 ? [...state.selectedClipIds][0] : null);
  const c = clipId ? state.mocapClips.find((x) => x.id === clipId) : null;
  const rows = c && Array.isArray(c.sourceChannels) ? c.sourceChannels : null;
  if (!c || !rows || !rows.length) { wrap.hidden = true; return; }
  const L = lang();
  $('track-table-title').textContent = t(L, 'mocap.trackTable.title', {
    name: c.name, n: c.sourceChannelCount ?? rows.length, converted: c.tracks.length,
  });
  const body = $('track-table-body');
  body.innerHTML = '';
  for (const ch of rows) {
    const tr = document.createElement('tr');
    const bone = document.createElement('td');
    bone.textContent = String(ch.bone).replace(/^mixamorig:?/, '');
    const type = document.createElement('td');
    const typeKey = `mocap.trackTable.${ch.type}`;
    const typeLabel = t(L, typeKey);
    type.textContent = typeLabel === typeKey ? String(ch.type) : typeLabel;
    const keys = document.createElement('td');
    keys.textContent = String(ch.keyframes);
    const amp = document.createElement('td');
    amp.textContent = ch.amplitude == null ? '—'
      : (ch.amplitudeUnit ? `${ch.amplitude}${ch.amplitudeUnit}` : String(ch.amplitude));
    const st = document.createElement('td');
    if (ch.status === 'converted') {
      st.textContent = t(L, 'mocap.trackTable.converted');
    } else {
      const reasonKey = `mocap.trackTable.r.${ch.reason || 'unmapped-bone'}`;
      const reasonLabel = t(L, reasonKey);
      st.textContent = t(L, 'mocap.trackTable.dropped')
        + (reasonLabel === reasonKey ? '' : ` (${reasonLabel})`);
    }
    tr.append(bone, type, keys, amp, st);
    body.appendChild(tr);
  }
  wrap.hidden = false;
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
  const ag = c.videomocapAutogen;
  if (!res && !ag) return null;
  const L = lang();
  const panel = document.createElement('div');
  panel.className = 'mocap-editor';
  panel.style.cssText = 'border:1px solid var(--border,#ccc);border-radius:6px;padding:8px;margin:4px 0 10px;display:flex;flex-direction:column;gap:6px';
  const title = document.createElement('strong');
  title.textContent = `${t(L, 'm6.panelTitle')}: ${c.name}`;
  panel.appendChild(title);
  if (res) {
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
  }
  // Auto Gen receipt (clips made by the one-button pipeline): every step's
  // measured number, so the user can see what the button actually did —
  // including a low similarity score, which is reported, never hidden.
  if (ag) {
    const rLine = document.createElement('span');
    const simText = ag.similarity && ag.similarity.score != null
      ? t(L, 'videomocapAutogen.receiptSim', { score: ag.similarity.score, status: ag.similarity.status })
      : t(L, 'videomocapAutogen.receiptSimUnknown');
    rLine.textContent = t(L, 'videomocapAutogen.receipt', {
      frames: ag.finalClip ? ag.finalClip.frames : (c.frames || '—'),
      conf: ag.meanConfidence != null ? Math.round(ag.meanConfidence * 100) : '—',
      model: ag.extraction && ag.extraction.model ? ag.extraction.model : '…',
      delegate: ag.extraction && ag.extraction.delegate ? ag.extraction.delegate : '…',
      sim: simText,
      p95: ag.deformation && ag.deformation.p95 != null ? ag.deformation.p95 : '—',
      max: ag.deformation && ag.deformation.max != null ? ag.deformation.max : '—',
      cut: (((ag.trim && ag.trim.cutStartSec) || 0) + ((ag.trim && ag.trim.cutEndSec) || 0)).toFixed(1),
      seam: ag.loop && ag.loop.seamAfter != null ? ag.loop.seamAfter : '—',
    });
    panel.appendChild(rLine);
    if (ag.fix && ag.fix.rounds && ag.fix.rounds.length) {
      const fLine = document.createElement('span');
      fLine.className = 'dur';
      fLine.textContent = t(L, 'videomocapAutogen.receiptFix', {
        rounds: ag.fix.rounds.length,
        before: ag.fix.before && ag.fix.before.score != null ? ag.fix.before.score : '—',
        after: ag.fix.after && ag.fix.after.score != null ? ag.fix.after.score : '—',
      });
      panel.appendChild(fLine);
    }
    const expRow = document.createElement('div');
    expRow.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap';
    const glbBtn = document.createElement('button');
    glbBtn.textContent = t(L, 'videomocapAutogen.exportGlb');
    glbBtn.onclick = () => onExportSingleClip(c.id);
    expRow.appendChild(glbBtn);
    const bvhBtn = document.createElement('button');
    bvhBtn.textContent = t(L, 'videomocapAutogen.exportBvh');
    bvhBtn.onclick = () => onExportMocapBVH(c.id);
    expRow.appendChild(bvhBtn);
    panel.appendChild(expRow);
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
  if (res && (res.status === 'FAIL' || res.status === 'REVIEW')) {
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
  // BOSS1-FBX-FIX (lỗi 7): same synchronous-parse progress bar as the
  // character import — one bar for the whole batch, real fraction
  // (files done / files total), label = file being read. See onImportFile.
  const bar = ensureProgressBar('fbx-mocap-import', $('btn-mocap-import'), { cancellable: false });
  bar.start(list.length, t(lang(), 'fbx.mocapProgress', { file: (list[0] && list[0].name) || '' }));
  await new Promise((r) => setTimeout(r, 30)); // let the bar paint
  for (let fi = 0; fi < list.length; fi++) {
    const file = list[fi];
    bar.setProgress(fi, list.length, t(lang(), 'fbx.mocapProgress', { file: file.name }));
    try {
      // BOSS1-BLEND-FIX: a .blend carries no importable mocap animation —
      // show the info panel instead of failing in loadCharacterFile.
      if (isBlendFile(file)) { await onBlendFile(file); continue; }
      let parsed, fuzzy = [];
      if (/\.bvh$/i.test(file.name)) {
        const bvh = parseBVH(await file.text(), file.name);
        parsed = bvh.parsed;
        fuzzy = bvh.fuzzy;
      } else {
        const { object, stats, animations } = await loadCharacterFile(file);
        if (!animations.length) {
          if (batch) { batchFailed.push(file.name); continue; }
          // BOSS1-FBX-FIX (lỗi 7): a character FBX (mesh + skeleton, no
          // motion) is the common case here — measured on 9 of 15 swept
          // files. Say it is a character file and point at a motion file
          // instead of the bare "no animations" line.
          if (/\.fbx$/i.test(file.name)) toast(t(lang(), 'fbx.mocapNoAnim', { file: file.name }));
          else toast(t(lang(), 'mocap.noAnim', { file: file.name }));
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
      } else if (res.clips.length && res.clips.every((c) => (c.tracks || []).length <= 1)) {
        // BOSS1-FBX-FIX (lỗi 7): a 1-keyframe "animation" (measured on the
        // Mixamo 7700 file: 1 clip "mixamo.com", 35 source channels, 1
        // track) is a static bind pose, not motion — "Đã nhập 1 clip"
        // alone misleads the user into thinking the FBX import is broken
        // when the clip plays nothing.
        toast(t(lang(), 'fbx.mocapStatic', { n: res.imported, file: file.name }));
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
  bar.complete();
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
let pendingVideoFiles = []; // video files chosen for video-mocap, not yet extracted (Auto Gen or "Trích thường" consumes them)
let videoAutogenController = null; // AbortController for a running Video -> Animation Auto Gen
let videoAutogenRunning = false;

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

// Choosing a video now STAGES it instead of extracting right away: the
// user picks the file, then chooses either "Auto Gen — Video → Animation"
// (the whole pipeline in one press) or "Trích thường" (the old extract-
// only flow). The staged files live in pendingVideoFiles until one of
// those two buttons consumes them.
async function onMocapVideoImport(files) {
  const queue = [...files];
  if (!queue.length) return;
  pendingVideoFiles = queue;
  $('mocap-camera-box').hidden = false;
  resetVideomocapAutogenBar(); // a new video hides the previous run's bar
  syncVideomocapAutogenButton();
  // Best-effort duration probe for the status line (the Auto Gen button
  // picks fps/model from the real duration — see chooseAutoSettings).
  const status = $('mocap-camera-status');
  try {
    const info = await probeVideoFile(queue[0]);
    status.textContent = t(lang(), 'videomocapAutogen.staged', {
      name: queue[0].name, n: queue.length,
      dur: info.durationSec != null && Number.isFinite(info.durationSec) ? info.durationSec.toFixed(1) : '—',
    });
  } catch (e) {
    status.textContent = t(lang(), 'videomocapAutogen.stagedNoDur', { name: queue[0].name, n: queue.length });
  }
}

// Read a video file's duration/size without extracting it (metadata only).
function probeVideoFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.onloadedmetadata = () => {
      const info = { durationSec: v.duration, width: v.videoWidth, height: v.videoHeight };
      URL.revokeObjectURL(url);
      resolve(info);
    };
    v.onerror = () => { URL.revokeObjectURL(url); reject(new Error('cannot load video metadata')); };
    v.src = url;
  });
}

// The old extract-only flow, for the "Trích thường" button: extracts the
// staged videos with the CURRENT UI settings (fps/model/smooth/trim),
// exactly like choosing a video did before the Auto Gen button existed.
async function extractPendingVideos() {
  const queue = pendingVideoFiles.splice(0);
  if (!queue.length || videoExtractRunning) return;
  syncVideomocapAutogenButton();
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
  if (videoAutogenController) videoAutogenController.abort();
}

// ---------- Auto Gen — Video → Animation (one button, whole pipeline) ----------
// The video-mocap pipeline already had every step (extraction, cleanup,
// rig, similarity, Auto Gen rig, deformation) — but the user had to run
// each by hand. This section is only the UI glue for the one button that
// runs them in order (js/videomocap-autogen.js orchestrates, this file
// injects the browser-only capabilities as deps).
function syncVideomocapAutogenButton() {
  const btn = $('btn-videomocap-autogen');
  const extBtn = $('btn-videomocap-extract-now');
  if (btn) {
    const show = pendingVideoFiles.length > 0
      || state.mocapClips.some((c) => c.landmarkFrames && c.landmarkFrames.length >= 2);
    btn.hidden = !show;
    btn.disabled = videoAutogenRunning;
  }
  if (extBtn) extBtn.hidden = pendingVideoFiles.length === 0;
}

// The pipeline trims the clip (times re-based to 0) but landmarkFrames
// stay on the ORIGINAL video time base. scoreVideoSimilarity poses the
// clip at landmark times, so the frames must be sliced to the trimmed
// range and shifted by the same offset — otherwise the check compares the
// wrong poses and reports a fake low score.
function simClipFor(pc) {
  if (!pc || !pc.landmarkFrames || !pc.landmarkFrames.length || !pc.autogenTrim) return pc;
  const { startSec, endSec } = pc.autogenTrim;
  return {
    ...pc,
    landmarkFrames: pc.landmarkFrames
      .filter((f) => f.time >= startSec && f.time <= endSec)
      .map((f) => ({ ...f, time: f.time - startSec })),
  };
}

// Step 4 dep: use the current rig, or create one (Standard 64; neck-fix
// first when the neck check fails — never stop and wait for the user).
async function ensureRigForAutogen() {
  const joints = currentRigJoints();
  if (joints && joints.length) {
    return { created: false, neckFixed: false, profile: state.rigProfile || 'existing', joints: joints.length };
  }
  let neckFixed = false;
  let neckFallback = null;
  // Full positions, not the ~4000-vert sample: the sample falsely refuses
  // sparse crowns (measured on nhanvat3_1: 13/1024 hidden-test failures
  // sampled vs 4/1024 full).
  const neckPos = state.character.positionsFull || state.character.positions;
  const neck = state.neckCheck || checkNeckHeadGeometry(neckPos, state.character.height);
  if (!neck.usable) {
    const res = computeNeckAutofix(neckPos, state.character.height, {
      check: state.neckCheck || undefined,
      hasRig: (state.character.skinnedMeshes || 0) > 0,
    });
    if (!res.ok) {
      if (canRigWithoutNeckFix(res)) {
        // Fallback, not a fake fix: the character IS an upright biped,
        // only the added neck geometry cannot be hidden — rig on with
        // height-ratio Neck joints (onGenerateRig + the pipeline record
        // the fallback as a warning) and let Test Rig measure the real
        // deformation afterwards. Only a hard refusal (e.g. horizontal
        // quadruped) still throws.
        neckFallback = { status: res.status, reason: res.reason };
      } else {
        throw new Error(res.reason || 'neck fix refused');
      }
    } else {
      applyNeckAutofixToViewer(res);
      neckFixed = true;
    }
  }
  const sel = $('rig-profile-select');
  if (sel) sel.value = 'standard64';
  onGenerateRig();
  const joints2 = currentRigJoints();
  if (!joints2 || !joints2.length) throw new Error('rig generation failed');
  return { created: true, neckFixed, neckFallback, profile: 'standard64', joints: joints2.length };
}

// Step 7 dep: p95/max stretch of the clip on the CURRENT rig/skin.
function measureDeformationForAutogen(pc) {
  if (!state.mapping) return null;
  const input = collectTestRigInput();
  const weightFor = input.skinJoints
    ? weightForFromSkin(input.skinJoints, input.skinWeights, input.jointNames)
    : weightForFromSegments(input.positions, input.segments || []);
  const m = measureClipPeak(input.positions, weightFor, input.jointPositions, input.mapping, pc);
  if (!m) return null;
  return { p95: +m.p95.toFixed(3), max: +m.max.toFixed(3), passed: !!m.passed };
}

// Step 7 fix dep: the mocap-aware Auto Gen loop (fixRigWithMocap —
// autoGenRig ≤ 3 rounds, kept by similarity) applied like onAutoGen does.
function autoGenFixForAutogen(pc) {
  const joints = currentRigJoints();
  if (!joints || !joints.length) return { rounds: [], before: null, after: null, applied: false };
  const input = collectTestRigInput();
  const simClip = simClipFor(pc);
  const testRigBefore = state.testRig ? state.testRig.score : null;
  const fix = fixRigWithMocap({
    positions: input.positions, indices: input.indices, joints,
    skinJoints: input.skinJoints, skinWeights: input.skinWeights,
    jointNames: input.jointNames, segments: input.segments,
    height: input.height, feetMinY: input.feetMinY,
    neckVertsNear: input.neckVertsNear, headVertsNear: input.headVertsNear,
    mapping: input.mapping,
  }, simClip, { scoreSimilarity: (j2) => scoreVideoSimilarity(simClip, j2, state.mapping.map) });
  state.autogenOriginal = state.autogenOriginal || {
    joints: joints.map((j) => ({ ...j, position: [...j.position] })),
    skinJoints: input.skinJoints ? [...input.skinJoints] : null,
    skinWeights: input.skinWeights ? [...input.skinWeights] : null,
  };
  applyRigToViewer(fix.final.joints, fix.final.skinJoints, fix.final.skinWeights);
  onTestRig(); // re-measure the fixed rig through the normal path
  const last = fix.iterations[fix.iterations.length - 1];
  return {
    rounds: fix.iterations.map((it) => ({
      round: it.round,
      score: it.testRig ? it.testRig.score : null,
      poses: it.testRig ? it.testRig.poses : null,
      kept: true,
    })),
    before: testRigBefore != null ? { score: testRigBefore } : null,
    after: last && last.testRig ? { score: last.testRig.score, poses: last.testRig.poses } : null,
    applied: true,
  };
}

// Step 8 dep: the M6 similarity check on the FINAL clip (trim-aware).
function checkSimilarityForAutogen(pc) {
  const joints = currentRigJoints();
  if (!joints || !joints.length || !state.mapping) return null;
  return scoreVideoSimilarity(simClipFor(pc), joints, state.mapping.map);
}

// BVH export for one mocap clip (Rokoko-style; same shape as onExportBVH
// but the clip comes from the mocap library, not a pack).
function onExportMocapBVH(clipId) {
  const c = state.mocapClips.find((x) => x.id === clipId);
  if (!c) return;
  const joints0 = state.generatedRig ? state.generatedRig.joints : currentRigJoints();
  if (!joints0 || !joints0.length) { toast(t(lang(), 'autoGenNeedRig')); return; }
  const presetId = ($('export-preset')?.value) || 'mixamo';
  let roleMap = state.mapping ? state.mapping.map : {};
  let joints = joints0;
  if (presetId !== 'mixamo') {
    joints = renameJointsToPreset(joints, roleMap, presetId);
    roleMap = presetBoneNames(presetId);
  }
  const sampled = procClipToBVHFrames(c, roleMap, joints);
  const bvh = buildBVH(joints, sampled.frames, { frameTime: sampled.dt });
  downloadBlob(new Blob([bvh.text], { type: 'text/plain' }), `${c.id}-${presetId}.bvh`);
  toast(t(lang(), 'bvhExported', { frames: bvh.frames, joints: joints.length }));
}

// ---------- Auto Gen progress bar (one shared 0-100% bar) ----------
// The bar lives in the video-mocap panel (full width, so it reads at
// 390px and at 1919px alike) and shows, for every onStep event the
// orchestrator emits: the step label (Bước n/9: …), the TOTAL % (bar
// width), the % OF THE RUNNING STEP (measured frac during extraction,
// 0%/100% at a sync step's start/end), and the time — elapsed always,
// remaining ONLY when the extractor measured an ETA (extraction is the
// only long step; later steps show elapsed time only, never a fabricated
// ETA). The bar is reset at the start of a run and left at its final
// position when the run ends (100% done, or wherever a cancel stopped it).
function updateVideomocapAutogenBar(s) {
  const wrap = $('videomocap-autogen-progress');
  const bar = $('videomocap-autogen-bar');
  if (!wrap || !bar) return;
  wrap.hidden = false;
  const pct = Math.round((s.progress || 0) * 100);
  bar.style.width = pct + '%';
  bar.parentElement.setAttribute('aria-valuenow', String(pct));
  const stepEl = $('videomocap-autogen-step');
  if (stepEl) stepEl.textContent = t(lang(), 'videomocapAutogen.stepLabel', { n: s.stepIndex, total: s.stepCount, name: t(lang(), `videomocapAutogen.stepName.${s.id}`) });
  const pctEl = $('videomocap-autogen-pct');
  if (pctEl) pctEl.textContent = pct + '%';
  const stepPctEl = $('videomocap-autogen-steppct');
  if (stepPctEl) {
    stepPctEl.textContent = s.stepFrac != null
      ? t(lang(), 'videomocapAutogen.stepPct', { pct: Math.round(s.stepFrac * 100) })
      : t(lang(), 'videomocapAutogen.stepPctUnknown');
  }
  const timeEl = $('videomocap-autogen-time');
  if (timeEl) {
    let txt = t(lang(), 'videomocapAutogen.elapsed', { time: formatElapsed((s.elapsedMs || 0) / 1000) });
    if (s.totalEtaSec != null) txt += ' · ' + t(lang(), 'videomocapAutogen.remainingExtract', { time: formatElapsed(s.totalEtaSec) });
    timeEl.textContent = txt;
  }
}

function resetVideomocapAutogenBar() {
  const wrap = $('videomocap-autogen-progress');
  const bar = $('videomocap-autogen-bar');
  if (wrap) wrap.hidden = true;
  if (bar) { bar.style.width = '0%'; bar.parentElement.setAttribute('aria-valuenow', '0'); }
  const stepEl = $('videomocap-autogen-step');
  if (stepEl) stepEl.textContent = '';
  const pctEl = $('videomocap-autogen-pct');
  if (pctEl) pctEl.textContent = '0%';
  const stepPctEl = $('videomocap-autogen-steppct');
  if (stepPctEl) stepPctEl.textContent = '';
  const timeEl = $('videomocap-autogen-time');
  if (timeEl) timeEl.textContent = '';
}

// One line of progress per pipeline step, with the measured numbers.
function videomocapAutogenStepText(s) {
  const L = lang();
  const d = s.detail || {};
  switch (s.id) {
    case 'check': return t(L, 'videomocapAutogen.step.check');
    case 'extract':
      if (d.reused) return t(L, 'videomocapAutogen.step.extractReused', { frames: d.frames });
      return t(L, 'videomocapAutogen.step.extract', { frames: d.frames != null ? d.frames : '…' });
    case 'clean': return t(L, 'videomocapAutogen.step.clean', { frames: d.frames, outlier: d.outlierDropped, conf: Math.round((d.meanConfidence || 0) * 100) });
    case 'rig': {
      const label = d.created
        ? t(L, 'videomocapAutogen.rigCreated', { profile: d.profile, joints: d.joints, neck: d.neckFixed ? t(L, 'videomocapAutogen.neckFixed') : '' })
        : t(L, 'videomocapAutogen.rigReused', { joints: d.joints });
      return t(L, 'videomocapAutogen.step.rig', { label });
    }
    case 'cleanup': return t(L, 'videomocapAutogen.step.cleanup', { filters: (d.filters || []).join(', '), changed: d.changed });
    case 'trim-loop': return t(L, 'videomocapAutogen.step.trimLoop', { cutStart: d.cutStartSec, cutEnd: d.cutEndSec, seamBefore: d.seamBefore, seamAfter: d.seamAfter });
    case 'deform': {
      const verdict = d.p95 == null ? t(L, 'videomocapAutogen.deformUnknown')
        : d.passed ? t(L, 'videomocapAutogen.deformPass')
        : t(L, 'videomocapAutogen.deformFail');
      return t(L, 'videomocapAutogen.step.deform', { p95: d.p95 != null ? d.p95 : '—', max: d.max != null ? d.max : '—', verdict });
    }
    case 'similarity':
      if (d.score == null) return t(L, 'videomocapAutogen.step.similarityUnknown', { reason: d.reason || '' });
      return t(L, 'videomocapAutogen.step.similarity', { score: d.score, status: d.status });
    case 'save': return t(L, 'videomocapAutogen.step.save');
    default: return '';
  }
}

async function onVideomocapAutogen() {
  if (videoAutogenRunning) return;
  if (!state.character || !characterObj) { toast(t(lang(), 'importFirst')); return; }
  // Source: a staged video first; otherwise the newest clip that already
  // has landmarks (re-run the pipeline on it without re-extracting).
  let source = null;
  let sourceClip = null;
  if (pendingVideoFiles.length) {
    source = { videoFile: pendingVideoFiles[0] };
  } else {
    sourceClip = [...state.mocapClips].reverse().find((c) => c.landmarkFrames && c.landmarkFrames.length >= 2);
    if (sourceClip) {
      source = {
        landmarkFrames: sourceClip.landmarkFrames,
        extraction: sourceClip.extraction || null,
        name: sourceClip.name,
        videoFile: sourceClip.videoFile || null,
        videoURL: sourceClip.videoURL || null,
      };
    }
  }
  if (!source) { toast(t(lang(), 'videomocapAutogen.noVideo')); return; }
  videoAutogenRunning = true;
  const controller = new AbortController();
  videoAutogenController = controller;
  const btn = $('btn-videomocap-autogen');
  const statusEl = $('videomocap-autogen-status');
  const cancelBtn = $('btn-mocap-video-cancel');
  $('mocap-camera-box').hidden = false;
  resetVideomocapAutogenBar();
  if (btn) btn.disabled = true;
  if (cancelBtn) cancelBtn.hidden = false;
  syncVideomocapAutogenButton();
  let lastSimilarityFull = null;
  // BOSS1-AUTOGEN89 (lỗi 8): bước đang chạy khi lỗi ném — để câu lỗi ghi
  // rõ bước (vd. "ở bước Kiểm tra biến dạng") thay vì chỉ "Auto Gen lỗi".
  let lastAutogenStep = null;
  try {
    const { clip, receipt } = await runVideoMocapAutoGen({
      source,
      probeVideo: probeVideoFile,
      extractVideo: (file, settings, onProgress, signal) => extractFromVideoFile(file, onProgress, { ...settings, signal }),
      buildClip: (frames, { extraction }) => landmarksToClip(frames, {
        id: mocapClipId('mocap-video'), name: 'temp', fps: extraction ? extraction.fps : 10, source: 'video',
        smooth: true, smoothMode: 'one-euro', outlierThreshold: 0.25, extraction: extraction || undefined,
      }),
      ensureRig: ensureRigForAutogen,
      measureDeformation: measureDeformationForAutogen,
      autoGenFix: autoGenFixForAutogen,
      checkSimilarity: (pc) => { const r = checkSimilarityForAutogen(pc); lastSimilarityFull = r; return r; },
      signal: controller.signal,
    }, (s) => {
      lastAutogenStep = s;
      updateVideomocapAutogenBar(s);
      if (s.id === 'extract' && s.detail && s.detail.frac != null) {
        // Live extraction detail (%, ETA, model/delegate) on the camera
        // status line, same format as the old extract flow.
        videoStatusDetail({ ...s.detail, file: source.videoFile ? source.videoFile.name : (source.name || 'video') });
        if (statusEl) statusEl.textContent = `${t(lang(), 'videomocapAutogen.step.extract', { frames: '…' })} ${Math.round(s.detail.frac * 100)}%`;
        return;
      }
      if (statusEl) statusEl.textContent = videomocapAutogenStepText(s);
    });
    // Save: a NEW clip named after the video (a reused source clip stays
    // untouched). Consume the staged file that was used.
    const baseName = (receipt.videoName || 'video-mocap').replace(/\.[^.]+$/, '');
    clip.name = `Video ${baseName} — Auto Gen`;
    clip.videoFile = source.videoFile || null;
    if (source.videoFile) clip.videoURL = URL.createObjectURL(source.videoFile);
    else if (source.videoURL) clip.videoURL = source.videoURL;
    clip.videoSettings = { fps: receipt.autoSettings ? receipt.autoSettings.fps : null, model: receipt.extraction ? receipt.extraction.model : null, smoothMode: 'one-euro', skipStatic: true };
    clip.videomocapAutogen = receipt;
    state.mocapClips.push(clip);
    if (lastSimilarityFull) state.similarityResults[clip.id] = lastSimilarityFull;
    if (pendingVideoFiles.length) pendingVideoFiles.shift();
    if (statusEl) statusEl.textContent = '';
    const sim = receipt.similarity;
    toast(t(lang(), sim && sim.score != null ? 'videomocapAutogen.done' : 'videomocapAutogen.doneNoSim', {
      name: clip.name, frames: clip.frames,
      score: sim ? sim.score : '—',
      p95: receipt.deformation && receipt.deformation.p95 != null ? receipt.deformation.p95 : '—',
    }));
    renderAll();
  } catch (err) {
    if (err && err.code === 'CANCELLED') {
      // Cancel AFTER extraction: keep what was already extracted as a
      // draft clip (same rule as the old extract flow) — the user can
      // re-run Auto Gen on it later without re-extracting the video.
      // Cancel DURING extraction keeps the extractor's partial frames the
      // same way; a cancel before any frame was extracted saves nothing.
      if (err.partialFrames && err.partialFrames.length >= 2) {
        const baseName = ((source.videoFile && source.videoFile.name) || source.name || 'video-mocap').replace(/\.[^.]+$/, '');
        const draft = landmarksToClip(err.partialFrames, {
          id: mocapClipId('mocap-video'), name: `Video ${baseName} — Auto Gen (${t(lang(), 'videomocap.draft')})`,
          fps: err.extraction ? err.extraction.fps : 10, source: 'video',
          smooth: true, smoothMode: 'one-euro', outlierThreshold: 0.25,
          extraction: err.extraction ? { ...err.extraction, cancelled: true } : undefined,
        });
        draft.videoFile = source.videoFile || null;
        if (source.videoFile) draft.videoURL = URL.createObjectURL(source.videoFile);
        else if (source.videoURL) draft.videoURL = source.videoURL;
        state.mocapClips.push(draft);
        renderAll();
        // The status line must say the draft WAS saved — "không lưu clip"
        // would be wrong here (found by the browser cancel test).
        const draftMsg = t(lang(), 'videomocap.draftSaved', { name: draft.name });
        toast(draftMsg);
        if (statusEl) statusEl.textContent = draftMsg;
      } else {
        toast(t(lang(), 'videomocapAutogen.cancelled'));
        if (statusEl) statusEl.textContent = t(lang(), 'videomocapAutogen.cancelled');
      }
    } else if (err && err.code === 'NO_POSE') {
      if (statusEl) statusEl.textContent = t(lang(), 'mocap.noPoseFrames');
      toast(t(lang(), 'mocap.noPoseFrames'));
    } else {
      const msg = err && err.code ? videoErrorText(err) : (err ? err.message : '');
      // BOSS1-AUTOGEN89 (lỗi 8): lỗi hiện ĐẦY ĐỦ message + bước đang chạy
      // ("Auto Gen lỗi ở bước Kiểm tra biến dạng: Cannot read properties
      // of null (reading 'map')"). Dòng status là <p> thường (không cắt
      // ellipsis như .apb-label) và toast cũng wrap — message không còn
      // bị cắt ở "Cannot read properties...".
      const failText = lastAutogenStep
        ? t(lang(), 'videomocapAutogen.failedStep', { step: t(lang(), `videomocapAutogen.stepName.${lastAutogenStep.id}`), reason: msg })
        : t(lang(), 'videomocapAutogen.failed', { reason: msg });
      if (statusEl) statusEl.textContent = failText;
      toast(failText);
    }
  } finally {
    videoAutogenRunning = false;
    videoAutogenController = null;
    if (btn) btn.disabled = false;
    if (cancelBtn) cancelBtn.hidden = true;
    syncVideomocapAutogenButton();
  }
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
  const stepIcon = (s) => s.status === 'ok' ? '✓' : s.status === 'fail' ? '✗' : s.status === 'skip' ? '–' : s.status === 'warn' ? '⚠' : '●';
  const rows = report.steps.map((s) => `<li>${stepIcon(s)} <b>${escHtml(s.label)}</b>${s.detail ? ` — ${escHtml(s.detail)}` : ''}</li>`).join('');
  return `<h4>Auto Rig — ${report.ok ? '✓ ' + t(lang(), 'autoRigDoneShort') : '✗ ' + t(lang(), 'autoRigFailedShort')}</h4><ul>${rows}</ul>`;
}
// Standalone Bind report (same per-step shape as the Auto Rig report).
function bindReportHtml(report) {
  const stepIcon = (s) => s.status === 'ok' ? '✓' : s.status === 'fail' ? '✗' : s.status === 'skip' ? '–' : s.status === 'warn' ? '⚠' : '●';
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
      ${state.neckCheck
        ? `<p>Kiểm tra cổ: <b>${state.neckCheck.usable ? 'PASS' : 'FAIL'}</b> — đỉnh quanh cổ ${state.neckCheck.neck ? Math.max(...state.neckCheck.neck.counts) : '—'} (các điểm ${state.neckCheck.neck ? state.neckCheck.neck.counts.join('/') : '—'}), quanh đầu ${state.neckCheck.head ? Math.max(...state.neckCheck.head.counts) : '—'} (các điểm ${state.neckCheck.head ? state.neckCheck.head.counts.join('/') : '—'})${state.neckCheck.usable ? '' : ` — ${escHtml(state.neckCheck.error || '')}`}</p>`
        : `<p class="muted">Kiểm tra cổ: chưa kiểm tra.</p>`}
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
    // BOSS1-WALK-FIX: a pose-check failure caused only by a bone missing
    // at Test Rig time follows the CURRENT mapping, not the snapshot
    // from when the test ran — a role fixed manually afterwards is no
    // longer missing. Render-time only (state.poseChecks untouched);
    // the measured score/issues line above stays as measured.
    const poseMissingRole = (r) => {
      const m = /^missing bone for role (\w+)$/.exec(r.reason || '');
      return m ? m[1] : null;
    };
    const poseStillFailing = state.poseChecks
      ? state.poseChecks.results.filter((r) => !r.passed
        && !(state.mapping && state.mapping.map[poseMissingRole(r)]))
      : [];
    const posePassedNow = state.poseChecks ? state.poseChecks.total - poseStillFailing.length : 0;
    v.innerHTML = `<h3>${t(lang(), 'validationHeading', { score: tr.score, result: tr.passed ? 'PASS' : 'FAIL' })}</h3>
      <p>${t(lang(), 'validationIssuesLine', { n: tr.issueCount, c: tr.severity.Critical, h: tr.severity.High, m: tr.severity.Medium, l: tr.severity.Low })}</p>
      <ul>${tr.tests.map((x) => `<li>${x.passed ? '✓' : '✗'} ${x.label}: ${x.points}/${x.max}${x.passed ? '' : ` — ${x.fix}`}</li>`).join('')}</ul>
      ${state.poseChecks ? `<p>${t(lang(), 'poseCheck', { p: posePassedNow, t: state.poseChecks.total })}</p>
      <ul>${poseStillFailing.map((r) => `<li>✗ ${r.label}: p95=${r.p95 == null ? '—' : r.p95.toFixed(2)} max=${r.max == null ? '—' : r.max.toFixed(2)}${r.reason ? ` — ${r.reason}` : ''}</li>`).join('') || `<li>${t(lang(), 'poseAllPass')}</li>`}</ul>` : ''}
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
      // BOSS1-WALK-FIX: refresh the clip library too — its Map line reads
      // the current mapping, so it must re-render after a manual fix.
      renderInspector(); renderSteps(); renderMocapLibrary();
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
  const status = $('batch-retarget-status');
  // Reset dòng trạng thái TRƯỚC khi chạy: kết quả "Ready x / REVIEW y"
  // của lần chạy trước không được ở lại trong lúc chạy mới.
  if (status) status.textContent = '';
  const clips = state.mocapClips.filter((c) => c.mappable);
  if (!clips.length) {
    toast(t(lang(), 'batchRetargetNone'));
    if (status) status.textContent = t(lang(), 'batchRetargetNone');
    return;
  }
  if (state.testRig && !state.testRig.passed && !state.rigAccepted) {
    toast(t(lang(), 'testRigAcceptFirst', { score: state.testRig.score }));
    return;
  }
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

// ---------- .blend import (BOSS1-BLEND-FIX, lỗi 5) ----------
// A .blend file is NEVER sent to loadCharacterFile (which rejects any
// non-GLB/FBX file): every import entry point routes
// .blend here first. The panel shows only what analyzeBlend really
// measured, states the browser limit plainly, and links the two Blender
// export scripts already in the repo (scripts/export_blend_to_glb.py and
// scripts/export_blend_to_fbx.py). No character, rig or clip state changes:
// importing a .blend never loads or replaces anything.
const isBlendFile = (file) => /\.blend$/i.test(file.name || '');

function blendEl(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined && text !== null) el.textContent = text;
  if (className) el.className = className;
  return el;
}

function renderBlendPanel(file, report) {
  const L = lang();
  const panel = $('blend-info-panel');
  if (!panel) return;
  panel.replaceChildren();
  panel.hidden = false;
  window.__demo3dBlendReport = report; // debug/test hook (browser tests read it)
  panel.appendChild(blendEl('h2', t(L, 'blend.panelTitle')));
  if (!report.ok) {
    // ZSTD_COMPRESSED gets its own full explanation; other failures use
    // the generic invalid-file line with the parser's message.
    panel.appendChild(blendEl('p', report.code === 'ZSTD_COMPRESSED'
      ? t(L, 'blend.zstd')
      : t(L, 'blend.invalid', { msg: report.error || report.code }), 'blend-limit'));
    const close = blendEl('button', t(L, 'close'));
    close.onclick = () => { panel.hidden = true; };
    panel.appendChild(close);
    panel.scrollIntoView({ block: 'nearest' });
    return;
  }
  const h = report.header;
  const dl = document.createElement('dl');
  const row = (labelKey, value) => {
    dl.appendChild(blendEl('dt', t(L, labelKey)));
    dl.appendChild(blendEl('dd', value));
  };
  const mb = (report.fileSize / 1048576).toFixed(2);
  row('blend.file', `${file.name} (${report.fileSize.toLocaleString()} B · ${mb} MB)`);
  row('blend.blenderVersion', h.versionLabel);
  row('blend.format', h.formatVersion === 1 ? t(L, 'blend.formatV1') : t(L, 'blend.formatV0'));
  row('blend.compressed', report.compressed ? t(L, 'blend.compressedGzip') : t(L, 'blend.compressedNone'));
  const counts = report.counts || {};
  const interesting = ['OB', 'ME', 'AR', 'AC', 'DATA', 'DNA1', 'ENDB'];
  const otherTotal = Object.entries(counts)
    .filter(([k]) => !interesting.includes(k))
    .reduce((n, [, v]) => n + v, 0);
  row('blend.blocks', `${report.totalBlocks.toLocaleString()}`
    + ` (OB ${counts.OB || 0} · ME ${counts.ME || 0} · AR ${counts.AR || 0} · AC ${counts.AC || 0}`
    + ` · DATA ${(counts.DATA || 0).toLocaleString()} · DNA1 ${counts.DNA1 || 0} · ENDB ${counts.ENDB || 0}`
    + (otherTotal ? ` · +${otherTotal.toLocaleString()} ${t(L, 'blend.otherBlocks')}` : '') + ')');
  const names = report.names || {};
  const nameList = (arr) => (arr && arr.length ? arr.join(', ') : t(L, 'blend.noNames'));
  row('blend.objects', nameList(names.objectNames));
  row('blend.meshes', nameList(names.meshNames));
  row('blend.armatures', nameList(names.armatureNames));
  row('blend.actions', nameList(names.actionNames));
  row('blend.sdnaStructs', names.sdnaFound
    ? String(names.structCount)
    : t(L, 'blend.noNames'));
  panel.appendChild(dl);
  panel.appendChild(blendEl('p', `${t(L, 'blend.readable')}: ${report.readable.join(', ')}`));
  panel.appendChild(blendEl('p', `${t(L, 'blend.unreadable')}: ${[...BLEND_LIMITS].join(', ')}`));
  panel.appendChild(blendEl('p', t(L, 'blend.limitNotice'), 'blend-limit'));
  panel.appendChild(blendEl('p', t(L, 'blend.bonesUnknown')));
  if (report.warnings && report.warnings.length) {
    panel.appendChild(blendEl('p', `${t(L, 'blend.warnings')}:`));
    const ul = document.createElement('ul');
    for (const w of report.warnings) ul.appendChild(blendEl('li', w));
    panel.appendChild(ul);
  }
  panel.appendChild(blendEl('p', t(L, 'blend.stepsTitle')));
  const ol = document.createElement('ol');
  for (const key of ['blend.step1', 'blend.step2', 'blend.step3', 'blend.step4']) {
    ol.appendChild(blendEl('li', t(L, key)));
  }
  panel.appendChild(ol);
  const actions = document.createElement('div');
  actions.className = 'blend-actions';
  const glbLink = document.createElement('a');
  glbLink.href = '../scripts/export_blend_to_glb.py';
  glbLink.setAttribute('download', 'export_blend_to_glb.py');
  glbLink.textContent = t(L, 'blend.downloadGlb');
  actions.appendChild(glbLink);
  const fbxLink = document.createElement('a');
  fbxLink.href = '../scripts/export_blend_to_fbx.py';
  fbxLink.setAttribute('download', 'export_blend_to_fbx.py');
  fbxLink.textContent = t(L, 'blend.downloadFbx');
  actions.appendChild(fbxLink);
  const close = blendEl('button', t(L, 'close'));
  close.onclick = () => { panel.hidden = true; };
  actions.appendChild(close);
  panel.appendChild(actions);
  panel.scrollIntoView({ block: 'nearest' });
}

async function onBlendFile(file) {
  try {
    const buf = new Uint8Array(await file.arrayBuffer());
    const report = await analyzeBlend(buf);
    renderBlendPanel(file, report);
    if (report.ok) {
      toast(t(lang(), 'blend.toastOk', { name: file.name, version: report.header.versionLabel }));
    } else if (report.code === 'ZSTD_COMPRESSED') {
      toast(t(lang(), 'blend.zstd'));
    } else {
      toast(t(lang(), 'blend.invalid', { msg: report.error || report.code }));
    }
  } catch (e) {
    toast(t(lang(), 'importFailed', { msg: e.message }));
  }
}

async function onImportFile(file) {
  // BOSS1-FBX-FIX (lỗi 7): FBXLoader.parse is SYNCHRONOUS and takes 6–15 s
  // for a 4–7 MB FBX (measured headless 2026-12-01; main thread frozen up
  // to ~48 s incl. first render, with zero feedback before this fix — the
  // page looked dead, which is what "fbx không hoạt động" meant on the
  // phone). Show the shared progress bar FIRST and yield so it paints
  // before the freeze: it shows the step + elapsed time (no fabricated %)
  // and finishes with the real duration. No Cancel button: a synchronous
  // parse cannot be interrupted (that would need a Worker).
  const bar = ensureProgressBar('fbx-import', $('btn-import'), { cancellable: false });
  bar.start(1, t(lang(), 'fbx.importProgress', { file: file.name }));
  await new Promise((r) => setTimeout(r, 30)); // let the bar paint
  try {
    // BOSS1-BLEND-FIX: .blend never reaches loadCharacterFile (it would
    // only reject it) — it gets the info panel.
    if (isBlendFile(file)) { await onBlendFile(file); return; }
    const { object, stats } = await loadCharacterFile(file);
    if (state.character) toast(t(lang(), 'importResets'));
    resetForNewCharacter(state);
    rigbiendangResetForNewCharacter();
    characterObj = object;
    state.character = stats;
    viewer.setObject(object);
    // BOSS1-FBX-FIX (lỗi 7): a mesh-only FBX (0 bones — measured on the
    // Mixamo 7300 files nhanvat2/nhanvat3/thandieu/coco + the
    // AutoRigPro-Mixamo variant: the FILE contains no skeleton at all,
    // the loader did not lose it) used to fall through to the neck check,
    // which blamed "Neck has no surrounding geometry". Say plainly the
    // file has no bones and point at Auto Rig / a rigged file instead.
    // The mesh itself stays visible in the viewport (setObject ran above).
    if (stats.jointCount === 0 && stats.meshes > 0) {
      state.rigUsable = false;
      state.rigStatus = 'NOT_LOADED';
      toast(t(lang(), 'fbx.meshOnly', { file: file.name }));
      renderAll();
      bar.complete();
      return;
    }
    // Phase 2 — inspect rig
    // Neck check on FULL positions (the ~4000-vert sample falsely refuses
  // sparse crowns: nhanvat3_1 measured 13/1024 hidden-test failures
  // sampled vs 4/1024 full).
  const neck = checkNeckHeadGeometry(stats.positionsFull || stats.positions, stats.height);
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
    syncRigExtraButtons(); // === RIG EXTRA === enable/disable the quadruped button for the new character
    bar.complete();
  } catch (e) {
    bar.fail(e.message);
    toast(t(lang(), 'importFailed', { msg: e.message }));
  }
}

// ---------- Target character (separate slot — never the main character) ----------
// "Nhập nhân vật mục tiêu" used to click the SAME #file-input as Import, so
// it silently REPLACED the main character — there was no target character
// in code at all. It now loads into state.targetCharacter only: the main
// character, its rig, its mapping and the viewport are untouched. Only the
// file's stats + mapping are kept (the mesh itself is not shown); the
// retarget validation (coverage + required roles) runs against the target's
// mapping while one is set — see retargetMapping(). Playback / export
// still use the main character: swapping the whole retarget target to a
// different skeleton is a bigger architecture change, stated honestly in
// the status line instead of faked.
async function onImportTargetFile(file) {
  // BOSS1-FBX-FIX (lỗi 7): same synchronous-parse progress bar as the main
  // import (see onImportFile): the bar paints before the freeze.
  const bar = ensureProgressBar('fbx-import-target', $('btn-import-target'), { cancellable: false });
  bar.start(1, t(lang(), 'fbx.importProgress', { file: file.name }));
  await new Promise((r) => setTimeout(r, 30)); // let the bar paint
  try {
    // BOSS1-BLEND-FIX: same .blend routing as the main import.
    if (isBlendFile(file)) { await onBlendFile(file); bar.complete(); return; }
    const { stats } = await loadCharacterFile(file);
    const mapping = autoMap(stats.bones);
    state.targetCharacter = {
      name: stats.name, size: stats.size, height: stats.height,
      jointCount: stats.jointCount, skinnedMeshes: stats.skinnedMeshes,
      bones: stats.bones, mapping,
    };
    const el = $('target-status');
    if (el) {
      el.hidden = false;
      el.className = 'status ok';
      el.textContent = t(lang(), 'targetStatusLine', { name: stats.name, joints: stats.jointCount, pct: Math.round(mapping.coverage * 100) });
    }
    // BOSS1-FBX-FIX (lỗi 7): a mesh-only FBX has 0 joints — say so plainly
    // instead of the misleading "0 joints, 0%" success toast.
    if (stats.jointCount === 0 && stats.meshes > 0) toast(t(lang(), 'fbx.meshOnly', { file: file.name }));
    else toast(t(lang(), 'targetImportedToast', { name: stats.name, joints: stats.jointCount, pct: Math.round(mapping.coverage * 100) }));
    renderAll();
    bar.complete();
  } catch (e) {
    bar.fail(e.message);
    toast(t(lang(), 'importFailed', { msg: e.message }));
  }
}

// The mapping retarget validates against: the target character's mapping
// when one is set, else the main character's mapping.
function retargetMapping() {
  if (state.targetCharacter && state.targetCharacter.mapping) return state.targetCharacter.mapping;
  return state.mapping;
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
  // Neck check on FULL positions (the ~4000-vert sample falsely refuses
  // sparse crowns: nhanvat3_1 measured 13/1024 hidden-test failures
  // sampled vs 4/1024 full). The generated rig is only stashed once the
  // neck outcome is known: on a hard refusal it is cleared again, so Bind
  // cannot silently use a rig the check just rejected (that was the old
  // behaviour — the button toasted an error while state.generatedRig stayed
  // set and Bind then succeeded on the same file).
  const neckPos = state.character.positionsFull || state.character.positions;
  let neck = checkNeckHeadGeometry(neckPos, state.character.height);
  state.neckCheck = neck;
  let neckFallback = null;
  if (!neck.usable) {
    const res = computeNeckAutofix(neckPos, state.character.height, { check: neck, hasRig: (state.character.skinnedMeshes || 0) > 0 });
    if (res.ok) {
      applyNeckAutofixToViewer(res);
      // Re-check the UPDATED positions: applyNeckAutofixToViewer appends
      // the fix vertices to state.character.positions(Full), but the local
      // neckPos still points at the pre-fix array — re-checking it always
      // fails and wrongly reports NOT_USABLE even though the fix is in
      // place (Bind then succeeds on the same file).
      neck = checkNeckHeadGeometry(state.character.positionsFull || state.character.positions, state.character.height);
      state.neckCheck = neck;
    } else if (canRigWithoutNeckFix(res)) {
      // Upright biped whose added neck geometry cannot be hidden: keep the
      // rig and warn — the height-ratio Neck joints bind fine and Test Rig
      // measures the real deformation afterwards.
      neckFallback = { status: res.status, reason: res.reason };
    } else {
      state.generatedRig = null;
      state.rigUsable = false;
      state.rigStatus = 'NOT_USABLE';
      state.neckFallback = null;
      // neck.error is English data (js/rig.js); neck.fix is VI data — in EN
      // mode the dictionary translation is used instead.
      toast(neck.error + ' ' + (lang() === 'en' ? t(lang(), 'neckFixHint') : (neck.fix || '')));
      renderAll();
      return;
    }
    if (!neck.usable && !neckFallback) {
      // Fix applied but the counts still do not reach the bar.
      state.generatedRig = null;
      state.rigUsable = false;
      state.rigStatus = 'NOT_USABLE';
      state.neckFallback = null;
      toast(t(lang(), 'neckAutofixStillNotUsable', {
        neck: neck.neck.counts.join('/'), head: neck.head.counts.join('/') }));
      renderAll();
      return;
    }
  }
  state.neckFallback = neckFallback;
  state.rigUsable = true;
  state.rigStatus = 'RIGGED_NEEDS_MAPPING';
  // Replace the character bone list with the generated rig for mapping.
  state.character = { ...state.character, bones: rig.joints.map((j) => j.name), jointCount: rig.jointCount, skinnedMeshes: 1 };
  state.mapping = autoMap(state.character.bones);
  state.mappingComplete = state.mapping.ready;
  toast(t(lang(), 'generatedRigToast', { label: rig.label, n: rig.jointCount, dev: skin.maxDev.toFixed(4), u: skin.unweighted })
    + (neckFallback ? ' — ' + neckFallback.reason + t(lang(), 'neckFallbackSuffix') : ''));
  state.rigOverlayOn = true; // the new rig shows itself in the viewport right away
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
  // The full-position list gets the same merge so the neck check stays
  // consistent whichever list a path uses.
  const positionsFull = state.character.positionsFull
    ? [...state.character.positionsFull, ...res.vertices] : undefined;
  state.character = { ...state.character,
    positions: [...state.character.positions, ...res.vertices],
    ...(positionsFull ? { positionsFull } : {}),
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
      // Neck fix on FULL positions, not the ~4000-vert sample: the sample
      // falsely refuses sparse crowns (nhanvat3_1: 13/1024 hidden-test
      // failures sampled vs 4/1024 full), so the refusal message must show
      // the true count. This button still refuses when the fix cannot be
      // hidden — its job IS the fix; adding unhideable geometry would
      // create visible artifacts. Rigging on without the fix is the
      // pipeline's fallback (see runAutoRigPipeline), not this button.
      const neckPos = state.character.positionsFull || state.character.positions;
      const res = computeNeckAutofix(neckPos, state.character.height, {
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
      // NOTE: measure the UPDATED positions — applyNeckAutofixToViewer
      // appends the fix vertices to state.character.positions(Full); the
      // local neckPos is still the pre-fix array and would always fail.
      const neck = checkNeckHeadGeometry(state.character.positionsFull || state.character.positions, state.character.height);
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
        const neckPos = state.character.positionsFull || state.character.positions;
        const neck = state.neckCheck || checkNeckHeadGeometry(neckPos, state.character.height);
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
  const neck = state.neckCheck || checkNeckHeadGeometry(c.positionsFull || c.positions, c.height);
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

// ---------- Progress-bar retrofit (Auto Gen suite) ----------
// Test Rig used to block the main thread for ~3 s with no feedback. It now
// measures with measureTestRigAsync (same phases/order/arithmetic — the
// async run is verified equal to the sync run) so a real per-pose bar can
// paint; Cancel stops cleanly between poses.
async function onTestRig() {
  if (!state.character) { toast(t(lang(), 'importFirst')); return; }
  const bar = ensureProgressBar('testrig', $('btn-test-rig'));
  const controller = new AbortController();
  bar.onCancel = () => controller.abort();
  bar.start(23, t(lang(), 'testRigBtn'));
  try {
    const m = await measureTestRigAsync(collectTestRigInput(), {
      signal: controller.signal,
      onProgress: ({ done, total, label }) => bar.setProgress(done, total, label),
    });
    state.testRig = scoreTestRig(m);
    state.poseChecks = m.poseChecks;
    state.testRigUnmeasured = m.unmeasured;
    state.testRigSkinSource = m.skinSource;
    // A fresh Test Rig measurement supersedes any earlier accept.
    state.rigAccepted = false;
    bar.complete();
    renderAll();
  } catch (e) {
    if (e && e.message === 'cancelled') { bar.cancel(); toast(t(lang(), 'agsCancelled')); }
    else { bar.fail(String(e && e.message || e)); toast(t(lang(), 'importFailed', { msg: e.message })); }
    renderAll();
  }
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

async function onAutoGen() {
  if (!state.character) { toast(t(lang(), 'importFirst')); return; }
  if (!state.testRig) { toast(t(lang(), 'autoGenNeedTestRig')); return; }
  const joints = currentRigJoints();
  if (!joints || !joints.length) { toast(t(lang(), 'autoGenNeedRig')); return; }
  const btn = $('btn-autogen');
  btn.disabled = true;
  btn.textContent = t(lang(), 'autoGenRunning');
  // Progress-bar retrofit: the single autoGenRig(maxRounds=3) call is split
  // into a round-by-round loop (maxRounds=1 per call + opts.origSkin) so
  // the bar paints between rounds. The result is identical to the old
  // single call (same before/after/joints — see autoGenRigChunked).
  const bar = ensureProgressBar('autogen', $('btn-autogen'));
  const controller = new AbortController();
  bar.onCancel = () => controller.abort();
  bar.start(3, t(lang(), 'autoGenBtn'));
  try {
    const input = collectTestRigInput();
    const res = await autoGenRigChunked(input, joints, {
      signal: controller.signal,
      onRound: (done, total, roundRes) => bar.setProgress(done, total,
        roundRes ? `${t(lang(), 'autoGenBtn')} — ${roundRes.after.score}/100, ${roundRes.after.poses}/14` : ''),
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
    bar.complete();
    toast(t(lang(), 'autoGenDoneToast', { before: res.before.score, after: res.after.score, pb: res.before.poses, pa: res.after.poses, rounds: res.rounds.length }));
  } catch (e) {
    if (e && e.message === 'cancelled') { bar.cancel(); toast(t(lang(), 'agsCancelled')); }
    else { bar.fail(String(e && e.message || e)); toast(t(lang(), 'importFailed', { msg: e.message })); }
  }
  btn.disabled = false;
  btn.textContent = t(lang(), 'autoGenBtn');
  renderAll();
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

// ========== AUTO-GEN SUITE ==========
// One-click automations (items 1–8). The pure logic lives in
// js/autogen-*.js and js/progress-bar.js; this region only wires them to
// the live state. Marked so the parallel videomocap builder can tell this
// suite's code apart from its own.

// ---------- shared progress bars (retrofit + suite) ----------
// One ProgressBar per key, created lazily in a hidden container inserted
// after the anchor element; start() reveals it. Reused across runs via
// reset() — no destroy/recreate churn.
const progressBars = {};
// Localized display strings for the shared progress bars (js/i18n.js pb* keys).
function pbTexts() {
  return {
    cancelBtn: t(lang(), 'pbCancelBtn'),
    running: (d) => t(lang(), 'pbRunning', { dur: d }),
    done: (d) => t(lang(), 'pbDone', { dur: d }),
    stopped: (d) => t(lang(), 'pbStopped', { dur: d }),
    cancelledLabel: t(lang(), 'pbCancelledLabel'),
    cancelledAfter: (d) => t(lang(), 'pbCancelledAfter', { dur: d }),
    almostDone: t(lang(), 'pbAlmostDone'),
    remaining: (d) => t(lang(), 'pbRemaining', { dur: d }),
  };
}
function ensureProgressBar(key, anchorEl, opts = {}) {
  if (progressBars[key]) return progressBars[key];
  const wrap = document.createElement('div');
  wrap.style.display = 'none';
  if (anchorEl && anchorEl.parentElement) anchorEl.insertAdjacentElement('afterend', wrap);
  else document.body.appendChild(wrap);
  // BOSS1-FBX-FIX (lỗi 7): FBX import is a synchronous parse that cannot be
  // interrupted, so its bar is created with { cancellable: false } — a
  // Cancel button that does nothing would be a lie. Default (no opts)
  // keeps the old cancellable:true behaviour for every other caller.
  // BOSS1-ACCURIG-FIX (lỗi 11): onCancel nối vào Bone Heat — trước đây
  // nút Hủy chỉ đổi nhãn thanh, pipeline vẫn chạy ngầm tiếp. Giờ bấm Hủy
  // đặt cờ hủy (js/auto-weights.js requestBoneHeatCancel); chunk Bone
  // Heat tiếp theo throw BoneHeatCancelled và pipeline dừng thật. Các bar
  // không chạy Bone Heat (Test Rig, Auto Gen…) bấm Hủy cũng đặt cờ nhưng
  // không có Bone Heat nào đang chạy để dừng — cờ cũ được xóa khi lần chạy
  // Bone Heat sau bắt đầu (onAutoRig/onBindMesh) hoặc hết hạn sau 5 phút.
  const bar = new ProgressBar(wrap, { cancellable: opts.cancellable !== false, label: '', texts: pbTexts(), onCancel: () => requestBoneHeatCancel() });
  progressBars[key] = bar;
  return bar;
}

// The suite's own bar lives in the Auto Gen panel (#ags-progress-slot).
let agsProgressBar = null;
function agsBar() {
  if (!agsProgressBar) {
    const slot = $('ags-progress-slot');
    agsProgressBar = new ProgressBar(slot, { cancellable: true, label: '', texts: pbTexts() });
    slot.style.display = 'none';
  }
  return agsProgressBar;
}

// ---------- chunked Auto Gen (shared by the Auto Gen button + master) ----------
// Runs autoGenRig round by round (maxRounds=1 per call + opts.origSkin =
// the ORIGINAL skin every round) so the bar can paint between rounds and
// Cancel can stop cleanly. Identical result to one autoGenRig(maxRounds=3)
// call: same before/after/joints (the module's loop keeps the same
// best/origSkin semantics across calls).
async function autoGenRigChunked(input, joints, { signal = null, onRound = null, yieldFn = null } = {}) {
  const yieldStep = yieldFn || (() => new Promise((r) => setTimeout(r, 0)));
  const origSkin = input.skinJoints ? { skinJoints: input.skinJoints, skinWeights: input.skinWeights, jointNames: input.jointNames } : null;
  let cur = { joints, skinJoints: input.skinJoints, skinWeights: input.skinWeights };
  let firstBefore = null, firstOriginal = null, last = null;
  const allRounds = [], allFixes = [];
  for (let round = 1; round <= 3; round++) {
    if (signal && signal.aborted) throw new Error('cancelled');
    if (onRound) onRound(round - 1, 3, null);
    await yieldStep();
    const res = autoGenRig({ ...input, joints: cur.joints, skinJoints: cur.skinJoints, skinWeights: cur.skinWeights }, { maxRounds: 1, origSkin });
    if (!firstBefore) { firstBefore = res.before; firstOriginal = res.originalJoints; }
    last = res;
    allRounds.push(...res.rounds.map((r) => ({ ...r, round })));
    allFixes.push(...res.fixes);
    cur = { joints: res.joints, skinJoints: res.skinJoints, skinWeights: res.skinWeights };
    if (onRound) onRound(round, 3, res);
    if (!res.rounds.length) break; // target already reached at loop top
    if (!res.rounds[0].improved) break; // no improvement — the single call would break too
    if (res.after.score >= 70 && res.after.poses === 14) break; // full pass
  }
  if (!last) throw new Error('no rounds ran');
  return { ...last, before: firstBefore, originalJoints: firstOriginal, rounds: allRounds, fixes: allFixes,
    reached: last.after.score >= 70 && last.after.poses >= 13,
    fullPass: last.after.score >= 70 && last.after.poses === 14 };
}

// ---------- suite report helpers ----------
function agsReport(html) {
  const el = $('ags-report');
  if (el) el.innerHTML = html;
}
function agsStatus(text) {
  const el = $('ags-status');
  if (el) el.textContent = text || '';
}
// Reset trạng thái Auto Gen TRƯỚC mỗi lần chạy mới: báo cáo + dòng trạng
// thái của lần chạy trước KHÔNG được ở lại trong lúc chạy mới — số cũ gây
// hiểu nhầm là kết quả mới (lỗi "trạng thái kẹt/cũ": #ags-report giữ
// nguyên bảng lần trước trong suốt lần chạy mới vì không ai xóa nó).
function agsResetRun() {
  agsReport('');
  agsStatus('');
}
function agsEsc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
function agsTable(rows) {
  return '<table class="ags-table"><tbody>' + rows.map(([k, v]) => `<tr><td>${agsEsc(k)}</td><td>${v}</td></tr>`).join('') + '</tbody></table>';
}
function retargetRank(status) {
  return status === 'Ready' ? 3 : status === 'REVIEW' ? 2 : status === 'FAIL' ? 1 : 0;
}

// ---------- shared mapping fix (master step + standalone button) ----------
// For each High warning role (ambiguous/missing), tries up to 3 candidates
// ranked by name + joint-position similarity, smoke-measures each with a
// 1-clip procedural Idle retarget, and keeps the lowest-deformation one.
async function runMappingFix({ signal = null, onCandidate = null } = {}) {
  const mapping = state.mapping;
  if (!mapping) return { ok: false, reason: t(lang(), 'agsNoMapping') };
  const boneNames = state.character?.bones || [];
  const joints = currentRigJoints() || [];
  const jointPositions = {};
  joints.forEach((j) => { jointPositions[j.name] = j.position; });
  const height = state.character?.height || 1;
  const highRoles = mapping.warnings.filter((w) => w.level === 'High').map((w) => w.role);
  if (!highRoles.length) {
    return { ok: true, beforeCoverage: mapping.coverage, afterCoverage: mapping.coverage, fixed: [], unresolved: [], rows: [], skipped: true };
  }
  const idle = resolveClip('basic-states-12', 'basic_idle');
  if (!idle) return { ok: false, reason: 'basic_idle clip not found' };
  const input = collectTestRigInput();
  const weightFor = input.skinJoints
    ? weightForFromSkin(input.skinJoints, input.skinWeights, input.jointNames)
    : weightForFromSegments(input.positions, input.segments || []);
  const smokeByCandidate = {};
  let tried = 0;
  const total = highRoles.length * 3; // up to 3 candidates per role
  for (const role of highRoles) {
    const cands = rankCandidates(role, boneNames, jointPositions, height).slice(0, 3);
    for (const c of cands) {
      if (signal && signal.aborted) throw new Error('cancelled');
      const trialMap = { ...mapping.map, [role]: c.bone };
      const peak = measureClipPeak(input.positions, weightFor, jointPositions, trialMap, idle.procClip);
      smokeByCandidate[`${role}:${c.bone}`] = { p95: peak.p95, max: peak.max };
      tried++;
      if (onCandidate) onCandidate(tried, total, t(lang(), 'agsMappingTry', { role, bone: c.bone, p95: peak.p95.toFixed(2) }));
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  const fix = pickMappingFix(mapping, boneNames, smokeByCandidate, jointPositions, height);
  let next = mapping;
  for (const f of fix.fixed) next = applyManualFix(next, f.role, f.bone);
  state.mapping = next;
  state.mappingComplete = next.ready;
  renderAll();
  // Candidate → smoke table for the report (chosen row marked).
  const rows = fix.fixed.flatMap((f) => (f.candidates || []).map((c) => ({ role: f.role, bone: c.bone, p95: c.p95, chosen: c.bone === f.bone })));
  return { ok: true, beforeCoverage: mapping.coverage, afterCoverage: next.coverage, fixed: fix.fixed, unresolved: fix.unresolved, rows, skipped: false };
}

// ---------- item 1 — Auto Gen — File → Animation (master pipeline) ----------
let agsMasterPipeline = null; // current master pipeline (for retry-from-failed-step)
let agsMasterFailedStep = null;
let agsMasterController = null;
let agsMasterRunning = false; // chống bấm đúp: 2 pipeline chạy chồng nhau
// sẽ giành cùng 1 thanh tiến độ + 1 controller Hủy + cùng #ags-report.

function masterApi(bar, steps) {
  const stepIdx = (id) => steps.indexOf(id);
  const totalSteps = steps.length;
  const frac = (id, f, label) => { bar.setProgress(stepIdx(id) + Math.max(0, Math.min(1, f)), totalSteps, label); };
  const yieldStep = () => new Promise((r) => setTimeout(r, 0));
  const ctx = { bestResult: null, bestClipId: null };
  return {
    log() { /* pipeline log entries are rendered into #ags-report at the end */ },
    // Bước 'deform' — ĐI QUA runRigbiendangStep DUY NHẤT (AUTO-AI hook,
    // js/autogen-master.js). Không gọi fixDeformation của module trực tiếp
    // ở đây. Module chưa tải được -> bước được BỎ QUA (pipeline chạy như
    // cũ, báo cáo ghi rõ); lỗi thật trong lúc sửa -> throw để bước FAIL.
    async fixDeformation() {
      try { await loadRigbiendang(); }
      catch (e) {
        return { ok: true, skipped: true, reason: t(lang(), 'rbdModuleMissingSkip') };
      }
      // Đặt dòng trạng thái về đang-chạy TRƯỚC khi sửa (không để số cũ của
      // lần chạy trước) + cờ để guard phát clip không ghi đè dòng này.
      rigbiendangRunActive = true;
      const rbdStatusEl = $('rigbiendang-status');
      if (rbdStatusEl) rbdStatusEl.textContent = t(lang(), 'rbdAutoGenRunning');
      let res;
      try {
        res = await runRigbiendangStep(rigbiendangCtx(), {
          signal: agsMasterController ? agsMasterController.signal : null,
          onProgress: (f, label) => frac('deform', f, label),
        });
      } finally {
        rigbiendangRunActive = false;
      }
      rigbiendangLastFix = res;
      rigbiendangRefreshStatus(res);
      return res;
    },
    async runAutoRig() {
      frac('rig', 0, t(lang(), 'autoRigBtn'));
      // BOSS1-AUTOGEN-FIX (lỗi 10): đối chiếu "rig import" với scene thật
      // TRƯỚC khi pipeline đọc state.character.skinnedMeshes — xem
      // correctedSkinnedMeshCount (js/autogen-master.js). Không sửa thì
      // file mesh-only vừa bấm "Tạo bộ xương & Skin" (skinnedMeshes ép
      // = 1, bones = 64 tên ảo) bị pipeline xếp nhầm là "rig import":
      // nó xóa state.generatedRig, báo 64 xương ảo, Test Rig đo 0 khớp,
      // rồi bước 'autogen' dừng với agsNoRig. Sửa số về 0 thì pipeline
      // đi nhánh generate + bind rig thật, bước 'autogen' nhận ra rig.
      // File rig sẵn (scene có skeleton thật) không đổi gì.
      if (state.character) {
        const fixed = correctedSkinnedMeshCount(state, characterObj);
        if (fixed !== (state.character.skinnedMeshes || 0)) {
          state.character = { ...state.character, skinnedMeshes: fixed };
        }
      }
      const report = await runAutoRigPipeline(autoRigApi());
      if (!report || !report.ok) return { ok: false, reason: report?.reason || 'Auto Rig failed' };
      return { ok: true, joints: report.bones, testRigScore: state.testRig?.score ?? null };
    },
    async measureTestRig() {
      const m = await measureTestRigAsync(collectTestRigInput(), {
        onProgress: ({ done, total, label }) => frac('testrig', total > 0 ? done / total : 0, label),
      });
      state.testRig = scoreTestRig(m);
      state.poseChecks = m.poseChecks;
      state.testRigUnmeasured = m.unmeasured;
      state.testRigSkinSource = m.skinSource;
      state.rigAccepted = false;
      renderAll();
      return { score: state.testRig.score, posesPassed: m.poseChecks.passed, posesTotal: m.poseChecks.total, passed: state.testRig.passed };
    },
    async autoGenRefit() {
      const input = collectTestRigInput();
      // BOSS1-AUTOGEN-FIX (lỗi 10): cổng "có rig" dùng chung rigGateJoints
      // (js/autogen-master.js) — cùng thứ tự như currentRigJoints trước
      // đây (generatedRig trước, skeleton thật trong scene sau). Không
      // đổi ngữ nghĩa cổng, chỉ để Node test được đúng hàm trình duyệt
      // dùng; rig đã tạo ở bước 1 (64 xương, Test Rig < 70) qua được đây.
      const joints = rigGateJoints(state.generatedRig, characterObj);
      if (!joints || !joints.length) return { ok: false, reason: t(lang(), 'agsNoRig') };
      const res = await autoGenRigChunked(input, joints, {
        onRound: (done, total, roundRes) => frac('autogen', done / total,
          roundRes ? t(lang(), 'agsAutogenRound', { done, score: roundRes.after.score, poses: roundRes.after.poses }) : t(lang(), 'agsAutogenFixing')),
      });
      state.autogenOriginal = { joints: res.originalJoints, skinJoints: input.skinJoints ? [...input.skinJoints] : null, skinWeights: input.skinWeights ? [...input.skinWeights] : null };
      state.autogen = res;
      applyRigToViewer(res.joints, res.skinJoints, res.skinWeights);
      state.similarityResults = {};
      state.testRig = res.afterFull.tr;
      state.poseChecks = res.afterFull.m.poseChecks;
      state.testRigUnmeasured = res.afterFull.m.unmeasured;
      state.testRigSkinSource = res.afterFull.m.skinSource;
      state.rigAccepted = false;
      renderAll();
      return { ok: true, before: res.before, after: res.after, rounds: res.rounds.length };
    },
    async fixMapping() {
      return runMappingFix({ onCandidate: (done, total, label) => frac('mapping', done / total, label) });
    },
    async retargetBestClip() {
      const candidates = ['basic_idle', 'basic_wave', 'basic_walk', 'basic_attack'];
      const rm = retargetMapping(); // target character's mapping when one is set
      const coverage = rm ? rm.coverage : 0;
      const tried = [];
      for (let i = 0; i < candidates.length; i++) {
        frac('retarget', i / candidates.length, t(lang(), 'agsTryClip', { clip: candidates[i] }));
        await yieldStep();
        const c = resolveClip('basic-states-12', candidates[i]);
        if (!c) continue;
        const res = generateRetarget([c.clip], { coverage, rigUsable: state.rigUsable, mapping: rm, testRigScore: state.testRig ? state.testRig.score : null, rigAccepted: state.rigAccepted });
        if (res.length) tried.push({ clipId: candidates[i], clipName: c.clip.name, result: res[0] });
        const best = tried.slice().sort((a, b) => retargetRank(b.result.status) - retargetRank(a.result.status))[0];
        if (best && best.result.status === 'Ready') break; // good enough — stop early
      }
      if (!tried.length) return { ok: false, reason: 'no retarget candidate produced a result' };
      const best = tried.slice().sort((a, b) => retargetRank(b.result.status) - retargetRank(a.result.status))[0];
      ctx.bestResult = best.result;
      ctx.bestClipId = best.clipId;
      state.retargetResults = tried.map((x) => x.result);
      renderRetarget(); renderSteps();
      // The apply step decides on the BEST clip only (not on every tried
      // clip — a FAIL on a candidate must not block a Ready best clip).
      return { ok: true, clipId: best.clipId, clipName: best.clipName, status: best.result.status, result: best.result, results: [best.result], tried };
    },
    async autoApply(decision) {
      if (!ctx.bestResult) return { ok: false, reason: 'no retarget result to apply' };
      // The auto-tick: only reached when the module's decision says the
      // validation has 0 errors (see autoApplyDecision). Never auto-ticked
      // when there are errors — the pipeline stops at the apply step.
      reviewConfirmed = true;
      const res = applySelected([ctx.bestResult], { confirmedReview: true });
      state.appliedClipIds = new Set(res.applied);
      state.acceptedClipIds = new Set(res.accepted);
      if (res.blocked.length) toast(res.blocked.map((b) => `${b.clipId}: ${b.reason}`).join(' '));
      renderRetarget(); renderSteps();
      return { ok: true, applied: res.applied, accepted: res.accepted, autoApplied: t(lang(), 'agsAutoApplied') };
    },
    async exportGLB() {
      const ids = exportableClips(state.retargetResults, state.acceptedClipIds);
      if (!ids.length || !characterObj) return { ok: false, reason: t(lang(), 'nothingToExport') };
      const pcs = ids.map((id) => resolveClip('basic-states-12', id)?.procClip).filter(Boolean);
      const roleMap = state.mapping ? state.mapping.map : {};
      const blob = await exportCharacterGLB(characterObj, pcs, roleMap);
      downloadBlob(blob, `${(state.character?.name || 'character').replace(/\.[^.]+$/, '')}-animated.glb`);
      const excluded = state.retargetResults.filter((r) => !ids.includes(r.clipId)).map((r) => `${r.clipId} (${r.status})`);
      state.exportManifest = buildManifest({ character: state.character, pack: getPack(state.selectedPackId), clipIds: ids, excluded });
      return { ok: true, bytes: blob.size, clips: ids, excluded };
    },
  };
}

// Master step names shown in the report/retry bar — through the dictionary
// (the module's MASTER_STEP_LABELS are English fallbacks, not displayed).
const AGS_STEP_KEYS = { rig: 'agsStepRig', testrig: 'agsStepTestRig', autogen: 'agsStepAutogen', mapping: 'agsStepMapping', retarget: 'agsStepRetarget', apply: 'agsStepApply', export: 'agsStepExport' };
function agsStepLabel(id) {
  if (id === 'deform') return t(lang(), 'rbdStepDeform');
  return AGS_STEP_KEYS[id] ? t(lang(), AGS_STEP_KEYS[id]) : id;
}

function agsMasterReport(pipeline, result) {
  const st = pipeline.state;
  // Iterate THIS run's steps (7, or 8 with the leading 'deform' step) —
  // never the fixed MASTER_STEPS, or the deform row would be missing.
  const steps = st.steps || MASTER_STEPS;
  const rows = steps.map((id, i) => {
    const s = st.stepStatus[id];
    const d = st.stepDetail[id] || {};
    let detail = '';
    // Bước chưa chạy (pending — pipeline dừng ở bước trước): KHÔNG hiện
    // số mặc định của bước đó ("0% → 0%", "đã ≥ 70, bỏ qua"...) vì số đó
    // không phải kết quả đo — chỉ hiện dấu chờ.
    if (s === 'pending') {
      return [`${i + 1}. ${agsStepLabel(id)}`, '·'];
    }
    if (id === 'deform') {
      if (d.skipped) detail = d.reason || '';
      else if (Array.isArray(d.steps)) detail = d.fixed ? t(lang(), 'rbdDeformDoneRounds', { rounds: d.rounds }) : t(lang(), 'rbdDeformUnfixedRounds', { rounds: d.rounds, count: (d.unfixable || []).length });
      else if (d.jointsBefore && d.jointsBefore.length) detail = t(lang(), 'rbdDeformBefore', { joints: d.jointsBefore.map((j) => `${j.name} ${j.deg}°`).join(', '), result: d.fixed ? t(lang(), 'rbdDeformBeforeFixed') : t(lang(), 'rbdDeformBeforeUnfixed') });
      // Bước deform FAIL mà không có số đo nào (vd. chưa có model — catch
      // của runStep ghi đè stepDetail thành {error}): không được ghi
      // "Không biến dạng" (chưa đo thì không biết) — để hậu tố lỗi nói rõ.
      else detail = s === 'failed' ? t(lang(), 'rbdNotMeasured') : t(lang(), 'rbdNoDeform');
    }
    if (id === 'rig') detail = d.joints ? t(lang(), 'agsBones', { n: d.joints }) : '';
    if (id === 'testrig') detail = d.score != null ? t(lang(), 'agsTestRigDetail', { score: d.score, poses: d.posesPassed, total: d.posesTotal }) : '';
    if (id === 'autogen') detail = d.after ? `${d.before?.score ?? '?'} → ${d.after.score}/100` : (d.reason || t(lang(), 'agsAutogenSkipped'));
    if (id === 'mapping') detail = d.skipped ? t(lang(), 'agsMappingSkipped') : `${Math.round((d.beforeCoverage || 0) * 100)}% → ${Math.round((d.afterCoverage || 0) * 100)}%`;
    if (id === 'retarget') detail = d.clipName ? `“${d.clipName}” — ${d.status}` : '';
    // BOSS1-AUTOGEN-APPLY (lỗi 14): an awaiting-accept apply stop shows
    // the full BLOCKED error(s) — the step is paused for an explicit
    // user accept, not failed; hiding the reason would re-create the
    // "1 error(s) — ..." dead end.
    if (id === 'apply') detail = d.autoApplied || (d.errors ? d.errors.join('; ') : '');
    if (id === 'export') detail = d.bytes ? `${d.bytes.toLocaleString()} B` : '';
    const mark = s === 'done' ? '✓' : s === 'failed' ? '✗' : s === 'awaiting-accept' ? '◷' : s === 'skipped' ? '—' : s === 'running' ? '…' : '·';
    return [`${i + 1}. ${agsStepLabel(id)}`, `${mark} ${agsEsc(detail)}${s === 'failed' && d.error ? ` — ${agsEsc(d.error)}` : ''}`];
  });
  let head = '';
  if (result.ok) {
    const exp = st.stepDetail.export || {};
    const ret = st.stepDetail.retarget || {};
    head = `<p><b>${agsEsc(t(lang(), 'agsMasterDone', { rig: state.rigProfile || '—', score: state.testRig?.score ?? '?', poses: state.testRig ? (state.poseChecks?.passed ?? '?') : '?', clip: ret.clipName || '?', status: ret.status || '?', bytes: (exp.bytes || 0).toLocaleString() }))}</b></p>`;
  } else if (result.cancelled) {
    head = `<p><b>${agsEsc(t(lang(), 'agsCancelled'))}</b></p>`;
  } else {
    head = `<p><b>${agsEsc(t(lang(), 'agsMasterFail', { step: agsStepLabel(result.failedStep), reason: result.error || '' }))}</b></p>`;
  }
  agsReport(head + agsTable(rows));
}

async function onAgsMaster() {
  if (!state.character) { toast(t(lang(), 'agsNoCharacter')); return; }
  if (agsMasterRunning) { toast(t(lang(), 'rbdAutoGenBusy')); return; }
  agsMasterRunning = true;
  const bar = agsBar();
  agsMasterController = new AbortController();
  bar.onCancel = () => agsMasterController.abort();
  $('btn-ags-retry').hidden = true;
  // BOSS1-AUTOGEN-APPLY (lỗi 14): the in-flow accept choice belongs to
  // one stopped run only — never carry it into a fresh run.
  $('btn-ags-accept').hidden = true;
  $('ags-accept-note').hidden = true;
  agsMasterFailedStep = null;
  // Bước deform đi ĐẦU khi công tắc Rigbiendang bật (8 bước thay vì 7).
  const includeDeform = !!state.rigbiendangInAutoGen;
  const steps = masterSteps(includeDeform);
  bar.start(steps.length, t(lang(), 'agsMasterBtn'));
  agsResetRun();
  const pipeline = createMasterPipeline(masterApi(bar, steps), { signal: agsMasterController.signal, includeDeformFix: includeDeform });
  agsMasterPipeline = pipeline;
  const result = await pipeline.runAll();
  if (result.ok) bar.complete();
  else if (result.cancelled) bar.cancel();
  else agsShowFail(pipeline, result, bar);
  agsMasterReport(pipeline, result);
  agsMasterRunning = false;
  renderAll();
}

async function onAgsRetry() {
  if (!agsMasterPipeline || !agsMasterFailedStep) return;
  if (agsMasterRunning) { toast(t(lang(), 'rbdAutoGenBusy')); return; }
  agsMasterRunning = true;
  const bar = agsBar();
  agsMasterController = new AbortController();
  bar.onCancel = () => agsMasterController.abort();
  $('btn-ags-retry').hidden = true;
  // BOSS1-AUTOGEN-APPLY (lỗi 14): see onAgsMaster — a retry starts clean;
  // the accept choice comes back only if this retry stops BLOCKED again.
  $('btn-ags-accept').hidden = true;
  $('ags-accept-note').hidden = true;
  const failedStep = agsMasterFailedStep;
  agsMasterFailedStep = null;
  // Retry chạy lại đúng danh sách bước của lần chạy gốc (kể cả deform).
  const steps = agsMasterPipeline.state.steps || MASTER_STEPS;
  bar.start(steps.length, `${t(lang(), 'agsRetryBtn')} — ${agsStepLabel(failedStep)}`);
  agsResetRun();
  const result = await agsMasterPipeline.retryFrom(failedStep);
  if (result.ok) bar.complete();
  else if (result.cancelled) bar.cancel();
  else agsShowFail(agsMasterPipeline, result, bar);
  agsMasterReport(agsMasterPipeline, result);
  agsMasterRunning = false;
  renderAll();
}

// BOSS1-AUTOGEN-APPLY (lỗi 14) — shared stop handling for master + retry.
// A BLOCKED-only stop (Test Rig < 70, skeleton not accepted yet) shows the
// in-flow accept path RIGHT HERE in the Auto Gen panel: the standalone
// "Vẫn chấp nhận bộ xương" button lives in the Rig tab and the pipeline's
// own Test Rig / refit steps reset rigAccepted, so asking the user to go
// find that button was a dead end. Any other stop hides the accept UI.
function agsShowFail(pipeline, result, bar) {
  bar.fail(`${agsStepLabel(result.failedStep)}: ${result.error || ''}`);
  agsMasterFailedStep = result.failedStep;
  $('btn-ags-retry').hidden = false;
  const acceptBtn = $('btn-ags-accept');
  const acceptNote = $('ags-accept-note');
  if (!acceptBtn || !acceptNote) return;
  if (result.needsAccept) {
    const score = pipeline?.state?.stepDetail?.apply?.testRigScore ?? state.testRig?.score ?? null;
    acceptBtn.hidden = false;
    acceptNote.hidden = false;
    acceptNote.textContent = t(lang(), 'agsAcceptInFlowNote', { score: score ?? '?' });
  } else {
    acceptBtn.hidden = true;
    acceptNote.hidden = true;
  }
}

// BOSS1-AUTOGEN-APPLY (lỗi 14) — in-flow "Vẫn chấp nhận bộ xương".
// EXPLICIT user accept only: it flips the same rigAccepted flag the
// standalone button sets (via onAcceptRig — never auto-ticked, never set
// by the pipeline itself), then resumes from the failed 'apply' step.
// retryFrom('apply') re-runs retarget first, so the fresh verdict is a
// REVIEW (accepted skeleton, < 70) that auto-Apply may then apply.
async function onAgsAccept() {
  if (!agsMasterPipeline || !agsMasterFailedStep) return;
  if (agsMasterRunning) { toast(t(lang(), 'rbdAutoGenBusy')); return; }
  onAcceptRig();
  if (!state.rigAccepted) return; // onAcceptRig refused (already passed / no Test Rig)
  const score = agsMasterPipeline.state.stepDetail.apply?.testRigScore ?? state.testRig?.score ?? '?';
  toast(t(lang(), 'agsAcceptInFlowToast', { score }));
  $('btn-ags-accept').hidden = true;
  $('ags-accept-note').hidden = true;
  await onAgsRetry();
}

// ---------- Rigbiendang — nút "Rigbiendang" + tích vào Auto Gen + guard phát clip ----------
// Module lõi js/rigbiendang.js (builder lõi, test 69/0): detectDeformation
// (SYNC), runGates/fixDeformation (ASYNC — phải await), mountRigbiendangButton.
// Trang KHÔNG import tĩnh module này: load động trong loadRigbiendang()
// để trang vẫn boot được nếu module chưa có/bị lỗi — khi đó nút fallback
// báo rõ lý do thay vì crash, và bước deform của Auto Gen được bỏ qua
// (xem masterApi.fixDeformation).
// Adapter ctx truyền cho module (và sau này cho engine Auto AI
// js/autogen-ai-fix.js — xem runRigbiendangStep) phải ĐỦ callback:
// resetPose/getPose/getRestPose/setJointPose/runNeckCheck/runMapping/
// runTestRig (trả MEASUREMENT ĐẦY ĐỦ có poseChecks — nếu chỉ trả {score}
// thì cổng poses = unmeasured, gates pass=false giả) + rebind/
// runNeckAutofix/fixPose/form/positions/height/boneNames. Callback nào
// không lấy được thì adapter trả {ok:false, reason} để engine ghi
// unfixable thay vì bịa (xem từng adapter dưới).
let rigbiendangMod = null;
let rigbiendangLoadError = null;
let rigbiendangHandle = null;   // handle mountRigbiendangButton trả về
let rigbiendangLastFix = null;  // kết quả fix gần nhất (button + Auto Gen)
let rigbiendangLastReport = ''; // text báo cáo gần nhất (theo dõi #rigbiendang-report)
let rigbiendangAutoAiMod = null;      // engine js/autogen-ai-fix.js (import động lúc mount)
let rigbiendangAutoAiRunning = false; // lần chạy Auto AI bằng tay đang chạy (chống bấm đúp)
let rigbiendangAutoAiController = null; // AbortController của lần chạy tay (nút Hủy)
let rigbiendangRunActive = false;     // CÓ lần chạy Rigbiendang đang chạy
// (tay / Auto Gen / guard-engine): guard phát clip không được ghi đè dòng
// trạng thái hay resetPose chen ngang trong lúc đó.
const RIGBIENDANG_DEG = 15;     // ngưỡng khớp lệch — module export DEFORM_DEG, đây là fallback khi module chưa load

async function loadRigbiendang() {
  if (rigbiendangMod) return rigbiendangMod;
  if (rigbiendangLoadError) throw rigbiendangLoadError;
  try {
    rigbiendangMod = await import('./rigbiendang.js');
    return rigbiendangMod;
  } catch (e) {
    rigbiendangLoadError = e;
    throw e;
  }
}
function rigbiendangDeg() { return (rigbiendangMod && rigbiendangMod.DEFORM_DEG) || RIGBIENDANG_DEG; }

// Tư thế hiện tại: map tên xương -> [x, y, z] ĐỘ (THREE rotation là radian).
function rigbiendangCurrentPose() {
  if (!viewer || !viewer.model) return null;
  const pose = {};
  viewer.model.traverse((o) => {
    if (!o.isBone) return;
    pose[o.name] = [
      THREE.MathUtils.radToDeg(o.rotation.x),
      THREE.MathUtils.radToDeg(o.rotation.y),
      THREE.MathUtils.radToDeg(o.rotation.z),
    ];
  });
  return pose;
}
// Tư thế nghỉ: snapshot restPose của Viewer (position/quaternion lúc
// load/bind — resetPose khôi phục đúng cái này, không zero bừa).
function rigbiendangRestPose() {
  if (!viewer || !viewer.model) return null;
  const pose = {};
  const e = new THREE.Euler();
  viewer.model.traverse((o) => {
    if (!o.isBone) return;
    const rest = viewer.restPose.get(o);
    const q = rest ? rest.quaternion : o.quaternion;
    e.setFromQuaternion(q, 'XYZ');
    pose[o.name] = [
      THREE.MathUtils.radToDeg(e.x),
      THREE.MathUtils.radToDeg(e.y),
      THREE.MathUtils.radToDeg(e.z),
    ];
  });
  return pose;
}
// setJointPose(name, restValue): restValue là giá trị pose gốc ĐÚNG DẠNG
// như trong map rest (Euler độ [x,y,z] hoặc quaternion [x,y,z,w]/object)
// — gán lại y nguyên vào xương (module fixDeformation truyền đúng giá trị
// nó đọc từ rest). Vị trí cũng về đúng vị trí nghỉ.
function rigbiendangSetJointPose(name, restValue) {
  if (!viewer || !viewer.model || restValue == null) return false;
  let bone = null;
  viewer.model.traverse((o) => { if (!bone && o.isBone && o.name === name) bone = o; });
  if (!bone) return false;
  if (Array.isArray(restValue) && restValue.length === 4) {
    bone.quaternion.set(restValue[0], restValue[1], restValue[2], restValue[3]);
  } else if (restValue && typeof restValue === 'object' && 'w' in restValue && 'x' in restValue) {
    bone.quaternion.set(restValue.x, restValue.y, restValue.z, restValue.w);
  } else if (Array.isArray(restValue) && restValue.length === 3) {
    bone.rotation.set(
      THREE.MathUtils.degToRad(restValue[0]),
      THREE.MathUtils.degToRad(restValue[1]),
      THREE.MathUtils.degToRad(restValue[2]));
  } else if (restValue && typeof restValue === 'object' && 'x' in restValue && 'y' in restValue && 'z' in restValue) {
    bone.rotation.set(
      THREE.MathUtils.degToRad(restValue.x),
      THREE.MathUtils.degToRad(restValue.y),
      THREE.MathUtils.degToRad(restValue.z));
  } else return false;
  const rest = viewer.restPose.get(bone);
  if (rest) bone.position.copy(rest.position);
  return true;
}
// Lệch mesh (mm, p95): vị trí đỉnh skinned mesh hiện tại so với lúc nghỉ.
// Tính đúng skinning trên CPU (bindMatrix + boneMatrices + bindMatrixInverse
// + matrixWorld — đúng công thức shader của three.js): lấy mẫu verts hiện
// tại -> resetPose -> lấy mẫu verts nghỉ -> khôi phục tư thế (lưu
// quaternion/position từng xương trước khi reset, gán lại sau — toàn bộ
// trong 1 block đồng bộ nên không có khung hình nào render ở giữa, không
// nháy hình). Không có skinned mesh -> null (không đo được, module chỉ
// dùng khớp; KHÔNG bịa số 0).
function rigbiendangSampleSkinnedPoints(mesh, maxPts) {
  const g = mesh.geometry;
  const pos = g.attributes.position;
  const si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
  if (!pos || !si || !sw || !mesh.skeleton || !mesh.bindMatrix || !mesh.bindMatrixInverse) return null;
  mesh.updateMatrixWorld(true);
  mesh.skeleton.update();
  const bm = new THREE.Matrix4(), tmp = new THREE.Vector3(), v = new THREE.Vector3(), acc = new THREE.Vector3();
  const pts = [];
  const step = Math.max(1, Math.floor(pos.count / Math.min(pos.count, maxPts)));
  for (let i = 0; i < pos.count && pts.length < maxPts; i += step) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.bindMatrix);
    acc.set(0, 0, 0);
    for (let k = 0; k < 4; k++) {
      const w = sw.getComponent(i, k);
      if (!w) continue;
      bm.fromArray(mesh.skeleton.boneMatrices, si.getComponent(i, k) * 16);
      tmp.copy(v).applyMatrix4(bm).multiplyScalar(w);
      acc.add(tmp);
    }
    acc.applyMatrix4(mesh.bindMatrixInverse).applyMatrix4(mesh.matrixWorld);
    pts.push([acc.x, acc.y, acc.z]);
  }
  return pts;
}
function rigbiendangMeshDeviationMm() {
  if (!viewer || !viewer.model || !characterObj) return null;
  const saved = [];
  viewer.model.traverse((o) => { if (o.isBone) saved.push([o, o.quaternion.clone(), o.position.clone()]); });
  const sample = () => {
    const pts = [];
    characterObj.traverse((o) => {
      if (pts.length >= 2000) return;
      if (!o.isSkinnedMesh) return;
      const p = rigbiendangSampleSkinnedPoints(o, 2000 - pts.length);
      if (p) pts.push(...p);
    });
    return pts;
  };
  const cur = sample();
  viewer.resetPose();
  const rest = sample();
  for (const [o, q, p] of saved) { o.quaternion.copy(q); o.position.copy(p); }
  viewer.model.updateMatrixWorld(true);
  if (!cur.length || cur.length !== rest.length) return null;
  const ds = [];
  for (let i = 0; i < cur.length; i++) {
    ds.push(Math.hypot(cur[i][0] - rest[i][0], cur[i][1] - rest[i][1], cur[i][2] - rest[i][2]) * 1000);
  }
  ds.sort((a, b) => a - b);
  return Math.round(ds[Math.floor(ds.length * 0.95)] * 10) / 10; // p95, mm
}

// Cổng Test Rig — TRẢ MEASUREMENT ĐẦY ĐỦ (measureTestRigAsync: có
// poseChecks) để cổng poses của runGates đo được thật. Đồng thời refresh
// panel Validation + Details bằng số mới (không xóa rigAccepted: đo lại
// sau khi sửa tư thế không làm mất việc user đã chấp nhận skeleton).
let rigbiendangLastMeasure = null;
async function rigbiendangMeasureTestRig() {
  const m = await measureTestRigAsync(collectTestRigInput(), {});
  rigbiendangLastMeasure = m;
  state.testRig = scoreTestRig(m);
  state.poseChecks = m.poseChecks;
  state.testRigUnmeasured = m.unmeasured;
  state.testRigSkinSource = m.skinSource;
  renderAll();
  return m;
}
function rigbiendangMappingResult() {
  return retargetMapping();
}
function rigbiendangNeckResult() {
  if (!state.character) return null;
  const neck = checkNeckHeadGeometry(state.character.positionsFull || state.character.positions, state.character.height);
  state.neckCheck = neck; // làm mới dòng "Kiểm tra cổ" ở panel Details
  return neck;
}
// rebind — chỉ làm được trên rig đã generate + bind (recomputeSkinAndRebind
// cần state.generatedRig.joints). Rig import sẵn (Mixamo/UniRig) không có
// generatedRig -> {ok:false} để engine ghi unfixable.
async function rigbiendangRebind() {
  if (!state.generatedRig || !state.autoRigBound || !characterObj) {
    return { ok: false, reason: t(lang(), 'rbdRebindOnlyGenerated') };
  }
  try {
    const r = await recomputeSkinAndRebind({ state, characterObj });
    return { ok: true, unweighted: r.unweighted, bones: r.bones };
  } catch (e) {
    return { ok: false, reason: e.message || String(e) };
  }
}
// runNeckAutofix — tính + áp fix cổ thật (computeNeckAutofix +
// applyNeckAutofixToViewer, y hệt nút neck-autofix) rồi đo lại. Fix bị từ
// chối (không giấu được geometry) -> {ok:false, reason} để engine báo rõ.
async function rigbiendangNeckAutofix() {
  if (!state.character || !characterObj) return { ok: false, reason: t(lang(), 'rbdNoModel') };
  const neckPos = state.character.positionsFull || state.character.positions;
  const res = computeNeckAutofix(neckPos, state.character.height, {
    check: state.neckCheck || undefined,
    hasRig: (state.character.skinnedMeshes || 0) > 0,
  });
  if (!res.ok) return { ok: false, status: res.status, reason: res.reason };
  const before = res.countsBefore;
  applyNeckAutofixToViewer(res);
  const neck = checkNeckHeadGeometry(state.character.positionsFull || state.character.positions, state.character.height);
  state.neckCheck = neck;
  renderAll();
  return {
    ok: neck.usable, status: res.status, reason: res.reason,
    countsBefore: before, countsAfter: { neck: neck.neck.counts, head: neck.head.counts },
  };
}
// fixPose(poseId) — engine Auto AI gọi khi 1 pose trong 14 pose Test Rig
// fail (poseId vd 'squat', 'armL-raise-120'). Cách sửa thật duy nhất trên
// trang này là Auto Gen refit (autoGenRig): chỉnh khớp + skin lại tới khi
// pose đạt — cùng máy với bước autogen của master (xem
// masterApi.autoGenRefit; bản sao logic áp kết quả ở đây vì adapter không
// gọi được closure masterApi). Rig import sẵn không có khớp generate để
// chỉnh -> {ok:false} để engine ghi unfixable thay vì bịa.
async function rigbiendangFixPose(poseId) {
  if (!poseId) return { ok: false, reason: t(lang(), 'rbdFixPoseNoId') };
  const joints = currentRigJoints();
  if (!joints || !joints.length) return { ok: false, reason: t(lang(), 'rbdFixPoseNoRig', { pose: poseId }) };
  if (!state.generatedRig) {
    return { ok: false, reason: t(lang(), 'rbdFixPoseImported', { pose: poseId }) };
  }
  const before = measureTestRig(collectTestRigInput());
  const beforePose = before.poseChecks.results.find((r) => r.id === poseId);
  if (beforePose && beforePose.passed) return { ok: true, detail: t(lang(), 'rbdFixPosePassed', { pose: poseId }) };
  try {
    const input = collectTestRigInput();
    const res = await autoGenRigChunked(input, joints, {});
    state.autogenOriginal = { joints: res.originalJoints, skinJoints: input.skinJoints ? [...input.skinJoints] : null, skinWeights: input.skinWeights ? [...input.skinWeights] : null };
    state.autogen = res;
    applyRigToViewer(res.joints, res.skinJoints, res.skinWeights);
    state.similarityResults = {};
    state.testRig = res.afterFull.tr;
    state.poseChecks = res.afterFull.m.poseChecks;
    state.testRigUnmeasured = res.afterFull.m.unmeasured;
    state.testRigSkinSource = res.afterFull.m.skinSource;
    state.rigAccepted = false;
    renderAll();
    const after = measureTestRig(collectTestRigInput());
    const afterPose = after.poseChecks.results.find((r) => r.id === poseId);
    if (afterPose && afterPose.passed) {
      return { ok: true, detail: t(lang(), 'rbdFixPoseRefitDone', { pose: poseId, before: res.before.score, after: res.after.score }) };
    }
    return { ok: false, reason: t(lang(), 'rbdFixPoseStillFail', { pose: poseId, p95: afterPose ? afterPose.p95 : '?', max: afterPose ? afterPose.max : '?' }) };
  } catch (e) {
    return { ok: false, reason: t(lang(), 'rbdFixPoseRefitError', { pose: poseId, error: e.message || e }) };
  }
}
// form — dạng cơ thể cho engine (string: 'human' | 'quadruped' |
// 'monster-biped' | ...). Ưu tiên kết quả guard đã đo
// (window.__quadGuard.rigForm, inline script animation.html), không thì đo
// lại từ bbox + verts bằng detectQuadruped (y hệt guard).
function rigbiendangBodyForm() {
  const rf = window.__quadGuard && window.__quadGuard.rigForm;
  if (rf && rf.form && rf.form !== 'unknown') return rf.form;
  if (!characterObj) return 'unknown';
  try {
    const box = characterWorldBBox(characterObj);
    const bbox = { min: box.min, max: box.max };
    const positions = [];
    characterObj.updateMatrixWorld(true);
    const v = new THREE.Vector3();
    characterObj.traverse((o) => {
      if (positions.length >= 4000) return;
      const attr = (o.isMesh || o.isSkinnedMesh) && o.geometry && o.geometry.attributes
        ? o.geometry.attributes.position : null;
      if (!attr) return;
      const step = Math.max(1, Math.floor(attr.count / 1000));
      for (let i = 0; i < attr.count && positions.length < 4000; i += step) {
        v.fromBufferAttribute(attr, i).applyMatrix4(o.matrixWorld);
        positions.push([v.x, v.y, v.z]);
      }
    });
    const det = detectQuadruped(bbox, positions);
    return det.isQuadruped ? 'quadruped' : 'human';
  } catch (e) { return 'unknown'; }
}

// Bộ adapter đầy đủ truyền cho fixDeformation (module) và sau này cho
// engine Auto AI (autoFix). Dữ liệu thô positions/height/boneNames để
// engine có fallback khi callback thiếu. Xây mới mỗi lần gọi (form +
// mapping + neck luôn là số mới nhất, không dùng ctx cũ).
function rigbiendangCtx() {
  return {
    getPose: () => rigbiendangCurrentPose(),
    getRestPose: () => rigbiendangRestPose(),
    // Nút bấm / Auto Gen sửa tư thế TĨNH: stop() = resetPose + dừng phát.
    // (Guard phát clip dùng resetPose trực tiếp, xem repairPlaybackPose.)
    resetPose: () => { viewer.stop(); },
    setJointPose: (name, restValue) => rigbiendangSetJointPose(name, restValue),
    getMeshDeviationMm: () => rigbiendangMeshDeviationMm(),
    runTestRig: () => rigbiendangMeasureTestRig(),
    runMapping: () => rigbiendangMappingResult(),
    runNeckCheck: () => rigbiendangNeckResult(),
    rebind: () => rigbiendangRebind(),
    runNeckAutofix: () => rigbiendangNeckAutofix(),
    fixPose: (poseId) => rigbiendangFixPose(poseId),
    form: rigbiendangBodyForm(),
    positions: state.character ? (state.character.positionsFull || state.character.positions) : null,
    height: state.character ? state.character.height : null,
    boneNames: state.character ? state.character.bones : null,
    onAutoGenChange: (enabled) => { state.rigbiendangInAutoGen = !!enabled; },
  };
}

// Dòng trạng thái biến dạng (#rigbiendang-status): sau mỗi lần fix, cập
// nhật PASS/FAIL THẬT từ gates trả về — không để text cũ ("Đang kiểm
// tra…") hay text của lần fix trước. Chịu cả hai dạng kết quả: dạng cũ
// fixDeformation ({fixed, deformedAfter, gates, reason}) và dạng mới
// autoFix ({fixed, rounds, steps, gates, unfixable, cancelled}).
function rigbiendangRefreshStatus(res) {
  const el = $('rigbiendang-status');
  if (!el || !res) return;
  if (res.cancelled) {
    el.textContent = t(lang(), 'rbdCancelled');
    return;
  }
  if (res.gates) {
    const g = res.gates;
    el.textContent = `Rigbiendang: ${res.fixed ? t(lang(), 'rbdStatusFixed') : t(lang(), 'rbdStatusUnfixed')} — `
      + `Test Rig ${g.testRig.score ?? '?'} ${g.testRig.pass ? 'PASS' : 'FAIL'} · `
      + `Mapping ${g.mapping.pct ?? '?'}% ${g.mapping.pass ? 'PASS' : 'FAIL'} · `
      + `Neck ${g.neck.pass ? 'PASS' : 'FAIL'} · `
      + `Poses ${g.poses.passed}/${g.poses.total} ${g.poses.pass ? 'PASS' : 'FAIL'}`;
  } else if (res.reason) {
    el.textContent = `Rigbiendang: ${res.reason}`;
  } else if (Array.isArray(res.unfixable) && res.unfixable.length) {
    // autoFix không đo được gates (chưa có model): lý do thật nằm ở
    // unfixable[0], không phải ở trường reason (không có).
    el.textContent = `Rigbiendang: ${res.unfixable[0].reason || t(lang(), 'rbdStatusUnmeasured')}`;
  }
}

// Cập nhật dòng trạng thái CHỈ từ gates (đường onStatusUpdate của engine:
// attachAutoAi gọi sau mỗi lần sửa xong, gates là số đo thật mới nhất).
// gates.pass=true (engine chỉ báo fixed khi gates PASS) -> "Đã sửa".
function rigbiendangRefreshStatusFromGates(gates) {
  const el = $('rigbiendang-status');
  if (!el) return;
  if (!gates) {
    el.textContent = t(lang(), 'rbdGatesUnmeasured');
    return;
  }
  rigbiendangRefreshStatus({ fixed: gates.pass === true, gates });
}

// Nhập nhân vật mới: trạng thái Rigbiendang của nhân vật cũ KHÔNG được ở
// lại (số cũ gây hiểu nhầm là kết quả của nhân vật mới — lỗi "trạng thái
// cũ": #rigbiendang-status + #rigbiendang-report giữ nguyên kết quả của
// nhân vật trước sau khi nhập nhân vật mới).
function rigbiendangResetForNewCharacter() {
  rigbiendangLastFix = null;
  rigbiendangLastMeasure = null;
  rigbiendangLastReport = '';
  rigbiendangPlaybackChecks.length = 0;
  rigbiendangEngineRepairedClips.clear();
  const statusEl = $('rigbiendang-status');
  if (statusEl) statusEl.textContent = t(lang(), 'rbdNotCheckedYet');
  const reportEl = $('rigbiendang-report');
  if (reportEl) reportEl.textContent = t(lang(), 'rbdNotChecked');
  const planEl = $('rigbiendang-plan');
  if (planEl) planEl.textContent = '';
  if (window.__rigbiendang) window.__rigbiendang.lastPlaybackCheck = null;
}

// Adapter cho ENGINE Auto AI (js/autogen-ai-fix.js): cùng callbacks với
// rigbiendangCtx() nhưng form/positions/height/boneNames là GETTER —
// attachAutoAi giữ MỘT ctx cho mọi lần bấm, nên giá trị tĩnh chụp lúc
// mount sẽ cũ sau khi nhập nhân vật mới; getter đo lại mỗi lần engine
// đọc. signal cũng là getter: mỗi lần bấm tạo AbortController mới, nút
// Hủy abort đúng lần chạy đó. onStatusUpdate cập nhật #rigbiendang-status
// bằng gates PASS/FAIL thật sau mỗi lần sửa.
function rigbiendangAutoAiCtx() {
  const ctx = rigbiendangCtx();
  return {
    ...ctx,
    get form() { return rigbiendangBodyForm(); },
    get positions() { return state.character ? (state.character.positionsFull || state.character.positions) : null; },
    get height() { return state.character ? state.character.height : null; },
    get boneNames() { return state.character ? state.character.bones : null; },
    get signal() { return rigbiendangAutoAiController ? rigbiendangAutoAiController.signal : null; },
    onStatusUpdate: (gates) => rigbiendangRefreshStatusFromGates(gates),
    planContainer: $('rigbiendang-plan'),
  };
}

// Chạy sửa bằng tay từ nút: ưu tiên engine Auto AI (attachAutoAi đã thay
// handle.run bằng runAutoAi), fallback fixDeformation thường của mount khi
// engine chưa gắn được. Chống bấm đúp (cờ + disable nút) vì runAutoAi của
// engine không có guard chống chạy chồng nhau; Hủy qua AbortController.
async function runRigbiendangAutoAi() {
  if (rigbiendangAutoAiRunning) return;
  if (!rigbiendangHandle || typeof rigbiendangHandle.run !== 'function') return;
  const btn = rigbiendangHandle.button;
  const cancelBtn = $('btn-rigbiendang-cancel');
  const statusEl = $('rigbiendang-status');
  rigbiendangAutoAiRunning = true;
  rigbiendangRunActive = true;
  if (btn) btn.disabled = true;
  if (cancelBtn) cancelBtn.hidden = false;
  if (statusEl) statusEl.textContent = t(lang(), 'rbdRunning');
  rigbiendangAutoAiController = new AbortController();
  try {
    const run = (typeof rigbiendangHandle.runAutoAi === 'function')
      ? rigbiendangHandle.runAutoAi : rigbiendangHandle.run;
    const res = await run();
    rigbiendangLastFix = res;
    rigbiendangRefreshStatus(res);
  } catch (e) {
    if (statusEl) statusEl.textContent = t(lang(), 'rbdError', { error: e && e.message ? e.message : e });
  } finally {
    rigbiendangAutoAiRunning = false;
    rigbiendangRunActive = false;
    rigbiendangAutoAiController = null;
    if (btn) btn.disabled = false;
    if (cancelBtn) cancelBtn.hidden = true;
  }
}

// Gắn nút bằng mount() của module (nút đúng tên "Rigbiendang", chú thích
// "Sửa biến dạng", công tắc "Tích vào Auto Gen" — cả 3 đều do module tạo,
// trang không tự vẽ lại để khỏi lệch contract). Sau mount, gắn engine
// Auto AI (js/autogen-ai-fix.js) bằng attachAutoAi lên handle trả về:
// nút bấm chạy autoFix (kế hoạch AI hiện ở #rigbiendang-plan + báo cáo),
// trạng thái PASS/FAIL thật cập nhật qua onStatusUpdate.
// LƯU Ý — vì sao KHÔNG dùng thẳng click handler của attachAutoAi:
// (Việc clone-replace nút trước khi attach vẫn giữ: cloneNode không sao
// chép listener nên nút mới chắc chắn không còn listener bubble của
// mount — hành vi không phụ thuộc vào việc trình duyệt nào chạy capture
// hay bubble trước ở target.)
// Đo thật trên Chromium headless-shell (probe-animation.js §0): listener
// capture đăng ký SAU vẫn chạy TRƯỚC listener bubble đăng ký trước ở
// target — nên dùng thẳng handler của attach cũng không chạy chồng với
// listener của mount. Lý do duy nhất dùng onclick guarded là runAutoAi
// của engine không có guard chống BẤM ĐÚP (2 lần bấm nhanh = 2 lần
// autoFix chồng nhau, cùng đo + cùng sửa một tư thế). Vì vậy lúc attach,
// handle.button được tạm đặt null để attach KHÔNG đăng ký click handler
// của nó; nút chạy qua runRigbiendangAutoAi() có cờ + disable + Hủy ở
// trên. attachAutoAi vẫn được dùng đúng contract của nó: thay handle.run
// bằng runAutoAi + hiện kế hoạch + onStatusUpdate.
async function mountRigbiendang() {
  const box = $('rigbiendang-box');
  if (!box) return;
  try {
    const mod = await loadRigbiendang();
    rigbiendangHandle = mod.mountRigbiendangButton(box, rigbiendangCtx());
    // Nút chạy qua runRigbiendangAutoAi() (guarded) — gắn NGAY, trước khi
    // import engine, để nút không bao giờ chết nếu import engine lỗi.
    const oldBtn = rigbiendangHandle.button;
    const newBtn = oldBtn.cloneNode(true);
    oldBtn.replaceWith(newBtn);
    rigbiendangHandle.button = newBtn;
    newBtn.onclick = () => { void runRigbiendangAutoAi(); };
    // Chỗ hiện kế hoạch AI (renderPlan vẽ vào đây, giữ lại sau khi chạy
    // xong thay vì bị báo cáo cuối ghi đè) + nút Hủy lần chạy tay.
    if (!$('rigbiendang-plan')) {
      const planEl = document.createElement('div');
      planEl.id = 'rigbiendang-plan';
      planEl.className = 'rigbiendang-report';
      box.appendChild(planEl);
    }
    if (!$('btn-rigbiendang-cancel')) {
      const cancelBtn = document.createElement('button');
      cancelBtn.id = 'btn-rigbiendang-cancel';
      cancelBtn.textContent = t(lang(), 'cancel');
      cancelBtn.hidden = true;
      cancelBtn.style.marginLeft = '6px';
      cancelBtn.onclick = () => { if (rigbiendangAutoAiController) rigbiendangAutoAiController.abort(); };
      box.appendChild(cancelBtn);
    }
    try {
      const engine = await import('./autogen-ai-fix.js');
      const btn = rigbiendangHandle.button;
      rigbiendangHandle.button = null; // bỏ qua click handler của attach (xem chú thích trên)
      engine.attachAutoAi(rigbiendangHandle, rigbiendangAutoAiCtx());
      rigbiendangHandle.button = btn;
      rigbiendangAutoAiMod = engine;
    } catch (e) {
      // Engine lỗi: nút vẫn chạy fixDeformation thường của mount (handle.run
      // gốc vẫn còn) — báo rõ trong dòng trạng thái thay vì im lặng.
      const statusEl = $('rigbiendang-status');
      if (statusEl) statusEl.textContent = t(lang(), 'rbdAutoAiNotAttached', { error: e.message || e });
    }
  } catch (e) {
    const btn = document.createElement('button');
    btn.id = 'btn-rigbiendang';
    btn.textContent = 'Rigbiendang';
    const note = document.createElement('span');
    note.className = 'rigbiendang-note';
    note.textContent = t(lang(), 'rbdNote');
    const label = document.createElement('label');
    label.className = 'rigbiendang-autogen';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.id = 'chk-rigbiendang-autogen';
    cb.onchange = () => { state.rigbiendangInAutoGen = !!cb.checked; };
    const cbText = document.createElement('span');
    cbText.textContent = t(lang(), 'rbdAutoGenLabel');
    label.append(cb, cbText);
    const report = document.createElement('div');
    report.className = 'rigbiendang-report';
    report.id = 'rigbiendang-report';
    report.textContent = t(lang(), 'rbdModuleMissing');
    btn.onclick = () => { report.textContent = t(lang(), 'rbdModuleMissing'); };
    box.append(btn, note, label, report);
  }
  const reportEl = $('rigbiendang-report');
  if (reportEl && typeof MutationObserver !== 'undefined') {
    new MutationObserver(() => { rigbiendangLastReport = reportEl.textContent || ''; }).observe(reportEl, { childList: true, characterData: true, subtree: true });
  }
}

// ---------- Guard biến dạng TRONG LÚC phát clip ----------
// Gắn vào ĐƯỜNG ĐỔI CLIP (mọi chỗ gọi viewer.play — kể cả clip ▶, ▶ Phát,
// Phát lại, mocap preview, retarget play) bằng cách bọc
// Viewer.prototype.play: sau khi phát, đo góc khớp thật so với góc clip ra
// lệnh tại thời điểm đó. KHÔNG sửa js/viewer.js (cấm) và KHÔNG phá fix
// resetPose đã có trong play() — guard chỉ ĐO + sửa phần còn lệch.
// Cách đo (tránh báo giả): khớp có track so với track tại thời điểm u;
// khớp không có track phải đứng ở tư thế nghỉ (play() đã resetPose).
// Ngưỡng lệch > 15° (DEFORM_DEG). Nghi ngờ -> đo xác nhận lần 2 sau
// 120ms (loại nhiễu lệch 1 khung hình ở clip nhanh) -> còn lệch mới sửa
// -> đo kiểm lần 3 sau 400ms. Sửa KHÔNG dừng phát: resetPose + snapshot
// lại base (baseRot/baseY) từ tư thế nghỉ — tick khung sau áp lại đúng
// track của clip đang phát (viewer.playing giữ nguyên).
// So sánh clip theo ID thay vì identity: tools/animation.html bọc
// Viewer.prototype.play BẰNG SCRIPT INLINE (quad-guard + adaptClipToRig
// trả về clip MỚI đã adapt) — script đó chạy trước khi app.js init()
// (DOMContentLoaded) nên wrapper của guard nhận clip GỐC còn playing.clip
// là bản ADAPT (cùng id, khác object). So identity làm guard return sớm
// mãi mãi (lastPlaybackCheck luôn null) — đo thật 2026-11-30:
// _rbdLastPlay.procClip === playing.clip là false dù cùng id basic_attack.
// Đo thật theo playing.clip (bản đang phát) mới đúng.
function rigbiendangSameClip(a, b) {
  return a === b || (a != null && b != null && a.id != null && a.id === b.id);
}
let rigbiendangGuardInstalled = false;
const rigbiendangPlaybackChecks = [];
const rigbiendangEngineRepairedClips = new Set(); // clip id đã sửa bằng
// engine 1 lần trong phiên (tránh lặp vô hạn sửa -> phát lại -> sửa…);
// reset khi nhập nhân vật mới (rigbiendangResetForNewCharacter).
function installPlaybackDeformGuard() {
  if (rigbiendangGuardInstalled) return;
  rigbiendangGuardInstalled = true;
  const origPlay = Viewer.prototype.play;
  // Kích hoạt kiểm tra theo KHUNG HÌNH (qua viewer.onTick) thay vì chỉ
  // dựa vào setTimeout: đo thực tế 2026-11-30 trên headless VM — timer
  // 500ms mất 9,5s mới chạy (throttle ~19x), rAF ~1fps, nên timer 400ms
  // cũng chậm. Trên máy thật/điện thoại rAF ~60fps nên 6 khung ≈ 0,1s.
  // tick() gọi onTick(dt) TRƯỚC khi áp track của khung đó, nên tư thế đo
  // được và p.time đều thuộc cùng một khung — không lệch 1 khung.
  // Timer 400ms giữ lại làm đường dự phòng; checkPlaybackDeformation
  // attempt 1 chống ghi trùng theo số thế hệ phát (guardLastGen).
  // QUAN TRỌNG (sửa 2026-11-30): mọi so sánh clip trong guard phải dùng
  // rigbiendangSameClip (theo id) — xem ghi chú ở helper đó: playing.clip
  // là bản adapt, khác object với procClip mà wrapper nhận.
  let guardPending = null; // { clip, frames } — lần phát đang chờ đo
  let guardLastGen = 0; // _rbdPlayGen đã đo attempt 1
  // Ghi đè attempt-1 trùng: timer + onTick có thể cùng kích cho 1 lần phát.
  const origCheck = checkPlaybackDeformation;
  Viewer.prototype.play = function (procClip, boneMap, opts) {
    const ret = origPlay.call(this, procClip, boneMap, opts);
    const clip = procClip;
    // Giữ lại tham số phát để lần sửa bằng engine có thể phát LẠI đúng
    // clip/boneMap/opts sau khi sửa xong. Đếm thế hệ phát: engine dừng
    // phát (viewer.stop) trong lúc sửa nên không thể dựa vào
    // viewer.playing để biết user có đổi clip giữa chừng không — số này
    // chỉ tăng khi có lần play() mới.
    this._rbdLastPlay = { procClip, boneMap, opts };
    this._rbdPlayGen = (this._rbdPlayGen || 0) + 1;
    setTimeout(() => checkPlaybackDeformation(this, clip, 1), 400);
    guardPending = { clip, frames: 0 };
    return ret;
  };
  // Bọc checkPlaybackDeformation để attempt 1 chỉ ghi 1 lần mỗi thế hệ phát.
  checkPlaybackDeformation = function (viewer, clip, attempt) {
    if (attempt === 1) {
      const gen = viewer._rbdPlayGen || 0;
      if (gen === guardLastGen) return;
      guardLastGen = gen;
    }
    return origCheck(viewer, clip, attempt);
  };
  // app.js không dùng viewer.onTick (chỉ advanced-animation/blender-addons
  // mới dùng) nên nối an toàn; vẫn gọi lại handler cũ nếu có.
  const prevOnTick = viewer.onTick;
  viewer.onTick = (dt) => {
    if (typeof prevOnTick === 'function') prevOnTick(dt);
    if (!guardPending) return;
    const p = viewer.playing;
    if (!p || !rigbiendangSameClip(p.clip, guardPending.clip)) { guardPending = null; return; }
    guardPending.frames++;
    if (guardPending.frames >= 6 || (p.time && p.time > 0.05)) {
      const clip = guardPending.clip;
      guardPending = null;
      checkPlaybackDeformation(viewer, clip, 1);
    }
  };
}
function rigbiendangPlaybackDeviations(viewer, clip) {
  const p = viewer.playing;
  if (!p || !rigbiendangSameClip(p.clip, clip) || !viewer.model) return null;
  const R2D = 180 / Math.PI;
  const devs = [];
  const u = Math.min(1, Math.max(0, p.time / p.clip.duration));
  // (a) Khớp có track: góc thật so với góc clip ra lệnh tại u.
  for (const tr of p.clip.tracks || []) {
    const bone = p.boneMap[tr.bone];
    if (!bone || tr.unit === 'm' || !tr.times || !tr.times.length) continue;
    const idx = Math.min(tr.times.length - 1, Math.floor(u * (tr.times.length - 1)));
    const val = tr.values[idx];
    const base = bone.userData.baseRot || [0, 0, 0];
    const ai = tr.axis === 'x' ? 0 : tr.axis === 'y' ? 1 : 2;
    const expected = base[ai] + val * (Math.PI / 180);
    const actual = bone.rotation[tr.axis];
    let dev = Math.abs(actual - expected) * R2D;
    if (dev > 180) dev = 360 - dev;
    if (dev > rigbiendangDeg()) devs.push({ bone: tr.bone, name: bone.name, dev: Math.round(dev * 10) / 10, kind: 'track' });
  }
  // (b) Khớp KHÔNG có track: phải đứng ở tư thế nghỉ.
  // So theo XƯƠNG (object), không theo tên key: boneMap chứa cùng 1 xương
  // dưới 2 key (armL + frontLegL, legL + hindLegL, foreArmL + frontForeL,
  // calfL + hindCalfL — extendBoneMap gộp cả 2 bộ key, xem packs.js
  // CLIP_BONE_KEY_CANDIDATES: "sharing the bone is safe"). So theo key thì
  // chuyển động đúng của clip (tay/chân đung đưa 20–40° lúc chạy) bị tưởng
  // là biến dạng của khớp "untracked" — đo thật 2026-11-30: basic_run
  // attempt 1 = 24.3° (đúng đường cong swing 40° của clip), attempt 2 =
  // 40.9°. Xương đã được track dưới BẤT KỲ key nào thì bỏ qua ở mục này
  // (mục (a) đã so nó với lệnh clip); mỗi xương chỉ kiểm 1 lần.
  const trackedBones = new Set();
  for (const tr of p.clip.tracks || []) {
    const b = p.boneMap[tr.bone];
    if (b) trackedBones.add(b);
  }
  const checkedBones = new Set();
  const e = new THREE.Euler();
  for (const [key, bone] of Object.entries(p.boneMap || {})) {
    if (!bone || trackedBones.has(bone) || checkedBones.has(bone)) continue;
    checkedBones.add(bone);
    const rest = viewer.restPose.get(bone);
    if (!rest) continue;
    e.setFromQuaternion(rest.quaternion, 'XYZ');
    const dev = Math.hypot(
      Math.abs(bone.rotation.x - e.x) * R2D,
      Math.abs(bone.rotation.y - e.y) * R2D,
      Math.abs(bone.rotation.z - e.z) * R2D);
    if (dev > rigbiendangDeg()) devs.push({ bone: key, name: bone.name, dev: Math.round(dev * 10) / 10, kind: 'untracked' });
  }
  return { maxDev: devs.length ? Math.max(...devs.map((d) => d.dev)) : 0, joints: devs };
}
function repairPlaybackPose(viewer, playing) {
  viewer.resetPose();
  for (const b of Object.values(playing.boneMap || {})) {
    if (!b) continue;
    b.userData.baseY = b.position.y;
    b.userData.baseRot = [b.rotation.x, b.rotation.y, b.rotation.z];
  }
}
function checkPlaybackDeformation(viewer, clip, attempt) {
  const p = viewer.playing;
  if (!p || !rigbiendangSameClip(p.clip, clip) || !viewer.model) return;
  const measured = rigbiendangPlaybackDeviations(viewer, clip);
  if (!measured) return;
  const rec = {
    clip: clip.id || null, at: Date.now(), time: p.time,
    maxDev: measured.maxDev, joints: measured.joints,
    repaired: false, attempt,
  };
  rigbiendangPlaybackChecks.push(rec);
  if (window.__rigbiendang) window.__rigbiendang.lastPlaybackCheck = rec;
  // Đang có lần chạy Rigbiendang khác (nút tay / bước deform Auto Gen /
  // sửa bằng engine): chỉ GHI SỐ ĐO, không sửa chen ngang, không ghi đè
  // dòng trạng thái của lần chạy đó (lỗi "trạng thái bị giành": guard
  // viết "Đang phát …" đè lên "đang chạy Auto AI…" giữa chừng).
  if (rigbiendangRunActive) return;
  const statusEl = $('rigbiendang-status');
  if (!measured.joints.length) {
    // Sạch: ghi số thật mới nhất (không để text lần kiểm trước).
    if (statusEl) statusEl.textContent = t(lang(), 'rbdPlayingClean', { clip: clip.id || '', deg: measured.maxDev.toFixed(1) });
    return;
  }
  if (attempt === 1) {
    // Nghi ngờ — đo xác nhận lần 2 (loại nhiễu 1 khung hình ở clip nhanh).
    rec.suspect = true;
    setTimeout(() => checkPlaybackDeformation(viewer, clip, 2), 120);
    return;
  }
  if (attempt === 2) {
    repairPlaybackPose(viewer, p);
    rec.repaired = true;
    rec.repairedJoints = measured.joints.map((j) => j.name);
    if (statusEl) statusEl.textContent = t(lang(), 'rbdPlayingDeformed', { clip: clip.id || '', joints: measured.joints.map((j) => `${j.name} ${j.dev}°`).join(', ') });
    setTimeout(() => checkPlaybackDeformation(viewer, clip, 3), 400);
    return;
  }
  // attempt 3: kiểm sau sửa.
  if (!measured.joints.length) {
    if (statusEl) statusEl.textContent = t(lang(), 'rbdPlayingCleanAfter', { clip: clip.id || '', deg: measured.maxDev.toFixed(1) });
    return;
  }
  // Vẫn lệch sau sửa nhẹ: sửa bằng ENGINE (Auto AI) rồi phát lại — chỉ 1
  // lần cho mỗi clip (tránh lặp vô hạn), và chỉ khi clip này vẫn đang phát
  // (người dùng có thể đã đổi clip khác trong lúc chờ).
  const clipKey = clip.id || clip.name;
  if (!rigbiendangEngineRepairedClips.has(clipKey)) {
    rigbiendangEngineRepairedClips.add(clipKey);
    void repairPlaybackWithEngine(viewer, clip);
    return;
  }
  if (statusEl) {
    statusEl.textContent = t(lang(), 'rbdPlayingStillDeformed', { clip: clip.id || '', joints: measured.joints.map((j) => `${j.name} ${j.dev}°`).join(', ') });
  }
}

// Sửa biến dạng DAI DẲNG lúc phát clip bằng ENGINE Auto AI rồi phát lại.
// Vì sao không gọi engine ngay từ lần đo đầu: engine đo tư thế HIỆN TẠI
// so với rest — tư thế clip đang chạy luôn lệch xa rest (đó là hoạt ảnh,
// không phải biến dạng) — nên engine chỉ chạy khi sửa nhẹ (resetPose +
// căn lại base) đã thất bại 2 lần đo. Bước resetPose của engine dừng phát
// (viewer.stop) rồi đo lại; chỉ phát lại khi tư thế sau sửa đã sạch
// (không còn unfixable 'Còn lệch…'), nếu không thì báo thật và dừng.
// Lần chạy này KHÔNG có Hủy (chạy nền sau khi phát hiện lỗi) — ghi rõ ở
// báo cáo; người dùng vẫn Hủy được lần chạy tay / bước deform Auto Gen.
async function repairPlaybackWithEngine(viewer, clip) {
  const p = viewer.playing;
  if (!p || !rigbiendangSameClip(p.clip, clip)) return;
  const lastPlay = viewer._rbdLastPlay;
  if (!lastPlay || !rigbiendangSameClip(lastPlay.procClip, clip)) return;
  const genAtStart = viewer._rbdPlayGen || 0;
  const statusEl = $('rigbiendang-status');
  rigbiendangRunActive = true;
  if (statusEl) statusEl.textContent = t(lang(), 'rbdPlayingPersistent', { clip: clip.id || '' });
  let engine = rigbiendangAutoAiMod;
  try {
    if (!engine) engine = await import('./autogen-ai-fix.js');
  } catch (e) {
    rigbiendangRunActive = false;
    if (statusEl) statusEl.textContent = t(lang(), 'rbdAutoAiFailed', { error: e.message || e });
    return;
  }
  rigbiendangAutoAiMod = engine;
  const ctx = rigbiendangAutoAiCtx();
  ctx.afterClipChange = true;
  ctx.causeHint = 'pose-bake';
  let res = null;
  try {
    res = await engine.autoFix(ctx, {});
  } catch (e) {
    res = { fixed: false, rounds: 0, steps: [], gates: null, unfixable: [{ cause: 'unknown', reason: t(lang(), 'rbdAutoAiError', { error: e && e.message ? e.message : e }) }], cancelled: false };
  }
  rigbiendangLastFix = res;
  const stillDeformed = !!res && (res.deformedAfter === true
    || (Array.isArray(res.unfixable) && res.unfixable.some((u) => /Còn lệch/.test(String(u.reason || '')))));
  const rec = {
    clip: clip.id || null, at: Date.now(), engineRepair: true,
    engineFixed: !!(res && res.fixed), engineRounds: res ? res.rounds : null,
    stillDeformed,
  };
  rigbiendangPlaybackChecks.push(rec);
  if (window.__rigbiendang) window.__rigbiendang.lastPlaybackCheck = rec;
  if (!stillDeformed && (viewer._rbdPlayGen || 0) === genAtStart && !(viewer.playing && !rigbiendangSameClip(viewer.playing.clip, clip))) {
    // Chưa ai phát clip khác trong lúc engine chạy (engine dừng phát bằng
    // viewer.stop nên viewer.playing là null — đó là bình thường, không
    // phải user bấm Stop): phát lại clip từ đầu (play() resetPose lại —
    // guard sẽ đo lại sau 400ms).
    viewer.play(lastPlay.procClip, lastPlay.boneMap, lastPlay.opts || {});
    if (statusEl) statusEl.textContent = t(lang(), 'rbdPlayingRefixed', { clip: clip.id || '' });
  } else if (!stillDeformed) {
    // Người dùng đã đổi clip khác trong lúc engine chạy — không phát lại
    // clip cũ, chỉ cập nhật trạng thái bằng số thật.
    rigbiendangRefreshStatus(res);
  } else {
    rigbiendangRefreshStatus(res);
    if (statusEl) statusEl.textContent += t(lang(), 'rbdPressToFix');
  }
  rigbiendangRunActive = false;
}

// ---------- item 2 — Auto Gen — Chọn profile tốt nhất ----------
async function onAgsProfile() {
  if (!state.character) { toast(t(lang(), 'agsNoCharacter')); return; }
  const bar = agsBar();
  const controller = new AbortController();
  bar.onCancel = () => controller.abort();
  bar.start(3, t(lang(), 'agsProfileBtn'));
  agsResetRun();
  try {
    const input = collectTestRigInput();
    const profiles = ['basic35', 'standard64', 'advanced133'];
    const results = [];
    for (let i = 0; i < profiles.length; i++) {
      if (controller.signal.aborted) throw new Error('cancelled');
      const pid = profiles[i];
      bar.setProgress(i, 3, `Test Rig — ${pid}…`);
      await new Promise((r) => setTimeout(r, 0));
      const rig = generateRig(pid, input.height);
      const posByName = {};
      rig.joints.forEach((j) => { posByName[j.name] = j.position; });
      const segments = rig.joints.filter((j) => j.parent && posByName[j.parent])
        .map((j) => ({ a: posByName[j.parent], b: j.position, joint: j.name }));
      const m = await measureTestRigAsync({
        ...input,
        skinJoints: null, skinWeights: null,
        jointNames: rig.joints.map((j) => j.name),
        jointPositions: posByName, segments,
        mapping: state.mapping ? state.mapping.map : null,
      }, {
        signal: controller.signal,
        onProgress: ({ done, total }) => bar.setProgress(i + done / total, 3, `Test Rig — ${pid}…`),
      });
      const tr = scoreTestRig(m);
      results.push({ profileId: pid, label: rig.label, joints: rig.jointCount, score: tr.score, poses: m.poseChecks.passed, posesTotal: m.poseChecks.total });
      bar.setProgress(i + 1, 3, t(lang(), 'agsProfileResult', { profile: pid, score: tr.score, poses: m.poseChecks.passed, total: m.poseChecks.total }));
    }
    const winner = pickBestProfile(results);
    const comparison = profileComparisonRows(results);
    // Apply the winner through the same path as the Generate button
    // (re-binds the skin + rebuilds the mapping for the winner's bones),
    // then re-measure with the winner's own mapping.
    $('rig-profile-select').value = winner.profileId;
    onGenerateRig();
    bar.setLabel(t(lang(), 'agsRemeasureRig'));
    await onTestRig();
    bar.complete();
    const byId = {};
    results.forEach((r) => { byId[r.profileId] = r; });
    toast(t(lang(), 'agsProfileDone', { profile: winner.label, score: winner.score, poses: winner.poses, b: `${byId.basic35?.score ?? '?'}`, s: `${byId.standard64?.score ?? '?'}`, a: `${byId.advanced133?.score ?? '?'}` }));
    agsReport(agsTable(comparison.map((r) => [
      t(lang(), 'agsProfileRowLabel', { label: r.label, joints: r.joints }),
      `${t(lang(), 'agsProfileRowValue', { score: r.score, poses: r.poses, total: r.posesTotal })}${r.winner ? t(lang(), 'agsProfileWinner') : ` (${agsEsc(r.reason)})`}`,
    ])));
    renderAll();
  } catch (e) {
    if (e && e.message === 'cancelled') { bar.cancel(); toast(t(lang(), 'agsCancelled')); }
    else { bar.fail(String(e && e.message || e)); toast(t(lang(), 'importFailed', { msg: e.message })); }
    renderAll();
  }
}

// ---------- item 3 — Auto Gen — Sửa mapping (standalone) ----------
async function onAgsMapping() {
  if (!state.character) { toast(t(lang(), 'agsNoCharacter')); return; }
  if (!state.mapping) { toast(t(lang(), 'agsNoMapping')); return; }
  const highCount = state.mapping.warnings.filter((w) => w.level === 'High').length;
  if (!highCount) {
    toast(t(lang(), 'agsMappingNone'));
    agsReport(`<p>${agsEsc(t(lang(), 'agsMappingNone'))}</p>`);
    return;
  }
  const bar = agsBar();
  const controller = new AbortController();
  bar.onCancel = () => controller.abort();
  bar.start(highCount * 3, t(lang(), 'agsMappingBtn'));
  agsResetRun();
  try {
    const res = await runMappingFix({ signal: controller.signal, onCandidate: (done, total, label) => bar.setProgress(done, total, label) });
    bar.complete();
    if (res.skipped) {
      toast(t(lang(), 'agsMappingNone'));
      agsReport(`<p>${agsEsc(t(lang(), 'agsMappingNone'))}</p>`);
    } else {
      toast(t(lang(), 'agsMappingDone', { fixed: res.fixed.length, unresolved: res.unresolved.length }));
      agsReport(agsTable([
        ['Mapping', `${Math.round(res.beforeCoverage * 100)}% → ${Math.round(res.afterCoverage * 100)}%`],
        ...res.rows.map((r) => [`${r.role} → ${r.bone}`, `p95 ${r.p95 != null ? r.p95.toFixed(2) + '×' : '—'}${r.chosen ? t(lang(), 'agsChosen') : ''}`]),
        ...res.unresolved.map((u) => [u.role, t(lang(), 'agsMappingUnresolved', { reason: agsEsc(u.reason) })]),
      ]));
    }
    renderAll();
  } catch (e) {
    if (e && e.message === 'cancelled') { bar.cancel(); toast(t(lang(), 'agsCancelled')); }
    else { bar.fail(String(e && e.message || e)); toast(t(lang(), 'importFailed', { msg: e.message })); }
    renderAll();
  }
}

// Segments (parent -> child joint positions) for a joint list — the same
// parent->child construction collectTestRigInput uses for an unbound
// generated rig. Needed by the weights fix whenever the input has no
// segments (imported / bound rigs).
function segmentsFromJoints(joints) {
  const posByName = {};
  joints.forEach((j) => { posByName[j.name] = j.position; });
  return joints.filter((j) => j.parent && posByName[j.parent])
    .map((j) => ({ a: posByName[j.parent], b: j.position, joint: j.name }));
}

// ---------- item 5 — Auto Gen — Sửa trọng số theo biến dạng ----------
async function onAgsWeights() {
  if (!state.character) { toast(t(lang(), 'agsNoCharacter')); return; }
  const joints = currentRigJoints();
  if (!joints || !joints.length) { toast(t(lang(), 'agsNoRig')); return; }
  const bar = agsBar();
  const controller = new AbortController();
  bar.onCancel = () => controller.abort();
  bar.start(3, t(lang(), 'agsWeightsBtn'));
  agsResetRun();
  try {
    const input = collectTestRigInput();
    // collectTestRigInput only builds segments for an UNBOUND generated
    // rig: an imported rig (FBX) or a bound rig (after Auto Rig / Bind)
    // leaves input.segments null, and measureWeightsFix dereferences it
    // (countCrossRegion does segments.map) — that was the crash
    // "Cannot read properties of null (reading 'map')" on both paths.
    // Derive the segments from the current rig joints instead, so the
    // fix works on any rig; the real skin arrays are still used as-is.
    const segments = (input.segments && input.segments.length)
      ? input.segments
      : segmentsFromJoints(joints);
    // A generated rig carries no skin arrays (Test Rig measures it with
    // nearest-bone internally) — build the same nearest-bone skin here so
    // the fix has real arrays to reassign + smooth. Segment index ->
    // joint index via the segment's .joint name.
    let skinJoints = input.skinJoints, skinWeightsArr = input.skinWeights;
    if (!skinJoints) {
      bar.setProgress(0, 3, t(lang(), 'agsSkinNearest'));
      await new Promise((r) => setTimeout(r, 0));
      const triples = [];
      for (let i = 0; i < input.positions.length; i += 3) triples.push([input.positions[i], input.positions[i + 1], input.positions[i + 2]]);
      const sw = skinWeights(triples, segments);
      const jointIndex = {};
      input.jointNames.forEach((n, i) => { jointIndex[n] = i; });
      const n = input.positions.length / 3;
      skinJoints = new Array(n * 4).fill(0);
      skinWeightsArr = new Array(n * 4).fill(0);
      sw.weights.forEach((wl, vi) => {
        wl.slice(0, 4).forEach((e, k) => {
          const seg = segments[e.bone];
          skinJoints[vi * 4 + k] = seg ? (jointIndex[seg.joint] ?? 0) : 0;
          skinWeightsArr[vi * 4 + k] = e.w;
        });
      });
    }
    const rounds = [];
    let cur = { skinJoints, skinWeights: skinWeightsArr };
    for (let round = 1; round <= 3; round++) {
      if (controller.signal.aborted) throw new Error('cancelled');
      bar.setProgress(round - 1, 3, t(lang(), 'agsWeightsRound', { round }));
      await new Promise((r) => setTimeout(r, 0));
      const res = measureWeightsFix({ ...input, segments, skinJoints: cur.skinJoints, skinWeights: cur.skinWeights }, joints);
      rounds.push(res);
      cur = { skinJoints: res.skinJoints, skinWeights: res.skinWeights };
      bar.setProgress(round, 3, t(lang(), 'agsWeightsRoundDone', { round, p95: res.after.stretchP95 != null ? res.after.stretchP95.toFixed(2) : '?' }));
      if (!res.improved) break; // no improvement — stop and report
    }
    // Persist the fixed skin: generated rigs read it back through
    // state.rigAISkin (the custom-skin slot collectTestRigInput uses);
    // imported rigs get their THREE skin attributes rewritten.
    if (state.generatedRig) state.rigAISkin = { skinJoints: cur.skinJoints, skinWeights: cur.skinWeights };
    else applyRigToViewer(joints, cur.skinJoints, cur.skinWeights);
    const first = rounds[0];
    const last = rounds[rounds.length - 1];
    const worstBefore = first.worstRegions[0];
    bar.setLabel(t(lang(), 'agsRemeasureTestRig'));
    await onTestRig(); // re-measure through the normal path
    bar.complete();
    if (last.improved || rounds.length > 1) {
      toast(t(lang(), 'agsWeightsDone', { before: worstBefore ? worstBefore.p95.toFixed(2) : '?', after: last.worstRegions[0] ? last.worstRegions[0].p95.toFixed(2) : '?', rounds: rounds.length }));
    } else {
      toast(t(lang(), 'agsWeightsNoImprove', { rounds: rounds.length, p95: first.after.stretchP95 != null ? first.after.stretchP95.toFixed(2) : '?' }));
    }
    agsReport(agsTable([
      [t(lang(), 'agsReportWorstRegion'), worstBefore ? `${worstBefore.region}${t(lang(), 'agsReportWorstDetail', { p95: worstBefore.p95.toFixed(2), max: worstBefore.max.toFixed(2), n: worstBefore.n })}` : '—'],
      [t(lang(), 'agsReportWorstAfter'), last.worstRegions[0] ? `${last.worstRegions[0].region} (p95 ${last.worstRegions[0].p95.toFixed(2)}×)` : '—'],
      [t(lang(), 'agsReportReassigned'), `${last.reassigned}${t(lang(), 'agsCrossChain', { before: last.crossBefore?.count ?? last.crossBefore, after: last.crossAfter?.count ?? last.crossAfter })}`],
      [t(lang(), 'agsReportTestRig'), t(lang(), 'agsReportTestRigDetail', { before: first.before.score, after: last.after.score, pb: first.before.poses, pa: last.after.poses })],
      [t(lang(), 'agsReportRounds'), `${rounds.length}/3`],
    ]));
    renderAll();
  } catch (e) {
    if (e && e.message === 'cancelled') { bar.cancel(); toast(t(lang(), 'agsCancelled')); }
    else { bar.fail(String(e && e.message || e)); toast(t(lang(), 'importFailed', { msg: e.message })); }
    renderAll();
  }
}

// ---------- item 8 — Auto Gen — Mặt & ngón tay ----------
async function onAgsFace() {
  if (!state.character) { toast(t(lang(), 'agsNoCharacter')); return; }
  const bar = agsBar();
  bar.start(1, t(lang(), 'agsFaceBtn'));
  agsResetRun();
  try {
    const input = collectTestRigInput();
    const joints = currentRigJoints() || [];
    const jointPositions = {};
    joints.forEach((j) => { jointPositions[j.name] = j.position; });
    const res = autoGenFaceAndFingers({ positions: input.positions, height: input.height, jointPositions, mapping: input.mapping });
    // Advanced 133 already ships Jaw/Eye/Brow bones — do not duplicate them.
    const existing = new Set(joints.map((j) => j.name));
    const hasFace = ['Jaw', 'Eye_L', 'Eye_R', 'Brow_L', 'Brow_R'].some((n) => existing.has(n));
    const faceBones = hasFace ? [] : res.face.bones;
    const newBones = [...faceBones, ...res.fingersL.bones, ...res.fingersR.bones].filter((b) => !existing.has(b.name));
    let note = '';
    if (state.generatedRig && newBones.length) {
      state.generatedRig = { ...state.generatedRig, joints: [...state.generatedRig.joints, ...newBones] };
      state.character = { ...state.character, bones: state.generatedRig.joints.map((j) => j.name), jointCount: state.generatedRig.joints.length };
      note = t(lang(), 'agsFaceAttached');
    } else if (state.generatedRig) {
      note = t(lang(), 'agsFaceHasEnough');
    } else {
      note = t(lang(), 'agsFaceNeedRig');
    }
    bar.complete();
    toast(t(lang(), 'agsFaceDone', { n: newBones.length, face: faceBones.length, fl: res.fingersL.bones.length, fr: res.fingersR.bones.length, note }));
    agsReport(agsTable([
      [t(lang(), 'agsFaceRow'), `${res.face.confidence}${t(lang(), 'agsFaceRowDetail', { n: res.face.bones.length })}${hasFace ? t(lang(), 'agsFaceHas') : ''}`],
      [t(lang(), 'agsHandLeft'), res.fingersL.separable ? t(lang(), 'agsFingersCount', { n: res.fingersL.bones.length }) : agsEsc(res.fingersL.reason)],
      [t(lang(), 'agsHandRight'), res.fingersR.separable ? t(lang(), 'agsFingersCount', { n: res.fingersR.bones.length }) : agsEsc(res.fingersR.reason)],
    ]));
    renderAll();
  } catch (e) {
    bar.fail(String(e && e.message || e));
    toast(t(lang(), 'importFailed', { msg: e.message }));
    renderAll();
  }
}

// ---------- item 7 — Auto Gen — Locomotion (Đi/Chạy theo tham số) ----------
async function onAgsLocomotion() {
  if (!state.character) { toast(t(lang(), 'agsNoCharacter')); return; }
  const kind = $('ags-loco-kind').value || 'walk';
  const speed = parseFloat($('ags-loco-speed').value) || 1.4;
  const stride = parseFloat($('ags-loco-stride').value) || 0.6;
  const height = state.character.height || 1;
  const bar = agsBar();
  bar.start(1, t(lang(), 'agsLocomotionBtn'));
  agsResetRun();
  try {
    const clip = generateLocomotionClip({ kind, speed, strideLength: stride, height });
    const slide = measureFootSlide(clip, { speed, strideLength: stride, height, kind });
    if (state.mocapClips.some((c) => c.id === clip.id)) clip.id = `${clip.id}-${Date.now() % 100000}`;
    clip.source = 'locomotion';
    // The mocap library render refreshes every clip's targetBones from the
    // current mapping (renderMocapLibrary) — a clip without the targetBones
    // object crashes that refresh with "Cannot set properties of undefined
    // (setting 'hips')", AFTER the clip itself measured ĐẠT. Locomotion
    // clips are built outside the mocap importer, so initialise the
    // object here, pre-filled from the current mapping like importMocap
    // does (see js/mocap-import.js).
    clip.targetBones = {};
    {
      const m = state.mapping ? state.mapping.map : null;
      for (const [key, role] of Object.entries(KEY_TO_ROLE)) clip.targetBones[key] = (m && m[role]) || null;
    }
    // The library card renders importMocap-record fields for every clip
    // (mappedRoles / warnings / mappable / sourceFile): initialise them
    // so the card renders instead of throwing on the first missing field.
    // The clip drives 6 roles (hips, spine, both arms, both thighs).
    clip.mappable = true;
    clip.mappedRoles = ['hips', 'spine', 'upperArmL', 'upperArmR', 'thighL', 'thighR'];
    clip.unmappedRoles = [];
    clip.warnings = [];
    clip.sourceFile = 'locomotion';
    clip.sourceJointCount = (currentRigJoints() || []).length;
    state.mocapClips.push(clip);
    bar.complete();
    toast(t(lang(), 'agsLocoDone', { name: clip.name, kind: kind === 'run' ? t(lang(), 'agsLocoRun') : t(lang(), 'agsLocoWalk'), speed, stride, slide: slide.slideMax.toFixed(3) }));
    agsReport(agsTable([
      ['Clip', agsEsc(clip.name)],
      [t(lang(), 'agsLocoSlideMax'), t(lang(), 'agsLocoSlide', { slide: slide.slideMax.toFixed(4), verdict: slide.passed ? t(lang(), 'agsLocoPass') : t(lang(), 'agsLocoFail') })],
      [t(lang(), 'agsLocoVertical'), `${slide.verticalMax.toFixed(4)} m`],
      [t(lang(), 'agsLocoClearance'), `${slide.clearanceMin.toFixed(3)} m`],
    ]));
    renderAll();
  } catch (e) {
    bar.fail(String(e && e.message || e));
    toast(t(lang(), 'importFailed', { msg: e.message }));
    renderAll();
  }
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
      // Progress-bar retrofit: the same callback drives a bar. Step order
      // is the pipeline's own rec() order; the skin detail carries real
      // "done/total verts" for intra-step %.
      const bar = ensureProgressBar('autorig', $('auto-rig-status'));
      // Thứ tự bước THẬT của runAutoRigPipeline (js/auto-rig.js): 'form'
      // (dạng cơ thể) đứng giữa 'check' và 'neck'. Trước đây order thiếu
      // 'form' nên bước đó fail (thú 4 chân chưa có module) rơi vào
      // `idx < 0` và return sớm: thanh kẹt ở 1/11 ≈ 9% + đồng hồ vẫn
      // chạy — đúng lỗi "thanh neck-check kẹt 9%" ở ảnh user gửi (thực ra
      // là bước form chết, thanh dừng ở % của bước check vừa xong).
      const order = ['check', 'form', 'neck', 'prebind', 'generate', 'bind', 'verify', 'testrig', 'autogen', 'mapping', 'smoke', 'done'];
      const idx = order.indexOf(s.id);
      if (s.status === 'fail') {
        // Fail luôn dừng thanh, kể cả id bước lạ chưa có trong order (đề
        // phòng pipeline thêm bước mới) — không bao giờ để thanh kẹt ở %
        // cũ với đồng hồ vẫn chạy.
        bar.fail(s.detail || s.label);
        return;
      }
      if (idx < 0) return;
      if (s.status === 'run') {
        const m = /(\d+)\s*\/\s*(\d+)/.exec(s.detail || '');
        if (m && +m[2] > 0) bar.setProgress(idx + Math.min(1, +m[1] / +m[2]), order.length, `${s.label}: ${s.detail}`);
        // % về ĐẦU bước hiện tại để % luôn theo kịp tên bước, kể cả khi
        // bước không đo được phần trăm con (bản sửa lỗi kẹt 9% trước đây).
        else bar.setProgress(idx, order.length, `${s.label}: ${s.detail || ''}`);
      } else if (s.status === 'ok' || s.status === 'skip' || s.status === 'warn') {
        bar.setProgress(idx + 1, order.length, s.label);
        if (s.id === 'done') bar.complete();
      }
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
  // BOSS1-ACCURIG-FIX (lỗi 11): xóa cờ hủy cũ trước khi chạy — lần bấm
  // Hủy của lần chạy trước (hoặc lúc không có lần chạy nào) không được
  // giết lần chạy mới; cờ chỉ có ý nghĩa khi được đặt TRONG lần chạy này.
  lastAutoRigCancelled = false;
  clearBoneHeatCancel();
  shoulderBaseJoints = null;
  lastAppliedOffsets = null;
  const btn = $('btn-auto-rig');
  btn.disabled = true;
  // Progress-bar retrofit: start the 12-step bar before the pipeline runs
  // (12 = đúng thứ tự rec() của runAutoRigPipeline, xem autoRigApi).
  ensureProgressBar('autorig', $('auto-rig-status')).start(12, t(lang(), 'autoRigBtn'));
  const autoRigStatusEl = $('auto-rig-status');
  if (autoRigStatusEl) autoRigStatusEl.textContent = `${t(lang(), 'autoRigBtn')}…`;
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
    // Đai an toàn cho thanh: pipeline trả {ok:false} mà không rec() bước
    // fail nào (id bước mới chưa có trong order) thì thanh vẫn kẹt ở %
    // cũ — fail tường minh ở đây. Đã fail qua callback thì fail() là
    // no-op; không truyền message để giữ nguyên nhãn bước lỗi đã ghi.
    if (report && !report.ok) ensureProgressBar('autorig', $('auto-rig-status')).fail();
  } catch (e) {
    // BOSS1-ACCURIG-FIX (lỗi 11): Hủy thật — Bone Heat bị hủy giữa chừng
    // (nút Hủy trên thanh) thì bar hiện "Đã hủy" thay vì "lỗi", và dòng
    // trạng thái + toast nói đã hủy (không phải lỗi chạy). bar.cancel()
    // gọi lại onCancel nên đặt lại cờ hủy — xóa ngay sau đó để cờ không
    // rò sang lần chạy sau (lần chạy sau tự xóa cờ khi bắt đầu).
    if (e && e.name === 'BoneHeatCancelled') {
      lastAutoRigCancelled = true;
      ensureProgressBar('autorig', $('auto-rig-status')).cancel();
      clearBoneHeatCancel();
      if (autoRigStatusEl) autoRigStatusEl.textContent = t(lang(), 'agsCancelled');
      toast(t(lang(), 'agsCancelled'));
    } else {
      // LỖI "thanh kẹt": trước đây catch chỉ toast — thanh tiến độ + dòng
      // trạng thái ở lại đúng %/nhãn lúc pipeline chết (nhìn như đang chạy
      // dở). Fail thanh + ghi rõ lỗi vào dòng trạng thái.
      ensureProgressBar('autorig', $('auto-rig-status')).fail(e.message || String(e));
      if (autoRigStatusEl) autoRigStatusEl.textContent = t(lang(), 'genericError', { error: e.message || e });
      toast(t(lang(), 'autoRigError', { error: e.message }));
    }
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
  // BOSS1-ACCURIG-FIX (lỗi 11): như onAutoRig — xóa cờ hủy cũ khi bắt đầu.
  clearBoneHeatCancel();
  const btn = $('btn-bind-mesh');
  btn.disabled = true;
  // Progress-bar retrofit: start the bar before the bind runs.
  ensureProgressBar('bind', $('bind-status')).start(1, t(lang(), 'bindBtn'));
  const bindStatusEl = $('bind-status');
  if (bindStatusEl) bindStatusEl.textContent = `${t(lang(), 'bindBtn')}…`;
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
        // Progress-bar retrofit: the skin detail carries real per-chunk
        // "done/total verts" — the bar fraction is that ratio (total 1).
        const bar = ensureProgressBar('bind', $('bind-status'));
        if (s.status === 'run') {
          const m = /(\d+)\s*\/\s*(\d+)/.exec(s.detail || '');
          if (m && +m[2] > 0) bar.setProgress(Math.min(1, +m[1] / +m[2]), 1, `${s.label}: ${s.detail}`);
          // Như thanh Auto Rig: chỉ setLabel sẽ để % kẹt ở giá trị cũ
          // trong khi tên bước đã đổi — vẽ 0% + nhãn bước hiện tại.
          else bar.setProgress(0, 1, `${s.label}: ${s.detail || ''}`);
        } else if (s.status === 'ok' || s.status === 'skip' || s.status === 'warn') {
          bar.setProgress(1, 1, s.label);
          bar.complete();
        } else if (s.status === 'fail') {
          bar.fail(s.detail || s.label);
        }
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
    // Đai an toàn cho thanh (như onAutoRig): {ok:false} mà không có bước
    // fail nào thì thanh kẹt — fail tường minh, đã fail thì là no-op.
    if (report && !report.ok) ensureProgressBar('bind', $('bind-status')).fail();
  } catch (e) {
    // BOSS1-ACCURIG-FIX (lỗi 11): Hủy thật (như onAutoRig) — xem ghi chú
    // ở catch của onAutoRig về bar.cancel() + xóa cờ ngay sau đó.
    if (e && e.name === 'BoneHeatCancelled') {
      ensureProgressBar('bind', $('bind-status')).cancel();
      clearBoneHeatCancel();
      if (bindStatusEl) bindStatusEl.textContent = t(lang(), 'agsCancelled');
      toast(t(lang(), 'agsCancelled'));
    } else {
      // Như onAutoRig: catch chỉ toast sẽ để thanh + dòng trạng thái kẹt ở
      // %/nhãn lúc chết — fail thanh + ghi rõ lỗi.
      ensureProgressBar('bind', $('bind-status')).fail(e.message || String(e));
      if (bindStatusEl) bindStatusEl.textContent = t(lang(), 'genericError', { error: e.message || e });
      toast(t(lang(), 'bindError', { error: e.message }));
    }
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
  // BOSS1-AUTOGEN89 (lỗi 9): dừng cả phát ảo, không để overlay nhảy múa
  // trong lúc xem tư thế tĩnh.
  stopVirtualPlayback();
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
  // Gate: Finalize locks a RIG. With no rig at all (fresh import, Auto Rig
  // never ran / failed) there is nothing to lock — the old code set the
  // flag and toasted success anyway ("Đã Finalize — rig đã khóa") on a
  // character with no rig. Returns false so the wizard can report the
  // real failure instead of the fake success.
  const joints = currentRigJoints();
  if (!joints || !joints.length) {
    toast(t(lang(), 'finalizeNoRig'));
    return false;
  }
  state.autoRigFinalized = true;
  if (dragSession) dragSession.disable();
  toast(t(lang(), 'calibrateFinalized'));
  renderAll();
  return true;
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
    // BOSS1-ACCURIG-FIX (lỗi 11): wizard đọc để phân biệt "bị hủy giữa
    // chừng" với "chưa chạy được" khi runPipeline() trả null.
    wasCancelled: () => lastAutoRigCancelled,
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
  const mapping = retargetMapping(); // target character's mapping when one is set
  const coverage = mapping ? mapping.coverage : 0;
  // H6: NO auto-accept. After a failing Test Rig (< 70) the user must press
  // "Vẫn chấp nhận bộ xương" first; Generate is blocked until then.
  if (state.testRig && !state.testRig.passed && !state.rigAccepted) {
    toast(t(lang(), 'testRigAcceptFirst', { score: state.testRig.score }));
    return;
  }
  state.retargetResults = generateRetarget(clips, {
    coverage,
    rigUsable: state.rigUsable,
    mapping, // unresolved REQUIRED roles (High) -> FAIL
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

// ---------- FBX / optimized exports ----------
// Lấy đúng bộ clip đã chấp nhận như onExportGLB (không viết lại logic chọn
// clip): ids -> procClips -> roleMap. Trả null khi chưa có gì để xuất.
function exportableSelection() {
  const ids = exportableClips(state.retargetResults, state.acceptedClipIds);
  if (!ids.length || !characterObj) return null;
  const pcs = ids.map((id) => resolveClip(null, id)?.procClip).filter(Boolean);
  const roleMap = state.mapping ? state.mapping.map : {};
  return { ids, pcs, roleMap };
}
function exportBaseName() {
  return (state.character?.name || 'character').replace(/\.[^.]+$/, '');
}
function exportExcludedList(ids) {
  return state.retargetResults.filter((r) => !ids.includes(r.clipId)).map((r) => `${r.clipId} (${r.status})`);
}
function exportManifestFor(ids, formatLabel) {
  state.exportManifest = buildManifest({ character: state.character, pack: getPack(state.selectedPackId), clipIds: ids, excluded: exportExcludedList(ids), format: formatLabel });
}

async function onExportFBX() {
  const sel = exportableSelection();
  if (!sel) { toast(t(lang(), 'nothingToExport')); return; }
  const bar = ensureProgressBar('export-fbx', $('btn-export-fbx'), { cancellable: true });
  const controller = new AbortController();
  bar.onCancel = () => controller.abort();
  bar.start(1, t(lang(), 'animExportFbx'));
  let blob = null;
  const out = await runSteps([
    { label: t(lang(), 'animExportFbx'), run: async ({ progress }) => {
      blob = await exportCharacterFBX(characterObj, sel.pcs, sel.roleMap, {
        signal: controller.signal,
        onProgress: (frac, sub) => progress(frac || 0, sub),
      });
      return blob;
    } },
  ], { bar, signal: controller.signal });
  if (out.cancelled) { toast(t(lang(), 'agsCancelled')); return; }
  if (out.error || !blob) { toast(String((out.error && out.error.message) || 'export failed')); return; }
  downloadBlob(blob, `${exportBaseName()}-animated.fbx`);
  exportManifestFor(sel.ids, 'FBX (mesh + skin + skeleton + animations)');
  bar.complete();
  toast(lang() === 'vi' ? `Đã xuất FBX với ${sel.ids.length} clip.` : `Exported FBX with ${sel.ids.length} clip(s).`);
}

// Báo cáo tối ưu: chỉ số thật từ report của module (không bịa số).
// report = { format, bytesBefore, bytesAfter, savedPct, maxDeviationDeg,
//   keysBefore, keysAfter, testRigBefore, testRigAfter, textureDownscaled, fallback }
function renderOptReport(report) {
  const el = $('export-opt-report');
  if (!el || !report) return;
  const vi = lang() === 'vi';
  const fmtBytes = (b) => (typeof b === 'number' ? `${(b / 1048576).toFixed(2)} MB (${b.toLocaleString('vi-VN')} B)` : '—');
  const fmtNum = (v, suffix = '') => (typeof v === 'number' ? `${v}${suffix}` : '—');
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const rows = [
    [vi ? 'Dung lượng' : 'Size', `${fmtBytes(report.bytesBefore)} → ${fmtBytes(report.bytesAfter)}`],
    [vi ? 'Giảm' : 'Saved', fmtNum(report.savedPct, ' %')],
    [vi ? 'Độ lệch khớp tối đa' : 'Max joint deviation', fmtNum(report.maxDeviationDeg, '°')],
    [vi ? 'Keyframe' : 'Keyframes', `${fmtNum(report.keysBefore)} → ${fmtNum(report.keysAfter)}`],
    [vi ? 'Test Rig trước / sau' : 'Test Rig before / after', `${fmtNum(report.testRigBefore)} → ${fmtNum(report.testRigAfter)}`],
    [vi ? 'Texture đã giảm' : 'Texture downscaled', report.textureDownscaled ? (vi ? 'Có' : 'Yes') : (vi ? 'Không' : 'No')],
  ];
  el.innerHTML = `<b>${vi ? 'Báo cáo tối ưu' : 'Optimization report'}</b> (${esc(report.format || '')})<br>` +
    rows.map(([k, v]) => `${esc(k)}: ${esc(v)}`).join('<br>') +
    (report.fallback ? `<br><b>${vi ? 'Đã trả về bản đầy đủ' : 'Fell back to the full file'}:</b> ${esc(report.fallback)}` : '');
  el.hidden = false;
}

async function onExportOptimized(format) {
  const sel = exportableSelection();
  if (!sel) { toast(t(lang(), 'nothingToExport')); return; }
  const isFbx = format === 'fbx';
  const key = isFbx ? 'export-fbx-opt' : 'export-glb-opt';
  const btnId = isFbx ? 'btn-export-fbx-opt' : 'btn-export-glb-opt';
  const labelKey = isFbx ? 'animExportFbxOpt' : 'animExportGlbOpt';
  const bar = ensureProgressBar(key, $(btnId), { cancellable: true });
  const controller = new AbortController();
  bar.onCancel = () => controller.abort();
  bar.start(1, t(lang(), labelKey));
  let result = null;
  const out = await runSteps([
    { label: t(lang(), labelKey), run: async ({ progress }) => {
      result = await exportOptimized({
        scene: characterObj, procClips: sel.pcs, roleBoneMap: sel.roleMap, format,
        options: {},
        onProgress: (frac, sub) => progress(frac || 0, sub),
        signal: controller.signal,
      });
      return result;
    } },
  ], { bar, signal: controller.signal });
  if (out.cancelled) { toast(t(lang(), 'agsCancelled')); return; }
  if (out.error || !result || !result.blob) { toast(String((out.error && out.error.message) || 'export failed')); return; }
  renderOptReport(result.report);
  downloadBlob(result.blob, result.filename || `${exportBaseName()}-optimized.${format}`);
  exportManifestFor(sel.ids, isFbx
    ? 'FBX (optimized; mesh + skin + skeleton + animations)'
    : 'GLB (optimized; mesh + materials + skin + skeleton + animations)');
  bar.complete();
  toast(lang() === 'vi'
    ? `Đã xuất ${isFbx ? 'FBX' : 'GLB'} tối ưu với ${sel.ids.length} clip.`
    : `Exported optimized ${format.toUpperCase()} with ${sel.ids.length} clip(s).`);
}
async function onExportGLBOptimized() { return onExportOptimized('glb'); }
async function onExportFBXOptimized() { return onExportOptimized('fbx'); }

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

function renderAll() { renderStatus(); renderSteps(); renderPacks(); renderClips(); renderInspector(); renderRetarget(); syncAcceptRigButton(); syncAutogenButtons(); syncNeckAutofixButton(); syncRigOverlay(); syncWeightPaintBones(); syncBindUndoButton(); syncVideomocapAutogenButton(); }

// ---------- init ----------
// === RIG EXTRA ===
// Rig nâng cao (docs/TOOLS-ROUND6-RIG-EXTRA.md). All pure logic lives in
// js/rig-*.js; this region is only wiring (status bar, downloads, viewer).
let rigxBaseJoints = null;   // rest-pose joints for pose / foot-roll ops
let rigxIkModes = {};        // limb -> 'ik' | 'fk'
let rigxIkDrag = null;       // {limb, chain, plane, active, lastError} while dragging
let rigxLastDiag = null;     // last health diagnosis
let rigxSpring = null;       // last spring chain def
let rigxRootMotionOn = true; // root motion toggle for playback
let rigxBarTimer = null;
const rigxBar = {
  startTime: 0,
  start(label) {
    const wrap = $('rigx-progress'); if (!wrap) return;
    this.startTime = Date.now(); wrap.hidden = false;
    $('rigx-bar').style.width = '0%';
    $('rigx-step').textContent = label;
    $('rigx-pct').textContent = '0%';
    $('rigx-time').textContent = t(lang(), 'rigxElapsed', { s: 0 });
    $('rigx-cancel').hidden = true; // Rig Extra ops are short + sync — nothing cancellable yet
    clearInterval(rigxBarTimer);
    rigxBarTimer = setInterval(() => {
      const el = $('rigx-time');
      if (el) el.textContent = t(lang(), 'rigxElapsed', { s: ((Date.now() - this.startTime) / 1000).toFixed(0) });
    }, 500);
  },
  set(frac, label) {
    const pct = Math.round(Math.max(0, Math.min(1, frac)) * 100);
    $('rigx-bar').style.width = pct + '%';
    $('rigx-pct').textContent = pct + '%';
    if (label) $('rigx-step').textContent = label;
  },
  complete(label) {
    this.set(1, label);
    clearInterval(rigxBarTimer);
    const el = $('rigx-time');
    if (el) el.textContent = t(lang(), 'rigxElapsed', { s: ((Date.now() - this.startTime) / 1000).toFixed(1) });
  },
};
function rigxStatus(key, vars) { const el = $('rigx-status'); if (el) el.textContent = t(lang(), key, vars); }
function rigxReport(html) { const el = $('rigx-report'); if (el) el.innerHTML = html; }
function rigxEsc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function rigxRequireRig() {
  const joints = currentRigJoints();
  if (!joints) { toast(t(lang(), 'rigxNeedRig')); return null; }
  return joints;
}
// Apply new joint positions AND refresh the rest-pose base (these ops
// change the rest pose itself: normalize, mirror, health-fix, rename,
// quadruped, spring). Pose / foot-roll / IK ops do NOT call this —
// they work on top of the base.
function rigxApplyJoints(joints) {
  applyRigToViewer(joints, null, null);
  rigxBaseJoints = joints.map((j) => ({ ...j, position: [...j.position] }));
  renderAll();
}
function rigxPoseBase() {
  const joints = currentRigJoints();
  if (!joints) return null;
  const names = joints.map((j) => j.name).join('|');
  if (!rigxBaseJoints || rigxBaseJoints.map((j) => j.name).join('|') !== names) {
    rigxBaseJoints = joints.map((j) => ({ ...j, position: [...j.position] }));
  }
  return rigxBaseJoints;
}
function rigxCharacterBBox() {
  if (!characterObj) return null;
  const box = characterWorldBBox(characterObj);
  if (!box || !box.min || !box.max) return null;
  return { min: box.min, max: box.max };
}
// --- IK / FK ---
function onRigxIk() {
  const joints = rigxRequireRig(); if (!joints) return;
  const limb = $('rigx-ik-limb').value;
  const style = detectChainStyle(joints);
  if (!style) { toast(t(lang(), 'rigxNoChain')); return; }
  const chain = CHAINS[style][limb];
  const mode = $('rigx-ik-mode').value;
  if (mode === 'ik') {
    const sw = fkToIkPose(joints, chain);
    if (sw.error) { toast(sw.error); return; }
    rigxIkModes[limb] = 'ik';
    applyRigToViewer(sw.joints, null, null); renderAll();
    rigxStatus('rigxIkOn', { limb, err: sw.endError.toFixed(4), deg: sw.maxAngleDeltaDeg.toFixed(2) });
  } else {
    const res = ikToFkPose(joints, chain);
    if (res.error) { toast(res.error); return; }
    rigxIkModes[limb] = 'fk';
    rigxStatus('rigxIkOff', { limb, x: res.endPosition[0].toFixed(2), y: res.endPosition[1].toFixed(2), z: res.endPosition[2].toFixed(2) });
  }
}
function onRigxIkDragToggle() {
  const joints = rigxRequireRig(); if (!joints) return;
  if (rigxIkDrag) {
    rigxIkDrag = null; viewer.controls.enabled = true;
    rigxStatus('rigxIkDragOff'); return;
  }
  const limb = $('rigx-ik-limb').value;
  const style = detectChainStyle(joints);
  if (!style) { toast(t(lang(), 'rigxNoChain')); return; }
  rigxIkDrag = { limb, chain: CHAINS[style][limb], active: false, plane: null, lastError: 0 };
  viewer.controls.enabled = false; // orbit off while dragging a handle
  rigxStatus('rigxIkDragHint', { limb });
}
function rigxIkPointerDown(e) {
  if (!rigxIkDrag || !viewer) return;
  const joints = currentRigJoints(); if (!joints) return;
  const end = joints.find((j) => j.name === rigxIkDrag.chain.end); if (!end) return;
  const rect = viewer.renderer.domElement.getBoundingClientRect();
  const v = new THREE.Vector3(end.position[0], end.position[1], end.position[2]).project(viewer.camera);
  const px = (v.x * 0.5 + 0.5) * rect.width, py = (-v.y * 0.5 + 0.5) * rect.height;
  if (Math.hypot(px - (e.clientX - rect.left), py - (e.clientY - rect.top)) > 40) return;
  const normal = new THREE.Vector3(); viewer.camera.getWorldDirection(normal);
  rigxIkDrag.plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal.negate(), new THREE.Vector3(end.position[0], end.position[1], end.position[2]));
  rigxIkDrag.active = true;
  viewer.renderer.domElement.setPointerCapture(e.pointerId);
}
function rigxIkPointerMove(e) {
  if (!rigxIkDrag || !rigxIkDrag.active || !viewer) return;
  const rect = viewer.renderer.domElement.getBoundingClientRect();
  const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
  const ray = new THREE.Raycaster(); ray.setFromCamera(ndc, viewer.camera);
  const hit = new THREE.Vector3();
  if (!ray.ray.intersectPlane(rigxIkDrag.plane, hit)) return;
  const joints = currentRigJoints(); if (!joints) return;
  const solved = applyIKToJoints(joints, rigxIkDrag.chain, [hit.x, hit.y, hit.z]);
  if (solved.error) return;
  rigxIkDrag.lastError = solved.endError;
  applyRigToViewer(solved.joints, null, null);
  syncRigOverlay();
  rigxStatus('rigxIkDragging', { limb: rigxIkDrag.limb, err: solved.endError.toFixed(4) });
}
function rigxIkPointerUp() {
  if (!rigxIkDrag || !rigxIkDrag.active) return;
  rigxIkDrag.active = false;
  renderAll();
  rigxStatus('rigxIkDragDone', { limb: rigxIkDrag.limb, err: (rigxIkDrag.lastError || 0).toFixed(4) });
}
// --- control rig + foot roll ---
function onRigxControl() {
  const joints = rigxRequireRig(); if (!joints) return;
  const cr = buildControlRig(joints);
  rigxReport(cr.controls.map((c) => `<div>${rigxEsc(c.label)} — ${rigxEsc(c.joint)} (${c.position.map((v) => v.toFixed(2)).join(', ')})</div>`).join(''));
  rigxStatus('rigxControlDone', { n: cr.controls.length, style: cr.style || '-' });
}
function onRigxFootRoll() {
  const base = rigxPoseBase(); if (!base) { toast(t(lang(), 'rigxNeedRig')); return; }
  const roll = parseFloat($('rigx-foot-roll').value) / 100;
  const { heelDeg, ballDeg, toeDeg } = footRollAngles(roll);
  const angles = {};
  for (const [foot, ball, toe] of [['Foot_L', 'Ball_L', 'Toe_L'], ['Foot_R', 'Ball_R', 'Toe_R'], ['LeftFoot', 'LeftToeBase', 'LeftToeBase'], ['RightFoot', 'RightToeBase', 'RightToeBase']]) {
    angles[foot] = [-heelDeg, 0, 0]; angles[ball] = [-ballDeg, 0, 0]; angles[toe] = [-toeDeg, 0, 0];
  }
  const res = applyPose(base, angles);
  applyRigToViewer(res.joints, null, null); renderAll();
  rigxStatus('rigxFootRollDone', { heel: heelDeg, ball: ballDeg, toe: toeDeg });
}
// --- quadruped ---
function onRigxQuad() {
  if (!state.character) { toast(t(lang(), 'rigxNeedCharacter')); return; }
  const bbox = rigxCharacterBBox();
  if (!bbox) { toast(t(lang(), 'rigxNeedCharacter')); return; }
  const det = detectQuadruped(bbox, state.character.positions || null);
  if (!det.isQuadruped) { rigxStatus('rigxQuadNotDetected', { ratio: det.ratio.toFixed(2), reason: det.reason }); return; }
  const size = [bbox.max[0] - bbox.min[0], bbox.max[1] - bbox.min[1], bbox.max[2] - bbox.min[2]];
  const height = size[1], length = Math.max(size[0], size[2]), width = Math.min(size[0], size[2]);
  const rig = generateQuadrupedRig(height, length, width);
  state.generatedRig = { profile: 'quadruped', label: rig.label, jointCount: rig.jointCount, height, joints: rig.joints };
  state.rigProfile = 'quadruped';
  state.rigUsable = true;
  state.rigStatus = 'RIGGED_NEEDS_MAPPING';
  state.character = { ...state.character, bones: rig.joints.map((j) => j.name), jointCount: rig.jointCount, skinnedMeshes: 1 };
  state.mapping = { map: quadrupedRoleMap(), coverage: 21 / 23, mapped: 21, warnings: [{ role: 'toeL', level: 'Medium', text: 'Toe L missing — quadrupeds have paws, no toes.' }, { role: 'toeR', level: 'Medium', text: 'Toe R missing — quadrupeds have paws, no toes.' }], ready: false, summary: '21/23 roles mapped (91%)' };
  state.mappingComplete = false;
  rigxBaseJoints = rig.joints.map((j) => ({ ...j, position: [...j.position] }));
  state.rigOverlayOn = true;
  renderAll();
  rigxStatus('rigxQuadDone', { n: rig.jointCount, ratio: det.ratio.toFixed(2) });
}
function syncRigExtraButtons() {
  const btn = $('btn-rigx-quad'); if (!btn) return;
  if (!state.character) { btn.disabled = true; return; }
  const bbox = rigxCharacterBBox();
  if (!bbox) { btn.disabled = true; return; }
  const det = detectQuadruped(bbox, state.character.positions || null);
  btn.disabled = !det.isQuadruped;
  btn.title = det.reason;
}
// --- normalize ---
function onRigxNormalize() {
  const joints = rigxRequireRig(); if (!joints) return;
  const target = parseFloat($('rigx-pose-target').value);
  const res = normalizeToPose(joints, target);
  if (res.error) { toast(res.error); return; }
  rigxApplyJoints(res.joints);
  rigxStatus('rigxNormalizeDone', { target, l0: res.before.armL === null ? '-' : res.before.armL.toFixed(1), l1: res.after.armL === null ? '-' : res.after.armL.toFixed(1), r0: res.before.armR === null ? '-' : res.before.armR.toFixed(1), r1: res.after.armR === null ? '-' : res.after.armR.toFixed(1) });
}
function onRigxHeight() {
  const joints = rigxRequireRig(); if (!joints) return;
  const res = normalizeHeight(joints, 1.0);
  if (res.error) { toast(res.error); return; }
  if (characterObj) characterObj.scale.multiplyScalar(res.scale);
  if (state.character && state.character.positions) {
    state.character.positions = state.character.positions.map((p) => [p[0] * res.scale, p[1] * res.scale, p[2] * res.scale]);
    state.character = { ...state.character, height: 1.0 };
  }
  rigxApplyJoints(res.joints);
  rigxStatus('rigxHeightDone', { s: res.scale.toFixed(3), before: res.before.toFixed(3), after: res.after.toFixed(3) });
}
// --- skin source (bound real skin > sampled nearest-bone) ---
function rigxGetSkin() {
  const joints = currentRigJoints();
  if (!joints) return null;
  if (state.autoRigBound && characterObj) {
    let mesh = null;
    characterObj.traverse((o) => { if (!mesh && o.isSkinnedMesh) mesh = o; });
    if (mesh && mesh.geometry.attributes.skinIndex && mesh.geometry.attributes.skinWeight) {
      const pos = mesh.geometry.attributes.position;
      const si = mesh.geometry.attributes.skinIndex, sw = mesh.geometry.attributes.skinWeight;
      const boneNames = mesh.skeleton.bones.map((b) => b.name);
      const positions = [], weights = [];
      for (let i = 0; i < pos.count; i++) {
        positions.push([pos.getX(i), pos.getY(i), pos.getZ(i)]);
        const ws = [];
        for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k); if (w > 0.001) ws.push({ bone: si.getComponent(i, k), w }); }
        weights.push(ws);
      }
      return { positions, weights, boneNames, source: 'bound' };
    }
  }
  const posByName = {}; joints.forEach((j) => { posByName[j.name] = j.position; });
  const segments = [], segNames = [];
  for (const j of joints) {
    if (j.parent && posByName[j.parent]) { segments.push({ a: posByName[j.parent], b: j.position }); segNames.push(j.name); }
  }
  const sampled = (state.character && state.character.positions) ? state.character.positions.slice(0, 4000) : [];
  if (!sampled.length) return { positions: [], weights: [], boneNames: segNames, source: 'none' };
  const skin = skinWeights(sampled, segments);
  return { positions: sampled, weights: skin.weights, boneNames: segNames, source: 'nearest-bone-sampled' };
}
// --- Blender export ---
function onRigxBlender() {
  const joints = rigxRequireRig(); if (!joints) return;
  rigxBar.start(t(lang(), 'rigxBlenderStep1'));
  const skin = rigxGetSkin();
  const script = buildBlenderScript(joints, { armatureName: 'Rig', meshObjectName: '', weightsFile: 'rig_weights.json' });
  rigxBar.set(0.5, t(lang(), 'rigxBlenderStep2'));
  downloadBlob(new Blob([script], { type: 'text/x-python' }), 'rig_blender.py');
  if (skin && skin.weights.length) downloadJson(buildWeightsJson(skin.weights, skin.boneNames), 'rig_weights.json');
  rigxBar.complete(t(lang(), 'rigxBlenderDone', { n: joints.length, w: skin ? skin.weights.length : 0 }));
  rigxStatus('rigxBlenderDone', { n: joints.length, w: skin ? skin.weights.length : 0, source: skin ? skin.source : '-' });
  rigxReport(blenderUsageSteps().map((s) => `<div>${rigxEsc(s)}</div>`).join(''));
}
// --- mirror ---
function onRigxMirrorJoints() {
  const joints = rigxRequireRig(); if (!joints) return;
  const plane = findMidPlane(joints);
  if (!plane.ok) { rigxStatus('rigxMirrorNoPlane', { reason: plane.reason }); return; }
  const res = mirrorJoints(joints, plane.x0);
  rigxApplyJoints(res.joints);
  rigxStatus('rigxMirrorJointsDone', { n: res.pairs.length, before: res.maxDeltaBefore.toFixed(4), after: res.maxDeltaAfter.toFixed(6) });
}
function onRigxMirrorWeights() {
  const joints = rigxRequireRig(); if (!joints) return;
  const skin = rigxGetSkin();
  if (!skin || !skin.weights.length) { rigxStatus('rigxMirrorNoSkin'); return; }
  const plane = findMidPlane(joints);
  if (!plane.ok) { rigxStatus('rigxMirrorNoPlane', { reason: plane.reason }); return; }
  rigxBar.start(t(lang(), 'rigxMirrorStep1'));
  const res = mirrorWeights(skin.weights, skin.positions, skin.boneNames, plane.x0);
  rigxBar.set(0.7, t(lang(), 'rigxMirrorStep2'));
  // Write back only for a real bound skin; the sampled skin is advisory.
  if (skin.source === 'bound' && characterObj) {
    characterObj.traverse((o) => {
      if (!o.isSkinnedMesh || !o.geometry.attributes.skinIndex) return;
      const si = o.geometry.attributes.skinIndex, sw = o.geometry.attributes.skinWeight;
      for (let i = 0; i < si.count && i < res.weights.length; i++) {
        const ws = res.weights[i];
        const idx = [0, 0, 0, 0], wts = [0, 0, 0, 0];
        ws.slice(0, 4).forEach((e, k) => { idx[k] = e.bone; wts[k] = e.w; });
        si.setXYZW(i, idx[0], idx[1], idx[2], idx[3]);
        sw.setXYZW(i, wts[0], wts[1], wts[2], wts[3]);
      }
      si.needsUpdate = true; sw.needsUpdate = true;
    });
  }
  rigxBar.complete(t(lang(), 'rigxMirrorWeightsDone', { n: res.mirrored }));
  rigxStatus('rigxMirrorWeightsDone', {
    before: res.asymmetryBefore === null ? '-' : res.asymmetryBefore.toFixed(4),
    after: res.asymmetryAfter === null ? '-' : res.asymmetryAfter.toFixed(4),
    n: res.mirrored, note: res.note,
  });
}
// --- poses ---
const RIGX_SNAP_KEY = 'demo3d.rig-pose-snapshots-v1';
function rigxSnapshots() { try { return JSON.parse(localStorage.getItem(RIGX_SNAP_KEY) || '{}'); } catch { return {}; } }
function refreshRigxPoseSelect() {
  const sel = $('rigx-pose-select'); if (!sel) return;
  const items = listPoses(localStorage);
  const snaps = rigxSnapshots();
  sel.innerHTML = items.map((p) => `<option value="${rigxEsc(p.id)}">${rigxEsc(p.label)}</option>`).join('')
    + Object.keys(snaps).map((n) => `<option value="snap:${rigxEsc(n)}">${rigxEsc(n)} (snapshot)</option>`).join('');
}
// Rebuild the spring-anchor select from the CURRENT joint names: after a
// rename (e.g. to Rigify) the old names ('Head', 'Chest') no longer exist,
// so the static HTML options would point at nothing and adding a spring
// failed with "anchor not found". Keeps the current anchor when its name
// still exists (matched case-insensitively, so 'Head' follows to 'head').
function refreshRigxSpringAnchor() {
  const sel = $('rigx-spring-anchor'); if (!sel) return;
  const prev = (sel.value || '').toLowerCase();
  const joints = currentRigJoints();
  if (!joints || !joints.length) {
    sel.innerHTML = '<option value="Head">' + rigxEsc(t(lang(), 'rigxSpringHead')) + '</option><option value="Chest">' + rigxEsc(t(lang(), 'rigxSpringChest')) + '</option>';
    return;
  }
  const names = joints.map((j) => j.name);
  const isAnchor = (n) => /head|neck|chest|spine|hair|pony|cloak|hood/i.test(n);
  const candidates = names.filter(isAnchor);
  const list = candidates.length ? candidates : names;
  sel.innerHTML = list.map((n) => `<option value="${rigxEsc(n)}">${rigxEsc(n)}</option>`).join('');
  const keep = list.find((n) => n.toLowerCase() === prev);
  sel.value = keep || list[0];
}
function onRigxPoseApply() {
  const base = rigxPoseBase(); if (!base) { toast(t(lang(), 'rigxNeedRig')); return; }
  const id = $('rigx-pose-select').value;
  if (id.startsWith('snap:')) {
    const snap = rigxSnapshots()[id.slice(5)];
    if (!snap) { toast(t(lang(), 'rigxPoseMissing')); return; }
    const res = applySnapshot(base, snap);
    applyRigToViewer(res.joints, null, null); renderAll();
    rigxStatus('rigxPoseApplied', { name: id.slice(5), n: res.applied });
    return;
  }
  const angles = getPoseAngles(localStorage, id);
  if (!angles) { toast(t(lang(), 'rigxPoseMissing')); return; }
  const res = applyPose(base, angles);
  applyRigToViewer(res.joints, null, null); renderAll();
  rigxStatus('rigxPoseApplied', { name: id, n: res.applied.length });
}
function onRigxPoseSave() {
  const joints = rigxRequireRig(); if (!joints) return;
  const name = $('rigx-pose-name').value.trim();
  if (!name) { toast(t(lang(), 'rigxPoseNameNeeded')); return; }
  const snaps = rigxSnapshots();
  snaps[name] = snapshotPose(joints);
  localStorage.setItem(RIGX_SNAP_KEY, JSON.stringify(snaps));
  refreshRigxPoseSelect();
  rigxStatus('rigxPoseSaved', { name });
}
// --- presets ---
function onRigxRename() {
  const joints = rigxRequireRig(); if (!joints) return;
  const presetId = $('rigx-preset-select').value;
  const roleMap = (state.mapping && state.mapping.map) || autoMap(joints.map((j) => j.name)).map;
  const res = renameJointsToStandard(joints, roleMap, presetId);
  if (res.error) { toast(res.error); return; }
  rigxApplyJoints(res.joints);
  state.mapping = autoMap(res.joints.map((j) => j.name));
  state.mappingComplete = state.mapping.ready;
  renderAll();
  refreshRigxSpringAnchor(); // renamed joints: the spring anchor list must follow
  rigxReport(res.table.map((row) => `<div>${rigxEsc(row.old)} → ${rigxEsc(row.new)}${row.mapped ? '' : ' (' + t(lang(), 'rigxKept') + ')'}</div>`).join(''));
  rigxStatus('rigxRenameDone', { n: res.mappedCount, total: res.table.length, un: res.unmapped.length, col: res.collisions.length });
}
// --- health ---
function onRigxHealth() {
  const joints = rigxRequireRig(); if (!joints) return;
  const height = state.character ? state.character.height : 1.0;
  const diag = diagnoseRig(joints, height);
  rigxLastDiag = diag;
  rigxReport(diag.issues.length
    ? diag.issues.map((i) => `<div>[${i.severity}] ${rigxEsc(i.bone)} — ${rigxEsc(i.detail)}${i.fixable ? ' (' + t(lang(), 'rigxFixable') + ')' : ''}</div>`).join('')
    : t(lang(), 'rigxHealthNone'));
  rigxStatus('rigxHealthDone', { score: diag.score, h: diag.counts.High, m: diag.counts.Medium, l: diag.counts.Low });
}
function onRigxHealthFix() {
  const joints = rigxRequireRig(); if (!joints) return;
  if (!rigxLastDiag) onRigxHealth();
  const res = autoFixRig(joints, rigxLastDiag.issues);
  rigxApplyJoints(res.joints);
  const re = diagnoseRig(res.joints, state.character ? state.character.height : 1.0);
  rigxLastDiag = re;
  rigxStatus('rigxHealthFixed', { n: res.fixed.length, score: re.score });
  rigxReport(res.fixed.map((f) => `<div>${rigxEsc(f.id)}: ${rigxEsc(f.bone)} — ${rigxEsc(f.before)} → ${rigxEsc(f.after)}</div>`).join(''));
}
// --- spring ---
function onRigxSpring() {
  const joints = rigxRequireRig(); if (!joints) return;
  const anchor = $('rigx-spring-anchor').value;
  const res = addSpringChain(joints, anchor, { count: 3, linkLength: 0.08 });
  if (res.error) { toast(res.error); return; }
  rigxSpring = res.spring;
  rigxApplyJoints(res.joints);
  rigxStatus('rigxSpringDone', { n: res.spring.joints.length, anchor });
}
function onRigxSpringPreview() {
  if (!rigxSpring) { onRigxSpring(); if (!rigxSpring) return; }
  const est = estimateSwing(rigxSpring, 0.1, 2, 2, 24);
  rigxStatus('rigxSpringPreview', { swing: (est.maxSwing * 100).toFixed(1), deg: est.maxSwingDeg.toFixed(1) });
}
// --- root motion ---
function rigxCurrentProcClip() {
  const clipId = state.previewClipId || [...state.selectedClipIds][0];
  if (!clipId) return null;
  const r = resolveClip(state.selectedPackId, clipId);
  return r ? r.procClip : null;
}
function onRigxRootMotion() {
  const proc = rigxCurrentProcClip();
  if (!proc) { toast(t(lang(), 'rigxRootMotionNone')); return; }
  const rm = extractRootMotion(proc);
  if (!rm.measured) { rigxStatus('rigxRootMotionNone'); rigxReport(`<div>${rigxEsc(rm.reason || '')}</div>`); return; }
  rigxStatus('rigxRootMotionDone', { dist: rm.totalDistance.toFixed(2), net: rm.netDisplacement.toFixed(2), dir: rm.directionDeg.toFixed(0), speed: rm.avgSpeed.toFixed(2), dur: rm.duration.toFixed(2) });
}
function onRigxRootMotionToggle() {
  rigxRootMotionOn = $('rigx-rootmotion-on').checked;
  const clipId = state.previewClipId;
  if (!clipId || !characterObj || !state.mapping) return;
  const r = resolveClip(state.selectedPackId, clipId);
  if (!r) return;
  const playable = rigxRootMotionOn ? r.procClip : bakeRootMotionOff(r.procClip).clip;
  viewer.play(playable, boneMapForPlayback(), { loop: $('opt-loop').checked, speed: parseFloat($('speed-select').value) });
  rigxStatus(rigxRootMotionOn ? 'rigxRootMotionOn' : 'rigxRootMotionOff');
}

function init() {
  viewer = new Viewer($('viewport'));
  window.__demo3dViewer = viewer; // debug/test hook (browser tests read the overlay state)
  // Rigbiendang: guard biến dạng lúc phát clip (bọc Viewer.prototype.play)
  // + mount nút (js/rigbiendang.js) vào #rigbiendang-box. Hook test cho
  // browser tests: window.__rigbiendang (xem mountRigbiendang).
  installPlaybackDeformGuard();
  window.__rigbiendang = {
    version: 1,
    handle: () => rigbiendangHandle,
    lastFix: () => rigbiendangLastFix,
    lastReport: () => rigbiendangLastReport,
    lastMeasure: () => rigbiendangLastMeasure,
    playbackChecks: rigbiendangPlaybackChecks,
    lastPlaybackCheck: null,
    form: rigbiendangBodyForm,
    autoGenEnabled: () => !!state.rigbiendangInAutoGen,
    autoAi: () => !!rigbiendangAutoAiMod, // engine Auto AI đã gắn lên nút?
    runAutoAi: () => runRigbiendangAutoAi(), // chạy sửa bằng tay (probe)
    engineRepairedClips: rigbiendangEngineRepairedClips,
  };
  mountRigbiendang();
  $('file-input').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) onImportFile(f); });
  $('btn-import').onclick = () => $('file-input').click();
  // BOSS1-BLEND-FIX: dedicated .blend button + its own hidden input
  // (the main #file-input also accepts .blend and routes it the same way).
  $('btn-import-blend').onclick = () => $('blend-file-input').click();
  $('blend-file-input').addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (f) onBlendFile(f);
    e.target.value = ''; // allow re-reading the same file
  });
  // Target character: its OWN hidden input (never the main #file-input) +
  // a status line next to the button. Importing a target must not swap
  // the main character (the old wiring did exactly that).
  const targetInput = document.createElement('input');
  targetInput.type = 'file';
  targetInput.id = 'target-file-input';
  targetInput.accept = '.glb,.gltf,.fbx,.blend';
  targetInput.hidden = true;
  document.body.appendChild(targetInput);
  targetInput.addEventListener('change', (e) => { const f = e.target.files[0]; if (f) onImportTargetFile(f); e.target.value = ''; });
  $('btn-import-target').onclick = () => targetInput.click();
  const targetStatus = document.createElement('span');
  targetStatus.id = 'target-status';
  targetStatus.className = 'status';
  targetStatus.hidden = true;
  $('btn-import-target').after(targetStatus);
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
  $('btn-videomocap-autogen').onclick = onVideomocapAutogen;
  $('btn-videomocap-extract-now').onclick = extractPendingVideos;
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
  // Reads the file for real: a retargeted GLB carries animations, so it
  // goes through the normal mocap import (loadCharacterFile + importMocap)
  // and its clips land in "Mocap của tôi" for the retarget flow — the old
  // handler only toasted the file name and never read or stored it.
  $('btn-upload-retarget-glb').onclick = () => $('retarget-glb-input').click();
  $('btn-import-retarget-glb').onclick = () => $('retarget-glb-input').click();
  $('retarget-glb-input').addEventListener('change', (e) => {
    const f = e.target.files[0];
    // BOSS1-BLEND-FIX: a .blend cannot be a retargeted GLB — info panel.
    if (f) {
      if (isBlendFile(f)) onBlendFile(f);
      else onMocapImport([f]);
    }
    e.target.value = ''; // allow re-importing the same file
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
  // Progress-bar retrofit (AccuRIG): the wizard renders .accurig-dot spans
  // with a `current` class; observe them and drive a step N/5 bar. Display
  // only — accurig-wizard.js is untouched.
  (() => {
    const panel = $('accurig-panel');
    if (!panel) return;
    const bar = ensureProgressBar('accurig', $('btn-accurig'));
    let started = false;
    let lastDone = 0, lastTotal = 0;
    const update = () => {
      if (panel.hidden) {
        started = false;
        if (lastTotal > 0 && lastDone >= lastTotal) bar.complete();
        return;
      }
      const dots = panel.querySelectorAll('.accurig-dot');
      if (!dots.length) return;
      let cur = 0;
      dots.forEach((d, i) => { if (d.classList && d.classList.contains('current')) cur = i; });
      if (!started) { bar.start(dots.length, 'AccuRIG'); started = true; }
      lastDone = cur + 1; lastTotal = dots.length;
      bar.setProgress(lastDone, lastTotal, t(lang(), 'agsAccurigStep', { done: lastDone, total: lastTotal }));
    };
    new MutationObserver(update).observe(panel, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
  })();
  // === AUTO-GEN SUITE === (one-click automations)
  $('btn-ags-master').onclick = onAgsMaster;
  $('btn-ags-retry').onclick = onAgsRetry;
  // BOSS1-AUTOGEN-APPLY (lỗi 14): in-flow accept, shown only on a
  // BLOCKED-only apply stop (see agsShowFail).
  $('btn-ags-accept').onclick = onAgsAccept;
  $('btn-ags-profile').onclick = onAgsProfile;
  $('btn-ags-mapping').onclick = onAgsMapping;
  $('btn-ags-weights').onclick = onAgsWeights;
  $('btn-ags-face').onclick = onAgsFace;
  $('btn-ags-locomotion').onclick = onAgsLocomotion;
  // === RIG EXTRA ===
  $('btn-rigx-ik').onclick = onRigxIk;
  $('btn-rigx-ik-drag').onclick = onRigxIkDragToggle;
  $('btn-rigx-control').onclick = onRigxControl;
  $('rigx-foot-roll').oninput = onRigxFootRoll;
  $('btn-rigx-quad').onclick = onRigxQuad;
  $('btn-rigx-normalize').onclick = onRigxNormalize;
  $('btn-rigx-height').onclick = onRigxHeight;
  $('btn-rigx-blender').onclick = onRigxBlender;
  $('btn-rigx-mirror-joints').onclick = onRigxMirrorJoints;
  $('btn-rigx-mirror-weights').onclick = onRigxMirrorWeights;
  $('btn-rigx-pose-apply').onclick = onRigxPoseApply;
  $('btn-rigx-pose-save').onclick = onRigxPoseSave;
  $('btn-rigx-rename').onclick = onRigxRename;
  $('btn-rigx-health').onclick = onRigxHealth;
  $('btn-rigx-health-fix').onclick = onRigxHealthFix;
  $('btn-rigx-spring').onclick = onRigxSpring;
  $('btn-rigx-spring-preview').onclick = onRigxSpringPreview;
  $('btn-rigx-rootmotion').onclick = onRigxRootMotion;
  $('rigx-rootmotion-on').onchange = onRigxRootMotionToggle;
  $('rigx-cancel').onclick = () => { rigxBar.complete(t(lang(), 'rigxCancelled')); };
  refreshRigxPoseSelect();
  refreshRigxSpringAnchor();
  syncRigExtraButtons();
  document.querySelector('[data-tab="rig"]')?.addEventListener('click', () => { syncRigExtraButtons(); refreshRigxPoseSelect(); refreshRigxSpringAnchor(); });
  if (viewer) {
    viewer.renderer.domElement.addEventListener('pointerdown', rigxIkPointerDown);
    viewer.renderer.domElement.addEventListener('pointermove', rigxIkPointerMove);
    viewer.renderer.domElement.addEventListener('pointerup', rigxIkPointerUp);
  }
  window.__rigExtra = { state, currentRigJoints, applyRigToViewer, syncRigExtraButtons, refreshRigxPoseSelect, quadDetect: (bbox, pos) => detectQuadruped(bbox, pos), getSpring: () => rigxSpring, getIkDrag: () => rigxIkDrag, getLastDiag: () => rigxLastDiag, getIkModes: () => rigxIkModes };
  // Cleanup filters (Rokoko-style): clip select is filled once from PACKS.
  const cleanupSel = $('cleanup-clip-select');
  if (cleanupSel) {
    cleanupSel.innerHTML = PACKS.map((p) => `<optgroup label="${p.label}">${p.clips.map((c) => `<option value="${c.id}">${c.name}</option>`).join('')}</optgroup>`).join('');
  }
  $('btn-apply-cleanup').onclick = onApplyCleanup;
  $('btn-export-bvh').onclick = () => onExportBVH($('cleanup-clip-select').value, []);
  window.__autoRig = { state, getReport: () => state.autoRigReport, getBindReport: () => state.bindReport, getBindUndo: () => bindUndoSnapshot, getTargetCharacter: () => state.targetCharacter || null, viewer: () => viewer, characterObj: () => characterObj, accurigWizard: () => accurigWizard, paintSession: () => paintSession, dragSession: () => dragSession };
  $('bone-search').oninput = renderInspector;
  $('btn-gen-retarget').onclick = onGenerateRetarget;
  $('btn-apply-selected').onclick = onApplySelected;
  $('btn-batch-retarget').onclick = onBatchRetarget;
  $('btn-check-deform').onclick = onCheckDeformation;
  $('btn-export-glb').onclick = onExportGLB;
  $('btn-export-fbx').onclick = onExportFBX;
  $('btn-export-glb-opt').onclick = onExportGLBOptimized;
  $('btn-export-fbx-opt').onclick = onExportFBXOptimized;
  $('btn-export-manifest').onclick = onExportManifest;
  $('btn-confirm-review').onclick = () => { reviewConfirmed = true; $('review-dialog').close(); onApplySelected(); };
  $('btn-cancel-review').onclick = () => $('review-dialog').close();
  // BOSS1-REVIEW-SCRUB (lỗi 7): preview the REVIEW clip on the target
  // mesh BEFORE Accept — the dialog has no other way to watch it.
  $('btn-preview-review').onclick = onPreviewReview;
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
  // BOSS1-REVIEW-SCRUB (lỗi 9): Stop / Phát lại mean "from 0" — a
  // pending scrub must not survive them into the next play.
  $('btn-stop').onclick = () => {
    // BOSS1-AUTOGEN89 (lỗi 9): Stop cũng dừng phát ảo + trả overlay về nghỉ.
    pendingSeek = null; viewer.stop(); stopVirtualPlayback();
    // BOSS1-REVIEW-SCRUB (lỗi 9, builder 8 tiếp nối): flip the card to
    // its retarget status NOW, not on the next 100 ms interval tick
    // (timers throttle ~19x headless — the old probe still read
    // "Đang chạy" 500 ms after Stop); and bump the play generation so
    // repairPlaybackWithEngine() (deform guard) cannot resurrect this
    // clip after the user stopped it — its replay gate only replays
    // when the generation is unchanged since the repair started.
    viewer._rbdPlayGen = bumpPlayGeneration(viewer._rbdPlayGen);
    syncClipCardStatus();
  };
  $('btn-replay').onclick = () => {
    if (state.previewClipId) { pendingSeek = null; viewer.stop(); previewClip(state.selectedPackId, state.previewClipId); }
  };
  $('speed-select').onchange = (e) => { if (viewer.playing) viewer.playing.speed = parseFloat(e.target.value); if (virtualPlaying) virtualPlaying.speed = parseFloat(e.target.value); };
  $('opt-loop').onchange = (e) => { if (viewer.playing) viewer.playing.loop = e.target.checked; if (virtualPlaying) virtualPlaying.loop = e.target.checked; };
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
  // BOSS1-WALK-FIX: playback diagnostics line next to the time label —
  // real fps + tick count + track coverage (played/total, skipped) — so
  // the user can see on the phone whether the loop runs at real speed
  // and whether any track is dropped. Created once, beside #time-label.
  let pbDiagEl = null;
  // BOSS1-REVIEW-SCRUB (lỗi 9): sync the timeline EVERY rAF tick, not
  // only on the 100 ms interval — the interval alone left the knob
  // frozen when timers throttled. Chained AFTER the deform guard's
  // onTick (installed at installPlaybackDeformGuard), never replacing
  // it: the previous handler still runs first.
  const prevOnTick = viewer.onTick;
  viewer.onTick = (dt) => {
    if (typeof prevOnTick === 'function') prevOnTick(dt);
    syncTimelineUI();
    // BOSS1-AUTOGEN89 (lỗi 9): tick phát ảo — tiến thời gian + pose overlay.
    tickVirtualPlayback(dt);
  };
  setInterval(() => {
    const p = viewer.playing;
    syncTimelineUI();
    syncClipCardStatus();
    // BOSS1-AUTOGEN89 (lỗi 9): dòng chẩn đoán cũng đọc diag của phát ảo.
    if (!p && !virtualPlaying) return;
    const c = p ? p.clip : virtualPlaying.clip;
    if (!pbDiagEl) {
      pbDiagEl = document.createElement('span');
      pbDiagEl.id = 'playback-diag';
      pbDiagEl.className = 'status';
      const tl = $('time-label');
      if (tl && tl.parentNode) tl.parentNode.insertBefore(pbDiagEl, tl.nextSibling);
    }
    if (pbDiagEl) {
      // BOSS1-AUTOGEN89 (lỗi 9): phát ảo đọc diag ảo (coverage rig ảo).
      const d = (p ? p.diag : virtualPlaying.diag) || { played: 0, total: 0, skipped: 0 };
      pbDiagEl.textContent = t(lang(), 'pbDiag', { fps: Math.round(viewer.fps || 0), tick: viewer.tickCount || 0, played: d.played, total: d.total, skipped: d.skipped });
    }
  }, 100);
  // BOSS1-REVIEW-SCRUB (lỗi 9): REAL seek. The old handler only set
  // viewer.playing.time while playing and updated nothing else, so a
  // stopped scrub changed the slider value alone. input = live drag
  // (pose + label follow immediately); change = commit on release /
  // keyboard; Home/End jump to the ends (range inputs do not reliably
  // fire input for Home in every browser, so handle the keys here).
  const tlEl = $('timeline');
  tlEl.addEventListener('pointerdown', () => { timelineScrubbing = true; });
  const endScrub = () => { timelineScrubbing = false; syncTimelineUI(); };
  tlEl.addEventListener('pointerup', endScrub);
  tlEl.addEventListener('blur', endScrub);
  tlEl.addEventListener('input', (e) => { timelineScrubbing = true; scrubToTimeline((e.target.valueAsNumber ?? Number(e.target.value)) / 100); });
  tlEl.addEventListener('change', (e) => { scrubToTimeline((e.target.valueAsNumber ?? Number(e.target.value)) / 100); endScrub(); });
  tlEl.addEventListener('keydown', (e) => {
    if (e.key === 'Home') { e.preventDefault(); timelineScrubbing = true; scrubToTimeline(0); endScrub(); }
    else if (e.key === 'End') { e.preventDefault(); timelineScrubbing = true; scrubToTimeline(1); endScrub(); }
  });
  applyI18n(state.lang);
  renderAll();
}
document.addEventListener('DOMContentLoaded', init);
