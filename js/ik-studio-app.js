// ik-studio-app.js — IK Studio: ghép 10 module solver js/ik-*.js thành trang chạy được.
// Luật đo được trong trình duyệt — không phải AI cloud, không gọi API ngoài.
// Tái dùng qua import (không copy logic solver): js/import.js (nhập GLB/FBX),
// js/viewer.js (viewport), js/mapping.js (auto-map), js/mocap-bvh.js +
// js/mocap-import.js + js/clip-tracks.js (clip CMU), js/auto-rig.js (Auto-Rig
// mesh-only), js/rigbiendang.js (đo biến dạng IMPORT, qua js/ik-skin.js),
// js/export.js (downloadBlob), js/ba-real.js (chỉ sampleTrackValue để nội suy
// track khi bake — cùng helper mà js/ik-footlock.js đã dùng).
// Solver: js/ik-two-bone.js, js/ik-limits.js, js/ik-fabrik.js, js/ik-spine.js,
// js/ik-footlock.js, js/ik-hand.js, js/ik-blend.js, js/ik-smooth.js, js/ik-skin.js.
// Trang KHÔNG tự viết lại solver nào: mọi phép giải đều gọi đúng hàm export
// của module, rồi áp vị trí khớp đã giải lên xương bằng phép quay
// setFromUnitVectors (hướng xương nghỉ -> hướng xương đã giải, giữ đúng
// độ dài đoạn xương). FABRIK không giữ twist — ghi rõ trong UI/docs.
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Viewer } from '../js/viewer.js';
import { loadCharacterFile } from '../js/import.js';
import { autoMapWithFallbacks } from '../js/mapping.js';
import { parseBVH, bvhBoneToRole } from '../js/mocap-bvh.js';
import { importMocap, KEY_TO_ROLE } from '../js/mocap-import.js';
import { combineAxisTracksToQuats } from '../js/clip-tracks.js';
import { DEFORM_DEG } from '../js/rigbiendang.js';
import { downloadBlob } from '../js/export.js';
import { sampleTrackValue } from '../js/ba-real.js';
import { solveTwoBoneIK } from '../js/ik-two-bone.js';
import { JOINT_LIMITS as IK_JOINT_LIMITS, checkJointAngles, signedFlexionDeg } from '../js/ik-limits.js';
import { solveFabrikChain, solveFullBodyIK, detectChains, defaultLimitsForChain } from '../js/ik-fabrik.js';
import { solveSpine, solveSpineTwist, solveSquat, maxBendBeforeImbalance } from '../js/ik-spine.js';
import { applyFootLock, lockableCheck, detectStanceFrames, footLockSummary } from '../js/ik-footlock.js';
import { solveHandReach, lookAt } from '../js/ik-hand.js';
import { checkBlend, blendWeights } from '../js/ik-blend.js';
import { measureJitterMm, smoothIkTargets } from '../js/ik-smooth.js';
import {
  measureDeformationFromPoses, buildAdjacencyFromIndices, measureWeightRoughness,
  repairUnweighted, laplacianSmoothSkin, findUnweighted,
} from '../js/ik-skin.js';
import { applyI18n, getLang } from '../js/i18n.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const r2 = (v) => Math.round(v * 100) / 100;
const r1 = (v) => Math.round(v * 10) / 10;
const DEG = Math.PI / 180;
const nextFrame = () => new Promise((r) => setTimeout(r, 0));

try { applyI18n(getLang() || 'vi'); } catch (err) { /* i18n là phụ: trang vẫn chạy bằng chữ Việt cứng */ }

// Nghịch đảo của canonicalizePositions (js/rig.js) — cùng bảng như
// js/mocap-skinbind-page.js, chỉ dùng để đưa đỉnh fix cổ về không gian gốc.
const DECANON = {
  'y-max': (p) => [p[0], p[1], p[2]],
  'y-min': (p) => [p[0], -p[1], p[2]],
  'z-max': (p) => [p[0], -p[2], p[1]],
  'z-min': (p) => [p[0], p[2], -p[1]],
  'x-max': (p) => [p[1], -p[0], p[2]],
  'x-min': (p) => [-p[1], p[0], p[2]],
};

const state = {
  charObj: null, charStats: null, fileName: '',
  bones: new Map(), boneNames: [],
  skinnedMeshes: [],
  restWorld: new Map(), // name -> {pos: [x,y,z], quat: THREE.Quaternion} lúc nghỉ (WORLD)
  restLocal: new Map(), // name -> THREE.Quaternion local lúc nghỉ (đo biến dạng: local so với local)
  restLocalEuler: new Map(), // name -> {x,y,z} deg (Euler XYZ local lúc nghỉ)
  chains: {}, chainsMissing: [],
  mapping: null,
  clips: [], // {id, name, source, clip: THREE.AnimationClip}
  activeClipId: null,
  mixer: null, mixerAction: null, playing: false,
  target: [0.3, 0.5, 0.3], pole: [0.3, 0, -1],
  lastSolve: null, // {fkAngles, ikAngles, fkQuats, ikQuats, chainBones, report}
  lastJitter: null, // {samples, times, jitter, endName} — đo jitter gần nhất
  skinBackup: null,
  lastGlbBlob: null, lastGlbName: null,
  cancelled: false,
};

// ---------- progress (thanh % + bước + Hủy thật giữa các chunk) ----------
function makeJob(elId) {
  const el = $(elId);
  const bar = el.querySelector('.bar-in');
  const lbl = el.querySelector('.lbl');
  const cancelBtn = el.querySelector('.iks-cancel');
  const job = {
    cancelled: false,
    start(label) { job.cancelled = false; el.style.display = 'block'; bar.style.width = '0%'; lbl.textContent = label || ''; },
    set(pct, label) { bar.style.width = Math.round(Math.max(0, Math.min(1, pct)) * 100) + '%'; if (label) lbl.textContent = label; },
    done(label) { bar.style.width = '100%'; if (label) lbl.textContent = label; },
    fail(label) { if (label) lbl.textContent = label; },
    hide() { el.style.display = 'none'; },
  };
  if (cancelBtn) cancelBtn.onclick = () => { job.cancelled = true; lbl.textContent += ' — đang hủy sau bước hiện tại…'; };
  return job;
}
const jobAutoRig = makeJob('iks-autorig-progress');
const jobMain = makeJob('iks-job-progress');
const jobExport = makeJob('iks-export-progress');

function showError(msg) { $('iks-error').textContent = msg || ''; }

// ---------- viewer + gizmo ----------
const viewer = new Viewer($('iks-viewport'));
viewer.onTick = (dt) => {
  if (state.mixer && state.playing) {
    state.mixer.update(dt);
    const t = state.mixer.time || 0;
    const clip = activeClip();
    if (clip) {
      // Mixer time tăng vô hạn khi loop — hiển thị thời gian trong vòng lặp.
      const tt = clip.clip.duration ? (t % clip.clip.duration) : t;
      $('iks-scrub').value = String(Math.min(1, tt / Math.max(clip.clip.duration, 1e-6)));
      $('iks-time-label').textContent = `${tt.toFixed(2)} / ${clip.clip.duration.toFixed(2)} s`;
    }
  }
};

const targetMesh = new THREE.Mesh(
  new THREE.SphereGeometry(0.03, 20, 14),
  new THREE.MeshBasicMaterial({ color: 0xff5c5c, transparent: true, opacity: 0.9 }),
);
targetMesh.name = 'IksTarget';
const poleMesh = new THREE.Mesh(
  new THREE.SphereGeometry(0.02, 16, 12),
  new THREE.MeshBasicMaterial({ color: 0xffd400, transparent: true, opacity: 0.9 }),
);
poleMesh.name = 'IksPole';
targetMesh.visible = false; poleMesh.visible = false;
viewer.scene.add(targetMesh); viewer.scene.add(poleMesh);

function syncGizmoFromState() {
  targetMesh.position.set(state.target[0], state.target[1], state.target[2]);
  poleMesh.position.set(
    state.target[0] + state.pole[0] * 0.15,
    state.target[1] + state.pole[1] * 0.15,
    state.target[2] + state.pole[2] * 0.15,
  );
  $('iks-target-x').value = r2(state.target[0]);
  $('iks-target-y').value = r2(state.target[1]);
  $('iks-target-z').value = r2(state.target[2]);
  $('iks-pole-x').value = r2(state.pole[0]);
  $('iks-pole-y').value = r2(state.pole[1]);
  $('iks-pole-z').value = r2(state.pole[2]);
}
function syncStateFromInputs() {
  state.target = [+$('iks-target-x').value || 0, +$('iks-target-y').value || 0, +$('iks-target-z').value || 0];
  state.pole = [+$('iks-pole-x').value || 0, +$('iks-pole-y').value || 0, +$('iks-pole-z').value || 0];
  syncGizmoFromState();
}
for (const id of ['iks-target-x', 'iks-target-y', 'iks-target-z', 'iks-pole-x', 'iks-pole-y', 'iks-pole-z']) {
  $(id).addEventListener('change', () => { syncStateFromInputs(); solveCurrent({ quiet: true }); });
}

// Kéo target/pole bằng raycast (OrbitControls tắt trong lúc kéo).
const _ray = new THREE.Raycaster();
const _ptr = new THREE.Vector2();
const _dragPlane = new THREE.Plane();
let dragWhat = null;
function setPtrFromEvent(e) {
  const r = viewer.renderer.domElement.getBoundingClientRect();
  _ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
}
viewer.renderer.domElement.addEventListener('pointerdown', (e) => {
  if (!state.charObj) return;
  setPtrFromEvent(e);
  _ray.setFromCamera(_ptr, viewer.camera);
  const hits = _ray.intersectObjects([targetMesh, poleMesh], false);
  if (!hits.length) return;
  dragWhat = hits[0].object === targetMesh ? 'target' : 'pole';
  viewer.controls.enabled = false;
  const n = new THREE.Vector3();
  viewer.camera.getWorldDirection(n);
  _dragPlane.setFromNormalAndCoplanarPoint(n, hits[0].object.position);
  viewer.renderer.domElement.setPointerCapture(e.pointerId);
});
viewer.renderer.domElement.addEventListener('pointermove', (e) => {
  if (!dragWhat) return;
  setPtrFromEvent(e);
  _ray.setFromCamera(_ptr, viewer.camera);
  const p = new THREE.Vector3();
  if (!_ray.ray.intersectPlane(_dragPlane, p)) return;
  if (dragWhat === 'target') state.target = [p.x, p.y, p.z];
  else {
    const d = [p.x - state.target[0], p.y - state.target[1], p.z - state.target[2]];
    const l = Math.hypot(d[0], d[1], d[2]) || 1;
    state.pole = [d[0] / l, d[1] / l, d[2] / l];
  }
  syncGizmoFromState();
  solveCurrent({ quiet: true });
});
const endDrag = () => { dragWhat = null; viewer.controls.enabled = true; };
viewer.renderer.domElement.addEventListener('pointerup', endDrag);
viewer.renderer.domElement.addEventListener('pointercancel', endDrag);

