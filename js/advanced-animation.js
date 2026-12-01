// advanced-animation.js — trang Animation nâng cao (4 trụ cột).
// Chạy local trong trình duyệt. VI trực tiếp trong file này (không sửa js/i18n.js).
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { Viewer } from '../js/viewer.js';
import { loadCharacterFile } from '../js/import.js';
import { generateRig, checkNeckHeadGeometry } from '../js/rig.js';
import { computeNeckAutofix } from '../js/neck-autofix.js';
import { collectCharacterMeshes, computeSkinForCharacter, bindRealBones, normalizeMeshTransforms, characterWorldBBox } from '../js/auto-rig.js';
import { generateProceduralClip, PACKS } from '../js/packs.js';
import { detectQuadruped } from '../js/rig-quadruped.js';
import { advanimClipForm, advanimCanPlay } from '../js/advanced-animation-form.js';
import { adaptClipForPage } from '../js/advanced-animation-adapt.js';
import { chooseRigMapping } from '../js/advanced-animation-mapping.js';
import { buildExportTracks } from '../js/advanced-animation-export.js';
import { threeClipToProcClip } from '../js/advanced-animation-imported.js';
import { detectArmAxes } from '../js/ba-real.js';
import { resolveClipBoneMap } from '../js/packs.js';
import { quatToEulerXYZ } from '../js/clip-tracks.js';
import { generateLocomotionClip } from '../js/autogen-locomotion.js';
import { buildAllProceduralDB, queryMotionDB, queryFeature, sampleProcClipAt, simulateMotionMatching, simulateStateMachine, buildSlideFrames, measureSequenceFootSlide, POSE_KEYS, POSE_DIM } from '../js/advanim-motionmatch.js';
import { parseMotionCommand, synthesizeFromParams, posesToClip, SAMPLE_COMMANDS } from '../js/advanim-text2motion.js';
import { mapJointsByTopology, retargetClipByChains } from '../js/advanim-retarget2.js';
import { applyWarpPreset, WARP_PRESETS } from '../js/advanim-warp.js';
import { buildTransition, compareTransitions, TRANSITION_PAIRS } from '../js/advanim-inertial.js';
import { simulateRagdoll, compareRagdoll } from '../js/advanim-ragdoll.js';
import { adaptClipToTerrain, makeStairs } from '../js/advanim-loco.js';
import { compressClip } from '../js/advanim-compress.js';
import { createCrowd, stepCrowd, foveatedSubset } from '../js/advanim-crowd.js';
import { AdvProgress } from '../js/advanim-progress.js';

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fmt = (n, d = 2) => (n == null || !isFinite(n) ? '—' : Number(n).toFixed(d));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const CLIP_KEY_TO_ROLE = { hips: 'hips', spine: 'spine', armL: 'upperArmL', armR: 'upperArmR', legL: 'thighL', legR: 'thighR', head: 'head' };
// Standard 64 -> Mixamo 22 (dùng cho retarget 2.1: target đổi tên).
const MIXAMO_OF = { Pelvis: 'Hips', Spine01: 'Spine', Spine02: 'Spine1', Chest: 'Spine2', Neck01: 'Neck', Head: 'Head', Clavicle_L: 'LeftShoulder', Clavicle_R: 'RightShoulder', UpperArm_L: 'LeftArm', UpperArm_R: 'RightArm', ForeArm_L: 'LeftForeArm', ForeArm_R: 'RightForeArm', Hand_L: 'LeftHand', Hand_R: 'RightHand', Thigh_L: 'LeftUpLeg', Thigh_R: 'RightUpLeg', Calf_L: 'LeftLeg', Calf_R: 'RightLeg', Foot_L: 'LeftFoot', Foot_R: 'RightFoot', Toe_L: 'LeftToeBase', Toe_R: 'RightToeBase' };
const MIXAMO_PARENT = { Hips: null, Spine: 'Hips', Spine1: 'Spine', Spine2: 'Spine1', Neck: 'Spine2', Head: 'Neck', LeftShoulder: 'Spine2', RightShoulder: 'Spine2', LeftArm: 'LeftShoulder', RightArm: 'RightShoulder', LeftForeArm: 'LeftArm', RightForeArm: 'RightArm', LeftHand: 'LeftForeArm', RightHand: 'RightForeArm', LeftUpLeg: 'Hips', RightUpLeg: 'Hips', LeftLeg: 'LeftUpLeg', RightLeg: 'RightUpLeg', LeftFoot: 'LeftLeg', RightFoot: 'RightLeg', LeftToeBase: 'LeftFoot', RightToeBase: 'RightFoot' };

const S = {
  file: null, object: null, stats: null, height: 1, feetY: 0, cx: 0, cz: 0,
  rigged: false, rig: null, worldJoints: null, skeleton: null, bones: {}, boneByName: {},
  mapping: null, playBoneMap: {}, poseBoneMap: {}, baseY: {},
  clips: [], clipById: new Map(), db: null,
  importedClips: [], importedForm: 'human', // clip của file nhập (h2)
  procClips: [],
  liveMode: null, // 'mm' | 'transition' | 'ragdoll' | 'loco' | null
  mmLive: null, transPlay: null, ragPlay: null, locoPlay: null,
  lastClip: null, lastWarped: null, lastWarpOrig: null, lastRetarget: null,
  lastCompressed: null, lastCompOrig: null, stairsMeshes: [], crowd: null,
};
const viewer = new Viewer($('aa-viewport'));
const Prog = new AdvProgress($('aa-progress-host'));
viewer.onTick = (dt) => tickLive(dt);
// ADVANIM-FIX c1: lộ state/viewer cho adapter Rigbiendang
// (tools/advanced-animation.html buildAdapter đọc window.__advanim)
// + lộ gate live cho probe kiểm hồi quy (xem FIX-REPORT.md).
window.__advanim = { viewer, S, livePoseAllowed, rigFormForLive, clipById, playProcClip };

function setStatus(t) { $('aa-status').textContent = t; }
function setResult(id, html) { const el = $(id); if (el) el.innerHTML = html; }
function enableRigged(on) {
  for (const id of ['btn-aa-rig', 'btn-aa-mm-compare', 'btn-aa-t2m-run', 'btn-aa-retarget', 'btn-aa-warp-jump', 'btn-aa-warp-shelf', 'btn-aa-warp-stairs', 'btn-aa-inertial-compare', 'btn-aa-rag-push', 'btn-aa-rag-compare', 'btn-aa-loco-run', 'btn-aa-comp-run', 'btn-aa-mm-live']) {
    const el = $(id); if (el) el.disabled = !on;
  }
}
function stopAllLive() {
  S.liveMode = null; S.mmLive = null; S.transPlay = null; S.ragPlay = null; S.locoPlay = null;
  viewer.stop();
  if (S.object) { S.object.rotation.set(0, 0, 0); S.object.position.set(0, 0, 0); }
  resetPose();
  if (S.rig) { $('btn-aa-mm-live').disabled = false; $('btn-aa-mm-live-stop').disabled = true; }
}
function resetPose() {
  if (!S.object) return;
  S.object.traverse((o) => {
    if (!o.isBone) return;
    o.rotation.set(0, 0, 0);
    if (S.baseY[o.name] !== undefined) o.position.y = S.baseY[o.name];
  });
}

// ---------- form gate cho các đường phát live (ADVANIM-FIX f7) ----------
// 4 đường phát live (MM live / transition / ragdoll / loco) áp pose
// 22 chiều trực tiếp qua applyPose(), không qua Viewer.prototype.play
// nên bypass guard bọc play() trong HTML. Mọi đường đó PHẢI qua gate
// này trước khi applyPose: form clip (adv animClipForm — kind thắng
// form, unknown không mặc định human) phải chơi được trên form rig
// đo từ model đang tải. Dạng rig ưu tiên đo của guard HTML (đã cache
// theo model), fallback tự đo bbox khi guard chưa có.
let _liveRigFormCache = { model: null, form: null };
function rigFormForLive() {
  const model = viewer.model || S.object;
  if (model && _liveRigFormCache.model === model && _liveRigFormCache.form) return _liveRigFormCache.form;
  let form = null;
  if (typeof window !== 'undefined' && window.__quadGuard && typeof window.__quadGuard.rigFormOf === 'function' && viewer.model) {
    try { form = window.__quadGuard.rigFormOf(viewer); } catch (e) { form = null; }
  }
  if (!form) {
    if (!S.object) {
      form = { form: 'unknown', ratio: 0, reason: 'no model loaded', extraForms: [] };
    } else {
      try {
        const box = new THREE.Box3().setFromObject(S.object);
        const bbox = { min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z],
          size: [box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z] };
        const det = detectQuadruped(bbox, S.stats?.positions || null);
        form = { form: det.isQuadruped ? 'quadruped' : 'human', ratio: det.ratio, reason: det.reason, extraForms: [] };
      } catch (e) {
        form = { form: 'unknown', ratio: 0, reason: 'detection failed', extraForms: [] };
      }
    }
  }
  if (model) _liveRigFormCache = { model, form };
  return form;
}
function showLiveBlock(msg) {
  const el = $('aa-quad-guard-msg');
  if (!el) return;
  if (msg) { el.hidden = false; el.textContent = msg; }
  else el.hidden = true;
}
// Gate duy nhất cho pose live: trả true khi được phát, false + hiện
// banner khi bị chặn. Mọi step live PHẢI gọi trước applyPose.
function livePoseAllowed(clip) {
  const rig = rigFormForLive();
  const verdict = advanimCanPlay(clip, rig.form, rig.extraForms || []);
  if (!verdict.allowed) {
    showLiveBlock(`${verdict.reason} (rig đang tải: ${rig.form}${rig.extraForms?.length ? ' + ' + rig.extraForms.join(',') : ''}, tỉ lệ dài/cao ${rig.ratio ? rig.ratio.toFixed(2) : '—'} — ${rig.reason})`);
  }
  return verdict.allowed;
}
// Chặn live giữa chừng: dừng hẳn, reset pose, báo rõ lý do.
function blockLive(clip) {
  const rig = rigFormForLive();
  const verdict = advanimCanPlay(clip, rig.form, rig.extraForms || []);
  showLiveBlock(`${verdict.reason} (rig đang tải: ${rig.form} — ${rig.reason})`);
  stopAllLive();
  setStatus('Đã chặn: ' + verdict.reason);
  return false;
}

