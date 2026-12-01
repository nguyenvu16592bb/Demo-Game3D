// meshy-pipeline.js — Meshy Pipeline page controller (tools/meshy-pipeline.html).
// 5-step Meshy-style pipeline + Rigging Cloud / Animation Cloud simulation,
// all local in the browser. No real Meshy API calls (needs key + credits).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { loadCharacterFile } from './import.js';
import { generateRig, checkNeckHeadGeometry } from './rig.js';
import { computeNeckAutofix } from './neck-autofix.js';
import { detectQuadruped, generateQuadrupedRig, quadrupedRoleMap } from './rig-quadruped.js';
import { computeAutoWeights, buildAdjacency } from './auto-weights.js';
import { autoMap } from './mapping.js';
import { PACKS, getClip, generateProceduralClip } from './packs.js';
import { procClipToBVHFrames, buildBVH } from './bvh-export.js';
import { buildBlenderScript, buildWeightsJson, blenderUsageSteps } from './rig-blender-export.js';
import { measureTestRig } from './testrig-measure.js';
import { scoreTestRig } from './testrig.js';
import { exportCharacterGLB, buildManifest, downloadJson, downloadBlob, buildMetrePositionTracks } from './export.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { buildSourceNameMap, remapClipTracks, animationClipToDescriptors, parseTrackName } from './meshy-pipeline-sourceclips.js';
import { combineAxisTracksToQuats } from './clip-tracks.js';
import {
  MESH_LIMITS, checkTriLimit, validateUpload, detectFacing,
  checkGroundAndOrigin, checkTextureReadiness, redZoneReport,
} from './meshy-limits.js';
import { classifyCreature, generateSmartRig } from './meshy-smartrig.js';
import { parseMotionText, synthesizeMotionPlan } from './meshy-text2motion.js';
import {
  FPS_OPTIONS, resampleClipFPS, mergeClips, scaleClipToHeight,
  EXPORT_PRESETS, presetBoneMap, mixamoBoneNameCheck,
} from './meshy-clips.js';
import { createProgressTracker, formatElapsed } from './meshy-progress.js';
import {
  CREDIT_PRICES, FREE_PLAN, calculateCredits,
  RIGGING_CHECK_CREDITS, measureRiggingCheckFacts, runRiggingCheck,
  checkLimbsSeparated, checkOnPlatform,
  SKELETON_TEMPLATES, applySkeletonTemplate, inheritTemplateForAnimation,
  includeFingers, convertHeightMeters,
  T2M_MODES, T2M_LIMITS, T2M_DEFAULT_MODE, validateTextToMotion,
  validateAnimationApi, validatePostProcess,
  RIG_REQUEST_DEFAULTS, validateRigRequest, validateAnimationRequest,
  splitLocalRigErrors,
  PRESET_CATEGORIES, classifyPresetCategory, buildPresetLibrary, validateQuadrupedPreset,
  CREDIT_STRATEGIES, estimateT2MSavings,
  TASK_TIMEOUT_MS, createTaskQueue,
  ERROR_CODE_TABLE, RIGGING_CHECK_API_LAUNCHED, checkRateLimit,
  validateRiggingCheckRequest, FINGER_BONE_NAMES, FINGER_CASES,
  assessHandTopology, quadrupedBonusClips, SMART_RIG_LIMITS,
  validateSmartRigAnimation, MESHYRIG_RESEARCH, geodesicDemo,
  DIAGNOSIS_CASES, diagnoseCharacter, COMPARE_TABLE,
  filterPresets, createTaskHistoryLog,
} from './meshy-cloud.js';
import {
  GOOD_EXAMPLE, BAD_EXAMPLE, evaluatePoseQuality,
  drawGoodSilhouette, drawBadSilhouette, measureSymmetry,
  detectPoseStandard, RIG_DIAGNOSIS_5, diagnoseRig5,
} from './meshy-examples.js';
import {
  ROTATE_Y_PRESETS, TRANSFORM_DEFAULTS, applyTransformParams,
  checkAlignmentConditions, validateTransform, detectOrcArmor,
} from './meshy-transform.js';
import {
  MARKER_GROUPS, MARKER_TOTAL, MARKER_MAX_ATTEMPTS,
  autoPlaceMarkers, mirrorMarker, mirrorMarkers,
  validateMarkers, recordMarkerAttempt,
} from './meshy-markers.js';
import {
  CHARACTER_SPECIES, SPECIES_IDS, POSES, generateSampleSpec, specToPrimitives,
  QUADRUPED_SPECIES, QUADRUPED_SPECIES_IDS, QUAD_CLIPS, generateQuadrupedClip,
  gaitDiagonalSync, CREATURE_PRESETS, CREATURE_PRESET_IDS, creatureSpec,
} from './meshy-generator.js';
import { remeshToTarget, REMESH_LIMITS } from './meshy-remesh.js';
import { generateProceduralTexture, analyzeUVIslands, uvOverlapHeatmap } from './meshy-texture.js';
import { generateApiCode } from './meshy-codegen.js';
import { optimizePlan, trackMonthlyUsage } from './meshy-optimizer.js';
import { blendProceduralClips, measureBlendDeviation } from './meshy-blend.js';
import { thicknessSkinDemo, estimateLocalThickness } from './meshy-thickness.js';
import { extractFromVideoFile } from './mediapipe-capture.js';
import { landmarksToClip } from './mediapipe-map.js';

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CLIP_KEY_TO_ROLE = { hips: 'hips', spine: 'spine', armL: 'upperArmL', armR: 'upperArmR', legL: 'thighL', legR: 'thighR', head: 'head' };
// Quadruped clip keys -> biped roles (quadrupedRoleMap maps them to front/hind legs).
const QUAD_CLIP_KEY_TO_ROLE = { legFL: 'upperArmL', legFR: 'upperArmR', legBL: 'thighL', legBR: 'thighR', spine: 'spine', head: 'head', hips: 'hips' };

// ---------- state ----------
const S = {
  file: null, object: null, stats: null,
  height: 1, feetY: 0, cx: 0, cz: 0, bbox: null,
  sampled: [], // sampled [x,y,z] in rig space (feet y=0, centered)
  rig: null, worldJoints: {}, boneOrder: [], bones: {}, skeleton: null,
  skinnedMeshes: [], skinMeshes: [], neckFixed: false,
  rigType: null, species: null, templateId: 'meshyrig', mapping: null,
  mapReport: null, testRig: null, bindReport: null,
  rigTaskId: null, rigTaskState: null,
  textureReport: null, hasTexture: null,
  mergeClips: [], // {preset, proc}
  currentClip: null, t2mClips: [],
  sourceClips: [], // THREE.AnimationClip[] gốc của file đã rig (giữ lại lúc nhập — trước đây bị bỏ, export mất 14 clip gốc của boss1)
  sourceBoneOrder: [], // tên xương gốc (để map clip nguồn sang rig mới lúc xuất)
  mixer: null, currentAction: null, playing: false,
  queue: createTaskQueue({ maxConcurrent: 2 }),
  cloudTimer: null,
  transform: { rotX: 0, rotY: 0, rotZ: 0, offsetX: 0, offsetY: 0, heightMeters: 1.7 },
  transformOk: false,
  markers: null, markerAttempts: 0, markerAdjustments: null, markerFixMesh: false,
  // ---- expansion (mở rộng tối đa) ----
  history: createTaskHistoryLog(),
  libFilter: { query: '', category: '', rigType: '', maxDuration: null, favOnly: false },
  favorites: new Set(),
  quadSpecies: 'wolf',
  creaturePreset: 'spider',
  blend: { a: null, b: null, w: 0.5, proc: null, deviation: null },
  remeshReport: null,
  procTexture: null,
  sampleSpec: null,
  autoPipeline: { running: false, cancelled: false },
  videoMocap: { frames: 0, confidence: 0, durationSec: 0 },
};
const logLines = [];
function log(msg) {
  logLines.push(`[${new Date().toLocaleTimeString()}] ${msg}`);
  const el = $('mp-log');
  if (el) { el.textContent = logLines.slice(-40).join('\n'); el.scrollTop = el.scrollHeight; }
}
function setStatus(msg) { const el = $('mp-status'); if (el) el.textContent = msg; }
function setResult(id, html) { const el = $(id); if (el) el.innerHTML = html; }

// ---------- viewport ----------
const container = $('mp-viewport');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
container.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x14181f);
const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 100);
camera.position.set(0.9, 1.1, 1.6);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0.5, 0);
scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 1.1));
const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(2, 3, 2); scene.add(key);
const fill = new THREE.DirectionalLight(0xffffff, 0.6); fill.position.set(-2, 1, -1); scene.add(fill);
const grid = new THREE.GridHelper(4, 20, 0x3a4356, 0x232a38); scene.add(grid);
// Bóng silhouette mờ dưới chân (xem trước khi căn chỉnh).
const shadowGeo = new THREE.CircleGeometry(0.5, 32);
const shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false });
const groundShadow = new THREE.Mesh(shadowGeo, shadowMat);
groundShadow.rotation.x = -Math.PI / 2;
groundShadow.position.y = 0.002;
scene.add(groundShadow);
const charGroup = new THREE.Group(); scene.add(charGroup);
const markerGroup = new THREE.Group(); scene.add(markerGroup);
function resizeViewport() {
  const w = container.clientWidth || 640, h = container.clientHeight || 420;
  renderer.setSize(w, h);
  camera.aspect = w / h; camera.updateProjectionMatrix();
}
window.addEventListener('resize', resizeViewport);
const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const dt = clock.getDelta();
  if (S.mixer && S.playing) S.mixer.update(dt);
  controls.update();
  renderer.render(scene, camera);
}
animate();
function frameCamera() {
  if (!S.bbox) return;
  const c = [(S.bbox.minX + S.bbox.maxX) / 2, (S.bbox.minY + S.bbox.maxY) / 2, (S.bbox.minZ + S.bbox.maxZ) / 2];
  const size = Math.max(S.bbox.maxX - S.bbox.minX, S.bbox.maxY - S.bbox.minY, S.bbox.maxZ - S.bbox.minZ, 0.2);
  controls.target.set(c[0], c[1], c[2]);
  camera.position.set(c[0] + size * 0.9, c[1] + size * 0.7, c[2] + size * 1.4);
  controls.update();
}

// ---------- progress bar (own, per standing rule) ----------
const Prog = {
  tracker: null, total: 1, label: '', abort: null, timer: null,
  start(label, totalSteps, { cancellable = true } = {}) {
    this.stopTimer();
    this.label = label;
    this.total = totalSteps;
    this.tracker = createProgressTracker(totalSteps);
    this.tracker.start(label);
    this.abort = cancellable ? new AbortController() : null;
    const bar = $('mp-progress'); if (bar) bar.style.display = 'block';
    const cancelBtn = $('mp-progress-cancel');
    if (cancelBtn) { cancelBtn.disabled = !cancellable; cancelBtn.style.display = cancellable ? '' : 'none'; }
    this.paint();
    this.timer = setInterval(() => this.paint(), 250);
  },
  setStep(i, label, frac = 0) { if (this.tracker) { this.tracker.setStep(i, label, frac); this.paint(); } },
  paint() {
    if (!this.tracker) return;
    const s = this.tracker.snapshot();
    const pctEl = $('mp-progress-pct'), labelEl = $('mp-progress-label'),
      barEl = $('mp-progress-fill'), timeEl = $('mp-progress-time');
    if (pctEl) pctEl.textContent = `${s.pct.toFixed(0)}%`;
    if (labelEl) labelEl.textContent = `${this.label} — bước ${s.stepIndex + 1}/${this.total}: ${s.stepLabel || ''}`;
    if (barEl) barEl.style.width = `${s.pct}%`;
    if (timeEl) timeEl.textContent = `đã chạy ${s.elapsedText}${s.etaText ? ` · còn ~${s.etaText}` : ' · chưa đo được ETA'}`;
  },
  finish(msg, pct = 100) {
    if (!this.tracker) return;
    const s = this.tracker.snapshot();
    const pctEl = $('mp-progress-pct'), labelEl = $('mp-progress-label'),
      barEl = $('mp-progress-fill'), timeEl = $('mp-progress-time');
    if (pctEl) pctEl.textContent = `${pct}%`;
    if (labelEl) labelEl.textContent = msg;
    if (barEl) barEl.style.width = `${pct}%`;
    if (timeEl) timeEl.textContent = `xong trong ${formatElapsed(s.elapsedSec)}`;
    this.stopTimer();
    this.tracker = null;
    setTimeout(() => { const bar = $('mp-progress'); if (bar) bar.style.display = 'none'; }, 4000);
  },
  stopTimer() { if (this.timer) { clearInterval(this.timer); this.timer = null; } },
  stop() { this.stopTimer(); this.tracker = null; this.abort = null; },
  isCancelled() { return !!(this.abort && this.abort.signal.aborted); },
  cancel() { if (this.abort) this.abort.abort(); },
};
$('mp-progress-cancel')?.addEventListener('click', () => { Prog.cancel(); setStatus('Đã yêu cầu hủy — dừng sau bước hiện tại…'); });

// ---------- rig-space helpers (feet y=0, centered x/z) ----------
const toRig = (p) => [p[0] - S.cx, p[1] - S.feetY, p[2] - S.cz];
const toWorld = (p) => [p[0] + S.cx, p[1] + S.feetY, p[2] + S.cz];
function computeBBox() {
  const box = new THREE.Box3().setFromObject(charGroup);
  if (box.isEmpty()) { S.bbox = null; return; }
  S.bbox = { minX: box.min.x, maxX: box.max.x, minY: box.min.y, maxY: box.max.y, minZ: box.min.z, maxZ: box.max.z };
  S.height = box.max.y - box.min.y || 1;
  S.feetY = box.min.y;
  S.cx = (box.min.x + box.max.x) / 2;
  S.cz = (box.min.z + box.max.z) / 2;
}
function meshList() {
  const out = [];
  charGroup.traverse((o) => { if (o.isMesh || o.isSkinnedMesh) out.push(o); });
  return out;
}
function largestMesh() {
  const ms = meshList();
  ms.sort((a, b) => (b.geometry.attributes.position?.count || 0) - (a.geometry.attributes.position?.count || 0));
  return ms[0] || null;
}
// Sampled rig-space positions (for the pure checks) + bbox in the same space.
function collectSampled() {
  S.sampled = [];
  const v = new THREE.Vector3();
  charGroup.traverse((o) => {
    if (!o.isMesh && !o.isSkinnedMesh) return;
    const pos = o.geometry.attributes.position;
    if (!pos) return;
    const step = Math.max(1, Math.floor(pos.count / 4000));
    for (let i = 0; i < pos.count; i += step) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      S.sampled.push(toRig([v.x, v.y, v.z]));
    }
  });
}
function sampledBBox() {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of S.sampled) for (let k = 0; k < 3; k++) { if (p[k] < min[k]) min[k] = p[k]; if (p[k] > max[k]) max[k] = p[k]; }
  return { min, max, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] };
}
// Full (not sampled) rig-space positions + combined indices, for Test Rig.
function collectMeasureGeometry() {
  const positions = [];
  const indices = [];
  for (const m of meshList()) {
    const pos = m.geometry.attributes.position;
    if (!pos) continue;
    const off = positions.length / 3;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
      const r = toRig([v.x, v.y, v.z]);
      positions.push(r[0], r[1], r[2]);
    }
    if (m.geometry.index) {
      const idx = m.geometry.index.array;
      for (let i = 0; i < idx.length; i++) indices.push(off + idx[i]);
    }
  }
  return { positions, indices: indices.length ? indices : null };
}
function rigSegments(joints, worldPos) {
  return joints.map((j) => ({
    a: j.parent && worldPos[j.parent] ? worldPos[j.parent] : worldPos[j.name],
    b: worldPos[j.name], joint: j.name,
  }));
}
function weightsToAttributes(weights, vertCount) {
  const si = new Uint16Array(vertCount * 4);
  const sw = new Float32Array(vertCount * 4);
  weights.forEach((w, vi) => {
    w.forEach((e, k) => { si[vi * 4 + k] = e.bone; sw[vi * 4 + k] = e.w; });
  });
  return { skinIndex: si, skinWeight: sw };
}

// ---------- STEP 1: import / sample character ----------
function clearCharacter() {
  while (charGroup.children.length) charGroup.remove(charGroup.children[0]);
  while (markerGroup.children.length) markerGroup.remove(markerGroup.children[0]);
  if (S.mixer) { S.mixer.stopAllAction(); S.mixer = null; }
  Object.assign(S, {
    object: null, stats: null, rig: null, worldJoints: {}, boneOrder: [],
    bones: {}, skeleton: null, skinnedMeshes: [], skinMeshes: [], neckFixed: false,
    rigType: null, species: null, mapping: null, mapReport: null, testRig: null,
    bindReport: null, rigTaskId: null, rigTaskState: null,
    textureReport: null, hasTexture: null,
    mergeClips: [], currentClip: null, t2mClips: [],
    sourceClips: [], sourceBoneOrder: [],
    playing: false, currentAction: null,
  });
  $('mp-clip-list').innerHTML = 'Chưa có rig — chạy Auto-Rig ở Bước 3 trước (thư viện vẫn xem được sau khi rig).';
  $('mp-merge-list').innerHTML = 'Chưa chọn clip nào.';
  renderMergeList();
  refreshRigbiendangSlot();
}
// Bảo slot Rigbiendang trong tools/meshy-pipeline.html render lại sau mỗi
// lần nhập/xóa/rig (trước đây slot chỉ build 1 lần lúc tải trang nên dòng
// pending cũ nằm lại sau khi nhập).
function refreshRigbiendangSlot() {
  try {
    if (typeof window !== 'undefined' && typeof window.__rigbiendangRebuild === 'function') window.__rigbiendangRebuild();
  } catch (e) { /* slot chưa sẵn — không chặn pipeline */ }
}
// Vị trí xương trong không gian rig (cùng không gian với S.sampled) để
// Rigging Check đo độ tách chi bằng xương khi file đã rig.
function rigSpaceJoints() {
  const out = {};
  const v = new THREE.Vector3();
  for (const [name, b] of Object.entries(S.bones || {})) {
    if (!b || typeof b.getWorldPosition !== 'function') continue;
    b.getWorldPosition(v);
    out[name] = toRig([v.x, v.y, v.z]);
  }
  return out;
}
// File đã rig: snapshot tư thế nghỉ + vị trí khớp NGAY lúc nhập (trước đây
// chỉ snapshot trong bindRig() nên sau nhập restKeys=0, S.worldJoints={}
// — Rigbiendang so sánh 0 khớp, Test Rig không đo được).
function snapshotImportedRig() {
  const bones = Object.values(S.bones || {});
  if (!bones.length) return { restKeys: 0, worldJoints: 0 };
  for (const b of bones) b.userData.rest = { pos: b.position.clone(), quat: b.quaternion.clone() };
  // worldJoints theo không gian local của skinned mesh lớn nhất — cùng
  // không gian mà runTestRigOnBound đọc geometry (mesh-local).
  const mesh = largestMesh();
  let n = 0;
  const v = new THREE.Vector3();
  for (const b of bones) {
    b.getWorldPosition(v);
    if (mesh?.isSkinnedMesh) mesh.worldToLocal(v);
    else { const r = toRig([v.x, v.y, v.z]); v.set(r[0], r[1], r[2]); }
    S.worldJoints[b.name] = [v.x, v.y, v.z];
    n++;
  }
  S.boneOrder = bones.map((b) => b.name);
  return { restKeys: bones.length, worldJoints: n };
}
async function onImportFile(file) {
  if (!file) return;
  try {
    setStatus(`Đang nhập ${file.name}…`);
    const v = validateUpload({ name: file.name, sizeBytes: file.size, tris: 0 });
    if (!v.ok && v.fatal) {
      setResult('mp-step1-result', `❌ Không nhập được: ${v.checks.filter((c) => c.status === 'fail').map((c) => c.detail).join(' ')}`);
      return;
    }
    // LƯU Ý (task 5): loadCharacterFile trả cả `animations` — trước đây
    // onImportFile bỏ qua nên clip gốc của file rigged bị mất ngay lúc nhập.
    const { object, stats, animations } = await loadCharacterFile(file);
    clearCharacter();
    S.file = file; S.object = object; S.stats = stats;
    S.sourceClips = Array.isArray(animations) ? animations : [];
    const rigged = stats.skinnedMeshes > 0 && stats.bones.length >= 15;
    if (!rigged) {
      const meshes = [];
      object.traverse((o) => { if (o.isMesh && !o.isSkinnedMesh) meshes.push(o); });
      for (const m of meshes) {
        m.updateWorldMatrix(true, false);
        const mw = m.matrixWorld.clone();
        m.geometry.applyMatrix4(mw);
        m.position.set(0, 0, 0); m.rotation.set(0, 0, 0); m.scale.set(1, 1, 1);
        m.updateMatrix();
        charGroup.add(m);
      }
    } else {
      charGroup.add(object);
      const bones = [];
      object.traverse((o) => { if (o.isBone) bones.push(o); });
      S.boneOrder = bones.map((b) => b.name);
      S.bones = {};
      for (const b of bones) S.bones[b.name] = b;
      S.skeleton = largestMesh()?.skeleton || null;
      S.skinnedMeshes = meshList().filter((m) => m.isSkinnedMesh);
      S.sourceBoneOrder = [...S.boneOrder];
      S.rigTaskId = 'task_rig_001';
      S.rigTaskState = 'succeeded';
      S.rigType = 'humanoid';
    }
    charGroup.updateMatrixWorld(true);
    computeBBox();
    collectSampled();
    // File đã rig: snapshot rest + worldJoints ngay lúc nhập (xem
    // snapshotImportedRig) để Rigbiendang/Test Rig đo được thật.
    const importedRig = rigged ? snapshotImportedRig() : null;
    frameCamera();
    resizeViewport();
    const tri = checkTriLimit(stats.tris);
    const neck = checkNeckHeadGeometry(S.sampled, S.height);
    setStatus(`${file.name} — ${stats.verts.toLocaleString()} đỉnh · ${stats.tris.toLocaleString()} tris · cao ${S.height.toFixed(2)} m`);
    setResult('mp-step1-result',
      `<b>Đã nhập ${file.name}</b> (${stats.meshes} mesh, ${stats.verts.toLocaleString()} đỉnh, ${stats.tris.toLocaleString()} tris, cao ${S.height.toFixed(2)} m).<br>` +
      (rigged ? `File đã rig sẵn — giữ nguyên ${stats.bones.length} xương gốc (rig_task_id: task_rig_001, SUCCEEDED). Snapshot tư thế nghỉ: ${importedRig?.restKeys ?? 0} xương · vị trí khớp: ${importedRig?.worldJoints ?? 0} (Rigbiendang/Test Rig đo được ngay, không cần chạy Auto-Rig).`
        : `Chưa rig. Cổ/đầu: ${neck.usable ? `đủ hình học (cổ tối đa ${neck.neck.max} đỉnh)` : 'THIẾU — Auto-Rig sẽ tự sửa cổ trước khi tạo rig.'}`) +
      (S.sourceClips.length ? `<br>Clip gốc trong file: <b>${S.sourceClips.length} clip</b> (${S.sourceClips.map((c) => c.name || '(unnamed)').join(', ')}) — đã giữ lại, sẽ xuất kèm vào GLB nếu map được tên xương sang rig mới.` : ''));
    setResult('mp-upload-report',
      `Kiểm tra upload: định dạng <b>${/\.glb$/i.test(file.name) ? 'GLB ✓ (bắt buộc cho API)' : 'FBX — web được, API cần GLB'}</b> · kích thước ${(file.size / 1048576).toFixed(1)} MB · tris: ${tri.action === 'ok' ? 'trong giới hạn' : tri.message}`);
    log(`Bước 1: nhập ${file.name} (${stats.verts} đỉnh, ${stats.tris} tris, cao ${S.height.toFixed(2)}m${rigged ? ', đã rig' : ''}${S.sourceClips.length ? `, ${S.sourceClips.length} clip gốc` : ''}).`);
    refreshRigbiendangSlot();
  } catch (err) {
    setStatus('Lỗi nhập file');
    setResult('mp-step1-result', 'Không nhập được file: ' + err.message);
    console.error(err);
  }
}
$('mp-import-file')?.addEventListener('change', (e) => { const f = e.target.files?.[0]; if (f) onImportFile(f); });
$('mp-import-btn')?.addEventListener('click', () => $('mp-import-file').click());