// ---------- nhân vật ----------
function boneWorldPos(name) {
  const b = state.bones.get(name);
  if (!b) return null;
  const v = new THREE.Vector3();
  b.getWorldPosition(v);
  return [v.x, v.y, v.z];
}
function poseSnapshot() {
  // Tư thế HIỆN TẠI (không phải nghỉ lúc load): solve luôn xuất phát từ đây.
  const snap = new Map();
  state.charObj.updateMatrixWorld(true);
  for (const [name, b] of state.bones) {
    const p = new THREE.Vector3(); b.getWorldPosition(p);
    const q = new THREE.Quaternion(); b.getWorldQuaternion(q);
    snap.set(name, { pos: [p.x, p.y, p.z], quat: q.clone() });
  }
  return snap;
}
function snapshotRest() {
  viewer.resetPose();
  state.charObj.updateMatrixWorld(true);
  state.restWorld.clear(); state.restLocal.clear(); state.restLocalEuler.clear();
  for (const [name, b] of state.bones) {
    const p = new THREE.Vector3(); b.getWorldPosition(p);
    const q = new THREE.Quaternion(); b.getWorldQuaternion(q);
    state.restWorld.set(name, { pos: [p.x, p.y, p.z], quat: q.clone() });
    state.restLocal.set(name, b.quaternion.clone());
    const e = new THREE.Euler().setFromQuaternion(b.quaternion, 'XYZ');
    state.restLocalEuler.set(name, { x: e.x / DEG, y: e.y / DEG, z: e.z / DEG });
  }
}
function collectBones() {
  state.bones.clear(); state.boneNames = []; state.skinnedMeshes = [];
  state.charObj.traverse((o) => {
    if (o.isBone) { state.bones.set(o.name, o); state.boneNames.push(o.name); }
    if (o.isSkinnedMesh) state.skinnedMeshes.push(o);
  });
}
function chainNamesFor(sel) {
  const c = state.chains[sel];
  return c ? [...c] : null;
}
// 2-bone: 3 khớp LIÊN TIẾP có tổng độ dài 2 đoạn LỚN NHẤT trong chuỗi.
// Tay [Shoulder, UpperArm, LowerArm, Hand]: bỏ đoạn vai (ngắn) -> lấy 3
// khớp CUỐI (UpperArm/LowerArm/Hand). Chân [UpperLeg, LowerLeg, Foot,
// Toe]: bỏ đoạn bàn chân (ngắn) -> lấy 3 khớp ĐẦU (UpperLeg/LowerLeg/
// Foot). Lấy "3 khớp cuối" cho cả hai là SAI với chân (lúc đó root thành
// LowerLeg, mid thành Foot, end thành Toe — đùi đo ra 0,146 m thay vì
// 0,220 m). Đo đúng trên boss1: tay 0,273+0,186=0,459 m; chân
// 0,220+0,146=0,366 m.
function twoBoneDef(sel) {
  const names = chainNamesFor(sel);
  if (!names || names.length < 3) return null;
  const posOf = (n) => {
    const r = state.restWorld.get(n);
    if (r) return r.pos;
    return boneWorldPos(n);
  };
  const segLen = (a, b) => {
    const pa = posOf(a), pb = posOf(b);
    if (!pa || !pb) return 0;
    return Math.hypot(pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]);
  };
  let best = null, bestLen = -1;
  for (let i = 0; i + 2 < names.length; i++) {
    const l = segLen(names[i], names[i + 1]) + segLen(names[i + 1], names[i + 2]);
    if (l > bestLen) { bestLen = l; best = i; }
  }
  if (best == null) return null;
  const pole = sel === 'armL' ? [0.3, 0, -1] : sel === 'armR' ? [-0.3, 0, -1] : [0, 0, 1];
  return {
    root: names[best], mid: names[best + 1], end: names[best + 2],
    joint: /arm/i.test(sel) ? 'elbow' : 'knee',
    pole,
  };
}
// three r160 GLTFLoader.createUniqueName -> PropertyBinding.sanitizeNodeName
// BỎ DẤU '.' khỏi tên node có animation: 'UpperArm.L' trong file GLB thành
// 'UpperArmL' trong trình duyệt (probe Node đọc JSON GLB thô nên không thấy).
// js/ik-fabrik.js NAME_TABLES chỉ liệt kê dạng có dấu chấm ('Shoulder.L'),
// nên detectChains() thất bại với rig kiểu boss1 TRONG TRÌNH DUYỆT.
// Sửa trong trang này (không sửa js/ik-fabrik.js): mở rộng danh sách tên
// bằng alias có dấu chấm rồi map kết quả về tên xương thật.
const DOTTED_ALIAS_RE = /^(Shoulder|UpperArm|LowerArm|Hand|UpperLeg|LowerLeg|Foot|Toe)(L|R)$/;
function expandNamesForDetect(names) {
  const out = [...names];
  const alias = new Map(); // tên có dấu chấm -> tên thật trong scene
  for (const n of names) {
    const m = DOTTED_ALIAS_RE.exec(n);
    if (m) { const dotted = `${m[1]}.${m[2]}`; alias.set(dotted, n); out.push(dotted); }
  }
  return { names: out, alias };
}
function refreshChainsUI() {
  const { names: expanded, alias } = expandNamesForDetect(state.boneNames);
  const det = detectChains(expanded);
  state.chains = {};
  for (const [k, list] of Object.entries(det.chains)) {
    state.chains[k] = list.map((n) => alias.get(n) || n);
  }
  state.chainsMissing = det.missing;
  const sel = $('iks-chain');
  for (const opt of sel.options) {
    const ok = !!state.chains[opt.value] || opt.value === 'fullbody';
    opt.disabled = !ok;
    opt.textContent = opt.textContent.replace(/ — thiếu khớp$/, '') + (ok ? '' : ' — thiếu khớp');
  }
  if (state.chains.spine) state.mapping = autoMapWithFallbacks(state.boneNames);
  else state.mapping = state.boneNames.length ? autoMapWithFallbacks(state.boneNames) : null;
}
function placeTargetAtChainEnd() {
  const sel = $('iks-chain').value;
  // Target mặc định PHẢI trong tầm với: đặt ở 0,8R dọc hướng root -> end
  // (như target T1 trong đo thật: 0,8R, sai số 0 mm). Đặt target ngay
  // trước đầu mút (+0,25 m) sẽ ra ngoài tầm (boss1: 0,51 m > tầm 0,459 m).
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  if (sel === 'spine' && state.chains.spine) {
    const headName = state.chains.spine[state.chains.spine.length - 1];
    const p = boneWorldPos(headName);
    if (p) state.target = [p[0], p[1] - 0.02, p[2] + 0.08]; // cúi nhẹ (< 20°)
  } else {
    const d = twoBoneDef(sel === 'fullbody' ? 'armR' : sel);
    if (d) {
      const root = boneWorldPos(d.root), mid = boneWorldPos(d.mid), end = boneWorldPos(d.end);
      if (root && mid && end) {
        const R = dist(root, mid) + dist(mid, end);
        const dir = [end[0] - root[0], end[1] - root[1], end[2] - root[2]];
        const l = Math.hypot(dir[0], dir[1], dir[2]) || 1;
        state.target = [root[0] + (dir[0] / l) * 0.8 * R, root[1] + (dir[1] / l) * 0.8 * R, root[2] + (dir[2] / l) * 0.8 * R];
      }
    }
  }
  const d = twoBoneDef(sel === 'fullbody' ? 'armR' : sel);
  if (d) state.pole = [...d.pole];
  syncGizmoFromState();
}
function refreshCharUI() {
  const s = state.charStats;
  const rigged = s && s.skinnedMeshes > 0 && s.bones.length >= 15;
  $('iks-char-info').textContent = s
    ? `${s.name} — ${s.bones.length} xương, ${s.skinnedMeshes} skinned mesh, ${(s.verts || 0).toLocaleString()} verts, cao ${r2(s.height || 0)} m${rigged ? '' : ' — MESH-ONLY (chưa rig)'}`
    : 'Chưa có nhân vật.';
  $('iks-char-kv').innerHTML = s ? [
    [s.bones.length, 'xương'], [s.skinnedMeshes, 'skinned mesh'],
    [(s.verts || 0).toLocaleString(), 'verts'], [Math.round(s.tris || 0).toLocaleString(), 'tris'],
    [r2(s.height || 0) + ' m', 'chiều cao'],
    [state.clips.length, 'clip'],
  ].map(([b, t]) => `<div><b>${esc(b)}</b><span>${esc(t)}</span></div>`).join('') : '';
  $('iks-btn-autorig').disabled = !s || rigged;
  const hasChar = !!state.charObj;
  for (const id of ['iks-btn-solve', 'iks-btn-reset-pose', 'iks-btn-blend-check', 'iks-btn-blend-apply', 'iks-btn-deform']) $(id).disabled = !hasChar;
  $('iks-btn-skin').disabled = !hasChar || !state.skinnedMeshes.length;
  $('iks-btn-export').disabled = !hasChar;
  $('iks-btn-bake').disabled = !hasChar || !activeClip();
  $('iks-btn-footlock').disabled = !hasChar || !activeClip();
  $('iks-btn-jitter').disabled = !hasChar || !activeClip();
  targetMesh.visible = hasChar; poleMesh.visible = hasChar;
}
async function loadCharacter(file) {
  if (!file) return;
  showError('');
  try {
    const { object, stats, animations } = await loadCharacterFile(file);
    stopPlayback();
    state.charObj = object; state.charStats = stats; state.fileName = file.name;
    state.clips = (animations || []).map((a, i) => ({ id: 'file-' + i, name: a.name || '(clip ' + (i + 1) + ')', source: 'file', clip: a }));
    state.activeClipId = state.clips.length ? state.clips[0].id : null;
    state.lastSolve = null; state.skinBackup = null;
    $('iks-btn-skin-restore').disabled = true;
    viewer.setObject(object);
    if (viewer.setSkeletonVisible) viewer.setSkeletonVisible(true);
    collectBones();
    snapshotRest();
    refreshChainsUI();
    placeTargetAtChainEnd();
    renderClipSelect();
    refreshCharUI();
    if (state.chainsMissing.length) {
      $('iks-char-info').textContent += ` — chuỗi thiếu khớp: ${state.chainsMissing.join(', ')} (không đoán tên xương).`;
    }
    if (stats.skinnedMeshes === 0 || stats.bones.length < 15) {
      $('iks-char-info').textContent += ' — file mesh-only (vd thandieu-Mixamo.fbx, nv2_1.glb): bấm Auto-Rig để tạo rig rồi mới chạy IK.';
    }
  } catch (err) { showError('Không đọc được nhân vật: ' + (err.message || err)); }
}
$('iks-char-file').addEventListener('change', (e) => loadCharacter(e.target.files[0]));
const charDrop = $('iks-char-drop');
charDrop.addEventListener('dragover', (e) => { e.preventDefault(); charDrop.classList.add('over'); });
charDrop.addEventListener('dragleave', () => charDrop.classList.remove('over'));
charDrop.addEventListener('drop', (e) => { e.preventDefault(); charDrop.classList.remove('over'); loadCharacter(e.dataTransfer.files[0]); });