// ---------- clip index (94 procedural + 2 locomotion + clip file nhập) ----------
// ADVANIM-FIX b1/b2: buildClipIndex chạy lúc module evaluate — pack
// thú/quái PHẢI được đăng ký trước đó (script đăng ký trong
// tools/advanced-animation.html đặt TRƯỚC script này). Không tự đăng
// ký ở đây (packs.js là file của nhóm khác, chỉ đọc).
function refreshClipSelects() {
  const opts = S.clips.map((c) => `<option value="${esc(c.id)}">${esc(c.name || c.id)} (${fmt(c.duration, 2)}s)</option>`).join('');
  for (const id of ['aa-clip', 'aa-retarget-clip', 'aa-warp-clip', 'aa-comp-clip']) $(id).innerHTML = opts;
  if (S.clipById.has('basic_idle')) $('aa-clip').value = 'basic_idle';
  if (S.clipById.has('basic_run')) $('aa-retarget-clip').value = 'basic_run';
  if (S.clipById.has('basic_jump')) $('aa-warp-clip').value = 'basic_jump';
  if (S.clipById.has('basic_run')) $('aa-comp-clip').value = 'basic_run';
}
function buildClipIndex() {
  const clips = [];
  for (const p of PACKS) for (const c of p.clips) clips.push(generateProceduralClip(c));
  const walk = generateLocomotionClip({ kind: 'walk', speed: 1.2, height: 1 });
  const run = generateLocomotionClip({ kind: 'run', speed: 3.0, height: 1 });
  clips.push(walk, run);
  S.procClips = clips;
  S.clips = [...clips, ...S.importedClips];
  S.clipById = new Map(S.clips.map((c) => [c.id, c]));
  // Index cho Text-to-Motion: byKind = clip đầu tiên của mỗi kind,
  // locomotion = 2 clip trồng (walk 1,2 / run 3,0 m/s) — KHÔNG phải Map id→clip.
  const byKind = new Map();
  for (const c of clips) if (c.kind && !byKind.has(c.kind)) byKind.set(c.kind, c);
  S.clipIndex = { byKind, locomotion: { walk, run } };
  refreshClipSelects();
}
// ADVANIM-FIX h2: clip của file nhập thay thế clip của file nhập trước
// (không cộng dồn qua nhiều lần nhập), rồi đổ lại 4 select.
function addImportedClips(procClips) {
  S.importedClips = procClips || [];
  S.clips = [...S.procClips, ...S.importedClips];
  S.clipById = new Map(S.clips.map((c) => [c.id, c]));
  refreshClipSelects();
  return S.importedClips.length;
}
function clipById(id) { return S.clipById.get(id) || S.clips[0]; }
// TRANSITION_PAIRS dùng KIND ('idle'/'run'/'walk'/'jump'), không phải id clip.
// Ưu tiên clip basic-states cùng kind (basic_idle/basic_run/...) — byKind lấy
// clip ĐẦU TIÊN có kind đó trong PACKS, mà stretch_morning (wuxia) đứng
// trước basic_idle nên 'idle' sẽ nhầm thành stretch_morning.
function clipByKind(kind) {
  return S.clipById.get('basic_' + kind)
    || (S.clipIndex && S.clipIndex.byKind.get(kind))
    || S.clips.find((c) => c.kind === kind) || S.clips[0];
}

// ---------- pose application (22-dim pose -> bones) ----------
function applyPose(pose) {
  if (!pose) return;
  for (let k = 0; k < 7; k++) {
    const bone = S.poseBoneMap[POSE_KEYS[k]];
    if (!bone) continue;
    bone.rotation.set(
      THREE.MathUtils.degToRad(pose[k * 3] || 0),
      THREE.MathUtils.degToRad(pose[k * 3 + 1] || 0),
      THREE.MathUtils.degToRad(pose[k * 3 + 2] || 0));
  }
  const hips = S.poseBoneMap.hips;
  if (hips && S.baseY.hips !== undefined) hips.position.y = S.baseY.hips + (pose[21] || 0);
}
function importedBoneMap() {
  const m = {};
  for (const [n, b] of Object.entries(S.boneByName)) m[n] = b;
  return m;
}
function playProcClip(clip, { loop = true } = {}) {
  if (!clip || !S.rig) return false;
  stopAllLive();
  // ADVANIM-FIX h2: clip import key track theo TÊN XƯƠNG thật, không
  // phải role key (armL...) — map xương theo tên, không dùng playBoneMap.
  viewer.play(clip, clip.imported ? importedBoneMap() : S.playBoneMap, { loop, speed: 1 });
  S.lastClip = clip;
  $('aa-time-label').textContent = `0.00 / ${fmt(clip.duration)} s`;
  return true;
}

// Dạng rig của file vừa nhập, để gắn form cho clip của nó (h2/f5):
// clip mocap thú import vào phải mang form thú, không được mặc định
// 'human'. Ưu tiên đo của guard HTML (đã có detector exotic), fallback
// đo bbox. 'monster-biped' là dạng người 2 chân -> tag 'human'.
function detectImportedForm() {
  if (typeof window !== 'undefined' && window.__quadGuard && typeof window.__quadGuard.rigFormOf === 'function' && viewer.model) {
    try {
      const r = window.__quadGuard.rigFormOf(viewer);
      if (r && r.form) {
        if (r.form === 'quadruped') return 'quadruped';
        if (r.extraForms && r.extraForms.length) return r.extraForms[0];
        return 'human';
      }
    } catch (e) { /* fallback bbox */ }
  }
  if (!S.object || !S.stats) return 'human';
  try {
    const box = new THREE.Box3().setFromObject(S.object);
    const bbox = { min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z],
      size: [box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z] };
    const det = detectQuadruped(bbox, S.stats.positions || null);
    return det.isQuadruped ? 'quadruped' : 'human';
  } catch (e) { return 'human'; }
}