// Sample character from a species spec (meshy-generator.js): primitives ->
// THREE meshes, baked so the total height is exactly H, feet at y=0.
// Humanoid: head sphere + neck cylinder (neck check passes) + separated
// limbs + toe boxes forward (+z, facing cue). Quadruped: body ellipsoid +
// head at +z + 4 legs + tail/ears per species.
function primitivesToMeshes(parts) {
  const meshes = [];
  for (const p of parts) {
    let geo;
    if (p.type === 'sphere') geo = new THREE.SphereGeometry(1, 20, 14);
    else if (p.type === 'cylinder') geo = new THREE.CylinderGeometry(p.size[0], p.size[1], p.size[2], 12);
    else if (p.type === 'box') geo = new THREE.BoxGeometry(p.size[0], p.size[1], p.size[2]);
    else geo = new THREE.ConeGeometry(p.size[0], p.size[1], 10);
    const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(p.color), roughness: 0.75 });
    const m = new THREE.Mesh(geo, mat);
    if (p.type === 'sphere') m.scale.set(p.size[0], p.size[1], p.size[2]);
    m.position.set(p.center[0], p.center[1], p.center[2]);
    if (p.rot) m.rotation.set(THREE.MathUtils.degToRad(p.rot[0]), THREE.MathUtils.degToRad(p.rot[1]), THREE.MathUtils.degToRad(p.rot[2]));
    meshes.push(m);
  }
  return meshes;
}
function bakeSampleGroup(meshes, targetH) {
  const g = new THREE.Group();
  for (const m of meshes) g.add(m);
  const box = new THREE.Box3().setFromObject(g);
  const totalH = box.max.y - box.min.y || 1;
  const s = targetH / totalH;
  g.scale.setScalar(s);
  g.updateMatrixWorld(true);
  const out = [];
  g.traverse((o) => { if (o.isMesh) out.push(o); });
  for (const m of out) {
    m.updateWorldMatrix(true, false);
    m.geometry.applyMatrix4(m.matrixWorld);
    m.position.set(0, 0, 0); m.rotation.set(0, 0, 0); m.scale.set(1, 1, 1);
    m.updateMatrix();
    charGroup.add(m);
  }
  return out.length;
}
function finishSampleImport(fileName, label) {
  S.file = { name: fileName, size: 0 };
  S.stats = { name: fileName, meshes: meshList().length, verts: meshList().reduce((n, m) => n + (m.geometry.attributes.position?.count || 0), 0), tris: 0, bones: [], skinnedMeshes: 0 };
  S.stats.tris = meshList().reduce((n, m) => n + ((m.geometry.index ? m.geometry.index.count : (m.geometry.attributes.position?.count || 0)) / 3 | 0), 0);
  charGroup.updateMatrixWorld(true);
  computeBBox();
  collectSampled();
  frameCamera();
  resizeViewport();
  const neck = checkNeckHeadGeometry(S.sampled, S.height);
  setStatus(`${label} — cao ${S.height.toFixed(2)} m · cổ ${neck.usable ? 'đủ hình học' : 'thiếu'}`);
  setResult('mp-step1-result', `<b>Đã tạo ${label}</b> (procedural, cao ${S.height.toFixed(2)} m, ${S.stats.verts.toLocaleString()} đỉnh, ${S.stats.tris.toLocaleString()} tris). Cổ/đầu: ${neck.usable ? `đủ hình học (cổ tối đa ${neck.neck.max} đỉnh)` : 'thiếu'}.`);
  setResult('mp-upload-report', 'Nhân vật mẫu không cần file ngoài — demo pipeline không cần upload.');
  log(`Bước 1: tạo ${label} (cao ${S.height.toFixed(2)}m).`);
}
function buildSampleCharacter() {
  const speciesId = $('mp-sample-species')?.value || 'human';
  const pose = $('mp-sample-pose')?.value || 'A';
  const H = parseFloat($('mp-sample-height').value) || 1.0;
  const headRatio = (parseFloat($('mp-sample-head').value) || 22) / 100;
  const shirt = $('mp-sample-color').value || '#7b5cff';
  const accessories = [...document.querySelectorAll('input[data-accessory]:checked')].map((c) => c.dataset.accessory);
  const spec = generateSampleSpec(speciesId, { height: H, headRatio, shirt, pose, accessories });
  S.sampleSpec = spec;
  const parts = specToPrimitives(spec);
  bakeSampleGroup(primitivesToMeshes(parts), spec.height);
  return spec;
}
$('mp-sample-btn')?.addEventListener('click', () => {
  clearCharacter();
  let spec;
  try { spec = buildSampleCharacter(); } catch (e) { setResult('mp-step1-result', 'Không tạo được nhân vật mẫu: ' + e.message); return; }
  finishSampleImport(`nhan-vat-mau-${spec.species}.glb`, `nhân vật mẫu ${spec.label} (${spec.kind}, pose ${spec.pose})`);
  if (spec.kind === 'quadruped') $('mp-rig-type').value = 'quadruped';
  else if ($('mp-rig-type').value === 'quadruped') $('mp-rig-type').value = 'auto';
  renderClipLibrary();
});

// Creature samples for Smart Rig (spider 8 legs / bird / dragon): body +
// limbs as separate cylinders so classifyCreature sees the limb clusters.
function buildCreatureCharacter(presetId) {
  const spec = creatureSpec(presetId);
  S.creaturePreset = presetId;
  const parts = [];
  const L = spec.bodyLen, R = L * 0.22;
  parts.push({ type: 'sphere', center: [0, 0.45, 0], size: [L / 2, R, R * 0.8], color: '#8a6d4b', part: 'body' });
  parts.push({ type: 'sphere', center: [0, 0.5, L / 2], size: [R * 0.8, R * 0.8, R * 0.8], color: '#8a6d4b', part: 'head' });
  const legLen = presetId === 'spider' ? 0.45 : presetId === 'bird' ? 0.3 : 0.5;
  const legCount = spec.legs;
  for (let i = 0; i < legCount; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const along = (Math.floor(i / 2) / Math.max(1, Math.ceil(legCount / 2) - 1) - 0.5) * L * 0.7;
    const ang = side * 55;
    parts.push({ type: 'cylinder', center: [side * (R + legLen * 0.3), 0.28, along], size: [R * 0.18, R * 0.18, legLen], color: '#6b543a', part: 'leg', rot: [0, 0, ang] });
  }
  for (let w = 0; w < spec.wings; w++) {
    const side = w % 2 === 0 ? -1 : 1;
    parts.push({ type: 'box', center: [side * (R + 0.18), 0.55, -0.05], size: [0.4, 0.02, 0.22], color: '#a08a6a', part: 'wing' });
  }
  if (spec.tail) parts.push({ type: 'cone', center: [0, 0.45, -L / 2 - 0.2], size: [R * 0.35, 0.45, R * 0.35], color: '#8a6d4b', part: 'tail', rot: [-90, 0, 0] });
  const meshes = primitivesToMeshes(parts);
  // Lift so feet touch y=0: legs end near y=0.05 after rotation — bake then shift.
  bakeSampleGroup(meshes, 1.0);
  const box = new THREE.Box3().setFromObject(charGroup);
  const dy = -box.min.y;
  for (const m of meshList()) m.geometry.translate(0, dy, 0);
  charGroup.updateMatrixWorld(true);
  computeBBox();
  collectSampled();
  return spec;
}
document.querySelectorAll('[data-creature]')?.forEach((b) => b.addEventListener('click', () => {
  clearCharacter();
  const spec = buildCreatureCharacter(b.dataset.creature);
  finishSampleImport(`sinh-vat-${spec.preset}.glb`, `sinh vật mẫu ${spec.label} (${spec.legs} chân${spec.wings ? ` + ${spec.wings} cánh` : ''} — Smart Rig Beta, chỉ xuất GLB)`);
  $('mp-rig-type').value = 'smartrig';
  renderClipLibrary();
  log(`Bước 1: tạo sinh vật ${spec.label} — ước tính ${spec.estJoints} xương Smart Rig, không có animation library.`);
}));
// Species select updates the accessory checkboxes.
function renderAccessoryOptions() {
  const el = $('mp-sample-accessories');
  if (!el) return;
  const speciesId = $('mp-sample-species')?.value || 'human';
  const base = CHARACTER_SPECIES[speciesId];
  const all = ['horns', 'long_ears', 'pointed_ears', 'tail', 'shoulder_spikes', 'tusks', 'antenna', 'chest_light'];
  const labels = { horns: 'Sừng', long_ears: 'Tai dài (elf)', pointed_ears: 'Tai nhọn', tail: 'Đuôi', shoulder_spikes: 'Gai vai', tusks: 'Nanh', antenna: 'Ăng-ten', chest_light: 'Đèn ngực' };
  el.innerHTML = all.map((a) => `<label class="mp-check"><input type="checkbox" data-accessory="${a}" ${base.accessories.includes(a) ? 'checked' : ''}> ${labels[a]}</label>`).join('');
}
$('mp-sample-species')?.addEventListener('change', renderAccessoryOptions);

// ---------- normalize: facing +Z, centered, feet on Y=0, height target ----------
// Bakes rotation/translation/scale INTO the geometry (local == world after),
// so bind weights and Test Rig stay consistent.
// Order: center (translate -cx/-minY/-cz) -> rotate about the character's
// own Y axis -> uniform scale about the origin (feet stay at y=0).
function normalizeCharacter(targetHeightMeters) {
  const bbox = sampledBBox();
  const facing = detectFacing(S.sampled, bbox);
  const ground = checkGroundAndOrigin(bbox);
  const size = bbox.size;
  const height = size[1] || 1;
  const scale = targetHeightMeters && targetHeightMeters > 0 ? targetHeightMeters / height : 1;
  const m = new THREE.Matrix4();
  const center = new THREE.Matrix4().makeTranslation(-bbox.min[0] - size[0] / 2, -bbox.min[1], -bbox.min[2] - size[2] / 2);
  const rot = new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(facing.rotateYDeg || 0));
  const scl = new THREE.Matrix4().makeScale(scale, scale, scale);
  m.multiply(scl).multiply(rot).multiply(center); // M = S * R * T
  for (const mesh of meshList()) {
    mesh.geometry.applyMatrix4(m);
    mesh.position.set(0, 0, 0); mesh.rotation.set(0, 0, 0); mesh.scale.set(1, 1, 1);
    mesh.updateMatrix();
  }
  charGroup.updateMatrixWorld(true);
  computeBBox();
  collectSampled();
  return { facing, ground, scale, heightBefore: height, heightAfter: S.height };
}

// ---------- STEP 2: texture ----------
// M4: UV overlap is measured with the area-based estimator
// (uvOverlapHeatmap, js/meshy-texture.js) on the largest mesh — NOT by
// counting vertex hits per cell (the old method reported 100% on every
// dense real mesh because it measured density, not overlap).
function measureTexture() {
  let hasUV = false, uvIn = 0, uvTotal = 0;
  let textureCount = 0, maxRes = 0;
  const seenMaps = new Set();
  let largest = null, largestVerts = 0;
  for (const m of meshList()) {
    const uv = m.geometry.attributes.uv;
    if (uv) {
      hasUV = true;
      for (let i = 0; i < uv.count; i++) {
        const u = uv.getX(i), v = uv.getY(i);
        uvTotal++;
        if (u >= 0 && u <= 1 && v >= 0 && v <= 1) uvIn++;
      }
      if (m.geometry.attributes.position.count > largestVerts) {
        largestVerts = m.geometry.attributes.position.count;
        largest = m;
      }
    }
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of mats) {
      if (mat?.map?.image) {
        if (!seenMaps.has(mat.map)) { seenMaps.add(mat.map); textureCount++; }
        const img = mat.map.image;
        if (img.width && img.height) maxRes = Math.max(maxRes, img.width, img.height);
      }
    }
  }
  // Area-based overlap on the largest mesh (see js/meshy-texture.js):
  // overlap = 1 - (UV area covered by >=1 triangle) / (summed UV area).
  let uvOverlap = 0, uvOverlapDetail = null;
  if (largest?.geometry.attributes.uv && largest.geometry.index) {
    const heat = uvOverlapHeatmap(
      largest.geometry.attributes.uv.array,
      Array.from(largest.geometry.index.array),
      256,
      largest.geometry.attributes.position.array,
    );
    uvOverlap = heat.overlapPct / 100;
    uvOverlapDetail = heat;
  }
  return {
    hasUV,
    uvCoverage: uvTotal ? uvIn / uvTotal : 0,
    uvOverlap,
    uvOverlapDetail,
    textureCount, maxRes,
  };
}
$('mp-texture-check-btn')?.addEventListener('click', () => {
  if (!S.object && !meshList().length) { setResult('mp-step2-result', 'Chưa có model — nhập ở Bước 1 trước.'); return; }
  const t = measureTexture();
  const rep = checkTextureReadiness(t);
  S.textureReport = rep;
  S.hasTexture = t.textureCount > 0;
  // M4: state the overlap method next to the number + the mirroring caveat.
  const ovNote = t.uvOverlapDetail
    ? `<br><span class="mp-muted">UV overlap ${(t.uvOverlap * 100).toFixed(1)}% — đo bằng diện tích (1 − diện tích phủ/diện tích UV cộng dồn, lưới 256×256, ${t.uvOverlapDetail.votedTris.toLocaleString()}/${t.uvOverlapDetail.triCount.toLocaleString()} triangle tham gia đo). Lưu ý: tay/chân đối xứng dùng chung vùng UV (mirroring) là chủ đích thường gặp — nếu overlap đến từ mirroring thì không cần tách UV, chỉ tách khi 2 vùng khác chất liệu bị chồng.</span>`
    : '';
  setResult('mp-step2-result',
    `<b>Texture: ${rep.ready ? '<span class="mp-ok">ĐẠT — đủ điều kiện rig</span>' : '<span class="mp-bad">KHÔNG ĐẠT</span>'}</b> (điểm ${rep.score}/100)<br>` +
    rep.checks.map((c) => `${c.status === 'pass' ? '✓' : c.status === 'warn' ? '⚠' : '✗'} ${c.label}: ${c.detail}`).join('<br>') +
    `<br><span class="mp-muted">UV coverage ${(t.uvCoverage * 100).toFixed(0)}% · overlap ${(t.uvOverlap * 100).toFixed(1)}% · ${t.textureCount} texture · độ phân giải tối đa ${t.maxRes || '—'}px.</span>${ovNote}`);
  log(`Bước 2: texture ${rep.ready ? 'ĐẠT' : 'KHÔNG ĐẠT'} (${rep.score}/100, ${t.textureCount} texture, UV ${(t.uvCoverage * 100).toFixed(0)}%).`);
});
$('mp-texture-optimize-btn')?.addEventListener('click', async () => {
  if (!meshList().length) { setResult('mp-step2-result', 'Chưa có model — nhập ở Bước 1 trước.'); return; }
  Prog.start('Tối ưu texture', 2, { cancellable: false });
  Prog.setStep(0, 'Quét texture', 0);
  await sleep(0);
  let done = 0, skipped = 0, before = 0, after = 0;
  const seen = new Set();
  for (const m of meshList()) {
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of mats) {
      const map = mat?.map;
      if (!map?.image || seen.has(map)) continue;
      seen.add(map);
      const img = map.image;
      const w = img.width || 0, h = img.height || 0;
      if (!w || !h) { skipped++; continue; }
      before += w * h;
      if (Math.max(w, h) <= 1024) { skipped++; after += w * h; continue; }
      const scale = 1024 / Math.max(w, h);
      const cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
      const canvas = document.createElement('canvas');
      canvas.width = cw; canvas.height = ch;
      canvas.getContext('2d').drawImage(img, 0, 0, cw, ch);
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = map.colorSpace;
      mat.map = tex;
      mat.needsUpdate = true;
      done++;
      after += cw * ch;
    }
  }
  Prog.setStep(1, 'Xong', 1);
  Prog.finish(`Tối ưu texture xong: ${done} texture downscale, ${skipped} giữ nguyên`);
  setResult('mp-step2-result', `Tối ưu texture: <b>${done}</b> texture downscale về tối đa 1024px, <b>${skipped}</b> giữ nguyên. Diện tích pixel: ${before.toLocaleString()} → ${after.toLocaleString()} (${before ? Math.round((1 - after / before) * 100) : 0}% nhỏ hơn). Chạy lại "Kiểm tra texture" để đo lại.`);
  log(`Bước 2: tối ưu texture — ${done} downscale, ${skipped} giữ nguyên.`);
});

// ---------- BƯỚC 1B: REMESH thật (vertex clustering) ----------
function doRemesh() {
  if (!meshList().length) { setResult('mp-remesh-result', 'Chưa có model — nhập ở Bước 1 trước.'); return null; }
  if (S.rig) { setResult('mp-remesh-result', 'Đã rig rồi — remesh phải làm TRƯỚC khi rig (remesh sau rig sẽ phá skin). Xóa nhân vật rồi nhập lại để remesh.'); return null; }
  const mesh = largestMesh();
  if (!mesh) { setResult('mp-remesh-result', 'Không tìm thấy mesh lớn nhất.'); return null; }
  const posAttr = mesh.geometry.attributes.position;
  const n = posAttr.count;
  const positions = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) { positions[i * 3] = posAttr.getX(i); positions[i * 3 + 1] = posAttr.getY(i); positions[i * 3 + 2] = posAttr.getZ(i); }
  let indices;
  if (mesh.geometry.index) indices = Array.from(mesh.geometry.index.array);
  else { indices = []; for (let i = 0; i < n; i++) indices.push(i); }
  const target = parseInt($('mp-remesh-target').value, 10) || REMESH_LIMITS.maxTris;
  const quad = $('mp-remesh-quad').checked;
  const res = remeshToTarget(positions, indices, target, quad);
  const newGeo = new THREE.BufferGeometry();
  newGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(res.positions), 3));
  newGeo.setIndex(res.indices);
  newGeo.computeVertexNormals();
  // Keep UVs only if the vertex count did not change (clustering remaps them).
  mesh.geometry = newGeo;
  S.remeshReport = res;
  charGroup.updateMatrixWorld(true);
  computeBBox();
  collectSampled();
  S.stats = S.stats || {};
  S.stats.tris = res.trisAfter;
  setResult('mp-remesh-result',
    `<b>Remesh xong:</b> ${res.trisBefore.toLocaleString()} → <b>${res.trisAfter.toLocaleString()} tris</b> (target ${res.target.toLocaleString()}, cap ${res.cap.toLocaleString()}${quad ? ' — quad topology ≤ 150.000' : ''})<br>` +
    `Giữ silhouette: <b>${res.retentionPct.toFixed(1)}%</b> · bbox lệch ${res.bboxDeltaPct.toFixed(2)}% · Hausdorff ≈ ${res.hausdorff.toFixed(4)} m<br>` +
    `<span class="mp-muted">UV cũ bị bỏ (vertex clustering remap đỉnh) — chạy lại Bước 2 để vẽ texture procedural mới nếu cần.</span>`);
  log(`Remesh: ${res.trisBefore} → ${res.trisAfter} tris, giữ silhouette ${res.retentionPct.toFixed(1)}%.`);
  return res;
}
$('mp-remesh-btn')?.addEventListener('click', () => {
  Prog.start('Remesh', 2, { cancellable: false });
  Prog.setStep(0, 'Decimate (vertex clustering)', 0);
  const res = doRemesh();
  Prog.setStep(1, 'Xong', 1);
  Prog.finish(res ? `Remesh xong: ${res.trisAfter.toLocaleString()} tris` : 'Remesh thất bại');
});
$('mp-remesh-target')?.addEventListener('input', (e) => { $('mp-remesh-target-val').textContent = parseInt(e.target.value, 10).toLocaleString(); });