// ---------- Auto-Rig (mesh-only) — đúng api của js/auto-rig.js ----------
function collectTestRigInput(rigState) {
  const jointPositions = {};
  for (const b of state.bones.values()) {
    const v = new THREE.Vector3(); b.getWorldPosition(v);
    jointPositions[b.name] = [v.x, v.y, v.z];
  }
  const positions = [];
  for (const mesh of state.skinnedMeshes) {
    const pos = mesh.geometry.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld); positions.push(v.x, v.y, v.z); }
  }
  const src = state.charStats ? (state.charStats.positionsFull || state.charStats.positions || []) : [];
  const flat = positions.length ? positions : src.flat();
  return {
    positions: flat, jointPositions, jointNames: state.boneNames,
    mapping: state.mapping ? state.mapping.map : null,
    height: state.charStats ? state.charStats.height : 1,
    feetMinY: state.charStats ? state.charStats.feetMinY : null,
    skinJoints: null, skinWeights: null,
  };
}
$('iks-btn-autorig').onclick = async () => {
  if (!state.charObj || !state.charStats) { showError('Chưa có nhân vật.'); return; }
  showError('');
  jobAutoRig.start('Auto-Rig: đang chuẩn bị…');
  state.cancelled = false;
  try {
    const { runAutoRigPipeline } = await import('../js/auto-rig.js');
    const { detectUpAxis, canonicalizePositions } = await import('../js/rig.js');
    const triples = (state.charStats.positions || []).map((p) => [p[0], p[1], p[2]]);
    const up = detectUpAxis(triples);
    const canonRes = (up.axis !== 'y' || up.headEnd !== 'max') ? canonicalizePositions(triples, up) : null;
    const canon = canonRes ? canonRes.positions : triples;
    const appliedCanon = canonRes ? canonRes.applied : 'y-max';
    const rigState = {
      character: {
        name: state.charStats.name, verts: state.charStats.verts, height: state.charStats.height || 1.8,
        positions: canon, positionsFull: state.charStats.positionsFull || canon,
        skinnedMeshes: 0, bones: [],
      },
      generatedRig: null,
    };
    const api = {
      state: rigState, characterObj: state.charObj,
      viewer: { setSkeletonVisible: (v) => { if (viewer.setSkeletonVisible) viewer.setSkeletonVisible(v); } },
      profileId: 'standard64', fingerCount: 0,
      progress: (s) => { jobAutoRig.set(0.5, `${s.label} — ${s.status}${s.detail ? ' (' + s.detail + ')' : ''}`); },
      toast: () => {},
      collectTestRigInput: () => collectTestRigInput(rigState),
      // Fix cổ: chỉ gộp đỉnh fix vào positions để pipeline đo lại (không gắn
      // mesh fix vào viewer như trang mocap-skinbind — ghi rõ khác biệt này).
      applyNeckAutofix: (res) => {
        const full = rigState.character.positionsFull;
        const pos = rigState.character.positions;
        const resInCanon = !full || full === pos;
        const deCanon = DECANON[appliedCanon] || DECANON['y-max'];
        const rawVerts = resInCanon ? res.vertices.map(deCanon) : res.vertices;
        const canonVerts = resInCanon ? res.vertices : canonicalizePositions(res.vertices, up).positions;
        rigState.character.positions = [...pos, ...canonVerts];
        rigState.character.positionsFull = (full && full !== pos) ? [...full, ...rawVerts] : rigState.character.positions;
      },
    };
    const report = await runAutoRigPipeline(api);
    if (jobAutoRig.cancelled) { jobAutoRig.fail('Đã hủy Auto-Rig (sau bước hiện tại).'); return; }
    if (!report || !report.ok) {
      jobAutoRig.fail('Auto-Rig thất bại: ' + (report && report.reason ? report.reason : 'không rõ nguyên nhân'));
      showError('Auto-Rig thất bại: ' + (report && report.reason ? report.reason : 'không rõ nguyên nhân'));
      return;
    }
    collectBones();
    viewer.setObject(state.charObj);
    snapshotRest();
    refreshChainsUI();
    placeTargetAtChainEnd();
    refreshCharUI();
    jobAutoRig.done(`Auto-Rig xong (${state.bones.length} xương, ${state.skinnedMeshes.length} skinned mesh).`);
    $('iks-char-info').textContent += ` — Auto-Rig xong (${state.bones.length} xương).`;
    $('iks-btn-autorig').disabled = true;
  } catch (err) { jobAutoRig.fail('Auto-Rig lỗi: ' + (err.message || err)); showError('Auto-Rig lỗi: ' + (err.message || err)); }
};

// ---------- áp vị trí khớp đã giải lên xương ----------
// Với mỗi xương trong chuỗi: hướng nghỉ (khớp con - khớp cha, world) ->
// hướng đã giải; quaternion thế giới mới = dq * quat nghỉ thế giới
// (dq = setFromUnitVectors), rồi đổi về local qua quat thế giới mới của
// xương cha. Giữ đúng độ dài đoạn xương (chỉ xoay, không dời khớp cha).
// Twist (roll) KHÔNG được giải — đúng giới hạn của FABRIK/2-bone vị trí.
function applySolvedPositions(jointNames, solvedPositions, snap, hipShiftVec = null) {
  const v = (a) => new THREE.Vector3(a[0], a[1], a[2]);
  const newWorldQuat = new Map();
  for (let i = 0; i < jointNames.length - 1; i++) {
    const rest = snap.get(jointNames[i]);
    const restChild = snap.get(jointNames[i + 1]);
    if (!rest || !restChild) continue;
    const restDir = v(restChild.pos).sub(v(rest.pos));
    const newDir = v(solvedPositions[i + 1]).sub(v(solvedPositions[i]));
    if (restDir.lengthSq() < 1e-12 || newDir.lengthSq() < 1e-12) continue;
    restDir.normalize(); newDir.normalize();
    const dq = new THREE.Quaternion().setFromUnitVectors(restDir, newDir);
    newWorldQuat.set(jointNames[i], dq.clone().multiply(rest.quat));
  }
  const last = jointNames[jointNames.length - 1];
  if (snap.get(last)) newWorldQuat.set(last, snap.get(last).quat.clone());
  const parentWorldQuat = (bone) => {
    const p = bone.parent;
    if (!p) return new THREE.Quaternion();
    if (p.isBone && newWorldQuat.has(p.name)) return newWorldQuat.get(p.name);
    if (p.isBone && snap.get(p.name)) return snap.get(p.name).quat.clone();
    const q = new THREE.Quaternion(); p.getWorldQuaternion(q); return q;
  };
  for (const name of jointNames) {
    const bone = state.bones.get(name);
    if (!bone || !newWorldQuat.has(name)) continue;
    const pw = parentWorldQuat(bone);
    bone.quaternion.copy(pw.clone().invert().multiply(newWorldQuat.get(name)));
  }
  if (hipShiftVec) {
    const hipsName = state.mapping && state.mapping.map && state.mapping.map.hips;
    const hips = (hipsName && state.bones.get(hipsName)) || state.bones.get('Hips');
    if (hips) {
      const pw = parentWorldQuat(hips);
      hips.position.add(v(hipShiftVec).applyQuaternion(pw.clone().invert()));
    }
  }
  state.charObj.updateMatrixWorld(true);
  return newWorldQuat;
}
// Góc Euler XYZ (độ) của các xương trong chuỗi ở tư thế hiện tại — dùng
// cho kiểm tra blend (FK vs IK).
function chainEulerDeg(boneNames) {
  const out = [];
  for (const name of boneNames) {
    const b = state.bones.get(name);
    if (!b) continue;
    const e = new THREE.Euler().setFromQuaternion(b.quaternion, 'XYZ');
    out.push(e.x / DEG, e.y / DEG, e.z / DEG);
  }
  return out;
}
function chainLocalQuats(boneNames) {
  const out = {};
  for (const name of boneNames) {
    const b = state.bones.get(name);
    if (b) out[name] = b.quaternion.clone();
  }
  return out;
}

// ---------- hard clamp: kẹp cứng góc gập bằng cách kéo target ----------
// Flex (độ) <-> khoảng cách root->end: d^2 = l1^2 + l2^2 + 2*l1*l2*cos(flex).
// Nếu flex sau solve vượt giới hạn, dời target ra xa theo hướng root->target
// tới đúng khoảng cách cho flex = giới hạn, rồi giải lại. Đây là clamp CỨNG
// (khác ik-limits.js vốn chỉ cảnh báo sau solve).
function hardClampTarget(root, target, l1, l2, maxFlexDeg) {
  const d = Math.hypot(target[0] - root[0], target[1] - root[1], target[2] - root[2]);
  const dLimit = Math.sqrt(l1 * l1 + l2 * l2 + 2 * l1 * l2 * Math.cos(maxFlexDeg * DEG));
  if (d >= dLimit) return { target: [...target], movedMm: 0, dLimit };
  const dir = [(target[0] - root[0]) / (d || 1), (target[1] - root[1]) / (d || 1), (target[2] - root[2]) / (d || 1)];
  return {
    target: [root[0] + dir[0] * dLimit, root[1] + dir[1] * dLimit, root[2] + dir[2] * dLimit],
    movedMm: (dLimit - d) * 1000, dLimit,
  };
}

// ---------- giải 1 chuỗi ở 1 tư thế (thuần vị trí — dùng chung cho Chạy IK + bake) ----------
// snap: poseSnapshot() của tư thế hiện tại. target: [x,y,z] world.
// Trả về {jointNames, positions, hipShiftVec, report} hoặc {error}.
function solveChainPositions(snap, target, opts = {}) {
  const chainSel = opts.chainSel || $('iks-chain').value;
  const solverSel = opts.solverSel || $('iks-solver').value;
  const pole = opts.pole || state.pole;
  const posOf = (name) => (snap.get(name) ? snap.get(name).pos : null);
  const hardClamp = $('iks-hard-clamp').checked;

  if (solverSel === 'twobone') {
    const d = twoBoneDef(chainSel);
    if (!d) return { error: 'Chuỗi ' + chainSel + ' thiếu khớp cho 2-bone (cần đủ 3 khớp cuối).' };
    const root = posOf(d.root), mid = posOf(d.mid), end = posOf(d.end);
    if (!root || !mid || !end) return { error: 'Không đọc được vị trí khớp ' + [d.root, d.mid, d.end].join('/') + '.' };
    let r = solveTwoBoneIK(root, mid, end, target, pole);
    if (!r.ok) return { error: '2-bone solve lỗi: ' + r.reason };
    const lim = IK_JOINT_LIMITS[d.joint];
    let clampInfo = null;
    const viol = checkJointAngles({ [d.joint]: r.midFlexAfterDeg });
    if (hardClamp && viol.violations.length) {
      const adj = hardClampTarget(root, target, r.l1, r.l2, lim.max);
      const r2solve = solveTwoBoneIK(root, mid, end, adj.target, pole);
      if (r2solve.ok) {
        clampInfo = { joint: d.joint, beforeDeg: r1(r.midFlexAfterDeg), afterDeg: r1(r2solve.midFlexAfterDeg), limitDeg: lim.max, movedMm: r1(adj.movedMm) };
        r = r2solve;
      }
    }
    return {
      jointNames: [d.root, d.mid, d.end],
      positions: [r.root, r.midPos, r.endPos],
      report: {
        solver: '2-bone analytic', chain: chainSel, ...r,
        flexBeforeDeg: r1(r.midFlexBeforeDeg), flexAfterDeg: r1(r.midFlexAfterDeg),
        violations: viol.violations, clampInfo,
      },
    };
  }

  if (solverSel === 'fabrik') {
    const names = chainNamesFor(chainSel);
    if (!names) return { error: 'Chuỗi ' + chainSel + ' thiếu khớp.' };
    const positions = names.map((n) => posOf(n));
    if (positions.some((p) => !p)) return { error: 'Không đọc được vị trí khớp chuỗi ' + chainSel + '.' };
    // Cúi sâu: FABRIK cột sống không hội tụ (residual đo được 38,8–93,7 mm)
    // -> tự chuyển sang solveSpine, ghi rõ.
    if (chainSel === 'spine') {
      const hips = positions[0];
      const headRest = positions[positions.length - 1];
      const a = [headRest[0] - hips[0], headRest[1] - hips[1], headRest[2] - hips[2]];
      const b = [target[0] - hips[0], target[1] - hips[1], target[2] - hips[2]];
      const la = Math.hypot(...a), lb = Math.hypot(...b);
      const implied = la > 1e-9 && lb > 1e-9
        ? (Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (la * lb)))) / DEG) : 0;
      if (implied > 20) {
        return solveSpinePositions(snap, implied, 0, { autoFromFabrik: true, impliedBendDeg: r1(implied) });
      }
    }
    const limits = defaultLimitsForChain(names, chainSel);
    const hingeLimits = {};
    names.forEach((n, i) => {
      if (/ForeArm|LowerArm/i.test(n)) hingeLimits[i] = IK_JOINT_LIMITS.elbow.max;
      else if (/Leg|Calf|LowerLeg/i.test(n)) hingeLimits[i] = IK_JOINT_LIMITS.knee.max;
      else if (/Spine|Chest/i.test(n)) hingeLimits[i] = 15;
    });
    const r = solveFabrikChain(positions, target, {
      iterations: 20, tolerance: 0.001,
      limits: names.map((n) => limits[n] ?? 180),
      hingeLimits,
      pole, poleJoint: Math.floor((names.length - 1) / 2),
    });
    return {
      jointNames: names, positions: r.positions,
      report: {
        solver: 'FABRIK', chain: chainSel, iterations: r.iterations,
        residualMm: r.errorMm, reached: r.reached, unreachable: r.unreachable,
        limitsOk: r.limitsOk, hingeViolations: r.hingeViolations,
        perJointBendDeg: r.perJointBendDeg, timeMs: r.timeMs,
      },
    };
  }

  if (solverSel === 'spine') {
    const bend = +$('iks-spine-bend').value || 0;
    const lean = +$('iks-spine-lean').value || 0;
    return solveSpinePositions(snap, bend, lean, {});
  }

  if (solverSel === 'hand') {
    if (chainSel !== 'armL' && chainSel !== 'armR') {
      return { error: 'Solver tay cần chọn chuỗi tay trái/phải (armL/armR).' };
    }
    const d = twoBoneDef(chainSel);
    const root = posOf(d.root), mid = posOf(d.mid), end = posOf(d.end);
    if (!root || !mid || !end) return { error: 'Không đọc được vị trí khớp tay.' };
    const r = solveHandReach(root, mid, end, target);
    return {
      jointNames: [d.root, d.mid, d.end],
      positions: [root, r.elbowPos, r.handSolved],
      report: {
        solver: 'hand reach (2-bone 3D + FK kiểm chứng)', chain: chainSel,
        shoulderDeg: r.shoulderDeg, elbowDeg: r.elbowDeg, residualMm: r.residualMm,
        reachable: r.reachable, shortfallMm: r.shortfallMm,
        targetDistMm: r.targetDistMm, reachMm: r.reachMm,
      },
    };
  }

  if (solverSel === 'fullbody') {
    const jointPositions = new Map();
    for (const [name, s] of snap) jointPositions.set(name, [...s.pos]);
    const targets = {};
    const restEnd = (sel, kind) => {
      const names = chainNamesFor(sel);
      if (!names) return null;
      const p = posOf(names[names.length - 1]);
      return p;
    };
    if (state.chains.spine) targets.head = chainSel === 'spine' ? target : restEnd('spine');
    if (state.chains.armL) targets.handL = chainSel === 'armL' ? target : restEnd('armL');
    if (state.chains.armR) targets.handR = (chainSel === 'armR' || chainSel === 'fullbody') ? target : restEnd('armR');
    if (state.chains.legL) targets.footL = chainSel === 'legL' ? target : restEnd('legL');
    if (state.chains.legR) targets.footR = chainSel === 'legR' ? target : restEnd('legR');
    const r = solveFullBodyIK(jointPositions, state.chains, targets, {
      iterations: 20, tolerance: 0.001,
      poleArmL: [0.3, 0, -1], poleArmR: [-0.3, 0, -1], poleLegL: [0, 0, 1], poleLegR: [0, 0, 1],
    });
    const jointNames = [];
    const positions = [];
    for (const names of Object.values(state.chains)) {
      for (const n of names) {
        if (!jointNames.includes(n)) { jointNames.push(n); positions.push(r.positions.get(n)); }
      }
    }
    return {
      jointNames, positions,
      report: { solver: 'FABRIK toàn thân (tuần tự spine → tay/chân)', chain: 'fullbody', perChain: r.results },
    };
  }
  return { error: 'Solver chưa chọn.' };
}