// ---------- import + rig (mirror của runAutoRigPipeline, rút gọn) ----------
async function importAndRig(file) {
  const t0 = performance.now();
  Prog.start('Nhập nhân vật', { cancellable: true });
  const cancelled = () => Prog.cancelled;
  try {
    Prog.step('Đọc file GLB/FBX…', 0.05);
    // ADVANIM-FIX h2: giữ lại animations của file — clip của file rigged
    // phải vào select + chơi được, không chỉ clip procedural của trang.
    const loaded = await loadCharacterFile(file);
    const { object, stats } = loaded;
    const animations = loaded.animations;
    S.file = file; S.object = object; S.stats = stats;
    S.height = stats.height || 1;
    viewer.setObject(object);
    S.importedForm = detectImportedForm();
    setStatus(`${stats.name} — ${stats.tris.toLocaleString()} tris · ${stats.verts.toLocaleString()} verts · cao ${fmt(S.height)} m`);
    await sleep(0);
    if (cancelled()) { Prog.finish('Đã hủy.'); return false; }

    // BBox offset: rig space (chân y=0, giữa x/z=0) <-> world.
    const box = new THREE.Box3().setFromObject(object);
    S.cx = (box.min.x + box.max.x) / 2; S.cz = (box.min.z + box.max.z) / 2; S.feetY = box.min.y;
    const toRig = (p) => [p[0] - S.cx, p[1] - S.feetY, p[2] - S.cz];
    const toWorld = (p) => [p[0] + S.cx, p[1] + S.feetY, p[2] + S.cz];
    const rigPos = (stats.positions || []).map(toRig);

    S.rigged = stats.skinnedMeshes > 0 && (stats.bones || []).length >= 15;
    let worldJoints = null;
    if (S.rigged) {
      Prog.step('File đã rigged — giữ xương import…', 0.2);
      worldJoints = [];
      object.updateMatrixWorld(true);
      object.traverse((o) => {
        if (o.isSkinnedMesh && o.skeleton) {
          for (const b of o.skeleton.bones) {
            const e = b.matrixWorld.elements;
            worldJoints.push({ name: b.name, parent: (b.parent && b.parent.isBone) ? b.parent.name : null, position: [e[12], e[13], e[14]] });
          }
        }
      });
      S.rig = { profile: 'imported', label: 'Imported', jointCount: worldJoints.length, joints: worldJoints };
      S.worldJoints = worldJoints;
      // Bone objects từ skeleton import.
      S.boneByName = {};
      object.traverse((o) => { if (o.isBone) S.boneByName[o.name] = o; });
      object.traverse((o) => { if (!S.skeleton && o.isSkinnedMesh && o.skeleton) S.skeleton = o.skeleton; });
    } else {
      // 2 — neck check + auto-fix (như basicAI.ensureNeck).
      Prog.step('Kiểm tra cổ/đầu…', 0.15);
      let neck = checkNeckHeadGeometry(rigPos, S.height);
      if (!neck.usable) {
        Prog.step('Cổ thiếu hình học — tự sửa cổ…', 0.2);
        const fix = computeNeckAutofix(rigPos, S.height);
        if (!fix.ok) { Prog.finish('Cổ không sửa được: ' + fix.reason); setStatus('Cổ không sửa được — ' + fix.reason); return false; }
        addNeckFixMesh(fix, toWorld);
        object.updateMatrixWorld(true);
        const pos2 = [];
        object.traverse((o) => {
          if ((o.isMesh || o.isSkinnedMesh) && o.geometry?.attributes?.position) {
            const p = o.geometry.attributes.position, v = new THREE.Vector3();
            const step = Math.max(1, Math.floor(p.count / 4000));
            for (let i = 0; i < p.count; i += step) { v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld); pos2.push(toRig([v.x, v.y, v.z])); }
          }
        });
        neck = checkNeckHeadGeometry(pos2, S.height);
        if (!neck.usable) { Prog.finish('Đã sửa cổ nhưng vẫn chưa đủ đỉnh.'); return false; }
        Prog.step(`Đã tự sửa cổ (+${fix.addedVerts} đỉnh)`, 0.25);
      }
      await sleep(0);
      if (cancelled()) { Prog.finish('Đã hủy.'); return false; }

      // 3 — bake transforms (Blender Ctrl+A) + generate rig.
      Prog.step('Bake transform + tạo xương Standard 64…', 0.35);
      normalizeMeshTransforms(object);
      const rig0 = generateRig('standard64', S.height);
      const bbox = characterWorldBBox(object);
      const rigOffset = [bbox.center[0], bbox.min[1], bbox.center[2]];
      worldJoints = rig0.joints.map((j) => ({ ...j, position: [j.position[0] + rigOffset[0], j.position[1] + rigOffset[1], j.position[2] + rigOffset[2]] }));
      S.rig = { ...rig0, joints: worldJoints };
      S.worldJoints = worldJoints;
      await sleep(0);
      if (cancelled()) { Prog.finish('Đã hủy.'); return false; }

      // 4 — Bone Heat skin (chunked, có progress).
      Prog.step('Tính trọng số da (Bone Heat)…', 0.45);
      const meshes = collectCharacterMeshes(object);
      const perMeshSkin = await computeSkinForCharacter(meshes, worldJoints, { smoothPasses: 2 }, (done, total, name) => {
        // ADVANIM-FIX h2(cancel): poll hủy TRONG Bone Heat (bước lâu
        // nhất) — ném lỗi hủy đặc biệt để importAndRig dừng sạch ở
        // catch, không biến thành "Lỗi nhập". Mỗi chunk 5000 verts nên
        // Hủy ăn trong ~1 chunk.
        if (Prog.cancelled) throw new Error('__ADVANIM_CANCELLED__');
        // onChunk báo theo từng mesh (done/total là verts trong mesh đó).
        Prog.step(`Bone Heat — ${name}…`, 0.45 + 0.35 * (done / Math.max(total, 1)));
      });
      const totalUnweighted = perMeshSkin.reduce((a, s) => a + s.unweighted, 0);
      await sleep(0);
      if (cancelled()) { Prog.finish('Đã hủy.'); return false; }

      // 5 — bind xương THREE thật.
      Prog.step('Bind da vào xương…', 0.85);
      const bindRes = bindRealBones(object, worldJoints, perMeshSkin);
      S.skeleton = bindRes.skeleton;
      S.boneByName = {};
      for (const b of bindRes.bones) S.boneByName[b.name] = b;
      viewer.setSkeletonVisible(true);
      Prog.step(`Đã bind ${bindRes.bones.length} xương · ${bindRes.skinnedMeshes} SkinnedMesh · ${totalUnweighted} đỉnh chưa gán`, 0.9);
    }

    // 6 — mapping + bone maps cho playback.
    Prog.step('Mapping 23 vai trò + xây Motion Matching DB…', 0.92);
    const boneNames = worldJoints.map((j) => j.name);
    // ADVANIM-FIX e4: rig bone_N (UniRig) map theo topology, còn lại
    // map theo tên như cũ (chooseRigMapping, js/advanced-animation-mapping.js).
    const mapRes = chooseRigMapping(boneNames, worldJoints);
    S.mapping = mapRes.map;
    S.mappingMethod = mapRes.method;
    S.playBoneMap = {}; S.poseBoneMap = {}; S.baseY = {};
    for (const [key, role] of Object.entries(CLIP_KEY_TO_ROLE)) {
      const name = mapRes.map[role];
      const bone = name ? S.boneByName[name] : null;
      if (bone) { S.playBoneMap[key] = bone; S.poseBoneMap[key] = bone; }
    }
    const hipsBone = S.poseBoneMap.hips;
    if (hipsBone) S.baseY.hips = hipsBone.position.y;
    for (const b of Object.values(S.boneByName)) S.baseY[b.name] = b.position.y;
    viewer.setRigOverlay(worldJoints, S.height);
    viewer.setRigOverlayVisible(true);

    // ADVANIM-FIX h2: chuyển clip của file nhập thành clip của trang
    // (tên xương -> track Euler delta) để vào select + chơi được.
    // Rest pose lấy từ viewer.restPose (snapshot lúc setObject).
    let importedCount = 0, importedFailed = 0;
    if (animations && animations.length) {
      const restEulerByBone = {}, restPosByBone = {};
      for (const [name, bone] of Object.entries(S.boneByName)) {
        const rest = viewer.restPose ? viewer.restPose.get(bone) : null;
        const q = rest ? rest.quaternion : bone.quaternion;
        restEulerByBone[name] = quatToEulerXYZ([q.x, q.y, q.z, q.w]);
        const p = rest ? rest.position : bone.position;
        restPosByBone[name] = [p.x, p.y, p.z];
      }
      const imported = [];
      for (const ac of animations) {
        const pc = threeClipToProcClip(ac, restEulerByBone, restPosByBone,
          { sourceFile: file.name, form: S.importedForm, hipsBoneName: S.mapping?.hips || null });
        if (pc) imported.push(pc); else importedFailed++;
      }
      importedCount = addImportedClips(imported);
    } else {
      addImportedClips([]);
    }

    // 7 — Motion Matching DB (81 procedural + 2 locomotion).
    const walk = generateLocomotionClip({ kind: 'walk', speed: 1.2, height: 1 });
    const run = generateLocomotionClip({ kind: 'run', speed: 3.0, height: 1 });
    const tDb = performance.now();
    S.db = buildAllProceduralDB([walk, run]);
    const dbMs = performance.now() - tDb;
    // ADVANIM-FIX b4: hiển thị số clip CÓ FRAME thật (stats.clips
    // đếm cả 4 clip 0-frame bị nguồn planted thay thế) + ghi rõ clip rỗng.
    const dbStats = S.db.stats || {};
    const dbNote = `${S.db.frames.length} frames (${dbStats.clipsWithFrames ?? dbStats.clips} clip có frame`
      + `${(dbStats.emptyClips?.length) ? `, ${dbStats.emptyClips.length} clip rỗng đã bỏ: ${dbStats.emptyClips.join(', ')}` : ''})`;
    Prog.finish(`Xong trong ${((performance.now() - t0) / 1000).toFixed(1)} s — rig ${S.rig.jointCount} xương · mapping ${mapRes.mapped}/23 (${mapRes.method}) · MM DB ${dbNote}${importedCount ? ` · +${importedCount} clip từ file` : ''}${importedFailed ? ` · ${importedFailed} clip trong file không chuyển được` : ''}.`);
    setStatus(`Đã rig: ${S.rig.jointCount} xương · mapping ${mapRes.mapped}/23 (${mapRes.method}) · MM DB ${dbNote}${importedCount ? ` · +${importedCount} clip từ file` : ''}`);
    enableRigged(true);
    $('btn-aa-rig').disabled = true;
    return true;
  } catch (e) {
    // ADVANIM-FIX h2(cancel): Hủy trong Bone Heat ném lỗi đặc biệt —
    // dừng sạch, không báo thành lỗi nhập.
    if (e?.message === '__ADVANIM_CANCELLED__') {
      Prog.finish('Đã hủy.');
      setStatus('Đã hủy.');
      return false;
    }
    Prog.finish('Lỗi: ' + (e?.message || e));
    setStatus('Lỗi nhập: ' + (e?.message || e));
    return false;
  }
}
function addNeckFixMesh(fix, toWorld) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(fix.vertices.length * 3);
  fix.vertices.forEach((p, i) => {
    const w = toWorld(p);
    pos[i * 3] = w[0]; pos[i * 3 + 1] = w[1]; pos[i * 3 + 2] = w[2];
  });
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(fix.indices);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x888888 }));
  mesh.name = 'NeckAutofix';
  S.object.add(mesh);
}