// ---------- BƯỚC 2 MỞ RỘNG: texture procedural + UV islands + heatmap ----------
function doProceduralTexture() {
  if (!meshList().length) { setResult('mp-proc-texture-result', 'Chưa có model — nhập ở Bước 1 trước.'); return null; }
  const baseColor = $('mp-proc-base').value || '#c47b4a';
  const detail = $('mp-proc-detail').value || 'fabric';
  const rough = parseFloat($('mp-proc-rough').value) || 0.35;
  const size = parseInt($('mp-proc-size').value, 10) || 256;
  const gen = generateProceduralTexture({ width: size, height: size, baseColor, roughnessVar: rough, detail });
  S.procTexture = gen;
  const canvas = $('mp-proc-texture-canvas');
  if (canvas) {
    canvas.width = size; canvas.height = size;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(size, size);
    img.data.set(gen.pixels);
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  for (const m of meshList()) {
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of mats) { if (mat) { mat.map = tex; mat.needsUpdate = true; } }
  }
  S.hasTexture = true;
  setResult('mp-proc-texture-result', `Đã vẽ texture procedural ${size}×${size} — nền ${baseColor}, chi tiết ${detail}, roughness ${rough.toFixed(2)} (kênh alpha = roughness map). Đã gán lên ${meshList().length} mesh.`);
  log(`Bước 2: texture procedural ${size}×${size} (${detail}, roughness ${rough}).`);
  return gen;
}
$('mp-proc-texture-btn')?.addEventListener('click', doProceduralTexture);
$('mp-uv-btn')?.addEventListener('click', () => {
  const mesh = largestMesh();
  const uv = mesh?.geometry.attributes.uv;
  const idx = mesh?.geometry.index;
  if (!uv || !idx) { setResult('mp-uv-result', 'Mesh lớn nhất không có UV + index — không phân tích được islands. Import GLB có UV hoặc vẽ texture procedural rồi kiểm tra lại.'); return; }
  const uvs = uv.array, indices = Array.from(idx.array);
  const positions = mesh.geometry.attributes.position?.array || null;
  const islands = analyzeUVIslands(uvs, indices);
  // M4: area-based overlap (grid 256) + positions for the per-cell heatmap.
  const heat = uvOverlapHeatmap(uvs, indices, 256, positions);
  const canvas = $('mp-uv-heatmap');
  if (canvas) {
    // Aggregate the 256x256 grid down to 64x64 for display (a display
    // cell is red if any of its 16 sub-cells is overlapped).
    const dgs = 64, cell = 8, step = heat.gridSize / dgs;
    canvas.width = dgs * cell; canvas.height = dgs * cell;
    const ctx = canvas.getContext('2d');
    for (let gy = 0; gy < dgs; gy++) for (let gx = 0; gx < dgs; gx++) {
      let v = 0;
      for (let sy = gy * step; sy < (gy + 1) * step && v < 2; sy++)
        for (let sx = gx * step; sx < (gx + 1) * step; sx++)
          v = Math.max(v, heat.grid[sy * heat.gridSize + sx] || 0);
      ctx.fillStyle = v === 0 ? '#1a2230' : v === 1 ? '#2e7d5b' : '#b91c1c';
      ctx.fillRect(gx * cell, gy * cell, cell - 1, cell - 1);
    }
  }
  setResult('mp-uv-result',
    `<b>UV islands: ${islands.islandCount}</b> (lớn nhất ${islands.islands[0]?.triCount || 0} tris, tổng diện tích UV ${islands.totalArea.toFixed(3)}) · coverage ${(islands.coverage * 100).toFixed(1)}%<br>` +
    `Overlap: <b>${heat.overlapPct.toFixed(1)}%</b> (đo bằng diện tích: 1 − diện tích phủ ${heat.unionArea.toFixed(3)}/diện tích cộng dồn ${heat.summedArea.toFixed(3)}, lưới ${heat.gridSize}×${heat.gridSize}; ${heat.votedTris.toLocaleString()}/${heat.triCount.toLocaleString()} triangle tham gia đo) · heatmap: ${heat.overlappedCells}/${heat.usedCells} ô bị ≥2 vùng 3D khác nhau phủ (ô đỏ).<br>` +
    `<span class="mp-muted">Phương pháp: rasterize từng triangle UV, ô đỏ = 2 vùng 3D khác nhau (tâm cách nhau &gt; ${heat.sepEps ? heat.sepEps.toFixed(3) + ' m' : '—'}) phủ cùng 1 ô. Lưu ý: tay/chân đối xứng dùng chung vùng UV (mirroring) là chủ đích thường gặp — overlap do mirroring không nhất thiết là lỗi.</span>`);
  log(`Bước 2: UV islands ${islands.islandCount}, overlap ${heat.overlapPct.toFixed(1)}%.`);
});

// ---------- STEP 3: Rigging Check ----------
// Hiển thị TRUNG THỰC: fail các check tư vấn (limbs/facing/...) thì ghi rõ
// "không chặn pipeline local — Auto Pipeline vẫn chạy", chỉ đỏ + chặn khi
// fail check chặn local (multiple_characters / too_many_faces).
function doRiggingCheck() {
  if (!S.sampled.length) { setResult('mp-rigcheck-result', 'Chưa có model — nhập ở Bước 1 trước.'); return null; }
  const bbox = sampledBBox();
  const facts = measureRiggingCheckFacts(S.sampled, bbox, S.height, S.stats?.tris || 0, 1, { joints: rigSpaceJoints() });
  const rc = runRiggingCheck(facts);
  const head = rc.riggable
    ? '<span class="mp-ok">RIGGABLE ✓</span>'
    : rc.advisoryOnly
      ? '<span class="mp-warn">NOT RIGGABLE ✗ — chỉ là tư vấn, KHÔNG chặn pipeline local</span>'
      : '<span class="mp-bad">NOT RIGGABLE ✗ — chặn pipeline local</span>';
  setResult('mp-rigcheck-result',
    `<b>Rigging Check (mô phỏng ${RIGGING_CHECK_CREDITS} credit): ${head}</b> — animation_type: ${rc.animationType || '(không xác định)'} · lỗi: ${rc.errorCode || 'không có'}${rc.advisoryOnly ? ' · Auto Pipeline vẫn chạy tiếp' : ''}${rc.localBlockingCodes.length ? ` · chặn local: ${rc.localBlockingCodes.join(', ')}` : ''}<br>` +
    rc.checks.map((c) => `${c.status === 'pass' ? '✓' : '✗'} ${c.label} — ${c.detail}${c.code ? ` <span class="mp-bad">[${c.code}]</span>` : ''}`).join('<br>') +
    `<br><span class="mp-muted">${rc.note}</span>`);
  log(`Rigging Check: ${rc.riggable ? 'RIGGABLE' : 'NOT RIGGABLE'} (${rc.failedCount}/7 fail, code=${rc.errorCode || 'none'}, limbs=${facts.limbsMethod}${rc.advisoryOnly ? ', advisory-only' : ''}).`);
  S.history.add({ taskId: `mp_check_${Date.now()}`, kind: 'rigging_check', state: rc.riggable ? 'succeeded' : 'failed', credits: RIGGING_CHECK_CREDITS, detail: rc.errorCode || 'riggable' });
  renderTaskHistory();
  return rc;
}
$('mp-rigcheck-btn')?.addEventListener('click', () => doRiggingCheck());

// ---------- STEP 3: Auto-Rig ----------
function addNeckFixMesh(fix) {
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
  charGroup.add(mesh);
}
function ensureNeck() {
  const neck = checkNeckHeadGeometry(S.sampled, S.height);
  if (neck.usable) return { needed: false, fixed: false, neck };
  const fix = computeNeckAutofix(S.sampled, S.height);
  if (!fix.ok) return { needed: true, fixed: false, reason: fix.reason, neck };
  addNeckFixMesh(fix);
  S.neckFixed = true;
  charGroup.updateMatrixWorld(true);
  computeBBox();
  collectSampled();
  const after = checkNeckHeadGeometry(S.sampled, S.height);
  return { needed: true, fixed: true, fix, neck: after };
}
async function bindRig() {
  if (!S.rig) return null;
  const t0 = performance.now();
  const segs = rigSegments(S.rig.joints, S.worldJoints);
  const meshes = meshList().filter((m) => !m.isSkinnedMesh && m.name !== 'NeckAutofix');
  const fixMesh = meshList().find((m) => m.name === 'NeckAutofix');
  const targets = fixMesh ? [...meshes, fixMesh] : meshes;
  const computed = [];
  let totalVerts = 0, totalUnweighted = 0, maxDev = 0, source = null;
  for (let mi = 0; mi < targets.length; mi++) {
    if (Prog.isCancelled()) return { cancelled: true };
    const mesh = targets[mi];
    const pos = mesh.geometry.attributes.position;
    const n = pos.count;
    const positions = [];
    for (let i = 0; i < n; i++) positions.push([pos.getX(i), pos.getY(i), pos.getZ(i)]);
    const idx = mesh.geometry.index ? Array.from(mesh.geometry.index.array) : null;
    const w = computeAutoWeights(positions, idx, segs, { mode: 'bone-heat', height: S.height });
    if (!source) source = w.source;
    else if (source !== w.source) source = 'mixed';
    totalVerts += n; totalUnweighted += w.unweighted;
    maxDev = Math.max(maxDev, w.maxDev);
    computed.push({ mesh, w, n });
    await sleep(0);
  }
  const newSkinned = [];
  for (const c of computed) {
    const { skinIndex, skinWeight } = weightsToAttributes(c.w.weights, c.n);
    c.mesh.geometry.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4));
    c.mesh.geometry.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
    const sk = new THREE.SkinnedMesh(c.mesh.geometry, c.mesh.material);
    sk.name = c.mesh.name;
    sk.position.copy(c.mesh.position); sk.rotation.copy(c.mesh.rotation); sk.scale.copy(c.mesh.scale);
    c.mesh.parent.add(sk);
    c.mesh.parent.remove(c.mesh);
    newSkinned.push(sk);
  }
  const bones = [];
  const byName = {};
  for (const j of S.rig.joints) {
    const b = new THREE.Bone();
    b.name = j.name;
    const wp = S.worldJoints[j.name];
    const pp = j.parent ? S.worldJoints[j.parent] : [0, 0, 0];
    b.position.set(wp[0] - pp[0], wp[1] - pp[1], wp[2] - pp[2]);
    bones.push(b);
    byName[j.name] = b;
  }
  for (const j of S.rig.joints) {
    if (j.parent && byName[j.parent]) byName[j.parent].add(byName[j.name]);
  }
  const roots = bones.filter((b) => !S.rig.joints.find((j) => j.name === b.name)?.parent);
  const skeleton = new THREE.Skeleton(bones);
  if (roots[0]) charGroup.add(roots[0]);
  charGroup.updateMatrixWorld(true);
  for (const sk of newSkinned) sk.bind(skeleton);
  S.bones = byName;
  S.boneOrder = S.rig.joints.map((j) => j.name);
  S.skeleton = skeleton;
  S.skinnedMeshes = newSkinned;
  S.skinMeshes = computed.map((c) => ({ mesh: c.mesh, weights: c.w.weights }));
  for (const b of bones) b.userData.rest = { pos: b.position.clone(), quat: b.quaternion.clone() };
  const ms = Math.round(performance.now() - t0);
  return { bones: S.rig.jointCount, verts: totalVerts, unweighted: totalUnweighted, maxDev, ms, source: source || 'bone-heat' };
}
function measureTestRigRaw() {
  const mesh = largestMesh();
  if (!mesh?.isSkinnedMesh) return null;
  if (!S.worldJoints || !Object.keys(S.worldJoints).length) return null;
  const pos = mesh.geometry.attributes.position;
  const n = pos.count;
  const flat = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) { flat[i * 3] = pos.getX(i); flat[i * 3 + 1] = pos.getY(i); flat[i * 3 + 2] = pos.getZ(i); }
  const si = mesh.geometry.attributes.skinIndex?.array;
  const sw = mesh.geometry.attributes.skinWeight?.array;
  if (!si || !sw) return null;
  // File đã rig sẵn chưa chạy Auto-Rig: S.mapping còn null — map tạm bằng
  // autoMap để Test Rig đo được thật (không bịa mapping).
  const mapping = S.mapping || (S.boneOrder.length ? autoMap(S.boneOrder).map : null);
  return measureTestRig({
    positions: Array.from(flat),
    indices: mesh.geometry.index ? Array.from(mesh.geometry.index.array) : null,
    jointPositions: S.worldJoints, jointNames: S.boneOrder,
    height: S.height, feetMinY: S.feetY,
    skinJoints: si, skinWeights: sw, mapping,
  });
}
function runTestRigOnBound() {
  const m = measureTestRigRaw();
  if (!m) return null;
  const s = scoreTestRig(m);
  const poses = m.poseChecks && typeof m.poseChecks.passed === 'number' ? m.poseChecks.passed : null;
  return { score: s.score, passed: s.passed, poses, issues: s.issueCount };
}
// Đánh giá topology bàn tay từ khớp tay + cổ tay trong rig hiện tại.
function assessHandTopologyForRig() {
  if (!S.rig || !S.sampled?.length) return null;
  const W = S.worldJoints || {};
  const pairs = [
    ['Hand_L', 'ForeArm_L'], ['LeftHand', 'LeftForeArm'], ['Palm_L', 'Wrist_L'],
    ['Hand_R', 'ForeArm_R'], ['RightHand', 'RightForeArm'], ['Palm_R', 'Wrist_R'],
  ];
  for (const [h, w] of pairs) {
    if (W[h] && W[w]) return assessHandTopology(S.sampled, W[h], W[w]);
  }
  return null;
}
function measureRedZone() {
  // Hand verts: sampled verts near a hand joint (< 0.06 m).
  const handPos = [S.worldJoints.Hand_L, S.worldJoints.Hand_R, S.worldJoints.LeftHand, S.worldJoints.RightHand].filter(Boolean);
  let handVerts = 0;
  for (const p of S.sampled) {
    for (const h of handPos) {
      const d = Math.hypot(p[0] - h[0], p[1] - h[1], p[2] - h[2]);
      if (d < 0.06) { handVerts++; break; }
    }
  }
  // Flare: hem width (y < 0.2H) vs waist width (y 0.45–0.55H).
  const widthAt = (lo, hi) => {
    const pts = S.sampled.filter((p) => p[1] >= lo * S.height && p[1] <= hi * S.height);
    if (!pts.length) return 0;
    let x0 = Infinity, x1 = -Infinity;
    for (const p of pts) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; }
    return x1 - x0;
  };
  const hem = widthAt(0, 0.2), waist = widthAt(0.45, 0.55) || 1e-6;
  let morphCount = 0;
  for (const m of meshList()) morphCount += Object.keys(m.geometry.morphAttributes || {}).length;
  return redZoneReport({
    handVerts, flareRatio: hem / waist,
    extraMeshes: Math.max(0, meshList().length - 1),
    morphCount, testRigPoses: S.testRig?.poses ?? 0,
  });
}
function updateOverlay() {
  while (markerGroup.children.length) markerGroup.remove(markerGroup.children[0]);
  if (!S.rig) return;
  const joints = S.rig.joints.map((j) => ({ ...j, position: toWorld(j.position) }));
  const dotGeo = new THREE.BufferGeometry();
  const dotPos = new Float32Array(joints.length * 3);
  const dotCol = new Float32Array(joints.length * 3);
  const cJoint = new THREE.Color(0xffa500);
  joints.forEach((j, i) => {
    dotPos[i * 3] = j.position[0]; dotPos[i * 3 + 1] = j.position[1]; dotPos[i * 3 + 2] = j.position[2];
    dotCol[i * 3] = cJoint.r; dotCol[i * 3 + 1] = cJoint.g; dotCol[i * 3 + 2] = cJoint.b;
  });
  dotGeo.setAttribute('position', new THREE.BufferAttribute(dotPos, 3));
  dotGeo.setAttribute('color', new THREE.BufferAttribute(dotCol, 3));
  const dots = new THREE.Points(dotGeo, new THREE.PointsMaterial({ size: 0.02, vertexColors: true, depthTest: false, transparent: true }));
  dots.renderOrder = 999;
  markerGroup.add(dots);
  const segPos = [];
  for (const j of joints) {
    if (!j.parent) continue;
    const p = joints.find((x) => x.name === j.parent);
    if (!p) continue;
    segPos.push(p.position[0], p.position[1], p.position[2], j.position[0], j.position[1], j.position[2]);
  }
  if (segPos.length) {
    const segGeo = new THREE.BufferGeometry();
    segGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(segPos), 3));
    const lines = new THREE.LineSegments(segGeo, new THREE.LineBasicMaterial({ color: 0x00e5ff, depthTest: false, transparent: true }));
    lines.renderOrder = 999;
    markerGroup.add(lines);
  }
}