// Cột sống: solveSpine (cúi/nghiêng + bù hông) + twist + squat.
function solveSpinePositions(snap, bendDeg, leanDeg, extra = {}) {
  const names = chainNamesFor('spine');
  if (!names) return { error: 'Chuỗi cột sống thiếu khớp.' };
  const posOf = (name) => (snap.get(name) ? snap.get(name).pos : null);
  const positions = names.map((n) => posOf(n));
  if (positions.some((p) => !p)) return { error: 'Không đọc được vị trí khớp cột sống.' };
  const legL = chainNamesFor('legL'), legR = chainNamesFor('legR');
  const footL = legL ? posOf(legL[legL.length - 1]) : [positions[0][0] + 0.1, 0, positions[0][2]];
  const footR = legR ? posOf(legR[legR.length - 1]) : [positions[0][0] - 0.1, 0, positions[0][2]];
  const squat = +$('iks-spine-squat').value || 0;
  const twist = +$('iks-spine-twist').value || 0;
  let r;
  if (squat > 0) r = solveSquat(positions, footL, footR, squat, {});
  else r = solveSpine(positions, footL, footR, bendDeg, leanDeg, {});
  let twistInfo = null;
  if (twist) {
    twistInfo = solveSpineTwist(positions, twist, {});
    // Twist là góc từng đốt, không phải vị trí: KHÔNG áp ở đây — vị trí
    // đã giải sẽ ghi đè quaternion ở applySolvedPositions. Người gọi áp
    // twist SAU applySolvedPositions bằng applySpineTwist().
  }
  const bal = maxBendBeforeImbalance(positions, footL, footR, {});
  return {
    jointNames: names, positions: r.positions, hipShiftVec: r.hipShiftVec,
    report: {
      solver: 'solveSpine (cúi/nghiêng + bù thăng bằng)', chain: 'spine',
      appliedBendDeg: r.appliedBendDeg, unappliedBendDeg: r.unappliedBendDeg,
      appliedLeanDeg: r.appliedLeanDeg, hipShiftM: r.hipShiftM,
      balanceBefore: r.balanceBefore, balanceAfter: r.balanceAfter,
      kneeBendEstimateDeg: r.kneeBendEstimateDeg ?? null, hipDropM: r.hipDropM ?? 0,
      twistInfo, maxBalancedBendDeg: bal.maxBalancedBendDeg, maxBendAtLimit: bal.atLimit,
      ...extra,
    },
  };
}

// Áp twist cột sống SAU khi đã áp vị trí (xoay quanh trục dọc Y local,
// tích lũy từ dưới lên). Phải gọi sau applySolvedPositions, không trước.
function applySpineTwist(names, twistInfo) {
  if (!twistInfo) return;
  const cum = [0];
  for (let i = 0; i < twistInfo.perSegmentTwistDeg.length; i++) cum.push(cum[i] + twistInfo.perSegmentTwistDeg[i]);
  for (let i = 1; i < names.length; i++) {
    const b = state.bones.get(names[i]);
    if (!b) continue;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, cum[i] * DEG, 0, 'YXZ'));
    b.quaternion.premultiply(q);
  }
  state.charObj.updateMatrixWorld(true);
}