// ---------- GLB export (clip đang phát / clip đã chọn) ----------
// Đo trục tay thật của rig (giống guard trong HTML) để adapt clip
// trước khi xuất — xuất clip gốc chưa adapt sẽ mất khuỷu cong.
function measureArmAxesForExport() {
  if (!viewer.model || !S.playBoneMap) return null;
  const byName = new Map();
  viewer.model.traverse((o) => { if (o.isBone && !byName.has(o.name)) byName.set(o.name, o); });
  if (!byName.size) return null;
  const map = { ...S.playBoneMap };
  const resolved = resolveClipBoneMap([...byName.keys()]);
  for (const [key, name] of Object.entries(resolved)) {
    if (name && byName.get(name) && !map[key]) map[key] = byName.get(name);
  }
  try { viewer.stop(); } catch (e) { /* no playing clip to stop */ }
  viewer.model.updateMatrixWorld(true);
  const restEulerDeg = (bone) => {
    const s = viewer.restPose ? viewer.restPose.get(bone) : null;
    const q = s ? s.quaternion : bone.quaternion;
    const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
    return [THREE.MathUtils.radToDeg(e.x), THREE.MathUtils.radToDeg(e.y), THREE.MathUtils.radToDeg(e.z)];
  };
  const hips = map.hips;
  const hipsX = hips ? hips.getWorldPosition(new THREE.Vector3()).x : 0;
  const out = {};
  for (const side of ['L', 'R']) {
    const hand = map[`hand${side}`];
    if (!hand) continue;
    const handPos = hand.getWorldPosition(new THREE.Vector3());
    for (const [key, mode, bone] of [
      [`arm${side}`, 'swing', map[`arm${side}`]],
      [`foreArm${side}`, 'bend', map[`foreArm${side}`]],
    ]) {
      if (!bone) continue;
      const bonePos = bone.getWorldPosition(new THREE.Vector3());
      const wq = bone.getWorldQuaternion(new THREE.Quaternion());
      const sideSign = Math.sign(bonePos.x - hipsX) || (side === 'L' ? 1 : -1);
      out[key] = detectArmAxes(restEulerDeg(bone), [wq.x, wq.y, wq.z, wq.w],
        [handPos.x - bonePos.x, handPos.y - bonePos.y, handPos.z - bonePos.z], sideSign, mode);
    }
  }
  return Object.keys(out).length ? out : null;
}
async function exportGLB(clip) {
  if (!clip || !S.object) { setStatus('Chưa có clip để xuất.'); return; }
  Prog.start('Xuất GLB', { cancellable: false });
  try {
    // ADVANIM-FIX f4/f5/f7(export): adapt clip trước khi xuất + giữ
    // track hips-bob unit 'm'. Dùng đúng bản đã adapt lúc phát nếu có
    // (guard stash ở window.__quadGuard.lastAdaptedClip), không thì
    // adapt tại chỗ. Clip import (mocap thật) không adapt procedural.
    let adapted = clip;
    const lastAdapted = (typeof window !== 'undefined' && window.__quadGuard) ? window.__quadGuard.lastAdaptedClip : null;
    if (lastAdapted && lastAdapted.id === clip.id) adapted = lastAdapted;
    else if (!clip.imported) {
      try {
        const axes = measureArmAxesForExport();
        if (axes) adapted = adaptClipForPage(clip, axes);
      } catch (e) { /* xuất clip gốc khi đo trục lỗi */ }
    }
    // Resolver: role key -> tên xương thật qua mapping; tên xương thật
    // (clip import) dùng thẳng. Rest Euler/pos từ viewer.restPose.
    const resolveBone = (key) => {
      let node = null;
      if (CLIP_KEY_TO_ROLE[key]) node = (S.mapping && S.mapping[CLIP_KEY_TO_ROLE[key]]) || null;
      else if (S.boneByName[key]) node = key;
      if (!node || !S.boneByName[node]) return null;
      const bone = S.boneByName[node];
      const rest = viewer.restPose ? viewer.restPose.get(bone) : null;
      const q = rest ? rest.quaternion : bone.quaternion;
      const p = rest ? rest.position : bone.position;
      return { node, restEulerDeg: quatToEulerXYZ([q.x, q.y, q.z, q.w]), restPos: [p.x, p.y, p.z] };
    };
    const { tracks, dropped } = buildExportTracks(adapted, resolveBone);
    const threeTracks = tracks.map((t) => (t.type === 'quaternion'
      ? new THREE.QuaternionKeyframeTrack(`${t.node}.quaternion`, t.times, t.values)
      : new THREE.VectorKeyframeTrack(`${t.node}.position`, t.times, t.values)));
    const dur = adapted.duration || clip.duration || 0;
    const threeClip = threeTracks.length ? new THREE.AnimationClip(clip.name || 'clip', dur, threeTracks) : null;
    Prog.step('Ghi file GLB…', 0.5);
    const exp = new GLTFExporter();
    const buf = await exp.parseAsync(S.object, { animations: threeClip ? [threeClip] : [], binary: true });
    const blob = new Blob([buf], { type: 'model/gltf-binary' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(clip.name || 'clip').replace(/[^\w\-]+/g, '_')}.glb`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    Prog.finish(`Đã xuất GLB ${(blob.size / 1024).toFixed(0)} KB (${threeClip ? 'kèm 1 clip' : 'không clip'}${dropped.length ? ` · bỏ ${dropped.length} track không có xương` : ''}).`);
  } catch (e) {
    Prog.finish('Xuất GLB lỗi: ' + (e?.message || e));
  }
}

// ---------- live tick: MM / transition / ragdoll / loco ----------
function tickLive(dt) {
  if (S.liveMode === 'mm' && S.mmLive) stepMMLive(dt);
  else if (S.liveMode === 'transition' && S.transPlay) stepTransition(dt);
  else if (S.liveMode === 'ragdoll' && S.ragPlay) stepRagdoll(dt);
  else if (S.liveMode === 'loco' && S.locoPlay) stepLoco(dt);
  // Timeline label cho clip đang phát bằng Viewer.play.
  if (viewer.playing) {
    const p = viewer.playing;
    $('aa-time-label').textContent = `${fmt(p.time)} / ${fmt(p.clip.duration)} s`;
    $('aa-timeline').value = p.clip.duration ? (p.time / p.clip.duration) * 100 : 0;
  }
}

// ---------- TRỤ CỘT 1.1: Motion Matching ----------
function scriptedPath() {
  const path = [];
  const push = (dur, speed, hd) => { for (let t = 0; t < dur; t += 0.05) path.push({ dt: 0.05, speed, headingRad: (hd * Math.PI) / 180 }); };
  push(2, 1.2, 0); push(0.5, 1.2, 90); push(0.5, 1.2, 180); push(2, 3.0, 180); push(1, 0, 180);
  return path;
}
async function runMMCompare() {
  if (!S.db) return;
  Prog.start('So sánh Motion Matching vs State Machine', { cancellable: false });
  await sleep(0);
  const path = scriptedPath();
  Prog.step('Chạy Motion Matching…', 0.2);
  await sleep(0);
  const mm = simulateMotionMatching(S.db, path);
  Prog.step('Chạy State Machine (Idle/Walk/Run + cross-fade)…', 0.6);
  await sleep(0);
  const sm = simulateStateMachine(S.db, path);
  const row = (a, b) => `<tr><td>${a}</td><td>${b}</td></tr>`;
  setResult('aa-mm-result', `<b>Đường đi:</b> đi 2 s → cua 90° → cua 180° → chạy 2 s → đứng 1 s (tổng ${fmt(mm.duration, 1)} s).<br>
  <table><tr><th></th><th>Motion Matching</th><th>State Machine (cross-fade 0,25 s)</th></tr>
  ${row('Đổi clip / seam', `${mm.seams} lần`, `${sm.switches} lần`)}
  ${row('Foot slide (steady-state)', `${mm.slide.slideMax == null ? '—' : (mm.slide.slideMax * 1000).toFixed(1) + ' mm'} ${mm.slide.passed ? '✓ ≤ 20 mm' : '✗ > 20 mm'} (${mm.slide.stanceFrames} frame stance)`, `${sm.slide.slideMax == null ? '—' : (sm.slide.slideMax * 1000).toFixed(1) + ' mm'} (${sm.slide.stanceFrames} frame)`)}
  ${row('Foot slide (vùng seam)', `${mm.slide.slideMaxSeam == null ? '—' : (mm.slide.slideMaxSeam * 1000).toFixed(1) + ' mm'}`, `${sm.slide.slideMaxSeam == null ? '—' : (sm.slide.slideMaxSeam).toFixed(2) + ' m/s'} — cross-fade trộn 2 dáng đi nên chân trượt mạnh ở seam`)}
  ${row('Độ giật (jerk max)', fmt(mm.jerk.jerkMax, 0) + ' °/s³', fmt(sm.jerk.jerkMax, 0) + ' °/s³')}
  </table>
  <i>MM chơi clip liên tục từ thời gian của nó, chỉ chuyển hướng khi frame khớp nhất đổi clip/xa phase — nên steady-state slide bằng đúng slide của clip locomotion đã dán chân (≤ 0,02 m). State Machine trộn 2 dáng đi trong 0,25 s nên seam trượt mạnh.</i>`);
  Prog.finish('So sánh xong.');
}

// Joystick live MM.
const joy = { x: 0, y: 0, active: false };
function joySpeedHeading() {
  const mag = Math.min(1, Math.hypot(joy.x, joy.y));
  const speed = mag * 4.8; // tối đa ~ chạy 4.8 m/s
  const heading = Math.atan2(joy.x, -joy.y); // lên = 0°, phải = +90°
  return { speed, heading };
}
function startMMLive() {
  if (!S.db || !S.rig) return;
  stopAllLive();
  S.mmLive = {
    pose: new Float64Array(POSE_DIM), prevPose: new Float64Array(POSE_DIM),
    curClip: null, curT: 0, blend: null, samples: [], queryMs: [], lastSlideAt: 0,
  };
  S.liveMode = 'mm';
  $('btn-aa-mm-live').disabled = true;
  $('btn-aa-mm-live-stop').disabled = false;
  setStatus('Motion Matching live — kéo joystick để lái.');
}
function stepMMLive(dt) {
  const L = S.mmLive;
  const { speed, heading } = joySpeedHeading();
  const vel = new Float64Array(POSE_DIM);
  for (let k = 0; k < POSE_DIM; k++) vel[k] = (L.pose[k] - L.prevPose[k]) / Math.max(dt, 1e-6);
  const t0 = performance.now();
  const q = queryFeature(L.pose, vel, speed, heading, speed);
  const r = queryMotionDB(S.db, q);
  const qMs = performance.now() - t0;
  L.queryMs.push(qMs); if (L.queryMs.length > 120) L.queryMs.shift();
  const frame = r.frame;
  const clip = S.db.clipById.get(frame.clipId);
  // ADVANIM-FIX f7: MM live áp pose trực tiếp — gate form TRƯỚC khi
  // applyPose (clip thú trong DB không được áp lên rig người).
  if (!livePoseAllowed(clip)) { blockLive(clip); return; }
  // Redirect khi đổi clip hoặc xa phase (> 0,3 s) — đó là 1 seam, blend 0,1 s.
  let inSeam = false;
  if (!L.curClip || L.curClip.id !== clip.id || Math.abs(frame.t - L.curT) > 0.3) {
    L.blend = { from: Float64Array.from(L.pose), dur: 0.1, t: 0 };
    L.curClip = clip; L.curT = frame.t;
  }
  L.prevPose = Float64Array.from(L.pose);
  // Time-scale: clip trồng chạy ở tốc độ riêng (walk 1,2 / run 3,0 m/s).
  // Joystick đòi tốc độ khác thì phát clip nhanh/chậm theo tỉ lệ speed/clipSpeed,
  // nếu không chân sẽ trượt đúng bằng hiệu tốc độ (vd: đòi 2,4 m/s mà phát run
  // 3,0 m/s nguyên tốc → trượt 0,6 m/s). Đây là cách motion matching chuẩn làm.
  const clipSpeed = clip.params?.speed || null;
  const ts = (clip.locomotion && speed > 0.1 && clipSpeed) ? speed / clipSpeed : 1;
  L.curT = (L.curT + dt * ts) % (clip.duration || 1);
  let pose = sampleProcClipAt(clip, L.curT);
  if (L.blend) {
    L.blend.t += dt;
    const u = Math.min(1, L.blend.t / L.blend.dur);
    const next = new Float64Array(POSE_DIM);
    for (let k = 0; k < POSE_DIM; k++) next[k] = L.blend.from[k] + (pose[k] - L.blend.from[k]) * u;
    pose = next; inSeam = true;
    if (u >= 1) L.blend = null;
  }
  L.pose = pose;
  applyPose(pose);
  if (S.object) S.object.rotation.y = heading;
  // Ghi sample cho đo slide (key-snapped như test).
  const fr = frame;
  L.samples.push({ t: performance.now() / 1000, clipId: clip.id, frameT: L.curT,
    pose: Float64Array.from(pose), rootX: 0, rootZ: 0, heading, speed,
    planted: !!clip.locomotion, cycleDuration: fr.cycleDuration || clip.params?.cycleDuration || null,
    stanceFrac: fr.stanceFrac ?? clip.params?.stanceFrac ?? (clip.params?.kind === 'run' ? 0.4 : 0.5), seam: inSeam });
  if (L.samples.length > 600) L.samples.splice(0, L.samples.length - 600);
  // HUD: cập nhật 2 lần/s.
  const now = performance.now();
  if (now - L.lastSlideAt > 500) {
    L.lastSlideAt = now;
    const sorted = [...L.queryMs].sort((a, b) => a - b);
    const med = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
    $('aa-joy-speed').textContent = `${fmt(speed)} m/s`;
    $('aa-joy-heading').textContent = `${fmt((heading * 180) / Math.PI, 0)}°`;
    $('aa-joy-clip').textContent = clip.name || clip.id;
    $('aa-joy-query').textContent = `${fmt(med, 2)} ms (trung vị, ${L.queryMs.length} mẫu)`;
    if (L.samples.length >= 10) {
      // Chỉ đo trượt chân khi lấy mẫu đủ dày (≥ 10 fps): ở ~1 fps (SwiftShader)
      // 2 sample liên tiếp cách nhau cả 1 chu kỳ dáng đi, key-time không đơn
      // điệu nữa nên hiệu trung tâm bịa ra vận tốc lớn — số đó là artifact đo,
      // không phải trượt chân thật. Số đo thật ở 60 fps xem ở bảng so sánh MM.
      const recent = L.samples.slice(-11);
      const gaps = [];
      for (let i = 1; i < recent.length; i++) gaps.push(recent[i].t - recent[i - 1].t);
      gaps.sort((a, b) => a - b);
      const medGap = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 1;
      if (medGap > 0.1) {
        $('aa-joy-slide').textContent = `chưa đo được — lấy mẫu ~${fmt(1 / Math.max(medGap, 1e-3), 0)} fps (cần ≥ 10 fps)`;
      } else {
        const slide = measureSequenceFootSlide(buildSlideFrames(L.samples, S.db.clipById), 0.46 * S.height);
        $('aa-joy-slide').textContent = slide.measured ? `${fmt(slide.slideMax * 1000, 1)} mm ${slide.passed ? '✓' : '✗'} (${slide.stanceFrames} frame)` : 'chưa đo được';
      }
    }
  }
}

// ---------- TRỤ CỘT 1.2: Text-to-Motion ----------
function renderT2MSamples() {
  $('aa-t2m-samples').innerHTML = SAMPLE_COMMANDS.map((c, i) => `<button data-t2m="${i}">${esc(c)}</button>`).join('');
  $('aa-t2m-samples').querySelectorAll('[data-t2m]').forEach((b) => b.addEventListener('click', () => {
    $('aa-t2m-input').value = SAMPLE_COMMANDS[Number(b.dataset.t2m)];
    runText2Motion();
  }));
}
async function runText2Motion() {
  if (!S.rig) return;
  const text = $('aa-t2m-input').value.trim();
  if (!text) { setResult('aa-t2m-result', 'Nhập 1 câu lệnh trước (VD: “chạy nhanh về phía trước”).'); return; }
  Prog.start('Tổng hợp chuyển động từ câu lệnh', { cancellable: false });
  await sleep(0);
  const parsed = parseMotionCommand(text);
  if (!parsed.ok) { Prog.finish('Không phân tích được câu lệnh.'); setResult('aa-t2m-result', 'Không phân tích được: ' + esc(parsed.error || '')); return; }
  const res = synthesizeFromParams(parsed, S.clipIndex, { blendDur: 0.15 });
  if (!res.ok) { Prog.finish('Tổng hợp lỗi: ' + res.error); setResult('aa-t2m-result', 'Tổng hợp lỗi: ' + esc(res.error)); return; }
  playProcClip(res.clip, { loop: true });
  const steps = res.receipt.steps.map((s) => `${esc(s.kind)} ${fmt(s.speed, 2)} m/s · hướng ${fmt(s.headingDeg, 0)}° · ${fmt(s.duration, 1)} s${s.gesture ? ' · cử chỉ ' + esc(s.gesture) : ''}`).join('<br>');
  setResult('aa-t2m-result', `<b>“${esc(text)}”</b> → clip ${fmt(res.clip.duration, 2)} s · ${res.clip.tracks.length} track.<br>${steps}<br><i>${esc(res.receipt.honestNote)}</i>`);
  Prog.finish('Đã tổng hợp + đang phát.');
}

// ---------- TRỤ CỘT 2.1: Auto-Retargeting nâng cao ----------
function mixamoTargetJoints() {
  const byName = new Map((S.worldJoints || []).map((j) => [j.name, j]));
  const out = [];
  for (const [stdName, mixName] of Object.entries(MIXAMO_OF)) {
    const j = byName.get(stdName);
    if (!j) continue;
    out.push({ name: mixName, parent: MIXAMO_PARENT[mixName] || null, position: [...j.position] });
  }
  return out;
}
function structuralTargetJoints() {
  // Bỏ twist + ngón tay khỏi Standard 64 (44 khớp) — test phân phối chuỗi.
  const drop = /Twist|Thumb|Index|Middle|Ring|Little|Pinky/;
  return (S.worldJoints || []).filter((j) => !drop.test(j.name)).map((j) => ({ ...j, position: [...j.position] }));
}
async function runRetarget2() {
  if (!S.rig || !S.worldJoints) return;
  Prog.start('Auto-Retargeting theo topology + chuỗi', { cancellable: false });
  await sleep(0);
  // Clip nguồn 10 s: lặp basic_run.
  const src = clipById($('aa-retarget-clip').value);
  const frames = [];
  for (let f = 0; f < 240; f++) frames.push({ t: f / 24, pose: sampleProcClipAt(src, (f / 24) % (src.duration || 1)) });
  const src10 = posesToClip(frames, 24, 'src-10s', `${src.name || src.id} (10 s)`);
  const sourceJoints = S.worldJoints;
  const targets = [
    { label: 'Mixamo 22 (đổi tên)', joints: mixamoTargetJoints() },
    { label: 'Standard 64 bỏ twist/ngón (44 khớp)', joints: structuralTargetJoints() },
  ];
  const lines = [];
  let firstRetarget = null;
  for (const t of targets) {
    const t0 = performance.now();
    const map = mapJointsByTopology(sourceJoints, t.joints);
    const mapMs = performance.now() - t0;
    const r = retargetClipByChains(src10, sourceJoints, t.joints, map);
    lines.push(`<b>${esc(t.label)}:</b> topology map ${map.mapped}/${map.total} khớp (${fmt((map.mapped / Math.max(map.total, 1)) * 100, 0)}%) trong ${fmt(mapMs, 1)} ms · retarget clip 10 s trong ${fmt(r.timeMs, 1)} ms · vai trò map được: ${esc(r.mappedRoles.join(', ') || '—')} · lệch góc tối đa ${fmt(r.maxAngleErrorDeg, 2)}° · ${esc(r.notes.join(' '))}`);
    if (!firstRetarget) firstRetarget = r.clip;
  }
  S.lastRetarget = firstRetarget;
  $('btn-aa-retarget-play').disabled = false;
  setResult('aa-retarget-result', lines.join('<br>') + '<br><i>Ánh xạ học từ topology + orientation (độ sâu, vị trí trong chuỗi, tỉ lệ đoạn xương, hướng), không cần template/rest pose khớp. Retarget theo chuỗi: góc của 1 vai trò chuyển lên khớp đại diện của chuỗi đích.</i>');
  Prog.finish('Retarget xong.');
}
function playRetargeted() {
  if (!S.lastRetarget) return;
  // Track của clip retarget key theo TÊN KHỚP ĐÍCH (Mixamo) — map về bone Standard 64.
  const boneMap = {};
  const revMix = {};
  for (const [std, mix] of Object.entries(MIXAMO_OF)) revMix[mix] = std;
  for (const tr of S.lastRetarget.tracks || []) {
    const stdName = revMix[tr.bone] || tr.bone;
    if (S.boneByName[stdName]) boneMap[tr.bone] = S.boneByName[stdName];
  }
  stopAllLive();
  viewer.play(S.lastRetarget, boneMap, { loop: true, speed: 1 });
  setStatus(`Đang phát clip retarget: ${S.lastRetarget.name}`);
}

// ---------- TRỤ CỘT 2.2: Motion Warping ----------
function runWarp(presetId) {
  if (!S.rig) return;
  const base = clipById($('aa-warp-clip').value);
  Prog.start('Motion Warping — ' + presetId, { cancellable: false });
  const res = applyWarpPreset(base, presetId, { shoulderPos: [0.22 * S.height, 0.82 * S.height, 0], upperLen: 0.24 * S.height, foreLen: 0.22 * S.height });
  if (!res.ok) { Prog.finish('Warp lỗi: ' + res.error); return; }
  const warped = res.result.clip;
  S.lastWarpOrig = base; S.lastWarped = warped;
  $('btn-aa-warp-play-orig').disabled = false;
  $('btn-aa-warp-play-warped').disabled = false;
  const preset = WARP_PRESETS.find((p) => p.id === presetId);
  let detail = '';
  if (res.kind === 'hand-point') {
    detail = `Tay phải chạm điểm mục tiêu — sai số ${fmt((res.result.reachErrorM || 0) * 100, 2)} cm (giới hạn 2 cm) · ${res.result.reachable ? 'điểm trong tầm với' : 'điểm NGOÀI tầm với — đã kéo tới gần nhất có thể'} · biến dạng ${fmt(res.result.distortionPct ?? 0, 1)}% · góc khuỷu IK ${fmt(res.result.ikAngles?.elbowDeg, 1)}° (clip 7-role không có track cẳng tay nên tay duỗi thẳng, xem thêm trong docs).`;
  } else {
    detail = `Ràng buộc góc — residual ${fmt(res.result.residualMaxDeg ?? 0, 3)}° (giới hạn 0,5°) · biến dạng đường cong gốc ${fmt(res.result.distortionPct, 1)}% (năng lượng offset / năng lượng gốc).`;
  }
  setResult('aa-warp-result', `<b>${esc(preset.name || presetId)}:</b> ${detail}<br><i>Warp dùng bump cosin trơn quanh thời điểm ràng buộc — phần còn lại của clip giữ nguyên cấu trúc vi mô.</i>`);
  Prog.finish('Warp xong.');
}

// ---------- TRỤ CỘT 2.3: Inertialization ----------
async function runInertialCompare() {
  if (!S.rig) return;
  const pair = TRANSITION_PAIRS[Number($('aa-inertial-pair').value)];
  const from = clipByKind(pair.from), to = clipByKind(pair.to);
  Prog.start('So sánh cách chuyển clip', { cancellable: false });
  await sleep(0);
  const cmp = compareTransitions(from, to, 0.3); // MẢNG rows, không phải object
  const cf = cmp.find((r) => r.method === 'crossfade');
  const iner = cmp.find((r) => r.method === 'inertial');
  const dead = cmp.find((r) => r.method === 'dead');
  const fmtGap = (g) => (g == null ? '—' : fmt(g * 100, 1) + '%');
  const row = (m, r) => `<tr><td>${m}</td><td>${fmtGap(r.velocityGap)}</td><td>${fmtGap(r.startGap)}</td><td>${fmt(r.jerkMax, 0)}</td><td>${fmt(r.poseJump, 1)}</td></tr>`;
  setResult('aa-inertial-result', `<b>Cặp ${esc(pair.label)}:</b> ${esc(from.name)} → ${esc(to.name)} (blend 0,3 s).<br>
  <table><tr><th>Cách chuyển</th><th>Mất đà (handover)</th><th>Gap lúc bắt đầu*</th><th>Jerk max (°/s³)</th><th>Pose jump (°)</th></tr>
  ${row('Cross-fade tuyến tính', cf)}
  ${row('Inertialization', iner)}
  ${row('Dead Blending', dead)}
  </table>
  <i>*Gap lúc bắt đầu của Inertialization lớn là DO THIẾT KẾ — nó cố tình cộng vận tốc nguồn vào pose đích (hạng e(u)) để giữ đà; số “mất đà” thật là handover ở cuối blend, nơi decay của inertial có đạo hàm 0 nên vận tốc khớp đúng vận tốc đích.</i>`);
  Prog.finish('So sánh xong.');
}
function playTransition() {
  if (!S.rig) return;
  const pair = TRANSITION_PAIRS[Number($('aa-inertial-pair').value)];
  const method = $('aa-inertial-method').value;
  const from = clipByKind(pair.from), to = clipByKind(pair.to);
  // ADVANIM-FIX f7: gate form trước khi bắt đầu chuyển clip.
  const badClip = !livePoseAllowed(to) ? to : (!livePoseAllowed(from) ? from : null);
  if (badClip) { blockLive(badClip); return; }
  const tr = buildTransition(from, to, 0.3, method);
  stopAllLive();
  S.transPlay = { frames: tr.frames, idx: 0, toClip: to };
  S.liveMode = 'transition';
  setStatus(`Đang phát chuyển ${pair.label} bằng ${method === 'inertial' ? 'Inertialization' : method === 'dead' ? 'Dead Blending' : 'Cross-fade'}.`);
}
function stepTransition(dt) {
  const T = S.transPlay;
  // ADVANIM-FIX f7: gate form mỗi frame trước khi applyPose.
  if (!livePoseAllowed(T.toClip)) { blockLive(T.toClip); return; }
  // frames ở 60 fps -> tiến theo thời gian thực.
  T.idx += dt * 60;
  const i = Math.min(T.frames.length - 1, Math.floor(T.idx));
  applyPose(T.frames[i].pose);
  if (T.idx >= T.frames.length - 1) {
    const to = T.toClip;
    S.transPlay = null; S.liveMode = null;
    playProcClip(to, { loop: true });
  }
}

// ---------- TRỤ CỘT 3.1: Active Ragdoll ----------
function ragBoneMap() {
  const m = S.mapping || {};
  const bone = (role) => (m[role] ? S.boneByName[m[role]] : null);
  return {
    hip: [bone('thighL'), bone('thighR')],
    knee: [bone('calfL'), bone('calfR')],
    spine: [bone('spine')],
    shoulder: [bone('upperArmL'), bone('upperArmR')],
    elbow: [bone('foreArmL'), bone('foreArmR')],
  };
}
function applyRagdollSample(s) {
  const map = ragBoneMap();
  const deg = (v) => THREE.MathUtils.degToRad(v || 0);
  for (const [key, bones] of Object.entries(map)) {
    const a = deg(s.joints?.[key]);
    for (const b of bones) if (b) b.rotation.x = a;
  }
  if (S.object) {
    S.object.rotation.x = deg(s.leanDeg);
    // Nằm/ngồi thì hạ hông xuống (xấp xỉ — sim không có chiều cao root).
    const drop = s.state === 'fallen' ? -0.35 : s.state === 'getup' ? -0.2 : 0;
    S.object.position.y = drop * S.height;
  }
}
async function runRagdollPush() {
  if (!S.rig) return;
  // ADVANIM-FIX f7: ragdoll là sim thân người — gate form trước khi chạy.
  if (!livePoseAllowed({ form: 'human' })) { blockLive({ form: 'human' }); return; }
  const tension = Number($('aa-rag-tension').value);
  const impulse = Number($('aa-rag-impulse').value);
  Prog.start('Active Ragdoll — đẩy', { cancellable: false });
  await sleep(0);
  const r = simulateRagdoll({ impulse, tension, duration: 5, height: S.height });
  stopAllLive();
  S.ragPlay = { samples: r.samples, t: 0 };
  S.liveMode = 'ragdoll';
  setResult('aa-rag-result', `<b>Đẩy ${fmt(impulse, 1)} rad/s · căng cơ ${fmt(tension, 2)}:</b> nghiêng tối đa ${fmt(r.maxLeanDeg, 1)}° · ${r.fell ? `NGÃ — đứng dậy sau ${fmt(r.getupTimeS, 2)} s` : r.recovered ? `tự giữ thăng bằng, hồi phục sau ${fmt(r.recoveryTimeS, 2)} s` : 'chưa hồi phục trong 5 s'} · nghiêng cuối ${fmt(r.finalLeanDeg, 1)}° · trạng thái cuối: ${esc(r.finalState)}.`);
  Prog.finish('Đang phát ragdoll…');
}
function stepRagdoll(dt) {
  const R = S.ragPlay;
  // ADVANIM-FIX f7: gate form mỗi frame trước khi applyPose.
  if (!livePoseAllowed({ form: 'human' })) { blockLive({ form: 'human' }); return; }
  R.t += dt;
  const idx = Math.min(R.samples.length - 1, Math.floor(R.t * 240));
  applyRagdollSample(R.samples[idx]);
  if (R.t >= 5) { S.ragPlay = null; S.liveMode = null; setStatus('Ragdoll xong.'); }
}
async function runRagdollCompare() {
  if (!S.rig) return;
  Prog.start('So sánh ragdoll thụ động vs chủ động', { cancellable: false });
  await sleep(0);
  const impulse = Number($('aa-rag-impulse').value);
  const c = compareRagdoll(impulse, { duration: 5 });
  const row = (label, r) => `<tr><td>${label}</td><td>${fmt(r.maxLeanDeg, 1)}°</td><td>${r.fell ? 'NGÃ' : 'đứng'}</td><td>${r.fell ? fmt(r.getupTimeS, 2) + ' s' : (r.recovered ? fmt(r.recoveryTimeS, 2) + ' s' : '—')}</td><td>${fmt(r.finalLeanDeg, 1)}°</td></tr>`;
  setResult('aa-rag-result', `<b>Cùng 1 cú đẩy ${fmt(impulse, 1)} rad/s, 5 s:</b>
  <table><tr><th></th><th>Nghiêng tối đa</th><th>Kết quả</th><th>Đứng dậy / hồi phục</th><th>Nghiêng cuối</th></tr>
  ${row('Thụ động (căng cơ 0)', c.passive)}
  ${row('Chủ động (căng cơ 0,8)', c.active)}
  </table>
  <i>Thụ động: PID cơ ≈ 0 nên trọng lực thắng — ngã rồi chuỗi get-up thủ tục (nằm → ngồi → xổm → đứng, 2,5 s) mới đứng dậy. Chủ động: PID kéo thân về thẳng, giữ được thăng bằng.</i>`);
  Prog.finish('So sánh xong.');
}

// ---------- TRỤ CỘT 3.2: Procedural Locomotion & IK ----------
function showStairs(terrain) {
  clearStairs();
  if (!$('aa-loco-stairs-show').checked || !terrain?.steps) return;
  const mat = new THREE.MeshStandardMaterial({ color: 0x8a7a5a, roughness: 0.9 });
  for (const s of terrain.steps) {
    const g = new THREE.BoxGeometry(1.2, s.height, s.depth);
    const m = new THREE.Mesh(g, mat);
    m.position.set(0, s.height / 2, s.z + s.depth / 2);
    viewer.scene.add(m);
    S.stairsMeshes.push(m);
  }
}
function clearStairs() {
  for (const m of S.stairsMeshes) viewer.scene.remove(m);
  S.stairsMeshes = [];
}
async function runLoco() {
  if (!S.rig) return;
  const speed = Number($('aa-loco-speed').value);
  const stepH = Number($('aa-loco-step').value);
  Prog.start('Locomotion thích ứng bậc thang', { cancellable: false });
  await sleep(0);
  const base = clipById('loco-walk-1p2-s45') || S.clips.find((c) => c.locomotion && c.params?.kind === 'walk') || S.clips[0];
  // ADVANIM-FIX f7: loco là clip đi bộ người — gate form trước khi chạy.
  if (!livePoseAllowed(base)) { blockLive(base); return; }
  const terrain = makeStairs({ stepHeight: stepH, stepDepth: 0.3, count: 3, startZ: 1.0 });
  const res = adaptClipToTerrain(base, { speed, height: S.height, terrain });
  showStairs(terrain);
  stopAllLive();
  S.locoPlay = { clip: res.clip, t: 0, speed };
  S.liveMode = 'loco';
  setResult('aa-loco-result', `<b>Đi ${fmt(speed, 1)} m/s lên 3 bậc cao ${fmt(stepH * 100, 0)} cm/bậc (bắt đầu z = 1,0 m):</b> chân đặt lệch tối đa ${fmt(res.placement.errorMaxM * 100, 2)} cm ${res.placement.passed ? '✓ ≤ 2 cm' : '✗ > 2 cm'} · foot slide steady-state ${fmt(res.slide.slideMax * 1000, 1)} mm ${res.slide.passed ? '✓ ≤ 20 mm' : '✗'} (${res.slide.switchFrames} frame chuyển chân) · ${res.plan.targets.length} bước đã lên kế hoạch.<br><i>Chân đặt theo dự đoán từ vận tốc (root z + sải/2), IK chân thẳng giải góc đùi + chiều cao hông để bàn chân chạm đúng mặt bậc. Clip 7-role không có track bắp chân nên chân duỗi thẳng (giới hạn format đã ghi trong js/autogen-locomotion.js).</i>`);
  Prog.finish('Đang phát locomotion lên bậc…');
}
function stepLoco(dt) {
  const L = S.locoPlay;
  // ADVANIM-FIX f7: gate form mỗi frame trước khi applyPose.
  if (!livePoseAllowed(L.clip)) { blockLive(L.clip); return; }
  L.t += dt;
  const t = L.t % (L.clip.duration || 1);
  const pose = sampleProcClipAt(L.clip, t);
  applyPose(pose);
  if (S.object) S.object.position.z = L.speed * t;
  if (L.t >= (L.clip.duration || 1)) { S.locoPlay = null; S.liveMode = null; setStatus('Locomotion xong.'); }
}

// ---------- TRỤ CỘT 4.1: Animation Compression ----------
async function runCompress() {
  if (!S.rig) return;
  const level = $('aa-comp-level').value;
  const clip = clipById($('aa-comp-clip').value);
  Prog.start('Nén animation + đo 5 clip mẫu', { cancellable: false });
  await sleep(0);
  const res = compressClip(clip, level);
  S.lastCompressed = res.clip; S.lastCompOrig = clip;
  $('btn-aa-comp-play-orig').disabled = false;
  $('btn-aa-comp-play-comp').disabled = false;
  // Đo 5 clip mẫu ở cùng mức.
  const samples = ['basic_idle', 'basic_walk', 'basic_run', 'basic_attack', 'basic_wave'];
  const rows = samples.map((id) => {
    const c = clipById(id);
    const r = compressClip(c, level);
    return `<tr><td>${esc(c.name || id)}</td><td>${fmt(r.reductionPct, 0)}%</td><td>${fmt(r.maxErrDeg, 2)}°</td><td>${fmt(r.originalBytes / 1024, 1)} → ${fmt(r.compressedBytes / 1024, 1)} KB</td></tr>`;
  }).join('');
  setResult('aa-comp-result', `<b>Clip “${esc(clip.name)}” mức ${esc(level)}:</b> ${fmt(res.originalBytes / 1024, 1)} → ${fmt(res.compressedBytes / 1024, 1)} KB (giảm ${fmt(res.reductionPct, 0)}%) · sai số góc tối đa ${fmt(res.maxErrDeg, 2)}° ${res.maxErrDeg <= 2 ? '✓ ≤ 2°' : '✗ > 2°'}.<br>
  <table><tr><th>Clip mẫu</th><th>Giảm</th><th>Sai số tối đa</th><th>Kích thước</th></tr>${rows}</table>
  <i>Giảm keyframe bằng Ramer–Douglas–Peucker (khoảng cách thẳng đứng theo giá trị), lượng tử hoá đều, mã hoá delta + zigzag varint + RLE. CurveCodec 2 (model học máy) không chạy được trong trình duyệt — đây là nén cổ điển, không học máy.</i>`);
  Prog.finish('Nén xong.');
}

// ---------- TRỤ CỘT 4.2: Crowd Simulation ----------
function crowdDraw(agents, focus) {
  const cv = $('aa-crowd-canvas');
  const ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  ctx.fillStyle = '#10131a'; ctx.fillRect(0, 0, W, H);
  // Sân 20x20 m -> canvas.
  const sx = (x) => ((x + 10) / 20) * W;
  const sz = (z) => ((z + 10) / 20) * H;
  ctx.strokeStyle = '#2a2e38'; ctx.strokeRect(sx(-10), sz(-10), sx(10) - sx(-10), sz(10) - sz(-10));
  // Vùng nhìn trung tâm (foveal).
  if (focus) {
    ctx.strokeStyle = '#2563eb';
    ctx.beginPath(); ctx.arc(sx(focus.x), sz(focus.z), (4 / 20) * W, 0, Math.PI * 2); ctx.stroke();
  }
  for (const a of agents) {
    ctx.fillStyle = a.group % 2 ? '#f59e0b' : '#38bdf8';
    ctx.beginPath(); ctx.arc(sx(a.x), sz(a.z), 3, 0, Math.PI * 2); ctx.fill();
  }
}
async function runCrowd() {
  const n = Number($('aa-crowd-n').value);
  const foveated = $('aa-crowd-foveated').checked;
  stopCrowd();
  const agents = createCrowd(n, { seed: 42, area: 20, groupCount: 4 });
  const focus = { x: 0, z: 0 };
  const st = { agents, foveated, focus, running: true, lastT: performance.now(), frames: 0, fpsAcc: 0, fps: 0, collisions: 0, msPerFrame: 0, updated: 0, steps: 0, lastReport: 0, timer: null };
  S.crowd = st;
  $('btn-aa-crowd-run').disabled = true;
  $('btn-aa-crowd-stop').disabled = false;
  setResult('aa-crowd-result', `Đang chạy ${n} agent${foveated ? ' (Foveated bật)' : ''}…`);
  // setInterval thay rAF: vòng render 3D (SwiftShader, software) chiếm frame
  // rất lâu nên rAF của crowd gần như không chạy — kết quả không bao giờ hiện.
  // Mỗi tick = 1 bước sim 1/30 s; báo cáo theo thời gian thực 500 ms.
  st.timer = setInterval(() => {
    if (!S.crowd || !S.crowd.running) return;
    const now = performance.now();
    const dtReal = (now - st.lastT) / 1000; st.lastT = now;
    const t0 = performance.now();
    let subset = agents;
    if (foveated) {
      const r = foveatedSubset(agents, focus, st.steps);
      subset = r.update; st.updated += r.update.length;
    } else st.updated += agents.length;
    const r = stepCrowd(subset, 1 / 30, { rand: agents.rand });
    st.collisions = r.collisions; st.steps++;
    const ms = performance.now() - t0;
    st.msPerFrame = st.msPerFrame * 0.9 + ms * 0.1;
    st.frames++; st.fpsAcc += dtReal;
    if (st.fpsAcc >= 0.5) { st.fps = st.frames / st.fpsAcc; st.frames = 0; st.fpsAcc = 0; }
    crowdDraw(agents, foveated ? focus : null);
    if (now - st.lastReport >= 500) {
      st.lastReport = now;
      const updPct = (st.updated / (st.steps * n)) * 100;
      setResult('aa-crowd-result', `<b>${n} agent · ${foveated ? 'Foveated BẬT' : 'Foveated tắt'}:</b> ${fmt(st.fps, 0)} fps · ${fmt(st.msPerFrame, 2)} ms/frame (CPU step) · va chạm còn lại: ${st.collisions} · agent được cập nhật: ${fmt(updPct, 1)}%${foveated ? ` — tiết kiệm ${fmt(100 - updPct, 1)}% lượt cập nhật rig` : ''}.<br><i>Agent ngoài vòng xanh (bán kính 4 m quanh tâm nhìn) chỉ cập nhật 1/4 frame — đó là Foveated Animations: giảm chi tiết nơi mắt không nhìn kỹ.</i>`);
    }
  }, 33);
}
function stopCrowd() {
  if (S.crowd) { S.crowd.running = false; if (S.crowd.timer) clearInterval(S.crowd.timer); }
  S.crowd = null;
  $('btn-aa-crowd-run').disabled = false;
  $('btn-aa-crowd-stop').disabled = true;
}

// ---------- joystick ----------
function bindJoystick() {
  const pad = $('aa-joystick'), knob = $('aa-joystick-knob');
  const setKnob = () => {
    knob.style.transform = `translate(${joy.x * 52}px, ${joy.y * 52}px)`;
    const { speed, heading } = joySpeedHeading();
    $('aa-joy-speed').textContent = `${fmt(speed)} m/s`;
    $('aa-joy-heading').textContent = `${fmt((heading * 180) / Math.PI, 0)}°`;
  };
  const fromEvent = (e) => {
    const r = pad.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    let dx = (e.clientX - cx) / (r.width / 2), dy = (e.clientY - cy) / (r.height / 2);
    const m = Math.hypot(dx, dy);
    if (m > 1) { dx /= m; dy /= m; }
    joy.x = dx; joy.y = dy;
    setKnob();
  };
  pad.addEventListener('pointerdown', (e) => { joy.active = true; pad.setPointerCapture(e.pointerId); fromEvent(e); });
  pad.addEventListener('pointermove', (e) => { if (joy.active) fromEvent(e); });
  const end = () => { joy.active = false; joy.x = 0; joy.y = 0; setKnob(); };
  pad.addEventListener('pointerup', end);
  pad.addEventListener('pointercancel', end);
}

// ---------- wiring ----------
function init() {
  buildClipIndex();
  renderT2MSamples();
  bindJoystick();
  $('btn-aa-import').addEventListener('click', () => $('aa-file').click());
  $('aa-file').addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    if (f) { await importAndRig(f); }
    e.target.value = '';
  });
  $('btn-aa-rig').addEventListener('click', async () => {
    if (S.file) await importAndRig(S.file);
    else $('aa-file').click();
  });
  $('btn-aa-play').addEventListener('click', () => { const c = clipById($('aa-clip').value); playProcClip(c, { loop: true }); });
  $('btn-aa-play-clip').addEventListener('click', () => { const c = clipById($('aa-clip').value); playProcClip(c, { loop: true }); });
  $('btn-aa-stop').addEventListener('click', () => { stopAllLive(); setStatus('Đã dừng.'); });
  $('btn-aa-export').addEventListener('click', () => exportGLB(S.lastClip || clipById($('aa-clip').value)));
  $('aa-timeline').addEventListener('input', (e) => {
    // ADVANIM-FIX h2(scrub): tua phải pose ngay, cả khi ĐÃ DỪNG.
    // viewer.seekTo() (js/viewer.js, nhóm boss1-walk thêm) làm đúng
    // việc đó; fallback gán trực tiếp khi trang live chưa có seekTo.
    const pct = Number(e.target.value) / 100;
    const clip = (viewer.playing && viewer.playing.clip) || viewer.lastPlayed?.clip || S.lastClip;
    const dur = clip ? (clip.duration || 0) : 0;
    const t = pct * dur;
    if (typeof viewer.seekTo === 'function') viewer.seekTo(t);
    else if (viewer.playing) viewer.playing.time = t;
    $('aa-time-label').textContent = `${fmt(t)} / ${fmt(dur)} s`;
  });
  // P1
  $('btn-aa-mm-compare').addEventListener('click', runMMCompare);
  $('btn-aa-mm-live').addEventListener('click', startMMLive);
  $('btn-aa-mm-live-stop').addEventListener('click', () => { stopAllLive(); $('btn-aa-mm-live').disabled = false; $('btn-aa-mm-live-stop').disabled = true; setStatus('Motion Matching live đã dừng.'); });
  $('btn-aa-t2m-run').addEventListener('click', runText2Motion);
  $('aa-t2m-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') runText2Motion(); });
  // P2
  $('btn-aa-retarget').addEventListener('click', runRetarget2);
  $('btn-aa-retarget-play').addEventListener('click', playRetargeted);
  $('btn-aa-warp-jump').addEventListener('click', () => runWarp('jump-platform'));
  $('btn-aa-warp-shelf').addEventListener('click', () => runWarp('reach-shelf'));
  $('btn-aa-warp-stairs').addEventListener('click', () => runWarp('climb-stairs'));
  $('btn-aa-warp-play-orig').addEventListener('click', () => { if (S.lastWarpOrig) playProcClip(S.lastWarpOrig, { loop: true }); });
  $('btn-aa-warp-play-warped').addEventListener('click', () => { if (S.lastWarped) playProcClip(S.lastWarped, { loop: true }); });
  $('btn-aa-inertial-compare').addEventListener('click', runInertialCompare);
  $('btn-aa-inertial-play').addEventListener('click', playTransition);
  // P3
  $('aa-rag-tension').addEventListener('input', (e) => { $('aa-rag-tension-val').textContent = fmt(Number(e.target.value), 2); });
  $('aa-rag-impulse').addEventListener('input', (e) => { $('aa-rag-impulse-val').textContent = fmt(Number(e.target.value), 1) + ' rad/s'; });
  $('btn-aa-rag-push').addEventListener('click', runRagdollPush);
  $('btn-aa-rag-compare').addEventListener('click', runRagdollCompare);
  $('aa-loco-speed').addEventListener('input', (e) => { $('aa-loco-speed-val').textContent = fmt(Number(e.target.value), 1) + ' m/s'; });
  $('aa-loco-step').addEventListener('input', (e) => { $('aa-loco-step-val').textContent = fmt(Number(e.target.value), 2) + ' m'; });
  $('btn-aa-loco-run').addEventListener('click', runLoco);
  $('aa-loco-stairs-show').addEventListener('change', () => { if (!S.locoPlay) clearStairs(); });
  // P4
  $('btn-aa-comp-run').addEventListener('click', runCompress);
  $('btn-aa-comp-play-orig').addEventListener('click', () => { if (S.lastCompOrig) playProcClip(S.lastCompOrig, { loop: true }); });
  $('btn-aa-comp-play-comp').addEventListener('click', () => { if (S.lastCompressed) playProcClip(S.lastCompressed, { loop: true }); });
  $('btn-aa-crowd-run').addEventListener('click', runCrowd);
  $('btn-aa-crowd-stop').addEventListener('click', () => { stopCrowd(); setResult('aa-crowd-result', 'Đã dừng đám đông.'); });
  // Sliders hiển thị giá trị ban đầu.
  $('aa-rag-tension-val').textContent = '0.80';
  $('aa-rag-impulse-val').textContent = '2.0 rad/s';
  $('aa-loco-speed-val').textContent = '1.2 m/s';
  $('aa-loco-step-val').textContent = '0.12 m';
}
init();