async function runAutoRig({ silent = false } = {}) {
  if (!meshList().length) { if (!silent) setResult('mp-step3-result', 'Chưa có model — nhập ở Bước 1 trước.'); return { ok: false, reason: 'no_model' }; }
  const t0 = performance.now();
  if (!silent) Prog.start('Auto-Rig kiểu Meshy', 8);
  const step = (i, label, frac = 0) => { if (!silent) Prog.setStep(i, label, frac); };
  // 0. Chuẩn hoá: mặt +Z, căn giữa, chân Y=0, scale về height_meters.
  step(0, 'Chuẩn hoá hướng mặt + vị trí + chiều cao', 0);
  const heightMeters = parseFloat($('mp-height').value) || RIG_REQUEST_DEFAULTS.heightMetersBiped;
  const norm = normalizeCharacter(heightMeters);
  await sleep(0);
  if (Prog.isCancelled() && !silent) { Prog.stop(); return { ok: false, reason: 'cancelled' }; }
  // 1. Validate Bảng Rig (400/403/422) theo chính sách PIPELINE LOCAL
  // (splitLocalRigErrors): 422 + untextured (403) là cảnh báo — API thật
  // từ chối nhưng bản local vẫn rig được (best-effort); 400 (trừ
  // invalid_file_format — file FBX đã nhập xong thì local xử lý được)
  // và 403 bas-relief / multi-character thì dừng.
  step(1, 'Validate tham số Bảng Rig (400/403/422)', 0);
  const bbox = sampledBBox();
  const cls = classifyCreature(S.sampled, bbox, S.height);
  const limbs = checkLimbsSeparated(S.sampled, bbox, S.height, cls.type, { joints: rigSpaceJoints() });
  const flatness = Math.min(...bbox.size) / (Math.max(...bbox.size) || 1);
  const fileName = S.file?.name || '';
  const rigReq = validateRigRequest({
    animationType: $('mp-rig-type').value === 'quadruped' ? 'quadruped' : 'biped',
    skeletonTemplate: $('mp-template').value,
    includeFingers: $('mp-fingers').checked,
    handType: $('mp-handtype').value,
    heightMeters,
    tris: S.stats?.tris || 0,
    fileFormat: /\.glb$/i.test(fileName) ? 'glb' : /\.fbx$/i.test(fileName) ? 'fbx' : undefined,
    fileSizeBytes: S.file?.size > 0 ? S.file.size : undefined,
    faces: S.stats?.tris || 0,
    hasDraco: false,
    hasTexture: S.hasTexture,
    assetType: flatness < 0.05 ? 'bas-relief' : !limbs.separated ? 'unclear-limbs' : 'normal',
    characterCount: 1,
    facing: detectFacing(S.sampled, bbox).axis,
  });
  const { blocking, advisory } = splitLocalRigErrors(rigReq.errors);
  if (blocking.length) {
    if (!silent) {
      Prog.stop();
      setResult('mp-step3-result', `<b class="mp-bad">Rig bị chặn — lỗi validate Bảng Rig:</b><br>` +
        blocking.map((e) => `✗ [${e.status}] ${e.code}: ${e.message}`).join('<br>'));
    }
    return { ok: false, reason: 'validation', errors: blocking };
  }
  await sleep(0);
  // 2. Neck fix nếu cần.
  step(2, 'Kiểm tra + sửa cổ (nếu thiếu)', 0);
  const neckRes = ensureNeck();
  await sleep(0);
  // 3. Chọn loại skeleton + sinh rig.
  step(3, 'Sinh skeleton', 0);
  const rigTypeSel = $('mp-rig-type').value;
  let rigType = rigTypeSel;
  if (rigTypeSel === 'auto') rigType = cls.type === 'quadruped' ? 'quadruped' : cls.type === 'multi-limb' ? 'smartrig' : 'humanoid';
  let rig = null, rigNote = '';
  if (rigType === 'quadruped') {
    const dq = detectQuadruped(bbox, S.sampled);
    // Preset loài: tỉ lệ thân của loài được scale theo chiều cao thật của model.
    const spId = $('mp-quad-species')?.value || S.quadSpecies || 'wolf';
    const sp = QUADRUPED_SPECIES[spId] || QUADRUPED_SPECIES.wolf;
    S.quadSpecies = spId;
    const scale = S.height / sp.height;
    const length = sp.bodyLength * scale;
    const width = S.height * 0.35;
    rig = generateQuadrupedRig(S.height, length, width);
    rigNote = `Quadruped 26 xương (${dq.reason}) — loài ${sp.label} (dài ${length.toFixed(2)} m theo tỉ lệ loài). Meshy thật chỉ có Walking cho quadruped; trot/gallop/idle/sit là extra của clone.`;
    S.species = 'quadruped';
  } else if (rigType === 'smartrig') {
    const sr = generateSmartRig(S.sampled, bbox, S.height);
    rig = { profile: 'smartrig', label: 'Smart Rig (Beta)', jointCount: sr.jointCount, height: S.height, joints: sr.joints };
    rigNote = `Smart Rig (Beta): ${sr.jointCount} xương, độ ổn định ${sr.stability}. ${sr.warnings.join(' ')}`;
    S.species = cls.type;
  } else {
    rig = generateRig('standard64', S.height);
    rigNote = `Humanoid Standard 64 — rig ~${Math.round(performance.now() - t0)}ms tính đến lúc sinh skeleton.`;
    S.species = 'humanoid';
  }
  S.rig = rig;
  S.rigType = rigType;
  await sleep(0);
  // 4. Template + fingers.
  step(4, 'Áp Skeleton Template + Include Fingers', 0);
  const templateId = $('mp-template').value;
  S.templateId = templateId;
  const tpl = applySkeletonTemplate(rig.joints, templateId);
  rig.joints = tpl.joints;
  let fingerNote = '';
  if ($('mp-fingers').checked) {
    const fing = includeFingers(rig.joints, rigType === 'humanoid' ? 'biped' : rigType, $('mp-handtype').value);
    if (fing.ok) { rig.joints = fing.joints; rig.jointCount = rig.joints.length; fingerNote = fing.note || `Đã thêm ${fing.added} xương ngón tay.`; }
    else fingerNote = `Include Fingers: ${fing.reason || fing.code} — rig không có finger bone.`;
  }
  S.worldJoints = {};
  // Áp marker (Bước 2B) vào khớp rig nếu người dùng đã đặt.
  let markerAdjusted = 0;
  if (S.markerAdjustments) markerAdjusted = applyMarkerAdjustments(rig.joints);
  for (const j of rig.joints) S.worldJoints[j.name] = j.position;
  await sleep(0);
  // 5. Bind (Bone Heat).
  step(5, 'Bind — Bone Heat (da thật theo xương)', 0);
  const bind = await bindRig();
  if (!bind || bind.cancelled) { if (!silent) { Prog.stop(); setResult('mp-step3-result', 'Đã hủy ở bước Bind.'); } return { ok: false, reason: 'cancelled' }; }
  S.bindReport = bind;
  await sleep(0);
  // 6. Mapping.
  step(6, 'Auto-mapping 23 vai trò', 0);
  let mapReport;
  if (rigType === 'quadruped') {
    const qm = quadrupedRoleMap();
    const mapped = Object.values(qm).filter(Boolean).length;
    S.mapping = qm;
    mapReport = { mapped, total: 23, coverage: mapped / 23, summary: `${mapped}/23 vai trò (quadruped role map)` };
  } else {
    mapReport = autoMap(S.boneOrder);
    S.mapping = mapReport.map;
  }
  S.mapReport = mapReport;
  await sleep(0);
  // 7. Test Rig + red zone.
  step(7, 'Test Rig + vùng đỏ', 0);
  S.testRig = runTestRigOnBound();
  const red = measureRedZone();
  // 7b. Đánh giá topology bàn tay (finger bones sâu).
  const fingerAssess = assessHandTopologyForRig();
  updateOverlay();
  frameCamera();
  const ms = Math.round(performance.now() - t0);
  S.rigTaskId = 'task_rig_001';
  S.rigTaskState = 'succeeded';
  const unit = convertHeightMeters(heightMeters, templateId);
  const isFbx = /\.fbx$/i.test(fileName);
  const html =
    `<b class="mp-ok">Auto-Rig xong trong ${(ms / 1000).toFixed(1)}s</b> (rig_task_id: task_rig_001, SUCCEEDED)<br>` +
    (isFbx ? `File gốc FBX — API Meshy thật chỉ nhận GLB; pipeline local đã xử lý file FBX đã nhập và sẽ xuất GLB ở Bước 5.<br>` : '') +
    `Loại: ${rigType} · ${rigNote}<br>` +
    `Chuẩn hoá: mặt ${norm.facing.axis} (xoay ${norm.facing.rotateYDeg || 0}°) · scale ×${norm.scale.toFixed(2)} → cao ${S.height.toFixed(2)} m · chiều cao file theo template: ${unit.value} ${unit.unit}<br>` +
    `Cổ: ${neckRes.needed ? (neckRes.fixed ? `đã tự sửa (+${neckRes.fix.addedVerts} đỉnh)` : `cần sửa nhưng thất bại: ${neckRes.reason}`) : 'đủ hình học, không cần sửa'}<br>` +
    `Template: ${tpl.template.label} — map ${tpl.mappedCount} xương, ${tpl.unmapped.length} xương giữ tên gốc. ${tpl.inherited.note}<br>` +
    (fingerNote ? `Fingers: ${fingerNote}<br>` : '') +
    `Bind: ${bind.bones} xương · ${bind.verts.toLocaleString()} đỉnh · ${bind.unweighted} đỉnh chưa gán · nguồn ${bind.source} · ${bind.ms}ms<br>` +
    `Mapping: ${mapReport.summary || `${mapReport.mapped}/23`}<br>` +
    `Test Rig: ${S.testRig ? `${S.testRig.score}/100 ${S.testRig.passed ? 'PASS ✓' : 'FAIL ✗'} · ${S.testRig.poses ?? '?'} / 14 pose` : 'không đo được'}<br>` +
    (advisory.length ? `<span class="mp-warn">Cảnh báo (API thật sẽ từ chối nhưng bản local vẫn rig):</span><br>` + advisory.map((e) => `⚠ [${e.status}] ${e.code}: ${e.message}${e.localNote ? ` — ${e.localNote}` : ''}`).join('<br>') + '<br>' : '') +
    `<span class="mp-muted">Rigged GLB tặng kèm walk + run khi xuất (như Meshy API thật).</span>`;
  if (!silent) {
    Prog.finish(`Auto-Rig xong trong ${(ms / 1000).toFixed(1)}s`);
    setResult('mp-step3-result', html);
    setResult('mp-redzone-result', `<b>Vùng đỏ:</b><br>` + (red.length ? red.map((r) => `${r.level === 'red' ? '🔴' : '🟡'} <b>${r.label}</b> — ${r.detail}`) : '<span class="mp-ok">Không phát hiện vùng đỏ.</span>').join('<br>'));
    setResult('mp-finger-result', fingerAssess ? `<b>Finger bones:</b> ${fingerAssess.note}<br><span class="mp-muted">${fingerAssess.animateNote} Skeleton có thể có thêm bone phụ cho tóc / quần áo.</span>` : 'Không đo được topology bàn tay (không tìm thấy khớp tay/cổ tay).');
    setStatus(`Đã rig: ${rig.jointCount} xương · Test Rig ${S.testRig?.score ?? '?'}/100`);
  }
  log(`Bước 3: Auto-Rig ${rigType} ${rig.jointCount} xương trong ${(ms / 1000).toFixed(1)}s, Test Rig ${S.testRig?.score ?? '?'}/100, mapping ${mapReport.mapped}/23.`);
  S.history.add({ taskId: `mp_rig_${Date.now()}`, kind: 'rig', state: 'succeeded', credits: CREDIT_PRICES.riggingApi, detail: `${rigType} ${rig.jointCount} xương, Test Rig ${S.testRig?.score ?? '?'}/100` });
  renderTaskHistory();
  renderClipLibrary();
  refreshRigbiendangSlot(); // đã có rig -> slot Rigbiendang mount thật
  return { ok: true, ms, rigType, jointCount: rig.jointCount, testRig: S.testRig, markerAdjusted, html };
}
$('mp-rig-btn')?.addEventListener('click', () => runAutoRig());
$('mp-template')?.addEventListener('change', (e) => {
  const t = SKELETON_TEMPLATES[e.target.value];
  if (t) $('mp-template-note').textContent = `${t.label} — ${t.boneCount} xương; ${t.note} Animation sau đó kế thừa skeleton đã chọn.`;
});

// ---------- So sánh 3 skeleton template trên cùng 1 model (pure) ----------
// Đo lại weight (Bone Heat) + Test Rig cho từng template trên cùng geometry,
// KHÔNG đụng scene (bind thật thay mesh nên không thể chạy 3 lần liên tiếp).
// Template chỉ đổi tên xương + đơn vị — vị trí khớp giữ nguyên nên Test Rig
// thường bằng nhau; bảng ghi rõ điều đó thay vì bịa số khác nhau.
function measureTemplate(templateId) {
  const mesh = largestMesh();
  if (!mesh || !S.rig) return null;
  const pos = mesh.geometry.attributes.position;
  const n = pos.count;
  const flat = new Float64Array(n * 3);
  const verts = [];
  for (let i = 0; i < n; i++) {
    flat[i * 3] = pos.getX(i); flat[i * 3 + 1] = pos.getY(i); flat[i * 3 + 2] = pos.getZ(i);
    verts.push([pos.getX(i), pos.getY(i), pos.getZ(i)]);
  }
  const indices = mesh.geometry.index ? Array.from(mesh.geometry.index.array) : null;
  const jointsCopy = S.rig.joints.map((j) => ({ ...j, position: [...j.position], parent: j.parent }));
  const tpl = applySkeletonTemplate(jointsCopy, templateId);
  const joints = tpl.joints;
  const worldPos = {};
  for (const j of joints) worldPos[j.name] = j.position;
  const segs = rigSegments(joints, worldPos);
  const w = computeAutoWeights(verts, indices, segs, { mode: 'bone-heat', height: S.height });
  const { skinIndex, skinWeight } = weightsToAttributes(w.weights, n);
  const boneNames = joints.map((j) => j.name);
  const mapping = autoMap(boneNames);
  const m = measureTestRig({
    positions: Array.from(flat), indices, jointPositions: worldPos, jointNames: boneNames,
    height: S.height, feetMinY: S.feetY, skinJoints: skinIndex, skinWeights: skinWeight,
    mapping: mapping.map,
  });
  const s = scoreTestRig(m);
  const unit = convertHeightMeters(S.height, templateId);
  return {
    templateId, label: tpl.template.label, bones: joints.length,
    mapped: mapping.mapped, total: mapping.total || 23,
    score: s.score, passed: s.passed, poses: m.poseChecks?.passed ?? null,
    unit: unit.unit, unitValue: unit.value, source: w.source, unweighted: w.unweighted,
  };
}
async function compareTemplates() {
  if (!S.rig) { setResult('mp-template-compare-result', 'Chưa có rig — chạy Auto-Rig ở Bước 3 trước.'); return null; }
  Prog.start('So sánh 3 template', 3, { cancellable: false });
  const rows = [];
  const ids = ['meshyrig', 'mixamo', 'ue5_mannequin'];
  for (let i = 0; i < ids.length; i++) {
    Prog.setStep(i, `Đo template ${ids[i]}`, i / ids.length);
    await sleep(0);
    const r = measureTemplate(ids[i]);
    if (r) rows.push(r);
  }
  Prog.finish('So sánh 3 template xong');
  const best = rows.reduce((b, r) => (r.score > (b?.score ?? -1) ? r : b), null);
  setResult('mp-template-compare-result',
    `<b>So sánh 3 template trên cùng 1 model</b> (đo lại Bone Heat + Test Rig cho từng template, không đụng rig hiện tại):<br>` +
    `<table class="mp-table"><thead><tr><th>Template</th><th>Số xương</th><th>Test Rig</th><th>Mapping</th><th>Chiều cao file</th><th>Skin</th></tr></thead><tbody>` +
    rows.map((r) => `<tr><td><b>${r.label}</b>${best === r ? ' 🏆' : ''}</td><td>${r.bones}</td><td>${r.score}/100 ${r.passed ? 'PASS ✓' : 'FAIL ✗'} (${r.poses ?? '?'} / 14 pose)</td><td>${r.mapped}/${r.total}</td><td>${r.unitValue.toFixed(1)} ${r.unit}</td><td>${r.source}${r.unweighted ? ` · ${r.unweighted} đỉnh chưa gán` : ''}</td></tr>`).join('') +
    `</tbody></table>` +
    `<span class="mp-muted">Ghi chú trung thực: template chỉ đổi tên xương + đơn vị (cm/m), không đổi vị trí khớp — nên Test Rig thường bằng nhau giữa 3 template; khác biệt nằm ở số xương, mapping và đơn vị file. Template tốt nhất ở đây: <b>${best?.label || '—'}</b> (Test Rig ${best?.score ?? '?'}/100).</span>`);
  log(`So sánh 3 template: ${rows.map((r) => `${r.templateId}=${r.score}`).join(', ')}.`);
  return rows;
}
$('mp-compare-templates-btn')?.addEventListener('click', () => compareTemplates());