// ---------- Chạy IK (tương tác) ----------
function formatIkReport(rep, extra = {}) {
  const lines = [];
  lines.push(`solver: ${rep.solver} — chuỗi ${rep.chain}`);
  if (rep.reach) lines.push(`tầm với: ${rep.reach}${rep.reach !== 'ok' ? ` (thiếu ${r1(rep.shortfallMm)} mm)` : ''} — sai số đầu mút ${r1(rep.endErrorMm)} mm`);
  if (rep.flexAfterDeg != null) {
    lines.push(`gập khớp giữa: ${rep.flexBeforeDeg}° → ${rep.flexAfterDeg}° (nghỉ ${rep.flexBeforeDeg}°)`);
    if (rep.violations && rep.violations.length) {
      lines.push(`⚠ VIOLATION (chưa kẹp): ${rep.violations.map((v) => `${v.joint} ${v.inputDeg}° vượt ${v.limitDeg}° (+${r1(v.overDeg)}°)`).join('; ')}`);
    } else lines.push('giới hạn khớp: trong bảng (khuỷu ≤145° / gối ≤140°)');
    if (rep.clampInfo) lines.push(`⛓ clamp cứng ĐÃ KẸP: ${rep.clampInfo.joint} ${rep.clampInfo.beforeDeg}° → ${rep.clampInfo.afterDeg}° (giới hạn ${rep.clampInfo.limitDeg}°), target dời ${rep.clampInfo.movedMm} mm`);
    lines.push(`pole lệch sau solve: ${r1(rep.poleDeviationAfterDeg)}° (trước ${r1(rep.poleDeviationBeforeDeg)}°) — xoay ${r1(rep.poleRotatedDeg)}°`);
    lines.push(`sai số đoạn xương: ${r1(rep.segmentCheck.l1ErrorMm)}/${r1(rep.segmentCheck.l2ErrorMm)} mm`);
  }
  if (rep.iterations != null) {
    lines.push(`FABRIK: ${rep.iterations} vòng — residual ${r1(rep.residualMm)} mm — ${rep.reached ? 'tới target' : rep.unreachable ? 'KHÔNG TỚI ĐƯỢC (ngoài tầm)' : 'chưa hội tụ'}`);
    if (rep.hingeViolations && rep.hingeViolations.length) lines.push(`⚠ hinge violation: ${rep.hingeViolations.map((v) => `khớp #${v.jointIndex} gập ${r1(v.bendDeg)}° > ${v.maxDeg}°`).join('; ')}`);
    if (rep.perJointBendDeg) lines.push(`gập từng khớp: [${rep.perJointBendDeg.map((v) => r1(v)).join(', ')}]°`);
  }
  if (rep.appliedBendDeg != null) {
    lines.push(`cúi áp dụng ${r1(rep.appliedBendDeg)}° (chưa áp ${r1(rep.unappliedBendDeg)}°) — nghiêng ${r1(rep.appliedLeanDeg)}° — hông dịch ${r1(rep.hipShiftM * 1000)} mm`);
    lines.push(`thăng bằng: trước ${rep.balanceBefore.balanced ? 'trong' : 'NGOÀI ' + r1(rep.balanceBefore.outsideMm) + ' mm'} → sau ${rep.balanceAfter.balanced ? 'trong đa giác chân' : 'NGOÀI ' + r1(rep.balanceAfter.outsideMm) + ' mm'}`);
    if (rep.kneeBendEstimateDeg != null) lines.push(`ngồi: hạ hông ${r1(rep.hipDropM * 1000)} mm — gối ƯỚC TÍNH ${r1(rep.kneeBendEstimateDeg)}° (chỉ tham chiếu, chân chưa giải thật)`);
    lines.push(`cúi tối đa còn giữ thăng bằng (đo trên chuỗi thật): ${r1(rep.maxBalancedBendDeg)}°${rep.maxBendAtLimit ? ' (đạt giới hạn)' : ''}`);
    if (rep.twistInfo) lines.push(`xoay thân: áp ${r1(rep.twistInfo.appliedTwistDeg)}° (chưa áp ${r1(rep.twistInfo.unappliedTwistDeg)}°) — mỗi đốt ${rep.twistInfo.perSegmentTwistDeg.map((v) => r1(v)).join('/')}°`);
    if (rep.autoFromFabrik) lines.push(`⚠ TỰ CHUYỂN SOLVER: FABRIK cột sống không hội tụ khi cúi sâu (góc cúi ngầm ${rep.impliedBendDeg}° > 20°) → đã dùng solveSpine thay cho target này.`);
  }
  if (rep.solver && rep.solver.startsWith('hand reach')) {
    lines.push(`tay: vai ${rep.shoulderDeg}° — khuỷu ${rep.elbowDeg}° — residual FK ${r1(rep.residualMm)} mm — ${rep.reachable ? 'tới được' : 'NGOÀI TẦM, thiếu ' + r1(rep.shortfallMm) + ' mm'} (tầm ${rep.reachMm} mm, target cách ${rep.targetDistMm} mm)`);
  }
  if (rep.perChain) {
    for (const [k, v] of Object.entries(rep.perChain)) {
      if (v.error) lines.push(`${k}: lỗi ${v.error}`);
      else lines.push(`${k}: residual ${r1(v.errorMm)} mm, ${v.iterations} vòng, ${v.reached ? 'tới' : 'chưa tới'}`);
    }
    lines.push('Lưu ý: full-body giải TUẦN TỰ (spine → tay/chân), không phải đồng thời — tay kéo vai thì cột sống không tự bù trong cùng một lần giải.');
  }
  if (extra.lookAt) {
    const la = extra.lookAt;
    lines.push(`nhìn: yaw cần ${la.yawDeg}° → áp ${la.yawAppliedDeg}°; pitch cần ${la.pitchDeg}° → áp ${la.pitchAppliedDeg}°${la.clamped ? ` — KẸP GIỚI HẠN, còn lệch ${la.residualDeg}° (không giả vờ nhìn trúng)` : ' — trong giới hạn'}`);
  }
  if (extra.ankleDeviation != null) lines.push(`cổ chân (LỆCH so với tư thế nghỉ, không phải góc tuyệt đối): ${r1(extra.ankleDeviation)}° — giới hạn ±45° lệch; góc tuyệt đối lúc đứng đã ~69° là bình thường.`);
  return lines.join('\n');
}
function solveCurrent({ quiet = false } = {}) {
  if (!state.charObj) return null;
  syncStateFromInputs();
  const snap = poseSnapshot();
  const fkAngles = chainEulerDeg(solveChainBoneNames());
  const solved = solveChainPositions(snap, state.target);
  if (solved.error) {
    if (!quiet) $('iks-ik-result').textContent = 'Lỗi: ' + solved.error;
    return null;
  }
  const fkQuats = chainLocalQuats(solved.jointNames);
  applySolvedPositions(solved.jointNames, solved.positions, snap, solved.hipShiftVec || null);
  if (solved.report.twistInfo) applySpineTwist(solved.jointNames, solved.report.twistInfo);
  const ikAngles = chainEulerDeg(solved.jointNames);
  const ikQuats = chainLocalQuats(solved.jointNames);
  state.lastSolve = { fkAngles, ikAngles, fkQuats, ikQuats, chainBones: solved.jointNames, report: solved.report };
  // Look-at (tùy chọn): đầu nhìn vào target, kẹp yaw ±60° / pitch ±40°.
  let lookAtRes = null;
  if ($('iks-lookat').checked) {
    const headName = state.chains.spine ? state.chains.spine[state.chains.spine.length - 1] : null;
    const headPos = headName ? boneWorldPos(headName) : null;
    if (headPos) {
      lookAtRes = lookAt(headPos, state.target, [0, 0, 1], { yawDeg: 60, pitchDeg: 40 });
      const neckName = state.chains.spine ? state.chains.spine[state.chains.spine.length - 2] : null;
      const neck = neckName ? state.bones.get(neckName) : null;
      if (neck && lookAtRes.ok) {
        const snapNeck = snap.get(neckName);
        const qYaw = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, lookAtRes.yawAppliedDeg * DEG, 0, 'YXZ'));
        const qPitch = new THREE.Quaternion().setFromEuler(new THREE.Euler(-lookAtRes.pitchAppliedDeg * DEG, 0, 0, 'YXZ'));
        const qWorld = qYaw.clone().multiply(qPitch).multiply(snapNeck.quat);
        const parent = neck.parent;
        const pq = new THREE.Quaternion();
        if (parent) parent.getWorldQuaternion(pq);
        neck.quaternion.copy(pq.invert().multiply(qWorld));
        state.charObj.updateMatrixWorld(true);
      }
    }
  }
  // Cổ chân: đo ĐỘ LỆCH so với nghỉ (không đo góc tuyệt đối).
  let ankleDeviation = null;
  const chainSel = $('iks-chain').value;
  if (chainSel === 'legL' || chainSel === 'legR') {
    const d = twoBoneDef(chainSel);
    const rest = state.restWorld;
    if (d && rest.get(d.root) && rest.get(d.mid) && rest.get(d.end)) {
      const distalName = chainNamesFor(chainSel)[chainNamesFor(chainSel).length - 1];
      const restToe = rest.get(distalName);
      const curToe = snap.get(distalName);
      if (restToe && curToe) {
        const aRest = signedFlexionDeg(rest.get(d.mid).pos, rest.get(d.end).pos, restToe.pos, [0, 0, 1]);
        const snapNow = poseSnapshot();
        const aCur = signedFlexionDeg(snapNow.get(d.mid).pos, snapNow.get(d.end).pos, snapNow.get(distalName).pos, [0, 0, 1]);
        ankleDeviation = aCur - aRest;
      }
    }
  }
  const text = formatIkReport(solved.report, { lookAt: lookAtRes, ankleDeviation });
  $('iks-ik-result').textContent = text;
  return solved;
}
function solveChainBoneNames() {
  const chainSel = $('iks-chain').value;
  const solverSel = $('iks-solver').value;
  if (solverSel === 'twobone' || solverSel === 'hand') {
    const d = twoBoneDef(chainSel);
    return d ? [d.root, d.mid] : [];
  }
  if (solverSel === 'spine') return chainNamesFor('spine') || [];
  if (solverSel === 'fullbody') return Object.values(state.chains).flat();
  return chainNamesFor(chainSel) || [];
}
$('iks-btn-solve').onclick = () => solveCurrent();
$('iks-btn-reset-pose').onclick = () => {
  viewer.resetPose();
  state.charObj.updateMatrixWorld(true);
  state.lastSolve = null;
  placeTargetAtChainEnd();
  $('iks-ik-result').textContent = 'Đã đặt lại tư thế nghỉ.';
};
$('iks-chain').addEventListener('change', () => {
  const sel = $('iks-chain').value;
  $('iks-spine-ctl').style.display = (sel === 'spine' || $('iks-solver').value === 'spine') ? 'flex' : 'none';
  placeTargetAtChainEnd();
  solveCurrent({ quiet: true });
});
$('iks-solver').addEventListener('change', () => {
  const s = $('iks-solver').value;
  $('iks-spine-ctl').style.display = (s === 'spine' || $('iks-chain').value === 'spine') ? 'flex' : 'none';
  if (s === 'spine') $('iks-chain').value = 'spine';
  if (s === 'fullbody') $('iks-chain').value = 'fullbody';
  placeTargetAtChainEnd();
  solveCurrent({ quiet: true });
});

// ---------- blend IK/FK ----------
function blendCheckText() {
  const ls = state.lastSolve;
  if (!ls) return { error: 'Chưa có lần solve IK nào — bấm “Chạy IK” trước.' };
  const frames = Math.max(1, +$('iks-blend-frames').value || 16);
  const ease = $('iks-blend-ease').value;
  const duration = frames / 30;
  const c = checkBlend(ls.fkAngles, ls.ikAngles, { duration, fps: 30, ease, from: 0, to: 1 });
  return { check: c, frames, ease, duration };
}
$('iks-btn-blend-check').onclick = () => {
  const r = blendCheckText();
  if (r.error) { $('iks-blend-info').textContent = r.error; return; }
  const { check: c, frames, ease } = r;
  $('iks-blend-info').textContent = c.ok
    ? `Blend OK: ${frames} khung ${ease} — nhảy tối đa ${c.maxJumpDeg}°/khung ≤ 2° (chênh lớn nhất ${c.maxAngleDiffDeg}°).`
    : `⚠ Blend VƯỢT NGƯỠNG: ${frames} khung ${ease} cho nhảy tối đa ${c.maxJumpDeg}°/khung > 2° (chênh ${c.maxAngleDiffDeg}°) — cần ≥${c.requiredFrames} khung (${c.requiredDurationS} s) hoặc dùng ease linear.`;
  $('iks-ik-result').textContent = `blend ${ease} ${frames} khung (${r.duration.toFixed(3)} s) @30fps:\n`
    + `chênh góc lớn nhất ${c.maxAngleDiffDeg}° — nhảy tối đa ${c.maxJumpDeg}°/khung (khung tệ nhất ${c.worstFrame}, khớp #${c.worstJoint}) — ${c.ok ? 'ĐẠT ngưỡng 2°/khung' : 'KHÔNG ĐẠT'}\n`
    + `số khung yêu cầu: ${c.requiredFrames} (${c.requiredDurationS} s). Đo thật trên boss1 Run: chênh 20,52° — smoothstep 0,5 s (15 khung) cho 2,05°/khung, KHÔNG đạt; 16 khung (0,533 s) mới đạt.`;
};
$('iks-btn-blend-apply').onclick = async () => {
  const ls = state.lastSolve;
  if (!ls) { $('iks-blend-info').textContent = 'Chưa có lần solve IK nào — bấm “Chạy IK” trước.'; return; }
  const r = blendCheckText();
  if (r.error) { $('iks-blend-info').textContent = r.error; return; }
  const { frames, ease, duration } = r;
  const weights = blendWeights({ from: 0, to: 1, duration, fps: 30, ease });
  // Khôi phục tư thế FK (trước solve), rồi nội suy tới IK theo trọng số.
  for (const [name, q] of Object.entries(ls.fkQuats)) {
    const b = state.bones.get(name);
    if (b) b.quaternion.copy(q);
  }
  state.charObj.updateMatrixWorld(true);
  jobMain.start(`Blend IK/FK: ${frames} khung ${ease}…`);
  const angleSeq = [ls.fkAngles];
  let cancelled = false;
  for (let f = 1; f < weights.length; f++) {
    if (jobMain.cancelled) { cancelled = true; break; }
    const w = weights[f].weight;
    for (const name of ls.chainBones) {
      const b = state.bones.get(name);
      if (!b || !ls.fkQuats[name] || !ls.ikQuats[name]) continue;
      b.quaternion.copy(ls.fkQuats[name]).slerp(ls.ikQuats[name], w);
    }
    state.charObj.updateMatrixWorld(true);
    angleSeq.push(chainEulerDeg(ls.chainBones));
    jobMain.set(f / (weights.length - 1), `Blend IK/FK: khung ${f}/${weights.length - 1} (w=${w.toFixed(2)})…`);
    await new Promise((res) => requestAnimationFrame(res));
  }
  // Đo nhảy thật trên dãy góc đã chạy (không tin con số dự đoán).
  let maxJump = 0;
  for (let f = 1; f < angleSeq.length; f++) {
    for (let j = 0; j < angleSeq[f].length; j++) {
      let d = angleSeq[f][j] - angleSeq[f - 1][j];
      d = ((d % 360) + 540) % 360 - 180;
      maxJump = Math.max(maxJump, Math.abs(d));
    }
  }
  if (cancelled) { jobMain.fail('Blend đã hủy giữa chừng.'); return; }
  jobMain.done(`Blend xong: ${frames} khung ${ease} — nhảy tối đa đo thật ${r1(maxJump)}°/khung ${maxJump <= 2 ? '(≤ 2°: ĐẠT)' : '(> 2°: VƯỢT NGƯỠNG)'}.`);
  $('iks-blend-info').textContent = `Blend xong: nhảy tối đa đo thật ${r1(maxJump)}°/khung ${maxJump <= 2 ? '— ĐẠT ngưỡng 2°.' : '— VƯỢT ngưỡng 2°, tăng số khung hoặc đổi ease linear.'}`;
};