// ---------- STEP 4: clip library (5 categories) + merge list ----------
// Extra quadruped clips (clone): trot/gallop/idle/sit + run. Meshy thật chỉ
// có walking cho quadruped — các clip này được ghi rõ "CLONE extra".
const QUAD_EXTRA_PRESETS = QUAD_CLIPS.filter((c) => c.kind !== 'quad_walk').map((c) => ({
  id: `quadruped:${c.id}`, name: c.name, category: 'Walk & Run',
  subCategory: c.meshyReal ? 'Quadruped (Meshy)' : 'Quadruped (clone extra)',
  rigType: 'quadruped', preview: `${c.kind} · ${c.duration.toFixed(1)}s${c.meshyReal ? '' : ' · CLONE extra'}`,
  kind: c.kind, duration: c.duration, packId: 'quadruped', clipId: c.id, meshyReal: c.meshyReal, note: c.note,
}));
function allPresets() {
  return [...buildPresetLibrary().presets, ...QUAD_EXTRA_PRESETS];
}
function quadPresetByKind(kind) {
  return allPresets().find((p) => p.packId === 'quadruped' && p.kind === kind) || null;
}
function presetForKind(kind) {
  for (const pack of PACKS) {
    const c = pack.clips.find((x) => x.kind === kind);
    if (c) return buildPresetLibrary().presets.find((p) => p.packId === pack.id && p.clipId === c.id) || null;
  }
  return null;
}
// Quadruped: Meshy thật chỉ cho walking; các clip quad_* của clone được phép
// kèm ghi chú "clone extra". Preset biped trên rig quadruped vẫn bị từ chối.
function quadPresetAllowed(preset) {
  if (S.rigType !== 'quadruped') return { ok: true };
  if (preset.packId === 'quadruped' && QUAD_CLIPS.some((c) => c.kind === preset.kind)) {
    const q = QUAD_CLIPS.find((c) => c.kind === preset.kind);
    return { ok: true, cloneExtra: !q.meshyReal, note: q.note };
  }
  return validateQuadrupedPreset({ rigType: 'quadruped', clipKind: preset.kind });
}
function findClipByKind(kind) {
  for (const p of PACKS) {
    const c = p.clips.find((x) => x.kind === kind);
    if (c) return c;
  }
  return null;
}
function renderClipLibrary() {
  const el = $('mp-clip-list');
  if (!el) return;
  const warn = $('mp-smartrig-warn');
  if (warn) warn.classList.toggle('mp-hidden', S.rigType !== 'smartrig');
  const lib = buildPresetLibrary();
  const rigged = !!S.rig;
  const f = S.libFilter;
  const filtered = filterPresets(allPresets(), { query: f.query, category: f.category, rigType: f.rigType, maxDuration: f.maxDuration, favorites: f.favOnly ? [...S.favorites] : null });
  let html = `<div class="mp-muted">Thư viện: ${lib.bipedCount} clip biped procedural + ${QUAD_CLIPS.length} clip quadruped · Meshy thật có ${lib.meshyRealCount} preset. ${rigged ? '' : 'Chạy Auto-Rig ở Bước 3 để phát / thêm clip.'}</div>`;
  html += `<div class="mp-filter-row">
    <input type="search" id="mp-clip-search" placeholder="Tìm theo tên / ID…" value="${f.query.replace(/"/g, '&quot;')}">
    <select id="mp-clip-category"><option value="">Tất cả category</option>${PRESET_CATEGORIES.map((c) => `<option ${f.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select>
    <select id="mp-clip-rigtype"><option value="">Mọi rig_type</option><option value="biped" ${f.rigType === 'biped' ? 'selected' : ''}>biped</option><option value="quadruped" ${f.rigType === 'quadruped' ? 'selected' : ''}>quadruped</option></select>
    <select id="mp-clip-maxdur"><option value="">Mọi thời lượng</option><option value="2" ${f.maxDuration === 2 ? 'selected' : ''}>≤ 2s</option><option value="4" ${f.maxDuration === 4 ? 'selected' : ''}>≤ 4s</option><option value="8" ${f.maxDuration === 8 ? 'selected' : ''}>≤ 8s</option></select>
    <label class="mp-check"><input type="checkbox" id="mp-clip-favonly" ${f.favOnly ? 'checked' : ''}> ★ Chỉ yêu thích (${S.favorites.size})</label>
  </div>
  <div class="mp-muted">Đang hiển thị ${filtered.length} / ${allPresets().length} preset.</div>`;
  for (const cat of PRESET_CATEGORIES) {
    const items = filtered.filter((p) => p.category === cat);
    if (!items.length) continue;
    html += `<div class="mp-pack-head">${cat} (${items.length})</div>`;
    for (const p of items) {
      const quadBlock = quadPresetAllowed(p);
      const disabled = !rigged || !quadBlock.ok;
      const why = !rigged ? 'cần rig trước' : !quadBlock.ok ? 'quadruped chỉ có Walking' : '';
      const fav = S.favorites.has(p.id);
      html += `<div class="mp-clip-row">
        <button type="button" class="mp-btn mp-btn-small" data-play="${p.id}" ${disabled ? 'disabled title="' + why + '"' : ''}>▶</button>
        <button type="button" class="mp-btn mp-btn-small" data-add="${p.id}" ${disabled ? 'disabled title="' + why + '"' : ''}>+ Thêm</button>
        <button type="button" class="mp-btn mp-btn-small mp-fav" data-fav="${p.id}" title="Yêu thích">${fav ? '★' : '☆'}</button>
        <span class="mp-clip-name"><b>${p.name}</b> <span class="mp-clip-meta">${p.id}</span></span>
        <span class="mp-clip-meta">${p.subCategory} · ${p.rigType} · ${p.preview}${quadBlock.cloneExtra ? ' · <span class="mp-warn">CLONE extra</span>' : ''}</span>
      </div>`;
    }
  }
  el.innerHTML = html;
  el.querySelectorAll('[data-play]').forEach((b) => b.addEventListener('click', () => playPreset(b.dataset.play)));
  el.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', () => addPresetToMerge(b.dataset.add)));
  el.querySelectorAll('[data-fav]').forEach((b) => b.addEventListener('click', () => {
    if (S.favorites.has(b.dataset.fav)) S.favorites.delete(b.dataset.fav);
    else S.favorites.add(b.dataset.fav);
    renderClipLibrary();
  }));
  $('mp-clip-search')?.addEventListener('input', (e) => { S.libFilter.query = e.target.value; renderClipLibrary(); const s = $('mp-clip-search'); if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); } });
  $('mp-clip-category')?.addEventListener('change', (e) => { S.libFilter.category = e.target.value; renderClipLibrary(); });
  $('mp-clip-rigtype')?.addEventListener('change', (e) => { S.libFilter.rigType = e.target.value; renderClipLibrary(); });
  $('mp-clip-maxdur')?.addEventListener('change', (e) => { S.libFilter.maxDuration = e.target.value ? parseFloat(e.target.value) : null; renderClipLibrary(); });
  $('mp-clip-favonly')?.addEventListener('change', (e) => { S.libFilter.favOnly = e.target.checked; renderClipLibrary(); });
}
function presetById(id) {
  return allPresets().find((p) => p.id === id) || null;
}
function procForPreset(preset) {
  if (preset.packId === 'quadruped') {
    if (QUAD_CLIP_KINDS[preset.kind]) return generateQuadrupedClip(preset.kind, preset.duration);
    return generateProceduralClip({ id: 'quad_walk', name: 'Quadruped Walk', duration: preset.duration, kind: 'walk' });
  }
  const clip = getClip(preset.packId, preset.clipId);
  return clip ? generateProceduralClip(clip) : null;
}
function mergeActions() {
  return S.mergeClips.map((m) => ({ id: m.preset.id, name: m.preset.name, rigType: m.preset.rigType, species: S.species }));
}
function addPresetToMerge(presetId) {
  const preset = presetById(presetId);
  if (!preset) return;
  if (!S.rig) { setResult('mp-step4-result', 'Chưa có rig — chạy Auto-Rig ở Bước 3 trước.'); return; }
  const sr = validateSmartRigAnimation({ rigType: S.rigType, actionType: 'preset' });
  if (!sr.ok) { setResult('mp-step4-result', `<span class="mp-bad">[${sr.status}] ${sr.code}: ${sr.message}</span>`); return; }
  const quad = quadPresetAllowed(preset);
  if (!quad.ok) { setResult('mp-step4-result', `<span class="mp-bad">[400] ${quad.code}: ${quad.message}</span>`); return; }
  const actions = [...mergeActions(), { id: preset.id, name: preset.name, rigType: preset.rigType }];
  const v = validateAnimationApi({ actions, rigType: S.rigType, rigSpecies: S.species });
  if (!v.ok) {
    setResult('mp-step4-result', `<span class="mp-bad">Không thêm được "${preset.name}":</span><br>` + v.errors.map((e) => `[${e.status}] ${e.code}: ${e.message}`).join('<br>'));
    return;
  }
  const proc = procForPreset(preset);
  if (!proc) { setResult('mp-step4-result', `Không sinh được clip "${preset.name}".`); return; }
  const scaled = scaleClipToHeight(proc, S.height, 1.0);
  S.mergeClips.push({ preset, proc: scaled });
  $('mp-scale-info').textContent = `Scale factor ${scaled.scaleFactor.toFixed(2)}× (model cao ${S.height.toFixed(2)} m / clip gốc 1.0 m) · FPS xuất ${$('mp-fps').value}.`;
  renderMergeList();
  log(`Bước 4: thêm "${preset.name}" vào danh sách ghép (${S.mergeClips.length}/10).`);
}
function renderMergeList() {
  const el = $('mp-merge-list');
  if (!el) return;
  if (!S.mergeClips.length) { el.innerHTML = 'Chưa chọn clip nào.'; return; }
  el.innerHTML = S.mergeClips.map((m, i) =>
    `<div class="mp-clip-row"><span class="mp-clip-name">${i + 1}. <b>${m.preset.name}</b> <span class="mp-clip-meta">${m.preset.id} · ${m.preset.category} · ${m.preset.rigType}</span></span>
    <span class="mp-clip-meta">${m.proc.duration.toFixed(1)}s · ${m.proc.fps}fps</span>
    <button type="button" class="mp-btn mp-btn-small" data-remove="${i}">✕ Bỏ</button></div>`).join('') +
    `<div class="mp-muted">Tổng ${S.mergeClips.length}/10 preset · ${S.mergeClips.reduce((s, m) => s + m.proc.duration, 0).toFixed(1)}s · credit Animation API: ${S.mergeClips.length} × ${CREDIT_PRICES.animationPerAction} = ${S.mergeClips.length * CREDIT_PRICES.animationPerAction} credit (giá/action giả định).</div>`;
  el.querySelectorAll('[data-remove]').forEach((b) => b.addEventListener('click', () => {
    S.mergeClips.splice(parseInt(b.dataset.remove, 10), 1);
    renderMergeList();
  }));
}
function procClipToThreeClip(clip) {
  const named = [];
  for (const tr of clip.tracks) {
    const role = CLIP_KEY_TO_ROLE[tr.bone] || (S.rigType === 'quadruped' ? QUAD_CLIP_KEY_TO_ROLE[tr.bone] : undefined);
    const boneName = role ? S.mapping?.[role] : null;
    if (!boneName || tr.unit === 'm') continue;
    named.push({ bone: boneName, axis: tr.axis, unit: tr.unit, times: tr.times, values: tr.values });
  }
  const tracks = [];
  for (const c of combineAxisTracksToQuats(named)) {
    tracks.push(new THREE.QuaternionKeyframeTrack(`${c.bone}.quaternion`, c.times, c.quats));
  }
  return tracks.length ? new THREE.AnimationClip(clip.name, clip.duration, tracks) : null;
}
function playClip(proc) {
  if (!S.rig) { setResult('mp-step4-result', 'Chưa có rig — chạy Auto-Rig ở Bước 3 trước rồi mới phát clip.'); return false; }
  if (!S.mixer) S.mixer = new THREE.AnimationMixer(charGroup);
  const threeClip = procClipToThreeClip(proc);
  if (!threeClip) { setResult('mp-step4-result', `Clip "${proc.name}" không có track nào map được lên xương hiện tại.`); return false; }
  S.mixer.stopAllAction();
  S.currentAction = S.mixer.clipAction(threeClip);
  S.currentAction.setLoop(THREE.LoopRepeat);
  S.currentAction.play();
  S.playing = true;
  S.currentClip = proc;
  $('mp-play-btn').textContent = '⏸ Dừng';
  setResult('mp-step4-result', `Đang phát "${proc.name}" (${proc.duration.toFixed(2)}s · procedural).`);
  return true;
}
function playPreset(presetId) {
  const preset = presetById(presetId);
  if (!preset) return;
  const sr = validateSmartRigAnimation({ rigType: S.rigType, actionType: 'preset' });
  if (!sr.ok) { setResult('mp-step4-result', `<span class="mp-bad">[${sr.status}] ${sr.code}: ${sr.message}</span>`); return; }
  const proc = procForPreset(preset);
  if (!proc) return;
  playClip(scaleClipToHeight(proc, S.height, 1.0));
}
$('mp-play-btn')?.addEventListener('click', () => {
  if (S.playing) {
    S.mixer?.stopAllAction();
    S.playing = false;
    $('mp-play-btn').textContent = '▶ Phát';
    return;
  }
  if (S.currentClip) playClip(S.currentClip);
  else setResult('mp-step4-result', 'Chọn 1 clip trong thư viện rồi bấm Phát.');
});
$('mp-stop-btn')?.addEventListener('click', () => {
  S.mixer?.stopAllAction();
  S.playing = false;
  $('mp-play-btn').textContent = '▶ Phát';
});

// ---------- Text-to-Motion ----------
function updateT2MChars() {
  const el = $('mp-t2m-prompt');
  $('mp-t2m-chars').textContent = `${el.value.length} / ${T2M_LIMITS.maxPromptChars} ký tự`;
}
$('mp-t2m-prompt')?.addEventListener('input', updateT2MChars);
async function doTextToMotion() {
  const prompt = $('mp-t2m-prompt').value;
  const mode = $('mp-t2m-mode').value;
  const durationSec = parseFloat($('mp-t2m-duration').value);
  const sr = validateSmartRigAnimation({ rigType: S.rigType, actionType: 'text2motion' });
  if (!sr.ok) {
    setResult('mp-t2m-result', `<span class="mp-bad">[${sr.status}] ${sr.code}: ${sr.message}</span>`);
    return { ok: false, errors: [{ code: sr.code, status: sr.status, message: sr.message }] };
  }
  const rigType = S.rigType === 'quadruped' ? 'quadruped' : S.rigType === 'smartrig' ? 'smartrig' : 'biped';
  const v = validateTextToMotion({ prompt, durationSec, mode, rigType: S.rig ? rigType : undefined });
  if (!v.ok) {
    setResult('mp-t2m-result', `<span class="mp-bad">Text-to-Motion bị từ chối:</span><br>` + v.errors.map((e) => `[${e.status}] ${e.code}: ${e.message}`).join('<br>'));
    return { ok: false, errors: v.errors };
  }
  const parsed = parseMotionText(prompt);
  if (!parsed.ok) {
    setResult('mp-t2m-result', `Không nhận ra động tác nào — ${parsed.reason}`);
    return { ok: false, reason: parsed.reason };
  }
  // M3: fit the plan to the requested duration — the created clips must
  // total durationSec, and the result states raw total vs fitted total.
  const plan = synthesizeMotionPlan(parsed, findClipByKind, durationSec);
  if (!plan.ok) {
    setResult('mp-t2m-result', `Không tổng hợp được clip — ${plan.reason || 'không tìm thấy clip khớp.'}`);
    return { ok: false, reason: plan.reason };
  }
  let added = 0;
  const addedNames = [];
  let actualSec = 0; // total duration of the clips actually created
  let dupSkipped = 0;
  for (const a of plan.actions) {
    if (!a.clip) continue;
    const dur = a.fittedDuration ?? a.duration / a.speed;
    const preset = { id: `t2m:${a.clip.id}`, name: `${a.label} (T2M ${mode})`, category: classifyPresetCategory(a.kind), subCategory: 'Text-to-Motion', rigType: 'biped', preview: `${a.kind} · ${dur.toFixed(1)}s`, kind: a.kind, duration: dur, packId: a.clip.packId || '', clipId: a.clip.id };
    // Avoid duplicates in the merge list (Animation API refuses them).
    if (S.mergeClips.some((m) => m.preset.id === preset.id)) { dupSkipped++; continue; }
    const proc = generateProceduralClip(a.clip);
    proc.name = preset.name;
    proc.duration = dur;
    S.mergeClips.push({ preset, proc: scaleClipToHeight(proc, S.height, 1.0) });
    added++;
    actualSec += dur;
    addedNames.push(preset.name);
  }
  renderMergeList();
  const fitNote = plan.trimmed
    ? `<br>⚠ Kế hoạch gốc ${plan.originalTotalDuration.toFixed(1)}s dài hơn yêu cầu ${durationSec}s — <b>đã cắt còn ${plan.totalDuration.toFixed(1)}s</b>${plan.dropped.length ? ` (bỏ: ${plan.dropped.join(', ')})` : ''}.`
    : plan.originalTotalDuration < durationSec - 1e-9
      ? `<br>Kế hoạch gốc ${plan.originalTotalDuration.toFixed(1)}s ngắn hơn yêu cầu ${durationSec}s — giữ nguyên, không kéo dài giả.`
      : '';
  const actualNote = added === plan.actions.length
    ? `Clip thực tế đã tạo: tổng <b>${actualSec.toFixed(1)}s</b> — ${Math.abs(actualSec - durationSec) < 0.01 ? 'khớp yêu cầu ✓' : `lệch yêu cầu ${durationSec}s (kế hoạch ngắn hơn — giữ nguyên)`}.`
    : `Clip thực tế đã tạo: tổng <b>${actualSec.toFixed(1)}s</b>${dupSkipped ? ` (${dupSkipped} clip trùng đã có — bỏ qua)` : ' (không thêm được clip nào — xem log)'}.`;
  const html =
    `<b class="mp-ok">Text-to-Motion ${mode === 'prime' ? 'Prime' : 'Swift'} xong</b> — ${v.credits} credit (mô phỏng), trả ${v.returns}, duration yêu cầu ${durationSec}s<br>` +
    `Kế hoạch: ${plan.actions.map((a) => `${a.label} (${(a.fittedDuration ?? a.duration / a.speed).toFixed(1)}s)`).join(' → ')} · tổng ${plan.totalDuration.toFixed(1)}s${fitNote}<br>` +
    `Đã thêm ${added} clip vào danh sách ghép: ${addedNames.join(', ') || (dupSkipped ? `(${dupSkipped} clip trùng đã có — bỏ qua)` : '(không thêm được clip nào)')}<br>` +
    `${actualNote}<br>` +
    `<span class="mp-warn">⚠ ${v.warning}</span>`;
  setResult('mp-t2m-result', html);
  log(`Bước 4: Text-to-Motion ${mode} — ${plan.actions.length} action, +${added} clip, ${v.credits} credit (mô phỏng).`);
  S.history.add({ taskId: `mp_t2m_${Date.now()}`, kind: 'text_to_motion', state: 'succeeded', credits: v.credits, detail: `${mode}, +${added} clip, ${plan.totalDuration.toFixed(1)}s` });
  renderTaskHistory();
  return { ok: true, plan, added, credits: v.credits, mode };
}
$('mp-t2m-btn')?.addEventListener('click', () => doTextToMotion());

// ---------- Blend 2 preset ----------
function renderBlendOptions() {
  const a = $('mp-blend-a'), b = $('mp-blend-b');
  if (!a || !b || a.options.length) return;
  const opts = allPresets().map((p) => `<option value="${p.id}">${p.name} (${p.rigType} · ${p.duration.toFixed(1)}s)</option>`).join('');
  a.innerHTML = opts; b.innerHTML = opts;
  const walk = allPresets().find((p) => p.kind === 'walk');
  const wave = allPresets().find((p) => p.kind === 'wave');
  if (walk) a.value = walk.id;
  if (wave) b.value = wave.id;
}
function doBlend() {
  const pa = presetById($('mp-blend-a').value), pb = presetById($('mp-blend-b').value);
  if (!pa || !pb) { setResult('mp-blend-result', 'Chọn đủ 2 preset để blend.'); return null; }
  const w = parseFloat($('mp-blend-w').value) || 0.5;
  const ca = procForPreset(pa), cb = procForPreset(pb);
  if (!ca || !cb) { setResult('mp-blend-result', 'Không sinh được 1 trong 2 clip.'); return null; }
  const blended = blendProceduralClips(ca, cb, w);
  const dev = measureBlendDeviation(blended, ca, cb);
  S.blend = { a: pa.id, b: pb.id, w, proc: blended, deviation: dev };
  setResult('mp-blend-result',
    `<b>Blend xong:</b> "${pa.name}" + "${pb.name}" @ ${Math.round(w * 100)}% — ${blended.tracks.length} track, ${blended.duration.toFixed(1)}s, seam 0 (vòng lặp kín).<br>` +
    `Độ lệch góc khớp: ${dev.summary} (vs "${pa.name}": ${dev.vsA.maxDeg.toFixed(1)}° · vs "${pb.name}": ${dev.vsB.maxDeg.toFixed(1)}°).<br>` +
    `<span class="mp-muted">Bấm "Phát blend" để xem trên nhân vật, hoặc "Thêm blend vào danh sách ghép".</span>`);
  log(`Blend: ${pa.name} + ${pb.name} @ ${Math.round(w * 100)}% — lệch tối đa ${dev.maxDeg.toFixed(1)}°.`);
  return S.blend;
}
$('mp-blend-btn')?.addEventListener('click', doBlend);
$('mp-blend-play-btn')?.addEventListener('click', () => {
  if (!S.blend.proc) { setResult('mp-blend-result', 'Chưa blend — chọn 2 preset rồi bấm "Blend 2 preset" trước.'); return; }
  playClip(scaleClipToHeight(S.blend.proc, S.height, 1.0));
});
$('mp-blend-add-btn')?.addEventListener('click', () => {
  if (!S.blend.proc) { setResult('mp-blend-result', 'Chưa blend — bấm "Blend 2 preset" trước.'); return; }
  if (S.mergeClips.length >= 10) { setResult('mp-blend-result', 'Danh sách ghép đã đủ 10 preset (giới hạn Animation API).'); return; }
  const preset = { id: `blend:${S.blend.a}+${S.blend.b}`, name: S.blend.proc.name, category: 'Body Movements', subCategory: 'Blend', rigType: S.rigType === 'quadruped' ? 'quadruped' : 'biped', preview: `blend · ${S.blend.proc.duration.toFixed(1)}s`, kind: 'blend', duration: S.blend.proc.duration, packId: 'blend', clipId: S.blend.proc.id };
  S.mergeClips.push({ preset, proc: scaleClipToHeight(S.blend.proc, S.height, 1.0) });
  renderMergeList();
  setResult('mp-blend-result', `Đã thêm clip blend vào danh sách ghép (${S.mergeClips.length}/10).`);
});
$('mp-blend-w')?.addEventListener('input', (e) => { $('mp-blend-w-val').textContent = `${Math.round(parseFloat(e.target.value) * 100)}%`; });

// ---------- Cầu nối video-mocap → rig Meshy ----------
// Tái dùng flow videomocap của repo (MediaPipe PoseLandmarker + landmarksToClip).
// Video người thật → clip → phát + thêm vào danh sách ghép của rig Meshy.
async function doVideoMocap() {
  const file = $('mp-video-file').files?.[0];
  if (!file) { setResult('mp-video-result', 'Chọn 1 video (mp4) trước — video người thật, toàn thân trong khung hình, ánh sáng đủ.'); return { ok: false, reason: 'no_file' }; }
  if (!S.rig) { setResult('mp-video-result', 'Chưa có rig — chạy Auto-Rig ở Bước 3 trước (video sẽ áp lên rig Meshy).'); return { ok: false, reason: 'no_rig' }; }
  const sr = validateSmartRigAnimation({ rigType: S.rigType, actionType: 'preset' });
  if (!sr.ok) { setResult('mp-video-result', `<span class="mp-bad">[${sr.status}] ${sr.code}: ${sr.message}</span>`); return { ok: false, reason: sr.code }; }
  const fps = parseInt($('mp-video-fps').value, 10) || 5;
  const t0 = performance.now();
  Prog.start('Video → Motion (MediaPipe)', 3);
  try {
    Prog.setStep(0, 'Tải model MediaPipe (~9 MB)', 0);
    // extractFromVideoFile returns { frames, report } — destructure! (Bug
    // found in a real browser 2026-11-30: the whole object was passed to
    // landmarksToClip, which then threw "Cannot read properties of
    // undefined (reading 'time')" at usedFrames[0].time.)
    const { frames, report } = await extractFromVideoFile(file, (frac, detail) => {
      const d = (detail && typeof detail === 'object')
        ? `khung ${detail.sampled ?? '?'}/${detail.total ?? '?'} · có pose ${detail.withPose ?? '?'}`
        : (detail ?? '');
      Prog.setStep(1, `Trích xuất frame ${d}`, frac);
    }, { fps, model: 'lite', skipStatic: true, signal: Prog.abort?.signal });
    if (Prog.isCancelled()) throw Object.assign(new Error('cancelled'), { code: 'CANCELLED' });
    Prog.setStep(2, 'Map landmark → clip', 0.9);
    await sleep(0);
    const clip = landmarksToClip(frames, {
      id: `video-${Date.now()}`, name: `Video ${file.name}`, fps, source: 'video',
      smooth: true, smoothMode: 'one-euro', outlierThreshold: 0.25,
    });
    const scaled = scaleClipToHeight(clip, S.height, 1.0);
    S.videoMocap = { frames: clip.frames, confidence: clip.meanConfidence || 0, durationSec: clip.duration };
    const preset = { id: `video:${clip.id}`, name: clip.name, category: 'Body Movements', subCategory: 'Video mocap', rigType: 'biped', preview: `video · ${clip.duration.toFixed(1)}s · ${clip.frames} frame`, kind: 'video', duration: clip.duration, packId: 'video', clipId: clip.id };
    if (S.mergeClips.length < 10 && !S.mergeClips.some((m) => m.preset.id === preset.id)) {
      S.mergeClips.push({ preset, proc: scaled });
      renderMergeList();
    }
    const secs = ((performance.now() - t0) / 1000).toFixed(1);
    Prog.finish(`Video-mocap xong trong ${secs}s`);
    setResult('mp-video-result',
      `<b class="mp-ok">Video → Motion xong trong ${secs}s</b> — ${clip.frames} frame có pose, độ tin cậy trung bình ${((clip.meanConfidence || 0) * 100).toFixed(0)}%, clip ${clip.duration.toFixed(2)}s.<br>` +
      `Đã thêm vào danh sách ghép (${S.mergeClips.length}/10) và phát thử — xem trên nhân vật ở viewport.<br>` +
      `<span class="mp-muted">Video là mocap thật (MediaPipe), không phải clip procedural. Chibi vs người thật vẫn lệch tỉ lệ — similarity thấp là giới hạn của mesh, không phải lỗi trích xuất.</span>`);
    playClip(scaled);
    S.history.add({ taskId: `mp_video_${Date.now()}`, kind: 'video_mocap', state: 'succeeded', credits: 0, detail: `${clip.frames} frame, ${clip.duration.toFixed(1)}s, ${(clip.meanConfidence * 100).toFixed(0)}%` });
    renderTaskHistory();
    log(`Video-mocap: ${clip.frames} frame, ${clip.duration.toFixed(1)}s, ${(clip.meanConfidence * 100).toFixed(0)}% trong ${secs}s.`);
    return { ok: true, clip, frames: clip.frames, seconds: parseFloat(secs) };
  } catch (err) {
    Prog.stop();
    const bar = $('mp-progress'); if (bar) bar.style.display = 'none';
    if (err?.code === 'CANCELLED' || Prog.isCancelled()) {
      setResult('mp-video-result', 'Đã hủy video-mocap — dừng sạch, không lưu clip dở.');
      log('Video-mocap: đã hủy.');
      return { ok: false, reason: 'cancelled' };
    }
    setResult('mp-video-result', `Video-mocap thất bại: ${err?.message || err} — thử video khác (mp4, người thật, toàn thân trong khung).`);
    log(`Video-mocap thất bại: ${err?.message || err}`);
    return { ok: false, reason: err?.message || 'failed' };
  }
}
$('mp-video-mocap-btn')?.addEventListener('click', () => doVideoMocap());

// ---------- STEP 5: export ----------
function downloadMode() {
  const r = document.querySelector('input[name="mp-download-mode"]:checked');
  return r ? r.value : 'all';
}
function selectedPostProcess() {
  const ops = [];
  if ($('mp-pp-fps').checked) ops.push({ type: 'change_fps', fps: parseInt($('mp-fps').value, 10) });
  if ($('mp-pp-usdz').checked) ops.push({ type: 'fbx2usdz' });
  if ($('mp-pp-armature').checked) ops.push({ type: 'extract_armature' });
  return ops;
}
function clipsForExport() {
  const fps = parseInt($('mp-fps').value, 10);
  const useFps = $('mp-pp-fps').checked;
  let list = [];
  if (downloadMode() === 'current') {
    if (!S.currentClip) return { ok: false, reason: 'Chưa phát clip nào — bấm Phát 1 clip rồi xuất Current, hoặc chọn All Added.' };
    list = [S.currentClip];
  } else {
    if (!S.mergeClips.length) return { ok: false, reason: 'Chưa chọn clip nào — thêm preset vào danh sách ghép ở Bước 4.' };
    list = S.mergeClips.map((m) => m.proc);
  }
  const resampled = list.map((c) => (useFps && c.fps !== fps ? resampleClipFPS(c, fps) : c));
  return { ok: true, clips: resampled, fps: useFps ? fps : resampled[0]?.fps };
}
function validateExportRequest() {
  const actions = downloadMode() === 'current'
    ? (S.currentClip ? [{ id: 'current', name: S.currentClip.name, rigType: S.rigType === 'quadruped' ? 'quadruped' : 'biped' }] : [])
    : mergeActions();
  return validateAnimationRequest({
    rigTaskId: S.rigTaskId, rigTaskState: S.rigTaskState,
    actions, rigType: S.rigType, rigSpecies: S.species,
    postProcess: selectedPostProcess(), hasFbx: false,
    downloadMode: downloadMode(),
  });
}
function renderReceipt(extra = {}) {
  const preset = EXPORT_PRESETS.find((p) => p.id === $('mp-export-preset').value) || EXPORT_PRESETS[0];
  const boneCheck = mixamoBoneNameCheck(S.boneOrder);
  const receipt = {
    tool: 'Meshy Pipeline (Demo-Game3D) — mô phỏng Meshy.ai',
    skeleton: { template: SKELETON_TEMPLATES[S.templateId]?.label || '(chưa rig)', joints: S.rig?.jointCount || 0, rigType: S.rigType },
    skin: S.bindReport ? { source: S.bindReport.source, verts: S.bindReport.verts, unweighted: S.bindReport.unweighted } : null,
    scale: { heightMeters: S.height, scaleFactor: S.mergeClips[0]?.proc.scaleFactor ?? 1 },
    restPose: 'Như lúc import (đã chuẩn hoá: mặt +Z, chân Y=0, căn giữa origin)',
    boneNaming: { convention: preset.boneNaming, issues: boneCheck.issues },
    orientation: '+Z forward, Y-up, feet on Y=0',
    exportPreset: preset.label,
    ...extra,
  };
  $('mp-receipt').innerHTML = `<b>Biên nhận (receipt):</b><br><pre class="mp-log" style="max-height:220px">${JSON.stringify(receipt, null, 2)}</pre>`;
  return receipt;
}
// Map clip gốc của file đã rig sang tên xương rig hiện tại (theo vai trò).
// Trả { included: THREE.AnimationClip[], includedNames, excluded: [{name, reason}], droppedNodes }.
// Giới hạn: chỉ map theo TÊN xương, không chuyển đổi tư thế nghỉ (xem
// js/meshy-pipeline-sourceclips.js).
function remapSourceClipsForExport() {
  const out = { included: [], includedNames: [], excluded: [], droppedNodes: [] };
  if (!S.sourceClips.length) return out;
  if (!S.boneOrder.length) {
    for (const c of S.sourceClips) out.excluded.push({ name: c.name || '(unnamed)', reason: 'không có xương đích để map (rig mới chưa có xương)' });
    return out;
  }
  const { nameMap, droppedSourceBones } = buildSourceNameMap(S.sourceBoneOrder, S.boneOrder);
  for (const c of S.sourceClips) {
    const desc = animationClipToDescriptors(c);
    const remapped = remapClipTracks(desc, nameMap);
    if (!remapped.ok) {
      out.excluded.push({ name: remapped.name, reason: `không map được track nào lên xương mới (xương nguồn không khớp: ${droppedSourceBones.join(', ') || 'không rõ'})` });
      continue;
    }
    const tracks = [];
    for (const tr of remapped.tracks) {
      if (!charGroup.getObjectByName(tr.node)) continue;
      if (tr.property === 'quaternion') tracks.push(new THREE.QuaternionKeyframeTrack(`${tr.node}.quaternion`, tr.times, tr.values));
      else if (tr.property === 'position') tracks.push(new THREE.VectorKeyframeTrack(`${tr.node}.position`, tr.times, tr.values));
      else if (tr.property === 'scale') tracks.push(new THREE.VectorKeyframeTrack(`${tr.node}.scale`, tr.times, tr.values));
    }
    if (!tracks.length) { out.excluded.push({ name: remapped.name, reason: 'mọi track đã map đều trỏ tới node không có trong scene' }); continue; }
    out.included.push(new THREE.AnimationClip(remapped.name, remapped.duration > 0 ? remapped.duration : -1, tracks));
    out.includedNames.push(remapped.name);
    for (const d of remapped.droppedNodes) out.droppedNodes.push({ clip: remapped.name, node: d.node, tracks: d.count });
  }
  return out;
}
// Xuất GLB gồm cả clip procedural (qua ĐÚNG phép chuyển của
// exportCharacterGLB — sao chép từng bước, kể cả hips-bob metre tracks)
// + clip gốc đã remap. Chỉ dùng khi có ≥1 clip gốc được map — không có
// clip gốc thì doExportGLB vẫn gọi exportCharacterGLB như cũ (0 thay đổi
// hành vi cũ).
async function exportCharacterGLBWithSourceClips(scene, procClips, roleBoneMap, sourceClips) {
  const keyToRole = { hips: 'hips', spine: 'spine', armL: 'upperArmL', armR: 'upperArmR', legL: 'thighL', legR: 'thighR', head: 'head' };
  const skeletonBones = new Map();
  scene.traverse((o) => {
    if (o.isSkinnedMesh && o.skeleton) {
      for (const b of o.skeleton.bones) if (!skeletonBones.has(b.name)) skeletonBones.set(b.name, b);
    }
  });
  const clips = [];
  for (const pc of procClips) {
    const named = [];
    const namedMetre = [];
    for (const tr of pc.tracks) {
      const role = keyToRole[tr.bone];
      const boneName = role ? roleBoneMap[role] : null;
      if (!boneName) continue;
      if (tr.unit === 'm') namedMetre.push({ bone: boneName, axis: tr.axis, unit: tr.unit, times: tr.times, values: tr.values });
      else named.push({ bone: boneName, axis: tr.axis, unit: tr.unit, times: tr.times, values: tr.values });
    }
    const tracks = [];
    for (const c of combineAxisTracksToQuats(named)) {
      const node = skeletonBones.get(c.bone) || scene.getObjectByName(c.bone);
      if (!node) continue;
      tracks.push(new THREE.QuaternionKeyframeTrack(`${c.bone}.quaternion`, c.times, c.quats));
    }
    if (namedMetre.length) {
      const bases = new Map();
      for (const tr of namedMetre) {
        if (bases.has(tr.bone)) continue;
        const node = skeletonBones.get(tr.bone) || scene.getObjectByName(tr.bone);
        if (node) bases.set(tr.bone, [node.position.x, node.position.y, node.position.z]);
      }
      for (const p of buildMetrePositionTracks(namedMetre, bases)) {
        const node = skeletonBones.get(p.bone) || scene.getObjectByName(p.bone);
        if (!node) continue;
        tracks.push(new THREE.VectorKeyframeTrack(`${p.bone}.position`, p.times, p.values));
      }
    }
    if (tracks.length) clips.push(new THREE.AnimationClip(pc.name, pc.duration, tracks));
  }
  // Clip gốc: chỉ giữ track trỏ tới xương thật trong scene (tránh node hiển
  // thị cùng tên che xương thật — cùng guard như exportCharacterGLB).
  // Tên trùng với clip procedural thì thêm hậu tố " (gốc)" để khỏi lẫn.
  const usedNames = new Set(clips.map((c) => c.name));
  for (const sc of sourceClips) {
    const tracks = sc.tracks.filter((t) => {
      const { node } = parseTrackName(t.name);
      return skeletonBones.has(node) || scene.getObjectByName(node);
    });
    if (!tracks.length) continue;
    let name = sc.name;
    if (usedNames.has(name)) name = `${name} (gốc)`;
    usedNames.add(name);
    clips.push(new THREE.AnimationClip(name, sc.duration, tracks));
  }
  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(scene, { binary: true, animations: clips });
  return new Blob([result], { type: 'model/gltf-binary' });
}
// GLB export as a reusable function (button + Auto Pipeline both use it).
// Returns { ok, bytes, clipCount, clipNames, ms } or { ok:false, reason }.
async function doExportGLB({ silent = false } = {}) {
  if (!S.rig) { if (!silent) setResult('mp-step5-result', 'Chưa có rig — chạy Auto-Rig ở Bước 3 trước.'); return { ok: false, reason: 'no_rig' }; }
  const v = validateExportRequest();
  if (!v.ok) {
    if (!silent) setResult('mp-step5-result', `<span class="mp-bad">Xuất GLB bị từ chối:</span><br>` + v.errors.map((e) => `[${e.status}] ${e.code}: ${e.message}${e.refund ? `<br><span class="mp-warn">${e.refund}</span>` : ''}`).join('<br>'));
    return { ok: false, reason: 'validation', errors: v.errors };
  }
  const got = clipsForExport();
  if (!got.ok) { if (!silent) setResult('mp-step5-result', got.reason); return { ok: false, reason: got.reason }; }
  if (!silent) Prog.start('Xuất GLB', 3, { cancellable: false });
  const t0 = performance.now();
  if (!silent) Prog.setStep(0, 'Chuẩn bị clip', 0);
  let clips = [...got.clips];
  let bonus = [];
  let bonusReport = null;
  if (downloadMode() === 'all') {
    // Rigged GLB tặng kèm walk + run (như Meshy API thật). Nếu Meshy không
    // tạo được 1 trong 2 thì URL tương ứng rỗng nhưng task vẫn thành công.
    let walkOk = true, runOk = true;
    for (const kind of ['walk', 'run']) {
      if (!clips.some((c) => c.kind === kind || c.id?.includes(kind))) {
        try {
          const base = findClipByKind(kind);
          if (!base) { if (kind === 'walk') walkOk = false; else runOk = false; continue; }
          let p = generateProceduralClip(base);
          p = scaleClipToHeight(p, S.height, 1.0);
          if (got.fps && p.fps !== got.fps) p = resampleClipFPS(p, got.fps);
          bonus.push(p);
        } catch (e) {
          if (kind === 'walk') walkOk = false; else runOk = false;
        }
      }
    }
    bonusReport = quadrupedBonusClips({ walkOk, runOk });
    clips = [...clips, ...bonus];
  }
  if (!silent) Prog.setStep(1, `Xuất GLB (${clips.length} clip mới + clip gốc)`, 0.5);
  await sleep(0);
  // Clip gốc: chỉ kèm khi download "All Added" (chế độ Current chỉ xuất 1 clip đang phát).
  const src = downloadMode() === 'all' ? remapSourceClipsForExport() : { included: [], includedNames: [], excluded: [], droppedNodes: [] };
  const blob = src.included.length
    ? await exportCharacterGLBWithSourceClips(charGroup, clips, S.mapping || {}, src.included)
    : await exportCharacterGLB(charGroup, clips, S.mapping || {});
  if (!silent) Prog.setStep(2, 'Tải file', 1);
  const name = `meshy-pipeline-${(S.file?.name || 'character').replace(/\.[^.]+$/, '')}.glb`;
  downloadBlob(blob, name);
  const ms = Math.round(performance.now() - t0);
  const allClipNames = [...clips.map((c) => c.name), ...src.includedNames];
  const srcNote = S.sourceClips.length
    ? (src.included.length
      ? ` · clip gốc kèm theo: ${src.included.length}/${S.sourceClips.length} (${src.includedNames.join(', ')}) — map theo tên xương, không chuyển đổi tư thế nghỉ, kiểm tra bằng mắt khi phát trước khi dùng`
      : ` · clip gốc: 0/${S.sourceClips.length} kèm theo (${src.excluded.map((e) => `${e.name}: ${e.reason}`).join('; ')})`)
    : '';
  if (!silent) {
    Prog.finish(`Xuất GLB xong trong ${(ms / 1000).toFixed(1)}s`);
    setResult('mp-step5-result', `<b class="mp-ok">Đã xuất GLB: 1 file, ${allClipNames.length} clip (${allClipNames.join(', ')})</b> — ${(blob.size / 1048576).toFixed(2)} MB · ${ms}ms · FPS ${got.fps}${bonus.length ? ` · tặng kèm ${bonus.map((b) => b.name).join(', ')} (như Meshy API thật)` : ''}${bonusReport && (!bonusReport.walkUrl || !bonusReport.runUrl) ? ` · <span class="mp-warn">${bonusReport.note}</span>` : ''}${srcNote}.`);
    renderReceipt({ clips: allClipNames, glbBytes: blob.size, fps: got.fps, sourceClipsIncluded: src.includedNames, sourceClipsExcluded: src.excluded });
  }
  log(`Bước 5: xuất GLB 1 file ${allClipNames.length} clip (${clips.length} mới + ${src.included.length} gốc), ${(blob.size / 1048576).toFixed(2)} MB.`);
  S.history.add({ taskId: `mp_export_${Date.now()}`, kind: 'export_glb', state: 'succeeded', credits: 0, detail: `${allClipNames.length} clip (${clips.length} mới + ${src.included.length} gốc), ${(blob.size / 1048576).toFixed(2)} MB` });
  renderTaskHistory();
  return { ok: true, bytes: blob.size, clipCount: allClipNames.length, clipNames: allClipNames, ms, fps: got.fps, sourceIncluded: src.included.length, sourceExcluded: src.excluded.length, sourceTotal: S.sourceClips.length, sourceIncludedNames: src.includedNames };
}
$('mp-export-glb-btn')?.addEventListener('click', () => doExportGLB());
$('mp-export-bvh-btn')?.addEventListener('click', () => {
  if (!S.rig) { setResult('mp-step5-result', 'Chưa có rig — chạy Auto-Rig ở Bước 3 trước.'); return; }
  if (S.rigType === 'smartrig') { setResult('mp-step5-result', '<span class="mp-bad">Smart Rig (Beta) chỉ xuất GLB</span> — không có BVH (không có animation library). Export sang DCC rồi animate ở đó.'); return; }
  const clip = S.currentClip || S.mergeClips[0]?.proc;
  if (!clip) { setResult('mp-step5-result', 'Chưa có clip — phát hoặc thêm 1 clip ở Bước 4 trước.'); return; }
  try {
    // procClipToBVHFrames trả {frames, dt} — phải destructure, không đưa cả
    // object vào buildBVH (lỗi cũ "frames is not iterable"); buildBVH trả
    // {text, ...} — Blob phải nhận bvh.text, không phải object.
    const { frames, dt } = procClipToBVHFrames(clip, S.mapping || {}, S.rig.joints);
    const bvh = buildBVH(S.rig.joints, frames, { dt });
    const blob = new Blob([bvh.text], { type: 'text/plain' });
    downloadBlob(blob, `meshy-pipeline-${clip.name.replace(/\s+/g, '-')}.bvh`);
    setResult('mp-step5-result', `Đã xuất BVH: "${clip.name}" — ${bvh.frames} frame, ${bvh.joints} xương.`);
    log(`Bước 5: xuất BVH "${clip.name}" (${bvh.frames} frame).`);
  } catch (err) {
    setResult('mp-step5-result', 'Xuất BVH lỗi: ' + err.message);
    log(`Bước 5: xuất BVH lỗi: ${err.message}`);
  }
});
$('mp-export-blender-btn')?.addEventListener('click', () => {
  if (!S.rig) { setResult('mp-step5-result', 'Chưa có rig — chạy Auto-Rig ở Bước 3 trước.'); return; }
  if (S.rigType === 'smartrig') { setResult('mp-step5-result', '<span class="mp-bad">Smart Rig (Beta) chỉ xuất GLB</span> — không có script Blender (không có animation library). Export GLB rồi mở trong Blender.'); return; }
  const script = buildBlenderScript(S.rig.joints, { name: S.file?.name || 'character' });
  downloadBlob(new Blob([script], { type: 'text/plain' }), 'meshy-pipeline-rig.py');
  let extra = '';
  if (S.skinMeshes.length) {
    const w = S.skinMeshes[0]?.weights;
    if (w) {
      const json = buildWeightsJson(w, S.boneOrder);
      downloadBlob(new Blob([json], { type: 'application/json' }), 'meshy-pipeline-weights.json');
      extra = ' + weights JSON';
    }
  }
  setResult('mp-step5-result', `Đã xuất script Blender (.py${extra}) — ${S.rig.joints.length} xương. ${blenderUsageSteps().join(' ')}`);
  log('Bước 5: xuất script Blender .py.');
});
$('mp-export-manifest-btn')?.addEventListener('click', () => {
  const receipt = renderReceipt({
    clips: S.mergeClips.map((m) => m.preset.name),
    manifest: buildManifest({ character: { name: S.file?.name || 'character' }, pack: null, clipIds: S.mergeClips.map((m) => m.preset.id), excluded: [], date: new Date().toISOString() }),
  });
  downloadJson(receipt, 'meshy-pipeline-manifest.json');
  setResult('mp-step5-result', 'Đã tải biên nhận (manifest JSON).');
});

// ---------- AUTO PIPELINE: 1 bấm chạy hết 5 bước ----------
// check → remesh nếu cần → rig → animate (3 preset + Text-to-Motion) → export.
// Hủy giữa chừng: dừng sạch sau bước hiện tại, clip đã thêm vẫn giữ lại.
async function runAutoPipeline() {
  if (S.autoPipeline.running) { setStatus('Auto Pipeline đang chạy — bấm Hủy trên thanh loading để dừng.'); return { ok: false, reason: 'already_running' }; }
  if (!meshList().length) { setResult('mp-autopipe-result', 'Chưa có model — nhập ở Bước 1 hoặc tạo nhân vật mẫu trước.'); return { ok: false, reason: 'no_model' }; }
  const t0 = performance.now();
  S.autoPipeline = { running: true, cancelled: false };
  const steps = [];
  const taskId = `mp_autopipe_${Date.now()}`;
  Prog.start('Auto Pipeline — chạy hết 5 bước', 7);
  const cancelled = () => Prog.isCancelled();
  const step = (i, label, frac = 0) => Prog.setStep(i, label, frac);
  try {
    step(0, 'Rigging Check', 0);
    const rc = doRiggingCheck();
    steps.push(`Rigging Check: ${rc?.riggable ? 'RIGGABLE ✓' : 'NOT RIGGABLE ✗ (' + (rc?.errorCode || '?') + ')' + (rc?.advisoryOnly ? ' — chỉ là tư vấn, không chặn pipeline local, chạy tiếp' : ' — CHẶN pipeline local')}`);
    if (cancelled()) throw { code: 'cancelled' };
    await sleep(0);
    step(1, 'Remesh nếu cần', 0);
    const tris = S.stats?.tris || 0;
    const cap = $('mp-remesh-quad')?.checked ? REMESH_LIMITS.maxTrisQuad : REMESH_LIMITS.maxTris;
    if (tris > cap) {
      const r = doRemesh();
      steps.push(`Remesh: ${r?.trisBefore.toLocaleString()} → ${r?.trisAfter.toLocaleString()} tris (giữ silhouette ${r?.retentionPct.toFixed(1)}%)`);
    } else steps.push(`Remesh: không cần (${tris.toLocaleString()} tris ≤ cap ${cap.toLocaleString()})`);
    if (cancelled()) throw { code: 'cancelled' };
    await sleep(0);
    step(2, 'Auto-Rig', 0);
    const rig = await runAutoRig({ silent: true });
    if (!rig.ok) { steps.push(`Auto-Rig: THẤT BẠI (${rig.reason})`); throw { code: 'rig_failed', reason: rig.reason }; }
    steps.push(`Auto-Rig: ${rig.jointCount} xương, Test Rig ${rig.testRig?.score ?? '?'}/100 trong ${(rig.ms / 1000).toFixed(1)}s`);
    if (cancelled()) throw { code: 'cancelled' };
    await sleep(0);
    step(3, 'Gán animation (3 preset)', 0);
    let added = 0;
    if (S.rigType === 'quadruped') {
      for (const kind of ['quad_walk', 'quad_run']) { const p = quadPresetByKind(kind); if (p) { addPresetToMerge(p.id); added++; } }
    } else {
      for (const kind of ['walk', 'run', 'idle']) { const p = presetForKind(kind); if (p) { addPresetToMerge(p.id); added++; } }
    }
    steps.push(`Animation: +${added} preset vào danh sách ghép (${S.mergeClips.length}/10)`);
    if (cancelled()) throw { code: 'cancelled' };
    await sleep(0);
    step(4, 'Text-to-Motion', 0);
    const t2m = await doTextToMotion();
    steps.push(t2m.ok ? `Text-to-Motion ${t2m.mode}: +${t2m.added} clip (${t2m.credits} credit mô phỏng)` : `Text-to-Motion: bỏ qua (${t2m.reason || t2m.errors?.[0]?.code || 'không sinh được'})`);
    if (cancelled()) throw { code: 'cancelled' };
    await sleep(0);
    step(5, 'Xuất GLB', 0);
    const exp = await doExportGLB({ silent: true });
    if (!exp.ok) { steps.push(`Export: THẤT BẠI (${exp.reason})`); throw { code: 'export_failed', reason: exp.reason }; }
    steps.push(`Export: 1 file GLB, ${exp.clipCount} clip, ${(exp.bytes / 1048576).toFixed(2)} MB${exp.sourceTotal ? ` (gồm ${exp.sourceIncluded ?? 0}/${exp.sourceTotal} clip gốc: ${(exp.sourceIncludedNames || []).join(', ') || 'không kèm được clip gốc nào'})` : ''}`);
    step(6, 'Tổng kết', 1);
    const t2mMode = $('mp-t2m-mode').value;
    const t2mCredits = t2m.ok ? (t2mMode === 'swift' ? CREDIT_PRICES.text2motionSwift : CREDIT_PRICES.text2motionPrime) : 0;
    const estCredits = RIGGING_CHECK_CREDITS + CREDIT_PRICES.riggingApi + t2mCredits + S.mergeClips.length * CREDIT_PRICES.animationPerAction;
    const secs = ((performance.now() - t0) / 1000).toFixed(1);
    const html = `<b class="mp-ok">Auto Pipeline xong trong ${secs}s</b> (task_id: ${taskId})<br>` + steps.map((s) => `· ${s}`).join('<br>') + `<br><b>Tổng credit ước tính (mô phỏng API thật): ${estCredits} credit</b> (Check 1 + Rig API 5 + T2M ${t2mCredits} + ${S.mergeClips.length} action × ${CREDIT_PRICES.animationPerAction}) · gói Free còn ${FREE_PLAN.creditsPerMonth - estCredits} credit nếu chưa dùng.`;
    setResult('mp-autopipe-result', html);
    S.history.add({ taskId, kind: 'auto_pipeline', state: 'succeeded', credits: estCredits, detail: `${exp.clipCount} clip, ${(exp.bytes / 1048576).toFixed(2)} MB, ${secs}s` });
    renderTaskHistory();
    Prog.finish(`Auto Pipeline xong trong ${secs}s`);
    log(`Auto Pipeline xong trong ${secs}s — ${estCredits} credit ước tính.`);
    return { ok: true, ms: performance.now() - t0, steps, estCredits, exportBytes: exp.bytes, clipCount: exp.clipCount, sourceIncluded: exp.sourceIncluded, sourceTotal: exp.sourceTotal, sourceIncludedNames: exp.sourceIncludedNames };
  } catch (e) {
    Prog.stop();
    const bar = $('mp-progress'); if (bar) bar.style.display = 'none';
    const msg = e?.code === 'cancelled' ? 'Đã hủy Auto Pipeline — dừng sạch sau bước hiện tại, clip đã thêm vẫn giữ trong danh sách ghép.' : `Auto Pipeline dừng ở bước lỗi: ${e?.reason || e?.code || e?.message || 'không rõ'}.`;
    setResult('mp-autopipe-result', `<span class="${e?.code === 'cancelled' ? 'mp-warn' : 'mp-bad'}">${msg}</span><br>` + steps.map((s) => `· ${s}`).join('<br>'));
    S.history.add({ taskId, kind: 'auto_pipeline', state: e?.code === 'cancelled' ? 'cancelled' : 'failed', credits: 0, detail: msg });
    renderTaskHistory();
    log(`Auto Pipeline ${e?.code === 'cancelled' ? 'đã hủy' : 'thất bại'}: ${msg}`);
    return { ok: false, reason: e?.code || 'failed', steps };
  } finally {
    S.autoPipeline.running = false;
  }
}
$('mp-autopipe-btn')?.addEventListener('click', () => runAutoPipeline());

// ---------- CLOUD: credit calculator ----------
function renderCreditCalc() {
  const sel = {
    rigging: $('mp-cc-rigging').value || null,
    riggingCheck: $('mp-cc-check').checked,
    t2m: { mode: $('mp-cc-t2m-mode').value, count: parseInt($('mp-cc-t2m-count').value, 10) || 0 },
    animationActions: parseInt($('mp-cc-anim-count').value, 10) || 0,
    perActionPrice: parseFloat($('mp-cc-peraction').value),
  };
  const c = calculateCredits(sel);
  const save = estimateT2MSavings(sel.t2m.count);
  $('mp-credit-result').innerHTML =
    `<b>Tổng: ${c.total} credit</b> (web: ${c.webTotal} credit — rigging web 0, còn lại là API) · gói Free còn lại: <b>${c.freeRemaining} / ${c.freePlanCredits}</b>${c.overFree ? ' <span class="mp-bad">— VƯỢT gói Free, cần mua thêm credit hoặc gói trả phí.</span>' : ''}<br>` +
    c.breakdown.map((b) => `· ${b.label}: ${b.credits} credit${b.webCredits != null ? ` (web: ${b.webCredits})` : ''}${b.note ? ` — ${b.note}` : ''}`).join('<br>') +
    `<br><span class="mp-muted">Model gói Free theo CC BY 4.0 — cần ghi công Meshy khi dùng.</span>`;
  $('mp-savings-result').innerHTML = sel.t2m.count > 0
    ? `Tiết kiệm: ${sel.t2m.count} task Text-to-Motion bằng Swift (${save.swiftTotal} credit) thay vì Prime (${save.primeTotal} credit) → <b>tiết kiệm ${save.saved} credit</b>.`
    : '';
}
['mp-cc-rigging', 'mp-cc-check', 'mp-cc-t2m-mode', 'mp-cc-t2m-count', 'mp-cc-anim-count', 'mp-cc-peraction'].forEach((id) => {
  $(id)?.addEventListener('input', renderCreditCalc);
  $(id)?.addEventListener('change', renderCreditCalc);
});

// ---------- CLOUD: task queue driver ----------
function renderTaskList() {
  const el = $('mp-task-list');
  const list = S.queue.list();
  if (!list.length) { el.innerHTML = 'Chưa có task nào.'; return; }
  el.innerHTML = list.map((t) =>
    `<div class="mp-task-row"><span class="mp-task-id">${t.id}</span><span>${t.label}</span>
    <span class="mp-state mp-state-${t.state}">${t.state}</span>
    <span class="mp-muted">thử ${t.attempts}/${t.maxAttempts}${t.parentId ? ` · cha: ${t.parentId}` : ''}${t.error ? ` · lỗi: ${t.error}` : ''}${t.detail ? ` · ${t.detail}` : ''}</span>
    ${t.state === 'failed' ? `<button type="button" class="mp-btn mp-btn-small" data-retry="${t.id}">↻ Retry</button>` : ''}</div>`).join('');
  el.querySelectorAll('[data-retry]').forEach((b) => b.addEventListener('click', () => {
    const r = S.queue.retry(b.dataset.retry);
    if (r.ok) { renderTaskList(); renderTaskLog(); startCloudDriver(); log(`Retry ${b.dataset.retry}.`); }
    else setStatus(`Không retry được: ${r.reason}`);
  }));
}
function renderTaskLog() {
  const el = $('mp-task-log');
  if (!el) return;
  el.textContent = S.queue.taskLog().map((e) => `${e.taskId} · ${e.kind} · ${e.state}`).join('\n');
  el.scrollTop = el.scrollHeight;
}
async function runCloudTaskWork(task) {
  if (task.kind === 'rig') {
    if (S.rig) return { ok: true, detail: 'Đã có rig — dùng lại, không rig lại.' };
    const r = await runAutoRig({ silent: true });
    return r.ok ? { ok: true, detail: `Rig xong: ${r.jointCount} xương, Test Rig ${r.testRig?.score ?? '?'}/100` } : { ok: false, error: r.reason || 'rig_failed', detail: 'Auto-Rig thất bại — xem Bước 3.' };
  }
  if (task.kind === 'motion') {
    const r = await doTextToMotion();
    return r.ok ? { ok: true, detail: `Text-to-Motion ${r.mode}: +${r.added} clip, ${r.credits} credit (mô phỏng)` } : { ok: false, error: 'motion_failed', detail: 'Text-to-Motion thất bại — xem Bước 4.' };
  }
  if (task.kind === 'animation') {
    const v = validateExportRequest();
    if (!v.ok) return { ok: false, error: v.errors[0]?.code || 'animation_failed', detail: v.errors.map((e) => e.message).join(' ') };
    return { ok: true, detail: `${S.mergeClips.length} action đã validate xong — sẵn sàng xuất (xem Bước 5).` };
  }
  return { ok: false, error: 'unknown_task' };
}
function startCloudDriver() {
  if (S.cloudTimer) return;
  S.cloudTimer = setInterval(async () => {
    const timedOut = S.queue.checkTimeouts();
    if (timedOut.length) log(`Timeout: ${timedOut.map((t) => t.id).join(', ')} quá ${TASK_TIMEOUT_MS / 1000}s.`);
    const list = S.queue.list();
    const busy = list.some((t) => t.state === 'processing');
    const pending = list.some((t) => t.state === 'queued');
    for (const t of list) {
      if (t.state !== 'queued') continue;
      const parent = t.parentId ? S.queue.poll(t.parentId) : null;
      if (parent && parent.state !== 'succeeded') continue;
      if (!S.queue.canStart()) break;
      const started = S.queue.start(t.id);
      if (!started.ok) continue;
      renderTaskList(); renderTaskLog();
      const res = await runCloudTaskWork(t);
      if (res.ok) { S.queue.succeed(t.id, res.detail || ''); S.history.add({ taskId: t.id, kind: `cloud_${t.kind}`, state: 'succeeded', credits: t.kind === 'rig' ? CREDIT_PRICES.riggingApi : t.kind === 'motion' ? CREDIT_PRICES.text2motionPrime : 0, detail: res.detail || '' }); }
      else { S.queue.fail(t.id, res.error || 'failed', res.detail || ''); S.history.add({ taskId: t.id, kind: `cloud_${t.kind}`, state: 'failed', credits: 0, detail: res.detail || res.error || '' }); }
      renderTaskList(); renderTaskLog(); renderTaskHistory();
    }
    const after = S.queue.list();
    if (!after.some((t) => t.state === 'queued' || t.state === 'processing')) {
      clearInterval(S.cloudTimer);
      S.cloudTimer = null;
      log('Hàng đợi Cloud: tất cả task đã xong (succeeded/failed).');
    }
    if (!busy && !pending) { clearInterval(S.cloudTimer); S.cloudTimer = null; }
  }, 400);
}
$('mp-cloud-run-btn')?.addEventListener('click', () => {
  if (!meshList().length) { setStatus('Chưa có model — nhập ở Bước 1 trước.'); return; }
  const rig = S.queue.submit({ kind: 'rig', label: 'Rig nhân vật (5 credit API — mô phỏng)' });
  const motion = S.queue.chain(rig, { kind: 'motion', label: 'Text-to-Motion (mô phỏng)' });
  const anim = S.queue.chain(motion, { kind: 'animation', label: 'Animation API — validate + ghép (mô phỏng)' });
  log(`Cloud: đã submit ${rig.id} → ${motion.id} → ${anim.id} (chuỗi task_id, tối đa 2 task đồng thời, timeout 300s).`);
  renderTaskList();
  renderTaskLog();
  startCloudDriver();
});

// ---------- API CODE GENERATOR (curl / Python / JS) ----------
// Sinh code chạy được theo ĐÚNG cấu hình đã chọn trên trang. Trang KHÔNG BAO
// GIỜ hỏi/lưu API key — code dùng placeholder MESHY_API_KEY + cảnh báo.
function currentApiConfig() {
  const rig = {
    modelUrl: S.file?.name ? `<UPLOAD_${S.file.name.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_TO_MESHY_AND_PASTE_URL>` : '<YOUR_MODEL_GLB_URL>',
    animationType: $('mp-rig-type').value === 'quadruped' ? 'quadruped' : 'biped',
    template: $('mp-template').value,
    includeFingers: $('mp-fingers').checked,
    heightMeters: parseFloat($('mp-height').value) || undefined,
  };
  const animation = {
    rigTaskId: S.rigTaskId || '<RIG_TASK_ID>',
    actionIds: S.mergeClips.map((m) => m.preset.id),
    postProcess: selectedPostProcess(),
  };
  const t2m = {
    prompt: $('mp-t2m-prompt').value,
    mode: $('mp-t2m-mode').value,
    duration: parseFloat($('mp-t2m-duration').value),
    rigTaskId: S.rigTaskId || undefined,
  };
  return { rig, animation, t2m };
}
function renderApiCode() {
  const lang = $('mp-codegen-lang').value;
  const cfg = currentApiConfig();
  const out = generateApiCode(cfg, lang);
  const el = $('mp-codegen-output');
  if (el) el.textContent = out.code;
  const note = $('mp-codegen-note');
  if (note) note.innerHTML = out.empty
    ? 'Chưa có cấu hình nào để sinh code — rig 1 nhân vật hoặc thêm preset vào danh sách ghép trước.'
    : `Code sinh từ cấu hình hiện tại: template <b>${cfg.rig.template}</b> · fingers ${cfg.rig.includeFingers ? 'bật' : 'tắt'} · height ${cfg.rig.heightMeters ?? '—'} m · ${cfg.animation.actionIds.length} action · T2M ${cfg.t2m.mode} ${cfg.t2m.duration}s. <b>Trang không hỏi/lưu API key</b> — thay <code>MESHY_API_KEY</code> bằng key thật trong biến môi trường của bạn.`;
}
$('mp-codegen-btn')?.addEventListener('click', renderApiCode);
$('mp-codegen-lang')?.addEventListener('change', renderApiCode);
$('mp-codegen-copy')?.addEventListener('click', async () => {
  const el = $('mp-codegen-output');
  if (!el?.textContent) return;
  try {
    await navigator.clipboard.writeText(el.textContent);
    setResult('mp-codegen-note', 'Đã copy code vào clipboard.');
  } catch (e) {
    setResult('mp-codegen-note', 'Không copy được tự động — bôi đen code trong khung rồi Ctrl+C.');
  }
});

// ---------- CREDIT OPTIMIZER + NGÂN SÁCH THÁNG ----------
function runOptimizer() {
  const charCount = Math.max(1, parseInt($('mp-opt-chars').value, 10) || 1);
  const actionsPer = Math.max(0, parseInt($('mp-opt-actions').value, 10) || 0);
  const t2mCount = Math.max(0, parseInt($('mp-opt-t2m').value, 10) || 0);
  const t2mMode = $('mp-opt-t2m-mode').value;
  const monthlyUsed = Math.max(0, parseInt($('mp-monthly-used').value, 10) || 0);
  const workload = {
    characters: Array.from({ length: charCount }, (_, i) => ({
      id: `char_${i + 1}`,
      actions: Array.from({ length: actionsPer }, (_, j) => `action_${j + 1}`),
      t2m: t2mCount > 0 ? { mode: t2mMode } : null,
    })),
  };
  // T2M count is per character here; distribute: total T2M tasks = t2mCount.
  const plan = optimizePlan({ characters: workload.characters.map((c, i) => ({ ...c, t2m: i < t2mCount ? { mode: t2mMode } : null })) }, monthlyUsed);
  const budget = trackMonthlyUsage(monthlyUsed, plan.cheapest.total);
  $('mp-optimizer-result').innerHTML =
    `<b>Phương án rẻ nhất: ${plan.cheapest.label} — ${plan.cheapest.total} credit</b> (${plan.cheapest.note})<br>` +
    plan.plans.map((p) => `· ${p.label}: <b>${p.total} credit</b> — ${p.note}`).join('<br>') +
    `<br>Tiết kiệm so với API đầy đủ: <b>${plan.savingsVsApiFull} credit</b> · ${plan.rigCount} nhân vật · ${plan.actionCount} action · ${plan.t2mCount} task T2M.<br>` +
    `<b>Ngân sách tháng (Free 100 credit):</b> đã dùng ${budget.used} credit · còn lại <b>${budget.remaining}</b> (${budget.pct}%)${budget.over ? ` — <span class="mp-bad">VƯỢT ${budget.overBy} credit, cần mua thêm hoặc chờ tháng sau.</span>` : budget.warn ? ' — <span class="mp-warn">sắp hết hạn mức (≥80%).</span>' : ''}<br>` +
    `<span class="mp-muted">Giá/action Animation API là giả định 1 credit — xem bảng giá Meshy hiện tại trước khi chạy thật.</span>`;
  log(`Optimizer: rẻ nhất ${plan.cheapest.label} ${plan.cheapest.total} credit, tháng còn ${budget.remaining}.`);
  return plan;
}
$('mp-optimizer-btn')?.addEventListener('click', runOptimizer);

// ---------- LỊCH SỬ TASK TRONG PHIÊN ----------
function renderTaskHistory() {
  const el = $('mp-task-history');
  if (!el) return;
  const list = S.history.list();
  if (!list.length) { el.innerHTML = 'Chưa có task nào trong phiên.'; return; }
  el.innerHTML = `<div class="mp-muted">Tổng ${list.length} task · ${S.history.totalCredits()} credit (mô phỏng, đã dùng trong phiên).</div>` +
    list.map((e) => `<div class="mp-task-row"><span class="mp-task-id">${e.taskId}</span><span>${e.kind}</span><span class="mp-state mp-state-${e.state}">${e.state}</span><span class="mp-muted">${e.credits} credit · ${e.startedAt}${e.detail ? ` · ${e.detail}` : ''}</span></div>`).join('');
}
$('mp-task-history-download')?.addEventListener('click', () => {
  downloadJson(JSON.parse(S.history.toJSON()), 'meshy-pipeline-task-history.json');
  setResult('mp-task-history-note', `Đã tải log JSON: ${S.history.count()} task, ${S.history.totalCredits()} credit.`);
});

// ---------- BỔ SUNG 3: bảng mã lỗi + finger cases + so sánh 5 công cụ ----------
function renderErrorTables() {
  const r = $('mp-error-rigging');
  if (r) r.innerHTML = ERROR_CODE_TABLE.riggingApi.map((e) =>
    `<tr><td><code>${e.code}</code></td><td>${e.status}</td><td>${e.condition}</td><td>${e.creditCharged ? 'Có' : 'Không'}</td></tr>`).join('');
  const c = $('mp-error-check');
  if (c) c.innerHTML = ERROR_CODE_TABLE.riggingCheckApi.map((e) =>
    `<tr><td><code>${e.code}</code></td><td>${e.status}</td><td>${e.condition}</td><td>${e.creditCharged ? 'Có' : 'Không'}</td></tr>`).join('');
}
function renderFingerCases() {
  const el = $('mp-finger-cases');
  if (!el) return;
  el.innerHTML = FINGER_CASES.map((c) =>
    `<tr><td>${c.case}</td><td>${c.status === 'failed' ? 'fail' : c.status}</td><td>Không</td><td>${c.action}</td></tr>`).join('');
}
function renderCompareTable() {
  const el = $('mp-compare-body');
  if (!el) return;
  el.innerHTML = COMPARE_TABLE.rows.map((row) =>
    `<tr><td><b>${row.aspect}</b></td>` + COMPARE_TABLE.tools.map((t) =>
      `<td class="${row[t].win ? 'mp-win' : ''}">${row[t].win ? '✓ ' : ''}${row[t].text}</td>`).join('') + `</tr>`).join('');
}
$('mp-geodesic-btn')?.addEventListener('click', () => {
  const g = geodesicDemo({ turns: 2, radius: 0.1, pitch: 0.02 });
  setResult('mp-geodesic-result',
    `<b>Demo đo được (ống cuộn helix: bán kính ${g.radius} m, bước cuộn ${g.pitch} m):</b><br>` +
    `Đường thẳng A–B (xuyên khe cuộn): <b>${g.straight.toFixed(3)} m</b><br>` +
    `Geodesic dọc bề mặt (1 vòng helix): <b>${g.geodesic.toFixed(3)} m</b><br>` +
    `Tỉ lệ: <b>${g.ratio.toFixed(1)}×</b> — ${g.verdict}<br>` +
    `<span class="mp-muted">MeshyRig là nghiên cứu (27/10/2026), chưa phải sản phẩm thương mại; demo này chỉ minh hoạ nguyên lý geodesic của nghiên cứu.</span>`);
  log(`MeshyRig demo: thẳng ${g.straight} m vs geodesic ${g.geodesic.toFixed(3)} m (gấp ${g.ratio.toFixed(1)}x).`);
});

// ---------- MeshyRig mở rộng: skin theo độ dày cục bộ ----------
// Bụng dày (r=0.15) vs chân mỏng (r=0.03): nearest-bone gán nhầm đỉnh bụng
// cho xương chân; chia khoảng cách cho độ dày cục bộ thì gán đúng.
$('mp-thickness-btn')?.addEventListener('click', () => {
  const d = thicknessSkinDemo(200);
  const belly = sampleBellyLegThickness();
  setResult('mp-thickness-result',
    `<b>Demo đo được (bụng dày r=0.15 m + chân mỏng r=0.03 m, ${d.total} đỉnh mẫu):</b><br>` +
    `Nearest-bone (đường thẳng): đúng <b>${d.naivePct.toFixed(1)}%</b> — gán nhầm ${d.naiveBellyWrong} đỉnh bụng cho xương chân.<br>` +
    `Thickness-aware (khoảng cách / độ dày cục bộ): đúng <b>${d.thickPct.toFixed(1)}%</b> — chỉ còn ${d.thickBellyWrong} đỉnh bụng gán nhầm.<br>` +
    `Cải thiện: <b>+${d.improvementPct.toFixed(1)} điểm %</b>.<br>` +
    `Độ dày cục bộ đo được: bụng ${belly.bellyMean.toFixed(2)} m · chân ${belly.legMean.toFixed(2)} m (tỉ lệ ~${(belly.bellyMean / belly.legMean).toFixed(1)}×).<br>` +
    `<span class="mp-muted">Nguyên lý MeshyRig: skinning tính độ dày cục bộ + vật cản hình học — bụng dày và chân mỏng không gán nhầm trọng số cho nhau. Đây là demo nguyên lý, không phải skin thật của rig.</span>`);
  log(`Thickness demo: naive ${d.naivePct.toFixed(1)}% → thickness-aware ${d.thickPct.toFixed(1)}% (+${d.improvementPct.toFixed(1)}pp).`);
});
function sampleBellyLegThickness() {
  // Belly: points on a cylinder r=0.15 around the Z axis; leg: r=0.03 around
  // a vertical axis at x=0.16. Thickness = 2 * radius at that vertex.
  const bellyPts = [], legPts = [];
  for (let i = 0; i < 50; i++) {
    const a = (i / 50) * Math.PI * 2;
    bellyPts.push([0.15 * Math.cos(a), 0.15 * Math.sin(a), 0]);
    legPts.push([0.16 + 0.03 * Math.cos(a), 0.3, 0.03 * Math.sin(a)]);
  }
  const bellyTh = estimateLocalThickness(bellyPts, [0, 0, 0], [0, 0, 1]);
  const legTh = estimateLocalThickness(legPts, [0.16, 0, 0], [0, 1, 0]);
  const mean = (arr) => arr.reduce((s, v) => s + v, 0) / arr.length;
  return { bellyMean: mean(bellyTh), legMean: mean(legTh) };
}

// ---------- BỔ SUNG 3: chẩn đoán & khắc phục ----------
function collectDiagnosisFacts() {
  const bbox = sampledBBox();
  const cls = S.sampled?.length ? classifyCreature(S.sampled, bbox, S.height) : null;
  const limbs = S.sampled?.length ? checkLimbsSeparated(S.sampled, bbox, S.height, cls?.type || 'unknown') : { separated: true };
  const ground = S.sampled?.length ? checkGroundAndOrigin(bbox) : null;
  const widthAt = (lo, hi) => {
    const pts = (S.sampled || []).filter((p) => p[1] >= lo * S.height && p[1] <= hi * S.height);
    if (!pts.length) return 0;
    let x0 = Infinity, x1 = -Infinity;
    for (const p of pts) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; }
    return x1 - x0;
  };
  const flareRatio = widthAt(0, 0.2) / (widthAt(0.45, 0.55) || 1e-6);
  return {
    extraMeshes: (S.stats?.meshes || 1) - 1,
    flareRatio,
    groundNeedsFix: ground ? ground.needsFix : false,
    tris: S.stats?.tris || 0,
    unweighted: S.bindReport?.unweighted || 0,
    maxDev: S.bindReport?.maxDev || 0,
    mappingCoverage: S.mapReport?.coverage ?? 1,
    testRigPoses: S.testRig?.poses ?? null,
    limbsSeparated: limbs.separated,
  };
}
function renderDiagnosis(list, title) {
  const el = $('mp-diagnosis-result');
  if (!el) return;
  if (!list.length) { setResult('mp-diagnosis-result', `<b class="mp-ok">${title}: không phát hiện lỗi nào trong 4 lỗi phổ biến.</b>`); return; }
  setResult('mp-diagnosis-result', `<b>${title} — phát hiện ${list.length} lỗi:</b><br>` + list.map((d) =>
    `${d.severity === 'fail' ? '🔴' : '🟡'} <b>${d.symptom}</b><br>Nguyên nhân: ${d.cause}<br>Cách sửa: ${d.fix}<br><span class="mp-muted">Kiểm tra: ${d.check}${d.detail ? ` · ${d.detail}` : ''}</span>`).join('<br><br>'));
}
$('mp-diag-all-btn')?.addEventListener('click', () => {
  if (!meshList().length) { setResult('mp-diagnosis-result', 'Chưa có model — nhập ở Bước 1 trước.'); return; }
  renderDiagnosis(diagnoseCharacter(collectDiagnosisFacts()), 'Chẩn đoán đầy đủ');
});
$('mp-diag-stuck-btn')?.addEventListener('click', () => {
  if (!meshList().length) { setResult('mp-diagnosis-result', 'Chưa có model — nhập ở Bước 1 trước.'); return; }
  const f = collectDiagnosisFacts();
  renderDiagnosis(diagnoseCharacter({ ...f, groundNeedsFix: false, tris: 0, unweighted: 0, maxDev: 0, mappingCoverage: 1, testRigPoses: 14 }), 'Kiểm tra vật thể/quần áo dính');
});
$('mp-diag-floating-btn')?.addEventListener('click', async () => {
  if (!meshList().length) { setResult('mp-diagnosis-result', 'Chưa có model — nhập ở Bước 1 trước.'); return; }
  const f = collectDiagnosisFacts();
  if (!f.groundNeedsFix) { setResult('mp-diagnosis-result', '<b class="mp-ok">Nhân vật đã căn giữa, chân chạm Y=0 — không lơ lửng.</b>'); return; }
  setResult('mp-diagnosis-result', '🔴 <b>Nhân vật lơ lửng / trên hoặc dưới sàn</b> — đang tự sửa bằng auto-fix chuẩn hoá…');
  normalizeCharacter(parseFloat($('mp-height').value) || 1.7);
  const after = collectDiagnosisFacts();
  renderDiagnosis(diagnoseCharacter(after), after.groundNeedsFix ? 'Sau khi tự sửa vẫn còn' : 'Sau khi tự sửa (auto-fix chuẩn hoá)');
});
$('mp-diag-tearing-btn')?.addEventListener('click', () => {
  if (!meshList().length) { setResult('mp-diagnosis-result', 'Chưa có model — nhập ở Bước 1 trước.'); return; }
  const f = collectDiagnosisFacts();
  renderDiagnosis(diagnoseCharacter({ ...f, extraMeshes: 0, flareRatio: 1, groundNeedsFix: false, mappingCoverage: 1, testRigPoses: 14 }), 'Kiểm tra mesh rách/kéo giãn ở khớp');
});
$('mp-diag-rigpoints-btn')?.addEventListener('click', () => {
  if (!meshList().length) { setResult('mp-diagnosis-result', 'Chưa có model — nhập ở Bước 1 trước.'); return; }
  if (!S.rig) { setResult('mp-diagnosis-result', 'Chưa có rig — chạy Auto-Rig ở Bước 3 trước, rồi kiểm tra mapping + preview đi bộ 2 giây.'); return; }
  const f = collectDiagnosisFacts();
  renderDiagnosis(diagnoseCharacter({ ...f, extraMeshes: 0, flareRatio: 1, groundNeedsFix: false, tris: 0, unweighted: 0, maxDev: 0 }), 'Kiểm tra đặt rig point');
  // Preview chu kỳ đi bộ 2 giây — thấy lỗi vai/hông ngay.
  const base = findClipByKind('walk');
  if (base) {
    const proc = scaleClipToHeight(generateProceduralClip(base), S.height, 1.0);
    if (playClip(proc)) {
      setTimeout(() => { S.mixer?.stopAllAction(); S.playing = false; $('mp-play-btn').textContent = '▶ Phát'; }, 2000);
      log('Chẩn đoán rig point: preview đi bộ 2 giây.');
    }
  }
});

// ---------- BỔ SUNG 4: ví dụ tốt/xấu ----------
function renderExamples() {
  const gc = $('mp-good-canvas'), bc = $('mp-bad-canvas');
  if (gc?.getContext) drawGoodSilhouette(gc.getContext('2d'), gc.width, gc.height);
  if (bc?.getContext) drawBadSilhouette(bc.getContext('2d'), bc.width, bc.height);
  const gt = $('mp-good-traits'), bt = $('mp-bad-traits');
  if (gt) gt.innerHTML = GOOD_EXAMPLE.traits.map((t) => `<li>${t}</li>`).join('');
  if (bt) bt.innerHTML = BAD_EXAMPLE.traits.map((t) => `<li>${t}</li>`).join('');
}
$('mp-eval-pose-btn')?.addEventListener('click', () => {
  if (!S.sampled?.length) { setResult('mp-pose-eval-result', 'Chưa có model — nhập ở Bước 1 trước.'); return; }
  const r = evaluatePoseQuality(S.sampled, sampledBBox(), S.height);
  const verdict = r.verdict === 'good'
    ? '<span class="mp-ok">GIỐNG VÍ DỤ TỐT ✓</span>'
    : r.verdict === 'bad' ? '<span class="mp-bad">GIỐNG VÍ DỤ XẤU ✗</span>' : '<span class="mp-warn">Ở GIỮA — một số điểm tốt, một số cần sửa</span>';
  setResult('mp-pose-eval-result',
    `<b>Đánh giá pose: ${r.score}/100 — ${verdict}</b><br>` +
    r.criteria.map((c) => `${c.pass ? '✓' : '✗'} <b>${c.label}</b> — ${c.detail}`).join('<br>') +
    (r.fixes.length ? `<br><b>Cách sửa:</b><br>` + r.fixes.map((f) => `• ${f}`).join('<br>') : ''));
  log(`Đánh giá pose: ${r.score}/100 (${r.verdict}).`);
});

// ---------- BỔ SUNG 4: Transform (Bước 2A) ----------
function syncTransformLabels() {
  $('mp-rot-x-val').textContent = `${S.transform.rotX}°`;
  $('mp-rot-y-val').textContent = `${S.transform.rotY}°`;
  $('mp-rot-z-val').textContent = `${S.transform.rotZ}°`;
  $('mp-off-x-val').textContent = `${S.transform.offsetX.toFixed(2)} m`;
  $('mp-off-y-val').textContent = `${S.transform.offsetY.toFixed(2)} m`;
}
for (const [id, key] of [['mp-rot-x', 'rotX'], ['mp-rot-y', 'rotY'], ['mp-rot-z', 'rotZ']]) {
  $(id)?.addEventListener('input', (e) => { S.transform[key] = parseFloat(e.target.value) || 0; syncTransformLabels(); });
}
for (const [id, key] of [['mp-off-x', 'offsetX'], ['mp-off-y', 'offsetY']]) {
  $(id)?.addEventListener('input', (e) => { S.transform[key] = parseFloat(e.target.value) || 0; syncTransformLabels(); });
}
document.querySelectorAll('[data-rot-y]').forEach((b) => b.addEventListener('click', () => {
  S.transform.rotY = parseInt(b.dataset.rotY, 10);
  $('mp-rot-y').value = String(S.transform.rotY);
  syncTransformLabels();
}));
function applyTransformToModel() {
  if (!meshList().length) { setResult('mp-transform-result', 'Chưa có model — nhập ở Bước 1 trước.'); return; }
  const t = S.transform;
  const isQuad = $('mp-rig-type').value === 'quadruped';
  const targetH = isQuad ? S.height : (parseFloat($('mp-transform-height').value) || TRANSFORM_DEFAULTS.heightMeters);
  const scale = targetH / S.height;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(
    THREE.MathUtils.degToRad(t.rotX), THREE.MathUtils.degToRad(t.rotY), THREE.MathUtils.degToRad(t.rotZ)));
  m.compose(new THREE.Vector3(t.offsetX, t.offsetY, 0), q, new THREE.Vector3(scale, scale, scale));
  for (const mesh of meshList()) {
    mesh.geometry.applyMatrix4(m);
    mesh.position.set(0, 0, 0); mesh.rotation.set(0, 0, 0); mesh.scale.set(1, 1, 1);
    mesh.updateMatrix();
  }
  charGroup.updateMatrixWorld(true);
  computeBBox(); collectSampled(); frameCamera(); updateMarkerOverlay();
  const al = checkAlignmentConditions(S.sampled, sampledBBox());
  const v = validateTransform(al);
  S.transformOk = v.ok;
  $('mp-transform-next-btn').disabled = !v.ok;
  const armor = detectOrcArmor(S.sampled, sampledBBox(), S.height);
  setResult('mp-transform-result',
    `<b>Căn chỉnh: xoay (${t.rotX}°, ${t.rotY}°, ${t.rotZ}°) · offset (${t.offsetX.toFixed(2)}, ${t.offsetY.toFixed(2)}) · cao ${S.height.toFixed(2)} m${isQuad ? ' (quadruped giữ nguyên kích thước gốc)' : ''}</b><br>` +
    al.checks.map((c) => `${c.pass ? '✓' : '✗'} <b>${c.label}</b> — ${c.detail}`).join('<br>') +
    (v.ok ? '<br><span class="mp-ok">Đủ 3 điều kiện — bấm "Tiếp theo" để đặt marker.</span>' : '<br><span class="mp-bad">Chưa đủ 3 điều kiện — chỉnh lại rồi bấm "Áp dụng căn chỉnh".</span>'));
  setResult('mp-armor-warn', armor.warn ? `<span class="mp-warn">⚠️ ${armor.message}</span>` : `<span class="mp-muted">${armor.message}</span>`);
  // Reset slider về 0 (giá trị vừa áp đã bake vào geometry).
  S.transform = { rotX: 0, rotY: 0, rotZ: 0, offsetX: 0, offsetY: 0, heightMeters: targetH };
  for (const id of ['mp-rot-x', 'mp-rot-y', 'mp-rot-z', 'mp-off-x', 'mp-off-y']) $(id).value = '0';
  $('mp-transform-height').value = String(Number(S.height.toFixed(2)));
  syncTransformLabels();
  log(`Transform: rotY ${t.rotY}° offset (${t.offsetX}, ${t.offsetY}) scale ×${scale.toFixed(2)} — 3 điều kiện ${v.ok ? 'đạt' : 'chưa đạt'}.`);
}
$('mp-apply-transform-btn')?.addEventListener('click', applyTransformToModel);
$('mp-transform-next-btn')?.addEventListener('click', () => {
  document.getElementById('mp-marker')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

// ---------- BỔ SUNG 4: Marker (Bước 2B) ----------
const markerOverlay = $('mp-marker-overlay');
const markerDots = {};
let dragMarker = null;
function updateMarkerOverlay() {
  if (!markerOverlay) return;
  if (!S.markers) { markerOverlay.innerHTML = ''; for (const k of Object.keys(markerDots)) delete markerDots[k]; return; }
  const w = container.clientWidth || 640, h = container.clientHeight || 420;
  const v = new THREE.Vector3();
  for (const g of MARKER_GROUPS) {
    const m = S.markers[g.id];
    if (!m) continue;
    for (const side of Object.keys(m)) {
      const key = `${g.id}:${side}`;
      let dot = markerDots[key];
      if (!dot) {
        dot = document.createElement('div');
        dot.className = 'mp-marker-dot';
        dot.dataset.key = key;
        dot.title = `${g.label} (${side}) — kéo để di chuyển. ${g.guide}`;
        dot.addEventListener('pointerdown', onMarkerDragStart);
        markerOverlay.appendChild(dot);
        markerDots[key] = dot;
      }
      const wp = toWorld(m[side]);
      v.set(wp[0], wp[1], wp[2]).project(camera);
      dot.style.left = `${((v.x + 1) / 2) * w}px`;
      dot.style.top = `${((1 - v.y) / 2) * h}px`;
      dot.style.background = g.color;
      dot.style.display = v.z > 1 ? 'none' : 'block';
    }
  }
  for (const key of Object.keys(markerDots)) {
    const [gid, side] = key.split(':');
    if (!S.markers[gid]?.[side]) { markerDots[key].remove(); delete markerDots[key]; }
  }
}
function onMarkerDragStart(e) {
  const [gid, side] = e.currentTarget.dataset.key.split(':');
  dragMarker = { gid, side };
  e.currentTarget.setPointerCapture(e.pointerId);
  controls.enabled = false;
  e.preventDefault();
  const el = e.currentTarget;
  const move = (ev) => { if (dragMarker) dragMarkerTo(ev); };
  const up = () => {
    dragMarker = null;
    controls.enabled = true;
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    validateMarkerDots();
    renderMarkerList();
  };
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
}
function dragMarkerTo(ev) {
  const rect = container.getBoundingClientRect();
  const ndc = new THREE.Vector2(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
  const ray = new THREE.Raycaster();
  ray.setFromCamera(ndc, camera);
  const m = S.markers[dragMarker.gid][dragMarker.side];
  const wp = toWorld(m);
  const camDir = new THREE.Vector3();
  camera.getWorldDirection(camDir);
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camDir, new THREE.Vector3(wp[0], wp[1], wp[2]));
  const hit = new THREE.Vector3();
  if (!ray.ray.intersectPlane(plane, hit)) return;
  const rig = toRig([hit.x, hit.y, hit.z]);
  S.markers[dragMarker.gid][dragMarker.side] = rig;
  if ($('mp-marker-symmetry').checked) {
    const g = MARKER_GROUPS.find((x) => x.id === dragMarker.gid);
    if (g?.paired) {
      const other = dragMarker.side === 'L' ? 'R' : 'L';
      S.markers[dragMarker.gid][other] = mirrorMarker(rig, 0);
    }
  }
  updateMarkerOverlay();
}
function validateMarkerDots() {
  if (!S.markers || !S.sampled?.length) return null;
  const v = validateMarkers(S.markers, S.sampled);
  for (const key of Object.keys(markerDots)) {
    const [gid, side] = key.split(':');
    const bad = v.errors.some((e) => e.group === gid && e.side === side);
    markerDots[key].style.borderColor = bad ? '#ff0000' : '#fff';
    markerDots[key].style.boxShadow = bad ? '0 0 0 3px rgba(255,0,0,0.5)' : 'none';
  }
  return v;
}
function renderMarkerList() {
  const el = $('mp-marker-list');
  if (!el) return;
  if (!S.markers) { el.innerHTML = 'Chưa đặt marker — bấm "AI tự đặt marker" (cần model ở Bước 1).'; return; }
  const v = S.sampled?.length ? validateMarkers(S.markers, S.sampled) : null;
  el.innerHTML = MARKER_GROUPS.map((g) => {
    const m = S.markers[g.id];
    if (!m) return '';
    const sides = Object.entries(m).map(([s, p]) => `${s}: (${p.map((x) => x.toFixed(2)).join(', ')})`).join(' · ');
    const bad = v?.errors.filter((e) => e.group === g.id).map((e) => e.message).join('; ');
    return `<div class="mp-clip-row"><span class="mp-marker-swatch" style="background:${g.color}"></span><span class="mp-clip-name"><b>${g.label}</b> <span class="mp-clip-meta">${sides}</span></span><span class="mp-clip-meta">${g.guide}</span>${bad ? `<span class="mp-bad">${bad}</span>` : ''}</div>`;
  }).join('');
}
$('mp-auto-markers-btn')?.addEventListener('click', () => {
  if (!meshList().length) { setResult('mp-marker-result', 'Chưa có model — nhập ở Bước 1 trước.'); return; }
  if (S.markerFixMesh) { setResult('mp-marker-result', 'Đã dừng đặt marker sau 2 lần thất bại — sửa mesh trước.'); return; }
  S.markers = autoPlaceMarkers(sampledBBox(), S.height, S.sampled);
  renderMarkerList();
  updateMarkerOverlay();
  const v = validateMarkerDots();
  setResult('mp-marker-result', v?.ok
    ? `AI đã đặt ${MARKER_TOTAL} marker (7 nhóm) — kéo-thả từng marker trong viewport vào đúng vị trí giải phẫu, rồi bấm "Áp dụng marker vào rig".`
    : `AI đã đặt marker nhưng có lỗi:<br>` + v.errors.map((e) => `✗ ${e.message}`).join('<br>'));
  log(`Marker: AI tự đặt ${MARKER_TOTAL} marker.`);
});
$('mp-marker-walk-btn')?.addEventListener('click', async () => {
  if (!S.markers) { setResult('mp-marker-result', 'Chưa đặt marker — bấm "AI tự đặt marker" trước.'); return; }
  if (!S.rig) {
    setResult('mp-marker-result', 'Chưa có rig — đang Auto-Rig nhanh để xem trước đi bộ…');
    const r = await runAutoRig({ silent: true });
    if (!r.ok) { setResult('mp-marker-result', 'Auto-Rig thất bại — không xem trước được.'); return; }
  }
  const base = findClipByKind('walk');
  if (!base) return;
  const proc = scaleClipToHeight(generateProceduralClip(base), S.height, 1.0);
  if (playClip(proc)) {
    setResult('mp-marker-result', 'Đang phát 1 chu kỳ đi bộ (2 giây) — xem vai/hông: nếu vai/hông lệch là marker đặt sai, kéo lại marker rồi xem lại.');
    setTimeout(() => { S.mixer?.stopAllAction(); S.playing = false; $('mp-play-btn').textContent = '▶ Phát'; }, 2000);
  }
});
$('mp-apply-markers-btn')?.addEventListener('click', async () => {
  if (!S.markers) { setResult('mp-marker-result', 'Chưa đặt marker.'); return; }
  if (S.markerFixMesh) { setResult('mp-marker-result', 'Đã dừng đặt marker sau 2 lần thất bại — sửa mesh trước (Remesh ≤ 300.000 tris, tách phụ kiện/giáp vai, tạo lại A/T-pose).'); return; }
  const v = validateMarkers(S.markers, S.sampled);
  if (!v.ok) {
    const rec = recordMarkerAttempt(S.markerAttempts, false);
    S.markerAttempts = rec.attempts;
    $('mp-marker-attempts').textContent = `Số lần đặt lại: ${S.markerAttempts} / ${MARKER_MAX_ATTEMPTS} (đặt lại lần 2 vẫn tệ thì phải sửa mesh, không cho đặt lần 3).`;
    if (rec.action === 'fix-mesh') {
      S.markerFixMesh = true;
      $('mp-auto-markers-btn').disabled = true;
      $('mp-apply-markers-btn').disabled = true;
      setResult('mp-marker-result', `<span class="mp-bad">${rec.message}</span>`);
    } else {
      setResult('mp-marker-result', `<span class="mp-bad">${rec.message}</span><br>` + v.errors.map((e) => `✗ ${e.message}`).join('<br>') + '<br>Đang đặt lại tất cả marker…');
      S.markers = autoPlaceMarkers(sampledBBox(), S.height, S.sampled);
      renderMarkerList(); updateMarkerOverlay();
    }
    return;
  }
  const rec = recordMarkerAttempt(S.markerAttempts, true);
  S.markerAttempts = rec.attempts;
  S.markerAdjustments = JSON.parse(JSON.stringify(S.markers));
  if (S.rig) {
    const r = await runAutoRig({ silent: false });
    if (r.ok) setResult('mp-marker-result', `<span class="mp-ok">Marker đã áp: rig chạy lại với vị trí marker (${r.markerAdjusted ?? 0} khớp được chỉnh).</span>`);
  } else {
    setResult('mp-marker-result', `<span class="mp-ok">Marker hợp lệ (${v.count}/12 trong model) — sẽ áp khi bấm Auto-Rig ở Bước 3.</span>`);
  }
});
// Áp marker vào khớp rig: tìm khớp theo keyword + bên, gán vị trí marker.
function findJointForMarker(g, side, joints) {
  const cands = joints.filter((j) => g.joints.some((kw) => j.name.includes(kw)));
  if (!cands.length) return null;
  if (!g.paired) {
    for (const kw of g.joints) {
      const hit = cands.find((j) => j.name.includes(kw));
      if (hit) return hit;
    }
    return cands[0];
  }
  const sideRe = side === 'L' ? /_L|Left/ : /_R|Right/;
  return cands.find((j) => sideRe.test(j.name)) || null;
}
function applyMarkerAdjustments(joints) {
  if (!S.markerAdjustments) return 0;
  let adjusted = 0;
  for (const g of MARKER_GROUPS) {
    const m = S.markerAdjustments[g.id];
    if (!m) continue;
    for (const side of Object.keys(m)) {
      const target = findJointForMarker(g, side, joints);
      if (!target) continue;
      target.position = [...m[side]];
      adjusted++;
    }
  }
  return adjusted;
}

// ---------- BỔ SUNG 4: chẩn đoán rig 5 lỗi ----------
function renderDiag5Table() {
  const el = $('mp-diag5-body');
  if (el) el.innerHTML = RIG_DIAGNOSIS_5.map((d) => `<tr><td><b>${d.symptom}</b></td><td>${d.cause}</td><td>${d.fix}</td></tr>`).join('');
}
function collectRig5Facts() {
  const base = collectDiagnosisFacts();
  const pose = S.sampled?.length ? detectPoseStandard(S.sampled, sampledBBox(), S.height) : { standard: true };
  const sym = S.sampled?.length ? measureSymmetry(S.sampled, sampledBBox()) : { asymmetric: false };
  return { ...base, poseStandard: pose.standard, asymmetric: sym.asymmetric };
}
function renderDiag5(list, title) {
  if (!list.length) { setResult('mp-diag5-result', `<b class="mp-ok">${title}: không phát hiện lỗi nào trong 5 lỗi rig.</b>`); return; }
  setResult('mp-diag5-result', `<b>${title} — phát hiện ${list.length} lỗi:</b><br>` + list.map((d) =>
    `${d.severity === 'fail' ? '🔴' : '🟡'} <b>${d.symptom}</b><br>Nguyên nhân: ${d.cause}<br>Cách sửa: ${d.fix}<br><span class="mp-muted">Kiểm tra: ${d.check}${d.detail ? ` · ${d.detail}` : ''}</span>`).join('<br><br>'));
}
$('mp-diag5-all-btn')?.addEventListener('click', () => {
  if (!meshList().length) { setResult('mp-diag5-result', 'Chưa có model — nhập ở Bước 1 trước.'); return; }
  renderDiag5(diagnoseRig5(collectRig5Facts()), 'Chẩn đoán rig đầy đủ');
});
for (const id of ['collapse', 'asymmetric', 'tearing', 'stuck', 'floor']) {
  $(`mp-diag5-${id}-btn`)?.addEventListener('click', () => {
    if (!meshList().length) { setResult('mp-diag5-result', 'Chưa có model — nhập ở Bước 1 trước.'); return; }
    const found = diagnoseRig5(collectRig5Facts()).filter((d) => d.id === id);
    const name = RIG_DIAGNOSIS_5.find((d) => d.id === id).symptom;
    if (found.length) renderDiag5(found, `Kiểm tra: ${name}`);
    else setResult('mp-diag5-result', `<b class="mp-ok">Không phát hiện lỗi "${name}".</b>`);
  });
}
controls.addEventListener('change', updateMarkerOverlay);

// ---------- init ----------
updateT2MChars();
renderExamples();
renderClipLibrary();
renderCreditCalc();
renderTaskList();
renderErrorTables();
renderFingerCases();
renderCompareTable();
renderDiag5Table();
renderAccessoryOptions();
renderBlendOptions();
renderTaskHistory();
resizeViewport();
setTimeout(resizeViewport, 300);
log('Meshy Pipeline sẵn sàng — nhập nhân vật ở Bước 1 (hoặc bấm "Tạo nhân vật mẫu").');

// Rigbiendang adapter: lo S ra window de module inline trong tools/meshy-pipeline.html noi adapter (getPose/getRestPose/resetPose/setJointPose/runMapping/runNeckCheck/getForm).
// runTestRig: do Test Rig THO (measureTestRig, co poseChecks) cua trang —
// adapter Rigbiendang can dung nay de do that Test Rig + 14 pose (truoc
// day adapter tra null nen cong luon "khong do duoc").
window.__meshypipe = { S, runTestRig: () => measureTestRigRaw() };