// ---------- clip: danh sách + phát ----------
// ---------- clip: danh sách + phát ----------
function activeClip() { return state.clips.find((c) => c.id === state.activeClipId) || null; }
function renderClipSelect() {
  const sel = $('iks-clip-select');
  sel.innerHTML = state.clips.length
    ? state.clips.map((c) => `<option value="${esc(c.id)}">${esc(c.name)} (${esc(c.source)}, ${c.clip.duration.toFixed(2)} s)</option>`).join('')
    : '<option value="">— chưa có clip —</option>';
  sel.value = state.activeClipId || '';
  const has = !!activeClip();
  $('iks-btn-play').disabled = !has;
  $('iks-btn-stop').disabled = !has;
  $('iks-btn-bake').disabled = !state.charObj || !has;
  $('iks-btn-footlock').disabled = !state.charObj || !has;
  $('iks-btn-jitter').disabled = !state.charObj || !has;
  if (has) $('iks-time-label').textContent = `0,00 / ${activeClip().clip.duration.toFixed(2)} s`;
}
$('iks-clip-select').addEventListener('change', () => {
  state.activeClipId = $('iks-clip-select').value || null;
  stopPlayback();
  renderClipSelect();
});
function addClip(clip, source) {
  const id = 'clip-' + Date.now() + '-' + Math.floor(Math.random() * 1000);
  state.clips.push({ id, name: clip.name || '(clip)', source, clip });
  state.activeClipId = id;
  renderClipSelect();
  return id;
}
function playActiveClip() {
  const c = activeClip();
  if (!c || !state.charObj) return;
  if (!state.mixer) state.mixer = new THREE.AnimationMixer(state.charObj);
  if (state.mixerAction) state.mixerAction.stop();
  viewer.resetPose();
  state.charObj.updateMatrixWorld(true);
  state.mixerAction = state.mixer.clipAction(c.clip);
  state.mixerAction.setLoop(THREE.LoopRepeat, Infinity);
  state.mixerAction.clampWhenFinished = false;
  state.mixerAction.play();
  state.playing = true;
  $('iks-btn-play').textContent = '⏸ Tạm dừng';
}
function pausePlayback() {
  if (state.mixerAction) state.mixerAction.paused = true;
  state.playing = false;
  $('iks-btn-play').textContent = '▶ Phát';
}
function stopPlayback() {
  if (state.mixerAction) state.mixerAction.stop();
  state.mixerAction = null;
  state.playing = false;
  if (state.mixer) state.mixer.setTime(0);
  $('iks-btn-play').textContent = '▶ Phát';
  if (state.charObj) { viewer.resetPose(); state.charObj.updateMatrixWorld(true); }
}
$('iks-btn-play').onclick = () => {
  if (state.playing) pausePlayback();
  else {
    if (state.mixerAction && state.mixerAction.paused) {
      state.mixerAction.paused = false; state.playing = true;
      $('iks-btn-play').textContent = '⏸ Tạm dừng';
    } else playActiveClip();
  }
};
$('iks-btn-stop').onclick = stopPlayback;
$('iks-scrub').addEventListener('input', () => {
  const c = activeClip();
  if (!c) return;
  pausePlayback();
  if (!state.mixer) state.mixer = new THREE.AnimationMixer(state.charObj);
  if (!state.mixerAction) {
    viewer.resetPose();
    state.mixerAction = state.mixer.clipAction(c.clip);
    state.mixerAction.play();
  }
  // KHÔNG pause khi scrub: action paused làm timeScale = 0 nên
  // mixer.setTime(t) luôn đánh giá ở t=0 (three r160: _updateTimeScale
  // trả 0 khi paused). play() + setTime trên action KHÔNG pause mới ra
  // đúng tư thế tại t.
  state.mixerAction.paused = false;
  const t = (+$('iks-scrub').value) * c.clip.duration;
  state.mixer.setTime(t);
  state.charObj.updateMatrixWorld(true);
  $('iks-time-label').textContent = `${t.toFixed(2)} / ${c.clip.duration.toFixed(2)} s`;
});

// ---------- clip CMU (12 clip) ----------
async function loadCmuIndex() {
  try {
    const res = await fetch('../data/mocap/cmu-12/index.json');
    const list = await res.json();
    $('iks-cmu-select').innerHTML = '<option value="">— chọn clip —</option>' + list.map((c) => `<option value="${esc(c.file)}">${esc(c.state)} — ${esc(c.file)} (${c.frames} frame, ${c.fps} fps, ${(c.seconds || 0).toFixed(1)} s)</option>`).join('');
  } catch (err) { $('iks-cmu-info').textContent = 'Không tải được index CMU: ' + (err.message || err); }
}
loadCmuIndex();
// Proc clip (mocap-import) -> THREE.AnimationClip, cùng cách như
// buildPlaybackClip của js/mocap-skinbind-page.js.
function procClipToThree(procClip) {
  const named = [];
  for (const tr of procClip.tracks || []) {
    const role = KEY_TO_ROLE[tr.bone];
    const boneName = role && state.mapping ? state.mapping.map[role] : null;
    if (!boneName || tr.unit === 'm') continue;
    named.push({ bone: boneName, axis: tr.axis, unit: tr.unit, times: tr.times, values: tr.values });
  }
  const tracks = [];
  for (const c of combineAxisTracksToQuats(named)) {
    const node = state.charObj.getObjectByName(c.bone);
    if (!node) continue;
    tracks.push(new THREE.QuaternionKeyframeTrack(`${c.bone}.quaternion`, c.times, c.quats));
  }
  const hipsBone = state.mapping && state.mapping.map.hips ? state.charObj.getObjectByName(state.mapping.map.hips) : null;
  const metre = (procClip.tracks || []).find((t) => t.bone === 'hips' && t.unit === 'm');
  if (hipsBone && metre) {
    const base = hipsBone.position.clone();
    const vals = [];
    for (let i = 0; i < metre.times.length; i++) vals.push(base.x, base.y + (metre.values[i] || 0), base.z);
    tracks.push(new THREE.VectorKeyframeTrack(`${hipsBone.name}.position`, metre.times, vals));
  }
  if (!tracks.length) return null;
  return new THREE.AnimationClip(procClip.name, procClip.duration, tracks);
}
$('iks-btn-cmu').onclick = async () => {
  const file = $('iks-cmu-select').value;
  if (!file) { $('iks-cmu-info').textContent = 'Chọn 1 clip CMU trước.'; return; }
  if (!state.charObj || !state.mapping) { $('iks-cmu-info').textContent = 'Nhập nhân vật (đã rig) trước — cần mapping xương đích.'; return; }
  $('iks-cmu-info').textContent = 'Đang tải ' + file + '…';
  try {
    const res = await fetch('../data/mocap/cmu-12/' + file);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const parsed = parseBVH(await res.text(), file).parsed;
    const imp = importMocap(parsed, { targetMapping: state.mapping.map, existingIds: state.clips.map((c) => c.id), boneToRole: bvhBoneToRole });
    let added = 0;
    for (const pc of imp.clips || []) {
      const three = procClipToThree(pc);
      if (three) { addClip(three, 'CMU-12'); added++; }
    }
    $('iks-cmu-info').textContent = added
      ? `Đã nhập ${file}: ${added} clip (map được ${imp.imported}/${imp.totalAnimations}).`
      : `Không map được clip nào từ ${file} (${imp.imported}/${imp.totalAnimations}).`;
  } catch (err) { $('iks-cmu-info').textContent = 'Lỗi tải clip CMU: ' + (err.message || err); }
};

// ---------- bake IK trên clip ----------
async function bakeIKOnClip(movingTargets) {
  const src = activeClip();
  if (!src) { $('iks-clip-result').textContent = 'Chưa chọn clip.'; return; }
  const fps = 30;
  const n = Math.max(2, Math.round(src.clip.duration * fps) + 1);
  const times = [];
  for (let i = 0; i < n; i++) times.push(Math.min(i / fps, src.clip.duration));
  const boneNames = [...state.bones.keys()];
  const quatData = new Map(boneNames.map((b) => [b, new Float32Array(n * 4)]));
  const hipsName = state.mapping && state.mapping.map.hips;
  const hipsPos = new Float32Array(n * 3);
  let maxEndErr = 0, failFrames = 0;
  const mixer = new THREE.AnimationMixer(state.charObj);
  const action = mixer.clipAction(src.clip);
  // KHÔNG pause: action paused làm mixer.setTime luôn đánh giá ở t=0.
  action.play(); action.paused = false; action.setLoop(THREE.LoopOnce, 1);
  jobMain.start(`Bake IK trên clip “${src.name}”: 0/${n} khung…`);
  for (let i = 0; i < n; i++) {
    if (jobMain.cancelled) { action.stop(); viewer.resetPose(); jobMain.fail('Bake IK đã hủy — clip chưa tạo.'); return; }
    const t = times[i];
    mixer.setTime(t);
    state.charObj.updateMatrixWorld(true);
    const snap = poseSnapshot();
    const target = movingTargets ? movingTargets.positions[i] : state.target;
    const solved = solveChainPositions(snap, target);
    if (solved.error) { failFrames++; }
    else {
      applySolvedPositions(solved.jointNames, solved.positions, snap, solved.hipShiftVec || null);
      if (solved.report.twistInfo) applySpineTwist(solved.jointNames, solved.report.twistInfo);
      const rep = solved.report;
      const err = rep.endErrorMm ?? rep.residualMm ?? 0;
      if (err > maxEndErr) maxEndErr = err;
    }
    for (const name of boneNames) {
      const b = state.bones.get(name);
      quatData.get(name)[i * 4] = b.quaternion.x;
      quatData.get(name)[i * 4 + 1] = b.quaternion.y;
      quatData.get(name)[i * 4 + 2] = b.quaternion.z;
      quatData.get(name)[i * 4 + 3] = b.quaternion.w;
    }
    if (hipsName && state.bones.get(hipsName)) {
      const hb = state.bones.get(hipsName);
      hipsPos[i * 3] = hb.position.x; hipsPos[i * 3 + 1] = hb.position.y; hipsPos[i * 3 + 2] = hb.position.z;
    }
    if (i % 5 === 0 || i === n - 1) {
      jobMain.set((i + 1) / n, `Bake IK trên clip “${src.name}”: khung ${i + 1}/${n}…`);
      await nextFrame();
    }
  }
  action.stop();
  viewer.resetPose();
  state.charObj.updateMatrixWorld(true);
  const tracks = [];
  for (const name of boneNames) tracks.push(new THREE.QuaternionKeyframeTrack(`${name}.quaternion`, times, quatData.get(name)));
  if (hipsName && state.bones.get(hipsName)) tracks.push(new THREE.VectorKeyframeTrack(`${hipsName}.position`, times, hipsPos));
  const baked = new THREE.AnimationClip(
    src.name + ' + IK ' + $('iks-chain').value + (movingTargets ? ' (One Euro)' : ''),
    src.clip.duration, tracks,
  );
  addClip(baked, movingTargets ? 'IK-bake-OneEuro' : 'IK-bake');
  jobMain.done(`Bake xong: ${n} khung — clip mới “${baked.name}” đã thêm và đang chọn. Sai số đầu mút lớn nhất ${r1(maxEndErr)} mm${failFrames ? `, ${failFrames} khung solve lỗi (giữ nguyên tư thế clip)` : ''}.`);
  $('iks-clip-result').textContent = `Bake IK trên clip “${src.name}” (${$('iks-solver').value} / ${$('iks-chain').value}):\n`
    + `${n} khung @30fps — clip mới “${baked.name}” (${baked.duration.toFixed(2)} s)\n`
    + `sai số đầu mút lớn nhất ${r1(maxEndErr)} mm${failFrames ? ` — ${failFrames} khung solve lỗi` : ''}\n`
    + `Target ${movingTargets ? 'di động theo quỹ đạo đã làm mượt (One Euro)' : 'cố định tại [' + state.target.map((v) => r2(v)).join(', ') + ']'}.`;
  playActiveClip();
}
$('iks-btn-bake').onclick = () => bakeIKOnClip(null);

// ---------- Foot Lock trên clip đang chọn ----------
// Mô hình 2D mặt phẳng dọc (sagittal) của js/ik-footlock.js: chỉ dùng
// rotation.x của đùi/cẳng (delta so với nghỉ). Quỹ đạo hông/bàn chân lấy
// từ world position thật của xương lúc clip phát (mixer setTime).
$('iks-btn-footlock').onclick = async () => {
  const src = activeClip();
  if (!src) { $('iks-clip-result').textContent = 'Chưa chọn clip.'; return; }
  const legSel = $('iks-footlock-leg').value; // legL | legR
  const legKey = legSel, calfKey = legSel === 'legL' ? 'calfL' : 'calfR';
  const d = twoBoneDef(legSel);
  if (!d) { $('iks-clip-result').textContent = 'Chuỗi ' + legSel + ' thiếu khớp.'; return; }
  const footName = d.end;
  const hipsName = state.mapping && state.mapping.map.hips;
  if (!hipsName || !state.bones.get(hipsName)) { $('iks-clip-result').textContent = 'Không tìm được xương hông (mapping).'; return; }
  const fps = 30;
  const n = Math.max(2, Math.round(src.clip.duration * fps) + 1);
  const times = [];
  for (let i = 0; i < n; i++) times.push(Math.min(i / fps, src.clip.duration));
  const hipTraj = [], footTraj = [];
  const thighX = [], thighY = [], thighZ = [], calfX = [], calfY = [], calfZ = [];
  const thighBone = state.bones.get(d.root), calfBone = state.bones.get(d.mid);
  const restThighX = state.restLocalEuler.get(d.root)?.x ?? 0;
  const restCalfX = state.restLocalEuler.get(d.mid)?.x ?? 0;
  jobMain.start(`Foot Lock ${legSel} trên clip “${src.name}”: đang lấy mẫu quỹ đạo…`);
  const mixer = new THREE.AnimationMixer(state.charObj);
  const action = mixer.clipAction(src.clip);
  // KHÔNG pause: action paused làm mixer.setTime luôn đánh giá ở t=0.
  action.play(); action.paused = false; action.setLoop(THREE.LoopOnce, 1);
  for (let i = 0; i < n; i++) {
    if (jobMain.cancelled) { action.stop(); viewer.resetPose(); jobMain.fail('Foot Lock đã hủy — clip chưa tạo.'); return; }
    mixer.setTime(times[i]);
    state.charObj.updateMatrixWorld(true);
    const hp = new THREE.Vector3(); state.bones.get(hipsName).getWorldPosition(hp);
    const fp = new THREE.Vector3(); state.bones.get(footName).getWorldPosition(fp);
    hipTraj.push({ t: times[i], x: hp.x, y: hp.y, z: hp.z });
    footTraj.push({ t: times[i], x: fp.x, y: fp.y, z: fp.z });
    const te = new THREE.Euler().setFromQuaternion(thighBone.quaternion, 'XYZ');
    const ce = new THREE.Euler().setFromQuaternion(calfBone.quaternion, 'XYZ');
    thighX.push(te.x / DEG - restThighX); thighY.push(te.y / DEG); thighZ.push(te.z / DEG);
    calfX.push(ce.x / DEG - restCalfX); calfY.push(ce.y / DEG); calfZ.push(ce.z / DEG);
    if (i % 10 === 0) { jobMain.set((i + 1) / n * 0.5, `Foot Lock ${legSel}: lấy mẫu ${i + 1}/${n}…`); await nextFrame(); }
  }
  action.stop();
  viewer.resetPose();
  state.charObj.updateMatrixWorld(true);
  const rest = state.restWorld;
  const l1 = Math.hypot(...[0, 1, 2].map((k) => rest.get(d.mid).pos[k] - rest.get(d.root).pos[k]));
  const l2 = Math.hypot(...[0, 1, 2].map((k) => rest.get(d.end).pos[k] - rest.get(d.mid).pos[k]));
  const groundY = Math.min(...footTraj.map((p) => p.y));
  const procClip = {
    id: src.id + '-fl', name: src.name,
    // CHỈ track đùi: js/ik-footlock.js buildFootLockCorrection TỰ TẠO
    // track cẳng (push thêm) và applyFootLock tìm track cẳng bằng find()
    // — nếu procClip đã có track cẳng, find() trả về track cẳng GỐC
    // (track đầu tiên), cẳng không bao giờ được sửa (đã đo: lockedCalfX
    // = walkCalfX, trượt 3D chỉ 79→55 mm thay vì ~3 mm). Track cẳng gốc
    // vẫn được lấy mẫu ở calfX để gộp ngoài stance (xem dưới).
    tracks: [
      { bone: legKey, axis: 'x', unit: 'deg', times: [...times], values: [...thighX] },
    ],
  };
  const pre = lockableCheck(procClip, legKey, hipTraj, footTraj, l1, l2, { groundY });
  const preLines = [
    `Foot Lock ${legSel} trên clip “${src.name}” (mặt đất y=${r2(groundY)} m, đùi ${r2(l1)} m + cẳng ${r2(l2)} m):`,
    `stance: ${pre.stanceFrames} khung — trượt trước khóa ${pre.slideBeforeMm} mm — bàn chân thấp nhất cách đất ${pre.clearanceMm} mm.`,
  ];
  if (pre.warnings.length) preLines.push('⚠ CẢNH BÁO: ' + pre.warnings.join(' '));
  if (!pre.ok) {
    preLines.push('⛔ KHÔNG KHÓA ĐƯỢC: ' + pre.reasons.join(' '));
    $('iks-clip-result').textContent = preLines.join('\n');
    jobMain.fail('Foot Lock: không khóa được — xem lý do bên dưới.');
    return;
  }
  jobMain.set(0.6, 'Foot Lock: đang giải khóa chân…');
  await nextFrame();
  const locked = applyFootLock(procClip, legKey, calfKey, hipTraj, footTraj, l1, l2, { groundY });
  if (!locked.ok) {
    $('iks-clip-result').textContent = preLines.join('\n') + '\n⛔ Khóa lỗi: ' + (locked.reason || 'không rõ');
    jobMain.fail('Foot Lock lỗi.');
    return;
  }
  const sum = footLockSummary(locked);
  preLines.push(`kết quả: trượt ${sum.slideBeforeMm} → ${sum.slideAfterMeasuredMm} mm (dự đoán ${sum.slideAfterPredictedMm} mm, lệch ${sum.predictionGapMm} mm) — giảm ${sum.reductionPct}% — khóa ${sum.lockedFrames}/${sum.totalFrames} khung — gối tối đa ${sum.maxKneeFlexDeg}° — ${sum.unreachableFrames} khung plant ngoài tầm (kẹp về tầm xa nhất, KHÔNG giả vờ khóa trúng).`);
  // Bake clip đã khóa: thay track quaternion đùi/cẳng bằng góc đã sửa.
  // Gộp cẳng theo trọng số stance (cùng định nghĩa khoảng stance + mờ 2 mẫu
  // của ba-real): ngoài stance giữ góc gốc, trong stance dùng góc đã khóa.
  const stance = detectStanceFrames(footTraj, { groundY });
  const stFrames = stance.frames;
  const dt = footTraj.length > 1 ? (footTraj[footTraj.length - 1].t - footTraj[0].t) / (footTraj.length - 1) : 0.04;
  const intervals = [];
  let run = null;
  for (const f of stFrames) {
    const t = footTraj[f].t;
    if (run && f === run.last + 1) { run.last = f; run.t1 = t; }
    else { run = { first: f, last: f, t0: t, t1: t }; intervals.push(run); }
  }
  const weightAtTime = (t) => {
    for (const iv of intervals) {
      if (t >= iv.t0 && t <= iv.t1) return 1;
      if (t < iv.t0 && iv.t0 - t <= 2 * dt) return 1 - (iv.t0 - t) / (3 * dt);
      if (t > iv.t1 && t - iv.t1 <= 2 * dt) return 1 - (t - iv.t1) / (3 * dt);
    }
    return 0;
  };
  const corrThigh = locked.clip.tracks.find((t) => t.bone === legKey && t.unit !== 'm');
  const corrCalf = locked.clip.tracks.find((t) => t.bone === calfKey && t.unit !== 'm');
  const outTimes = corrThigh.times;
  const thighTrack = { name: d.root, times: outTimes, quats: [] };
  const calfTrack = { name: d.mid, times: outTimes, quats: [] };
  for (const t of outTimes) {
    const w = weightAtTime(t);
    const thC = sampleTrackValue(corrThigh, t);
    const caC = sampleTrackValue(corrCalf, t);
    const thO = sampleTrackValue({ times, values: thighX }, t);
    const caO = sampleTrackValue({ times, values: calfX }, t);
    const thF = thO + (thC - thO) * w;
    const caF = caO + (caC - caO) * w;
    const thY = sampleTrackValue({ times, values: thighY }, t);
    const thZ = sampleTrackValue({ times, values: thighZ }, t);
    const caY = sampleTrackValue({ times, values: calfY }, t);
    const caZ = sampleTrackValue({ times, values: calfZ }, t);
    const thQ = new THREE.Quaternion().setFromEuler(new THREE.Euler((restThighX + thF) * DEG, thY * DEG, thZ * DEG, 'XYZ'));
    const caQ = new THREE.Quaternion().setFromEuler(new THREE.Euler((restCalfX + caF) * DEG, caY * DEG, caZ * DEG, 'XYZ'));
    thighTrack.quats.push(thQ.x, thQ.y, thQ.z, thQ.w);
    calfTrack.quats.push(caQ.x, caQ.y, caQ.z, caQ.w);
  }
  const tracks = [];
  for (const tr of src.clip.tracks) {
    if (tr instanceof THREE.QuaternionKeyframeTrack && (tr.name === d.root + '.quaternion' || tr.name === d.mid + '.quaternion')) continue;
    tracks.push(tr);
  }
  tracks.push(new THREE.QuaternionKeyframeTrack(`${d.root}.quaternion`, outTimes, thighTrack.quats));
  tracks.push(new THREE.QuaternionKeyframeTrack(`${d.mid}.quaternion`, outTimes, calfTrack.quats));
  const baked = new THREE.AnimationClip(src.name + ' + FootLock ' + legSel, src.clip.duration, tracks);
  addClip(baked, 'FootLock');
  jobMain.done(`Foot Lock xong: trượt ${sum.slideBeforeMm} → ${sum.slideAfterMeasuredMm} mm (−${sum.reductionPct}%) — clip mới “${baked.name}” đã thêm và đang chọn.`);
  $('iks-clip-result').textContent = preLines.join('\n') + `\nclip mới “${baked.name}” (${baked.duration.toFixed(2)} s) — đã thêm và đang chọn.`;
  playActiveClip();
};

// ---------- jitter + One Euro ----------
$('iks-btn-jitter').onclick = async () => {
  const src = activeClip();
  if (!src) return;
  const chainSel = $('iks-chain').value;
  const d = (chainSel === 'armL' || chainSel === 'armR' || chainSel === 'legL' || chainSel === 'legR') ? twoBoneDef(chainSel) : null;
  const endName = d ? d.end : (state.chains.spine ? state.chains.spine[state.chains.spine.length - 1] : null);
  if (!endName || !state.bones.get(endName)) { $('iks-clip-result').textContent = 'Không tìm được đầu mút chuỗi để đo jitter.'; return; }
  const fps = 30;
  const samples = [];
  const times = [];
  jobMain.start(`Đo jitter quỹ đạo ${endName} trên clip “${src.name}”…`);
  const mixer = new THREE.AnimationMixer(state.charObj);
  const action = mixer.clipAction(src.clip);
  // KHÔNG pause: action paused làm mixer.setTime luôn đánh giá ở t=0.
  action.play(); action.paused = false; action.setLoop(THREE.LoopOnce, 1);
  const nJ = Math.max(2, Math.round(src.clip.duration * fps) + 1);
  for (let i = 0; i < nJ; i++) {
    const t = Math.min(i / fps, src.clip.duration);
    mixer.setTime(t);
    state.charObj.updateMatrixWorld(true);
    const p = boneWorldPos(endName);
    samples.push(p); times.push(t);
  }
  action.stop();
  viewer.resetPose();
  state.charObj.updateMatrixWorld(true);
  await nextFrame();
  const j = measureJitterMm(samples, {});
  const over = j.jitterMm > 2;
  state.lastJitter = { samples, times, jitter: j, endName };
  $('iks-clip-result').textContent = `Jitter quỹ đạo ${endName} trên clip “${src.name}” (${samples.length} mẫu @30fps):\n`
    + `jitter (RMS) ${r2(j.jitterMm)} mm — trung bình |lệch| ${r2(j.meanAbsMm)} mm — spike lớn nhất ${r2(j.maxMm)} mm.\n`
    + (over
      ? `⚠ jitter > 2 mm — NÊN bật lọc One Euro (nút “Lọc One Euro + bake lại” đã mở).`
      : `✓ jitter ≤ 2 mm — clip đã mượt sẵn, KHÔNG nên bật lọc (One Euro gây lag làm tệ đi — đo thật: Idle 0,09 mm → lọc xong 0,12 mm, tệ hơn 28%).`);
  $('iks-btn-oneeuro').disabled = !over;
  jobMain.done(`Đo jitter xong: ${r2(j.jitterMm)} mm ${over ? '(> 2 mm — nên lọc)' : '(≤ 2 mm — không nên lọc)'}.`);
};
$('iks-btn-oneeuro').onclick = async () => {
  const lj = state.lastJitter;
  const src = activeClip();
  if (!lj || !src) return;
  jobMain.start('One Euro: đang làm mượt quỹ đạo target…');
  const sm = smoothIkTargets(lj.samples, lj.times, {
    oneEuro: { freq: 24, minCutoff: 1, beta: 0.5, dCutoff: 1 },
    sg: { window: 5, poly: 2 }, easeFrames: 3,
  });
  const smoothed = [];
  for (let i = 0; i < sm.samples.length; i += 3) smoothed.push([sm.samples[i], sm.samples[i + 1], sm.samples[i + 2]]);
  $('iks-clip-result').textContent = `One Euro trên quỹ đạo ${lj.endName}: jitter ${r2(sm.jitterBefore.jitterMm)} → ${r2(sm.jitterAfter.jitterMm)} mm (giảm ${r1(sm.reductionPct)}%). Đang bake IK theo quỹ đạo đã mượt…`;
  jobMain.done('One Euro xong — đang bake IK theo quỹ đạo đã mượt…');
  await bakeIKOnClip({ positions: smoothed });
};

// ---------- da: Laplacian + đo biến dạng ----------
$('iks-btn-skin').onclick = async () => {
  const mesh = state.skinnedMeshes[0];
  if (!mesh) { $('iks-skin-result').textContent = 'Không có skinned mesh — cần nhân vật đã rig.'; return; }
  const geo = mesh.geometry;
  const skinIndex = geo.attributes.skinIndex;
  const skinWeight = geo.attributes.skinWeight;
  if (!skinIndex || !skinWeight) { $('iks-skin-result').textContent = 'Mesh không có skinIndex/skinWeight.'; return; }
  const verts = skinWeight.count;
  const idx = geo.index ? geo.index.array : null;
  if (!state.skinBackup) {
    state.skinBackup = { joints: Int32Array.from(skinIndex.array), weights: Float32Array.from(skinWeight.array) };
  }
  jobMain.start('Làm mượt da: đang xây kề đỉnh…');
  await nextFrame();
  const adjacency = buildAdjacencyFromIndices(idx, verts);
  jobMain.set(0.15, 'Làm mượt da: đo độ nhám trước…');
  await nextFrame();
  const roughBefore = measureWeightRoughness(skinIndex.array, skinWeight.array, adjacency);
  const unwBefore = findUnweighted(skinIndex.array, skinWeight.array);
  jobMain.set(0.3, `Làm mượt da: sửa ${unwBefore.count} đỉnh unweighted…`);
  await nextFrame();
  const repaired = repairUnweighted(skinIndex.array, skinWeight.array, adjacency);
  let curJ = repaired.joints, curW = repaired.weights;
  for (let p = 0; p < 3; p++) {
    if (jobMain.cancelled) { jobMain.fail('Làm mượt da đã hủy — weight chưa ghi (mesh giữ nguyên).'); return; }
    jobMain.set(0.35 + (p / 3) * 0.5, `Làm mượt da: Laplacian pass ${p + 1}/3 (λ=0,5)…`);
    await nextFrame();
    const sm = laplacianSmoothSkin(curJ, curW, adjacency, { passes: 1, lambda: 0.5 });
    curJ = sm.joints; curW = sm.weights;
  }
  jobMain.set(0.9, 'Làm mượt da: đo độ nhám sau…');
  await nextFrame();
  const roughAfter = measureWeightRoughness(curJ, curW, adjacency);
  const unwAfter = findUnweighted(curJ, curW);
  let maxRowDev = 0;
  for (let v = 0; v < verts; v++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += curW[v * 4 + k];
    if (s > 1e-9) maxRowDev = Math.max(maxRowDev, Math.abs(s - 1));
  }
  skinIndex.array.set(curJ);
  skinWeight.array.set(curW);
  skinIndex.needsUpdate = true;
  skinWeight.needsUpdate = true;
  $('iks-btn-skin-restore').disabled = false;
  jobMain.done(`Làm mượt da xong: nhám trung bình ${roughBefore.meanGap.toFixed(3)} → ${roughAfter.meanGap.toFixed(3)}, maxGap ${roughBefore.maxGap.toFixed(3)} → ${roughAfter.maxGap.toFixed(3)}, cạnh >0,5: ${roughBefore.edgesOver05} → ${roughAfter.edgesOver05}; unweighted ${unwBefore.count} → ${unwAfter.count}.`);
  $('iks-skin-result').textContent = `Làm mượt da — Laplacian 3 pass, λ=0,5 (MÔ PHỎNG hiệu ứng dual quaternion, không phải DQS thật — three.js r128 dùng LBS):\n`
    + `đỉnh: ${verts.toLocaleString()} — unweighted: ${unwBefore.count} → ${unwAfter.count} (đã sửa ${repaired.repaired.length}, không sửa được ${repaired.unrepaired.length})\n`
    + `độ nhám weight (meanGap): ${roughBefore.meanGap.toFixed(3)} → ${roughAfter.meanGap.toFixed(3)}\n`
    + `maxGap: ${roughBefore.maxGap.toFixed(3)} → ${roughAfter.maxGap.toFixed(3)} — cạnh vượt 0,5: ${roughBefore.edgesOver05} → ${roughAfter.edgesOver05}\n`
    + `độ lệch tổng hàng lớn nhất sau làm mượt: ${maxRowDev.toExponential(2)} (≈ 0 mới đúng)\n`
    + `Đo thật trên boss1 (38.764 verts): meanGap 0,024 → 0,021, maxGap 1 → 0,456, cạnh >0,5: 106 → 0.`;
};
$('iks-btn-skin-restore').onclick = () => {
  const mesh = state.skinnedMeshes[0];
  if (!mesh || !state.skinBackup) return;
  const geo = mesh.geometry;
  geo.attributes.skinIndex.array.set(state.skinBackup.joints);
  geo.attributes.skinWeight.array.set(state.skinBackup.weights);
  geo.attributes.skinIndex.needsUpdate = true;
  geo.attributes.skinWeight.needsUpdate = true;
  $('iks-skin-result').textContent = 'Đã khôi phục weight gốc (trước khi làm mượt).';
  $('iks-btn-skin-restore').disabled = true;
};
$('iks-btn-deform').onclick = () => {
  if (!state.charObj) return;
  const current = new Map(), rest = new Map();
  for (const [name, bone] of state.bones) {
    current.set(name, [bone.quaternion.x, bone.quaternion.y, bone.quaternion.z, bone.quaternion.w]);
    // So LOCAL với LOCAL: restWorld giữ quat WORLD — so với local sẽ ra
    // góc ảo (~180° ở xương sâu trong phân cấp). Dùng restLocal.
    const r = state.restLocal.get(name);
    if (r) rest.set(name, [r.x, r.y, r.z, r.w]);
  }
  const m = measureDeformationFromPoses({ current, rest });
  $('iks-skin-result').textContent = `Đo biến dạng tư thế hiện tại so với nghỉ (IMPORT detectDeformation — js/rigbiendang.js qua js/ik-skin.js, ngưỡng ${DEFORM_DEG}°):\n`
    + `maxDeg: ${m.maxDeg}° — so sánh được ${m.compared} khớp — ${m.deformed ? '⛔ BIẾN DẠNG (vượt ngưỡng)' : '✓ không biến dạng'}\n`
    + (m.joints.length ? `khớp vượt ngưỡng: ${m.joints.map((j) => `${j.name} ${j.deg}°`).join(', ')}` : 'không khớp nào vượt ngưỡng 15°.')
    + (m.skipped && m.skipped.length ? `\nbỏ qua ${m.skipped.length} khớp (không có ở tư thế nghỉ).` : '');
};

// ---------- xuất GLB (chỉ nhân vật + clip đang chọn) ----------
$('iks-btn-export').onclick = async () => {
  if (!state.charObj) return;
  const clip = activeClip();
  jobExport.start('Xuất GLB: đang ghi nhân vật… (GLTFExporter là 1 lần gọi, không hủy giữa chừng được)');
  try {
    const exp = new GLTFExporter();
    const result = await exp.parseAsync(state.charObj, { binary: true, animations: clip ? [clip.clip] : [] });
    const blob = new Blob([result], { type: 'model/gltf-binary' });
    const base = (state.fileName || 'character').replace(/\.(glb|gltf|fbx)$/i, '');
    const name = `${base}-ik.glb`;
    state.lastGlbBlob = blob; state.lastGlbName = name;
    downloadBlob(blob, name);
    jobExport.done(`Đã xuất ${name} (${(blob.size / 1024).toFixed(0)} KB) — chỉ nhân vật${clip ? ` + clip “${clip.name}”` : ' (không clip)'}; tư thế IK đang áp thành tư thế tĩnh.`);
    $('iks-export-info').textContent = `Đã xuất ${name} (${(blob.size / 1024).toFixed(0)} KB).`;
    $('iks-btn-reimport').disabled = false;
  } catch (err) { jobExport.fail('Xuất GLB lỗi: ' + (err.message || err)); }
};
$('iks-btn-reimport').onclick = async () => {
  if (!state.lastGlbBlob) return;
  try {
    const buf = await state.lastGlbBlob.arrayBuffer();
    const gltf = await new GLTFLoader().parseAsync(buf, '');
    let bones = 0, skinned = 0;
    gltf.scene.traverse((o) => { if (o.isBone) bones++; if (o.isSkinnedMesh) skinned++; });
    const anims = gltf.animations || [];
    $('iks-export-info').innerHTML = `Kiểm lại GLB vừa xuất <b>${esc(state.lastGlbName)}</b> bằng cách import lại: <b class="ok">đọc được</b> — ${anims.length} animation (${anims.map((a) => `${esc(a.name)}: ${a.tracks.length} track, ${a.duration.toFixed(2)} s`).join('; ') || 'không có'}), ${bones} xương, ${skinned} skinned mesh.`;
  } catch (err) { $('iks-export-info').textContent = 'Import lại GLB vừa xuất LỖI: ' + (err.message || err); }
};

// ---------- khởi tạo ----------
// Handle debug tối thiểu cho kiểm headless (không ảnh hưởng UI): probe đọc
// vị trí target trên màn hình để kéo gizmo bằng chuột thật.
window.__iks = { state, viewer, solveCurrent };
refreshCharUI();
syncGizmoFromState();
