// basicaccurig.js — Basic AccuRIG page controller (tools/basicaccurig.html).
// AccuRIG tái hiện trong trình duyệt theo đúng quy trình AccuRIG thật
// (phần 4 của phân tích): Chuẩn bị mesh -> Auto-detect humanoid ->
// Auto-Rig + Skeleton -> Skin Weight -> Test Animation -> Export +
// Pipeline. KHÔNG phải phần mềm AccuRIG thật của Reallusion: deform
// skeleton (không phải control rig chuyên nghiệp), Bone Heat là xấp xỉ,
// không facial rig chi tiết, không creature/quadruped, trình duyệt
// KHÔNG xuất được FBX (chỉ GLB + BVH + script Blender).
//
// The page REUSES the stable pure modules (imported below) and writes
// only thin wiring of its own. It never edits the Animation tool's
// files, basicrig/basicai files, or accurig-core/wizard.
// Language: Vietnamese directly in this file (it does NOT use js/i18n.js).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { loadCharacterFile } from './import.js';
import { generateRig, checkNeckHeadGeometry, measureBodyProportions } from './rig.js';
import { computeNeckAutofix } from './neck-autofix.js';
import { measureTestRig, buildSamples, poseSamples, poseJointsFromRoles } from './testrig-measure.js';
import { scoreTestRig, TEST_RIG_PASS } from './testrig.js';
import { weightForFromSkin, weightForFromSegments } from './rig-autogen.js';
import { computeAutoWeights, buildAdjacency, decomposeTransform } from './auto-weights.js';
import { autoMap } from './mapping.js';
import { PACKS, generateProceduralClip, packJointsLabel, clipSeamError } from './packs.js';
import { diagnoseRig, autoFixRig } from './rig-health.js';
import { measureCollapse, buildCorrectiveKey, applyShapeKeyDeltas } from './basicai-corrective.js';
import { procClipToBVHFrames, buildBVH } from './bvh-export.js';
import { buildBlenderScript, buildWeightsJson } from './rig-blender-export.js';
import { buildManifest, downloadJson, downloadBlob, exportCharacterGLB } from './export.js';
import { buildRigOverlayData } from './rig-overlay.js';
import { paintWeights, weightsToColors } from './weight-paint.js';
import { createProgressTracker, formatElapsed } from './basicaccurig-progress.js';
import { prepChecklist, autoFixPrep } from './basicaccurig-prep.js';
import { detectHumanoid } from './basicaccurig-detect.js';
import { skeletonCoverage } from './basicaccurig-skeleton.js';
import { EXTREME_POSES, runExtremeSuite, diagnoseExtremeDetails } from './basicaccurig-extreme.js';
import { EXPORT_PRESETS, validatePreset, renameJointsToExport, presetBoneTable } from './basicaccurig-export.js';
import { mirrorJoints } from './rig-mirror.js';
import { filterFingerJoints, moveJoint } from './auto-rig-bind.js';
import {
  selectRigRegions, measureDecimateDeformation,
  addPhysicsSpring, measureSymmetryDeviation, forceSymmetry,
  filterFingersExtended, rotateThumb, setJointAxis, midpointPlace,
  applyPoseOffset, exaggeratePose, measureFootGap, fixFootGround,
  addTwistBones, measureWristTwist, measurePreserveVolume,
  maskJoints, measureMaskedDeformation,
  searchSemanticClips, SEMANTIC_SAMPLES,
} from './basicaccurig-advanced.js';
import {
  runBatchRig, RIG_PRESETS, listRigPresets, saveRigPreset, loadRigPreset,
  HAND_POSES, applyHandPose, fingerIK, footIK, applyFootRoll,
  detectClothRegion, addClothChain,
  buildAdjacency as buildMaxAdjacency, neighborWeightDeviation, blurWeights, weightPaintStroke, gradientWeights,
  snapshotPose, applySnapshotPose, savePoseFile, loadPoseFile,
  mirrorPoseJoints, posePresetTPose,
  measureProceduralLayer, extractRootMotion,
  measureBodyRatio, BODY_PRESETS, suggestBodyPreset, applyBodyPreset,
  estimateFacialBones, compareRetarget, buildReportCard, runComprehensiveCheck,
  rigSegmentsFor,
  clipPart, searchSemanticClipsFiltered, SEMANTIC_SAMPLES_10,
} from './basicaccurig-max.js';
import { fixHingeRoll } from './autorig-armaxis.js';

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- state ----------
const S = {
  file: null, object: null, stats: null,
  height: 1, feetY: 0, cx: 0, cz: 0, bbox: null,
  sampledWorld: [], sampledTriples: [], worldIndices: null, meshCount: 0,
  transformInfo: null, bakeReport: [],
  rigged: false, rig: null, rigNative: false, rigSource: null, worldJoints: {}, boneOrder: [], bones: {},
  skeleton: null, skinnedMeshes: [], skinMeshes: [],
  mapping: null, mapReport: null, testRig: null, neckFixed: false,
  prep: null, detect: null, fingerCount: 5, profile: 'standard64',
  bindMode: 'boneheat', bindReport: null,
  appliedClipIds: [], currentClip: null, playing: false,
  mixer: null, currentAction: null,
  correctiveKeys: [], extreme: null, extremeDetails: null, health: null, hingeRoll: null,
  paintMode: false, paintBone: '', exportPreset: 'unity',
  running: false, undoStack: [], markerDrag: null,
  restJoints: null, lastRigMs: null, stepTimes: {}, lastExportBytes: null,
  bakeRootMotion: false, advFlags: {}, advResults: {}, maxResults: {},
  lastReportCard: null,
};

const logLines = [];
function log(msg) {
  logLines.push(msg);
  const el = $('bac-log');
  if (el) { el.textContent = logLines.slice(-200).join('\n'); el.scrollTop = el.scrollHeight; }
}
function setStatus(msg) { const el = $('bac-status'); if (el) el.textContent = msg; }
function setResult(id, html) { const el = $(id); if (el) el.innerHTML = html; }
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ---------- viewport ----------
const container = $('bac-viewport');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
container.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x14181f);
const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 100);
camera.position.set(0.6, 1.1, 2.2);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0.55, 0);
controls.update();
const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(2, 3, 2); scene.add(key);
const fill = new THREE.DirectionalLight(0xffffff, 0.6); fill.position.set(-2, 1, -1); scene.add(fill);
const grid = new THREE.GridHelper(4, 20, 0x3a4356, 0x232a38); scene.add(grid);
const charGroup = new THREE.Group(); scene.add(charGroup);
const markerGroup = new THREE.Group(); scene.add(markerGroup); // rig overlay (dots + segments + drag spheres)
function resizeViewport() {
  const w = container.clientWidth || 800, h = container.clientHeight || 520;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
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
  const size = Math.max(S.height, 0.5);
  camera.position.set(size * 0.6, S.height * 0.9 + 0.2, size * 2.2);
  controls.target.set(0, S.height * 0.55, 0);
  controls.update();
}

// ---------- progress bar (own implementation for this page) ----------
const Prog = {
  tracker: null, total: 1, label: '', abort: null, startedAt: 0, timer: null,
  start(label, totalSteps, { cancellable = true } = {}) {
    this.stopTimer();
    this.label = label;
    this.total = totalSteps;
    this.tracker = createProgressTracker(totalSteps);
    this.tracker.start(label);
    this.startedAt = Date.now();
    this.abort = cancellable ? new AbortController() : null;
    const bar = $('bac-progress'); if (bar) bar.style.display = 'block';
    const cancelBtn = $('bac-progress-cancel');
    if (cancelBtn) { cancelBtn.disabled = !cancellable; cancelBtn.style.display = cancellable ? '' : 'none'; }
    this.paint();
    this.timer = setInterval(() => this.paint(), 250);
  },
  setStep(i, label, frac = 0) {
    if (!this.tracker) return;
    this.tracker.setStep(i, label, frac);
    this.paint();
  },
  setStepFrac(frac) { if (this.tracker) { this.tracker.setStepFrac(frac); this.paint(); } },
  paint() {
    if (!this.tracker) return;
    const s = this.tracker.snapshot();
    const pctEl = $('bac-progress-pct'), labelEl = $('bac-progress-label'),
      barEl = $('bac-progress-fill'), timeEl = $('bac-progress-time');
    if (pctEl) pctEl.textContent = `${s.pct.toFixed(0)}%`;
    if (labelEl) labelEl.textContent = `${this.label} — bước ${s.stepIndex + 1}/${this.total}: ${s.stepLabel || ''}`;
    if (barEl) barEl.style.width = `${s.pct}%`;
    if (timeEl) timeEl.textContent = `đã chạy ${s.elapsedText}${s.etaText ? ` · ${s.etaText}` : ' · chưa đo được ETA'}`;
  },
  finish(msg, pct = 100) {
    if (!this.tracker) return;
    const s = this.tracker.snapshot();
    const pctEl = $('bac-progress-pct'), labelEl = $('bac-progress-label'),
      barEl = $('bac-progress-fill'), timeEl = $('bac-progress-time');
    if (pctEl) pctEl.textContent = `${pct}%`;
    if (labelEl) labelEl.textContent = msg;
    if (barEl) barEl.style.width = `${pct}%`;
    if (timeEl) timeEl.textContent = `xong trong ${formatElapsed(s.elapsedSec)}`;
    this.stopTimer();
    this.tracker = null;
    setTimeout(() => { const bar = $('bac-progress'); if (bar) bar.style.display = 'none'; }, 4000);
  },
  stopTimer() { if (this.timer) { clearInterval(this.timer); this.timer = null; } },
  stop() { this.stopTimer(); this.tracker = null; this.abort = null; },
  isCancelled() { return !!(this.abort && this.abort.signal.aborted); },
  cancel() { if (this.abort) this.abort.abort(); },
};
$('bac-progress-cancel')?.addEventListener('click', () => { Prog.cancel(); setStatus('Đã yêu cầu hủy — dừng sau bước hiện tại…'); });

// ---------- geometry helpers (all WORLD space, consistently) ----------
const toRig = (p) => [p[0] - S.cx, p[1] - S.feetY, p[2] - S.cz];
const toWorld = (p) => [p[0] + S.cx, p[1] + S.feetY, p[2] + S.cz];
// Flat [x,y,z,...] -> [[x,y,z],...] — toRig/toWorld take TRIPLES; calling
// .map(toRig) on a flat array feeds single numbers and silently produces
// [undefined, ...] (found live: the neck check then always said "broken").
function flatToTriples(flat) {
  const t = [];
  for (let i = 0; i + 2 < flat.length; i += 3) t.push([flat[i], flat[i + 1], flat[i + 2]]);
  return t;
}
function meshList() {
  const out = [];
  charGroup.traverse((o) => { if (o.isMesh) out.push(o); });
  return out;
}
function largestMesh() {
  let best = null, bestN = 0;
  for (const m of meshList()) {
    const n = m.geometry.attributes.position?.count || 0;
    if (n > bestN) { bestN = n; best = m; }
  }
  return best;
}
function computeBBox() {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const v = new THREE.Vector3();
  for (const m of meshList()) {
    const pos = m.geometry.attributes.position;
    if (!pos) continue;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
      minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x);
      minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
      minZ = Math.min(minZ, v.z); maxZ = Math.max(maxZ, v.z);
    }
  }
  if (!Number.isFinite(minX)) return;
  S.bbox = { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
  S.cx = (minX + maxX) / 2; S.cz = (minZ + maxZ) / 2; S.feetY = minY;
  S.height = Math.max(maxY - minY, 1e-6);
}
// Sampled world positions (cap ~40000 verts) for prep/detect — the full
// geometry stays in the meshes for bind/measure. The cap must stay high:
// the neck check and the per-part confidence count verts in small balls,
// and a sparse sample undercounts them (a 39k-vert mesh sampled to 8k
// drops the neck below the usable threshold and the detect overall 68→50).
function collectWorldPositions() {
  const sampled = [], triples = [];
  const indices = [];
  let total = 0;
  for (const m of meshList()) {
    const pos = m.geometry.attributes.position;
    if (!pos) continue;
    const stride = Math.max(1, Math.floor(pos.count / 40000));
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i += stride) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
      sampled.push(v.x, v.y, v.z);
      triples.push([v.x, v.y, v.z]);
    }
    if (m.geometry.index) {
      const idx = m.geometry.index.array;
      const off = total;
      for (let i = 0; i < idx.length; i++) indices.push(off + idx[i]);
    }
    total += pos.count;
  }
  S.sampledWorld = sampled;
  S.sampledTriples = triples;
  S.worldIndices = indices.length ? indices : null;
  S.meshCount = meshList().length;
}
// Full world-space positions + indices (for measurement inputs).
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
      positions.push(v.x, v.y, v.z);
    }
    if (m.geometry.index) {
      const idx = m.geometry.index.array;
      for (let i = 0; i < idx.length; i++) indices.push(off + idx[i]);
    }
  }
  return { positions, indices: indices.length ? indices : null };
}
// rigSegments: đã chuyển sang js/basicaccurig-max.js rigSegmentsFor
// (joint→child — FIX-D). Trang này dùng bản import, không định nghĩa lại.
function worldJointsOf(joints) {
  const out = {};
  joints.forEach((j) => { out[j.name] = toWorld(j.position); });
  return out;
}

// ---------- rig overlay (dots + segments + draggable joint markers) ----------
// Draggable joints: shoulder / elbow / hip / knee (AccuRIG lets you drag
// exactly these on the viewport). The marker sphere is bigger than the dot
// so it is easy to grab on a phone.
const DRAGGABLE = /Shoulder|ForeArm|UpLeg|Leg$/;
function updateOverlay() {
  while (markerGroup.children.length) markerGroup.remove(markerGroup.children[0]);
  if (!S.rig) return;
  const data = buildRigOverlayData(S.rig.joints.map((j) => ({ ...j, position: toWorld(j.position) })));
  const dotGeo = new THREE.BufferGeometry();
  const dotPos = new Float32Array(data.points.length * 3);
  const dotCol = new Float32Array(data.points.length * 3);
  const cRoot = new THREE.Color(0xffd23f), cJoint = new THREE.Color(0xffa500);
  data.points.forEach((p, i) => {
    dotPos[i * 3] = p.position[0]; dotPos[i * 3 + 1] = p.position[1]; dotPos[i * 3 + 2] = p.position[2];
    const c = p.isRoot ? cRoot : cJoint;
    dotCol[i * 3] = c.r; dotCol[i * 3 + 1] = c.g; dotCol[i * 3 + 2] = c.b;
  });
  dotGeo.setAttribute('position', new THREE.BufferAttribute(dotPos, 3));
  dotGeo.setAttribute('color', new THREE.BufferAttribute(dotCol, 3));
  const dots = new THREE.Points(dotGeo, new THREE.PointsMaterial({ size: 0.02, vertexColors: true, depthTest: false, transparent: true }));
  dots.renderOrder = 999;
  markerGroup.add(dots);
  if (data.segments.length) {
    const segPos = new Float32Array(data.segments.length * 6);
    data.segments.forEach((s, i) => {
      segPos[i * 6] = s.a[0]; segPos[i * 6 + 1] = s.a[1]; segPos[i * 6 + 2]; segPos[i * 6 + 3] = s.b[0]; segPos[i * 6 + 4] = s.b[1]; segPos[i * 6 + 5] = s.b[2];
    });
    const segGeo = new THREE.BufferGeometry();
    segGeo.setAttribute('position', new THREE.BufferAttribute(segPos, 3));
    const lines = new THREE.LineSegments(segGeo, new THREE.LineBasicMaterial({ color: 0x00e5ff, depthTest: false, transparent: true }));
    lines.renderOrder = 998;
    markerGroup.add(lines);
  }
  // Draggable marker spheres.
  for (const j of S.rig.joints) {
    if (!DRAGGABLE.test(j.name)) continue;
    const wp = toWorld(j.position);
    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.022, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xffa500, depthTest: false, transparent: true, opacity: 0.9 }),
    );
    sphere.position.set(wp[0], wp[1], wp[2]);
    sphere.renderOrder = 1000;
    sphere.userData.jointName = j.name;
    markerGroup.add(sphere);
  }
}
function clearCharacter() {
  while (charGroup.children.length) charGroup.remove(charGroup.children[0]);
  while (markerGroup.children.length) markerGroup.remove(markerGroup.children[0]);
  Object.assign(S, {
    rig: null, rigNative: false, rigSource: null, worldJoints: {}, boneOrder: [], bones: {}, skeleton: null,
    skinnedMeshes: [], skinMeshes: [], mapping: null, mapReport: null,
    testRig: null, neckFixed: false, prep: null, detect: null,
    bindReport: null, appliedClipIds: [], currentClip: null, playing: false,
    correctiveKeys: [], extreme: null, extremeDetails: null, health: null, hingeRoll: null, undoStack: [],
    bakeReport: [], transformInfo: null,
  });
  if (S.mixer) { S.mixer.stopAllAction(); S.mixer = null; }
  $('bac-play-btn').textContent = '▶ Phát';
}

// ---------- Step 1: import ----------
async function onImportFile(file) {
  if (!file) return;
  // M2 (kiểm thử liên tục): khóa nút "Tự sửa cổ" trong lúc import.
  // Trước đây S.running không được set khi nhập file nên bấm "Tự sửa cổ"
  // lúc đang nhập thì handler return lặng lẽ (lần đầu: S.object null;
  // nhập lại: S.object vẫn là file cũ).
  S.running = true;
  updateButtons();
  try {
    setStatus(`Đang nhập ${file.name}…`);
    const { object, stats } = await loadCharacterFile(file);
    clearCharacter();
    S.file = file; S.object = object; S.stats = stats;
    S.rigged = stats.skinnedMeshes > 0 && stats.bones.length >= 15;
    if (!S.rigged) {
      // Bake transforms into the geometry (Blender Ctrl+A): mesh-only files.
      // Capture the ORIGINAL transform first — the prep checklist measures
      // it (a mesh that still has scale/rotation in its matrix is a FAIL).
      const meshes = [];
      object.traverse((o) => { if (o.isMesh && !o.isSkinnedMesh) meshes.push(o); });
      for (const m of meshes) {
        m.updateWorldMatrix(true, false);
        const mw = m.matrixWorld.clone();
        if (!S.transformInfo) S.transformInfo = decomposeTransform(mw.elements);
        const p = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
        mw.decompose(p, q, sc);
        const e = new THREE.Euler().setFromQuaternion(q);
        S.bakeReport.push({ scale: [sc.x, sc.y, sc.z], rot: [e.x, e.y, e.z] });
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
      S.transformInfo = null; // rigged file: transform lives in the bones
    }
    charGroup.updateMatrixWorld(true);
    computeBBox();
    collectWorldPositions();
    frameCamera();
    resizeViewport();
    const neck = checkNeckHeadGeometry(S.sampledTriples.map(toRig), S.height);
    setStatus(`${file.name} — ${stats.verts.toLocaleString()} đỉnh · ${stats.tris.toLocaleString()} tris · cao ${S.height.toFixed(2)} m${S.rigged ? ` · đã rig (${stats.bones.length} xương)` : ' · chưa rig'}`);
    setResult('bac-step1-result',
      `<b>Đã nhập ${file.name}</b> (${stats.meshes} mesh, ${stats.verts.toLocaleString()} đỉnh, ${stats.tris.toLocaleString()} tris, cao ${S.height.toFixed(2)} m).<br>` +
      (S.rigged
        ? `File đã rig sẵn — giữ nguyên ${stats.bones.length} xương gốc. Trang này rig lại từ đầu chỉ khi bạn bấm Auto-Rig ở Bước 3.`
        : `Chưa rig. Cổ/đầu: ${neck.usable ? `đủ hình học (cổ tối đa ${neck.neck.max} đỉnh, đầu ${neck.head.max})` : 'THIẾU — bấm “Tự sửa cổ” để thêm cổ rồi mới rig.'}`) +
      `<br>Bấm “Tự kiểm tra 15 điểm” để xem mesh có đủ sạch để rig không.`);
    log(`Bước 1: nhập ${file.name} (${stats.verts} đỉnh, ${stats.tris} tris, cao ${S.height.toFixed(2)}m${S.rigged ? ', đã rig' : ''}).`);
    updateButtons();
  } catch (err) {
    setStatus('Lỗi nhập file');
    setResult('bac-step1-result', 'Không nhập được file: ' + esc(err.message));
    console.error(err);
  } finally {
    // M2: mở khóa lại nút sau khi nhập xong (cả khi nhập lỗi — trước đây
    // nhánh lỗi không gọi updateButtons nên nút giữ trạng thái cũ).
    S.running = false;
    updateButtons();
  }
}
$('bac-import-file')?.addEventListener('change', (e) => { const f = e.target.files?.[0]; if (f) onImportFile(f); });
$('bac-import-btn')?.addEventListener('click', () => $('bac-import-file').click());

// ---------- neck auto-fix (adds hidden geometry, same as the Animation tool) ----------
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
async function ensureNeck() {
  if (S.rigged) return { needed: false, fixed: false };
  // Neck geometry is measured on the FULL mesh, not the sampled positions:
  // the neck ball holds ~300 verts and a sparse sample drops it below the
  // usable threshold (found live: sampled check called a good neck broken).
  const fullRig = flatToTriples(collectMeasureGeometry().positions).map(toRig);
  const neck = checkNeckHeadGeometry(fullRig, S.height);
  if (neck.usable) return { needed: false, fixed: false, neck };
  const fix = computeNeckAutofix(fullRig, S.height);
  if (!fix.ok) return { needed: true, fixed: false, reason: fix.reason, neck };
  addNeckFixMesh(fix);
  S.neckFixed = true;
  charGroup.updateMatrixWorld(true);
  computeBBox();
  collectWorldPositions();
  const after = checkNeckHeadGeometry(flatToTriples(collectMeasureGeometry().positions).map(toRig), S.height);
  return { needed: true, fixed: true, fix, neck: after };
}

// ---------- Step 1: 15-point prep checklist ----------
function prepInput() {
  return {
    positions: S.sampledWorld, height: S.height, bbox: S.bbox,
    indices: S.worldIndices, meshes: S.meshCount,
    transform: S.transformInfo, sampled: true,
  };
}
function statusBadge(s) {
  return s === 'pass' ? '<span class="bac-pass">ĐẠT</span>' : s === 'warn' ? '<span class="bac-warn">CẢNH BÁO</span>' : '<span class="bac-fail">LỖI</span>';
}
function renderPrep(res) {
  const rows = res.checks.map((c) =>
    `<tr><td>${esc(c.label)}</td><td>${statusBadge(c.status)}</td><td>${esc(c.detail)}${c.fix ? `<br><span class="bac-muted">Sửa: ${esc(c.fix)}</span>` : ''}</td></tr>`).join('');
  setResult('bac-step1-result',
    `<b>Tự kiểm tra 15 điểm:</b> ${res.passed} ĐẠT · ${res.warned} CẢNH BÁO · ${res.failed} LỖI.` +
    (res.failed ? `<br><span class="bac-fail">Có ${res.failed} lỗi — sửa theo gợi ý từng dòng (hoặc bấm “Tự sửa được gì thì sửa”) rồi kiểm tra lại.</span>` : res.warned ? '<br>CẢNH BÁO không chặn rig — nhưng nên xem qua.' : '<br><span class="bac-pass">Mesh sạch — rig được ngay.</span>') +
    `<table class="bac-table"><tr><th>Điểm kiểm tra</th><th>Kết quả</th><th>Chi tiết + cách sửa</th></tr>${rows}</table>`);
}
async function runPrep() {
  if (!S.object) { setResult('bac-step1-result', 'Chưa nhập nhân vật.'); return null; }
  const res = prepChecklist(prepInput());
  S.prep = res;
  renderPrep(res);
  log(`Bước 1: prep checklist ${res.passed}/15 ĐẠT, ${res.warned} CẢNH BÁO, ${res.failed} LỖI.`);
  return res;
}
$('bac-prep-btn')?.addEventListener('click', () => { if (!S.running) runPrep(); });
$('bac-autofix-btn')?.addEventListener('click', async () => {
  if (!S.object || S.running) return;
  S.running = true;
  Prog.start('Tự sửa mesh', 2, { cancellable: false });
  try {
    Prog.setStep(0, 'Tính scale + origin…', 0.5);
    const geo = collectMeasureGeometry();
    // autoFixPrep works on world positions + bbox; its returned flat array
    // is 1:1 with the concatenated mesh vertices (same order as collected).
    const fixed = autoFixPrep({ positions: geo.positions, height: S.height, bbox: S.bbox });
    Prog.setStep(1, 'Ghi lại vào geometry…', 0.5);
    let vi = 0;
    for (const m of meshList()) {
      const pos = m.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        pos.setXYZ(i, fixed.positions[vi * 3], fixed.positions[vi * 3 + 1], fixed.positions[vi * 3 + 2]);
        vi++;
      }
      pos.needsUpdate = true;
      m.geometry.computeVertexNormals();
      m.geometry.computeBoundingSphere();
    }
    charGroup.updateMatrixWorld(true);
    computeBBox();
    collectWorldPositions();
    frameCamera();
    const res = await runPrep();
    setResult('bac-step1-result',
      `<b>Đã tự sửa:</b> ${fixed.applied.length ? fixed.applied.map(esc).join('<br>') : 'không có gì cần sửa.'}<br>` +
      `Chiều cao sau sửa: ${fixed.heightAfter.toFixed(2)} m (scale ×${fixed.scale.toFixed(3)}).` +
      (res ? `<br> Kiểm tra lại: ${res.passed}/15 ĐẠT · ${res.warned} CẢNH BÁO · ${res.failed} LỖI.` : ''));
    log(`Bước 1: tự sửa — ${fixed.applied.join(' | ') || 'không có gì cần sửa'}.`);
    Prog.finish('Đã tự sửa mesh.', 100);
  } catch (err) {
    setResult('bac-step1-result', 'Tự sửa lỗi: ' + esc(err.message));
    Prog.finish('Tự sửa lỗi.', 0);
  } finally { S.running = false; updateButtons(); }
});
$('bac-neckfix-btn')?.addEventListener('click', async () => {
  // M2: không return lặng lẽ — nút đã bị disable lúc đang nhập, nhưng nếu
  // vẫn bấm được qua đường khác thì báo rõ thay vì im lặng.
  if (S.running) { setResult('bac-step1-result', 'Đang nhập file — chờ nhập xong rồi bấm lại “Tự sửa cổ”.'); return; }
  if (!S.object) return;
  S.running = true;
  Prog.start('Tự sửa cổ', 1, { cancellable: false });
  try {
    Prog.setStep(0, 'Đo hình học cổ + thêm cổ…', 0.5);
    const r = await ensureNeck();
    if (!r.needed) setResult('bac-step1-result', 'Cổ đã đủ hình học — không cần sửa.');
    else if (r.fixed) setResult('bac-step1-result', `Đã thêm cổ: +${r.fix.addedVerts} đỉnh (cổ tối thiểu ${r.fix.minCount}). Chạy lại “Tự kiểm tra 15 điểm” rồi sang Bước 2.`);
    else setResult('bac-step1-result', `Không sửa được cổ: ${esc(r.reason || 'không rõ lý do')} — kiểm tra lại tư thế/mesh ở Bước 1.`);
    log(`Bước 1: tự sửa cổ — needed=${r.needed} fixed=${r.fixed}.`);
    Prog.finish(r.fixed || !r.needed ? 'Đã xử lý cổ.' : 'Không sửa được cổ.', r.fixed || !r.needed ? 100 : 0);
  } catch (err) {
    setResult('bac-step1-result', 'Tự sửa cổ lỗi: ' + esc(err.message));
    Prog.finish('Tự sửa cổ lỗi.', 0);
  } finally { S.running = false; updateButtons(); }
});

// ---------- Step 2: humanoid auto-detect ----------
function renderDetect(d) {
  if (d.refuse) {
    const quad = d.quadruped;
    setResult('bac-step2-result',
      `<div class="bac-refuse"><b>⛔ TỪ CHỐI — không phải humanoid.</b><br>${esc(d.reason)}<br><br><b>Gợi ý:</b> ${esc(d.suggestion)}</div>` +
      `<br>Độ tin cậy trung bình: ${d.overall}% · Hướng: ${esc(d.facing?.facing || '?')} · Tư thế: ${esc(d.pose?.pose || '?')}` +
      (quad ? `<br>Quadruped: tỉ lệ dài/cao ${quad.ratio?.toFixed(2) ?? '?'}${quad.reason ? ` — ${esc(quad.reason)}` : ''}` : ''));
    log(`Bước 2: TỪ CHỐI (${d.kind}) — ${d.reason}`);
    return;
  }
  const rows = Object.values(d.confidence).map((c) =>
    `<tr><td>${esc(c.label)}</td><td>${c.count} đỉnh</td><td><span class="bac-confbar"><span style="width:${c.confidence}%"></span></span> ${c.confidence}%</td></tr>`).join('');
  setResult('bac-step2-result',
    `<b>Humanoid — độ tin cậy trung bình ${d.overall}%.</b> Hướng mặt: ${esc(d.facing?.facing || '?')} (tin cậy ${d.facing?.confidence ?? '?'}) · Tư thế: ${esc(d.pose?.pose || '?')} (góc tay ${d.pose?.armAngleDeg ?? '?'}°) · Đối xứng: ${d.symmetry?.ok ? 'ổn' : 'lệch — ' + esc(d.symmetry?.warning || '')}` +
    `<table class="bac-table"><tr><th>Bộ phận</th><th>Đỉnh gần khớp</th><th>Độ tin cậy</th></tr>${rows}</table>` +
    `<p class="bac-note">Độ tin cậy đo bằng số đỉnh gần điểm khớp kỳ vọng (80+ đỉnh = 100%) — giống cách trang thật báo Torso 95%, Fingers 15%…</p>`);
  log(`Bước 2: humanoid, overall=${d.overall}%, facing=${d.facing?.facing}, pose=${d.pose?.pose}.`);
}
async function runDetect() {
  if (!S.object) { setResult('bac-step2-result', 'Chưa nhập nhân vật.'); return null; }
  const d = detectHumanoid(S.sampledWorld, S.sampledTriples, S.height, S.bbox);
  S.detect = d;
  renderDetect(d);
  updateButtons();
  return d;
}
$('bac-detect-btn')?.addEventListener('click', () => { if (!S.running) runDetect(); });

// ---------- Step 3: Auto-Rig + Skeleton ----------
function computeMapping() {
  const map = autoMap(S.boneOrder);
  S.mapping = map.map;
  S.mapReport = map;
  return map;
}
// Fix #2 — nhận rig gốc của file làm S.rig (không tạo rig mới, không phá
// rig gốc). Trả về cùng dạng kết quả như runAutoRig để batch/test dùng chung.
// ---------- Hinge roll: ĐO + BÁO CÁO, KHÔNG áp dụng (FIX-D) ----------
// fixHingeRoll (js/autorig-armaxis.js) tính rest quats để mọi trục bản
// lề đạt |dot| ≥ 0.9995 mà KHÔNG dời vị trí khớp. Trang này CHỈ đo +
// báo cáo (trước/sau) — CHƯA áp dụng restQuats vào rig và CHƯA compose
// vào clip: đường phát clip của trang dùng THREE.AnimationMixer +
// track tuyệt đối (procClipToThreeClip), áp restQuats sẽ bị track ghi đè
// mỗi frame và lệch boneInverses → mesh xoắn khi phát. Áp dụng thật cần
// kiểm trình duyệt (áp ở Bind + compose track, đo wrist travel + elbow
// drift trên clip Walk trước/sau) — xem docs/BASICACCURIG-DEFORM.md §4.
function facingVector() {
  const f = S.detect?.facing?.facing;
  if (f === '-Z') return [0, 0, -1];
  return [0, 0, 1]; // '+Z' hoặc unknown → mặc định +Z
}
function hingeRollNote(joints) {
  try {
    const r = fixHingeRoll(joints, facingVector());
    S.hingeRoll = { before: r.before, after: r.after, corrections: r.corrections, issues: r.issues, applied: false };
    if (!r.before.joints.length) return '';
    const lowBefore = r.before.joints.filter((x) => !x.pass);
    const lowAfter = r.after.joints.filter((x) => !x.pass);
    const wb = r.before.joints.reduce((a, x) => (x.dot < a.dot ? x : a), r.before.joints[0]);
    log(`Bước 3: hinge roll — ${lowBefore.length} khớp |dot| < 0.9995 trước sửa (xấu nhất ${wb.joint} ${wb.dot}) → ${lowAfter.length} sau sửa (sửa roll ${r.corrections.length} khớp, vị trí khớp không đổi, chưa áp dụng).`);
    return `<br><span class="bac-note">Trục bản lề (ngưỡng |dot| ≥ 0.9995): ${lowBefore.length} khớp dưới ngưỡng trước khi sửa roll (xấu nhất ${esc(wb.joint)} ${wb.dot}) → ${lowAfter.length} khớp sau khi sửa roll. Chỉ ĐO + BÁO CÁO — chưa áp dụng rest roll vào rig (đường phát clip mixer dùng track tuyệt đối; cần kiểm trình duyệt trước — xem docs §4).</span>`;
  } catch (e) {
    return '';
  }
}

function adoptNativeRig() {
  const v = new THREE.Vector3();
  const joints = [];
  const worldJoints = {};
  for (const name of S.boneOrder) {
    const b = S.bones[name];
    if (!b) continue;
    b.getWorldPosition(v);
    worldJoints[name] = [v.x, v.y, v.z];
    joints.push({ name, parent: (b.parent && b.parent.isBone) ? b.parent.name : null, position: toRig([v.x, v.y, v.z]) });
  }
  const rig = { joints, jointCount: joints.length, profile: 'native', variantLabel: 'Rig gốc của file', adapted: null };
  S.rig = rig;
  S.rigNative = true;
  S.rigSource = 'native';
  S.restJoints = joints.map((j) => ({ ...j, position: [...j.position] }));
  S.worldJoints = worldJoints;
  S.undoStack = [];
  const map = computeMapping();
  const cov = skeletonCoverage(rig.joints);
  updateOverlay();
  fillPaintBoneSelect();
  const hingeNote = hingeRollNote(joints);
  setResult('bac-step3-result',
    `<b>Giữ nguyên rig gốc của file</b> — ${rig.jointCount} xương (không tạo rig mới, không phá rig gốc).<br>` +
    `Phủ skeleton chuẩn AccuRIG ${cov.covered}/${cov.total}${cov.missing.length ? ` (thiếu: ${cov.missing.join(', ')})` : ''}.<br>` +
    `Mapping: ${map.summary || `${map.mapped}/${map.total}`} (vai trò chưa map: ${(map.unresolved || []).map((u) => u.role || u).join(', ') || 'không có'}).<br>` +
    `Marker cam trên viewport chỉ để XEM — kéo chỉnh khớp chỉ có tác dụng trên rig tự tạo. Muốn rig lại từ đầu, bấm “Rig lại từ đầu” (sẽ thay rig gốc bằng rig ${S.profile}).<br>` +
    `Bấm “Calibrate” để chạy 14 tư thế kiểm tra, rồi sang Bước 4 Bind (file đã bind sẵn — Bind sẽ chỉ kiểm tra weight gốc).` +
    hingeNote);
  log(`Bước 3: giữ rig gốc — ${rig.jointCount} xương, coverage ${cov.covered}/${cov.total}, mapping ${map.mapped}/${map.total}.`);
  updateButtons();
  return { profileId: 'native', joints: rig.jointCount, coverage: cov, mapping: map, native: true };
}
async function runAutoRig(opts = {}) {
  if (!S.object) { setResult('bac-step3-result', 'Chưa nhập nhân vật.'); return null; }
  if (S.detect?.refuse) {
    setResult('bac-step3-result', `Không rig được — Bước 2 đã TỪ CHỐI: ${esc(S.detect.reason)}`);
    return null;
  }
  if (S.running) return null;
  S.running = true;
  const quiet = !!opts.quiet; // batch rig drives its own progress bar
  const profileId = opts.profileId || S.profile;
  const fingerCount = opts.fingerCount != null ? opts.fingerCount : S.fingerCount;
  if (S.rigged && !opts.force) {
    // Fix #2 — GIỮ RIG GỐC: file đã rig sẵn thì Auto-Rig mặc định KHÔNG
    // tạo rig mới (trước đây âm thầm thay rig gốc bằng rig tỉ lệ cố định
    // lệch 44–291 mm). Batch (quiet) cũng giữ gốc, không dừng hỏi.
    try { return adoptNativeRig(); }
    finally { S.running = false; }
  }
  if (!quiet) Prog.start('Auto-Rig', 4, { cancellable: false });
  try {
    if (!quiet) Prog.setStep(0, 'Kiểm tra + sửa cổ nếu cần…', 0);
    const neck = await ensureNeck();
    if (neck.needed && !neck.fixed) {
      setResult('bac-step3-result', `Không rig được — cổ lỗi và không tự sửa được: ${esc(neck.reason || '')}. Quay lại Bước 1.`);
      if (!quiet) Prog.finish('Không rig được — lỗi cổ.', 0);
      return null;
    }
    if (!quiet) Prog.setStep(1, `Tạo skeleton ${profileId}…`, 0);
    const tRigStart = performance.now();
    // Fix #2 — đo tỉ lệ thật để BÁO CÁO (không dùng để đặt khớp): phép đo
    // tay sai tới 0.15H trên file áo dài/chibi (nv2: đo 0.501H, thật
    // 0.354H — ống tay đo trúng vạt áo choàng) nên dùng sẽ LÀM LỆCH tay
    // (nv2: lệch trung bình 68.7 → 84.4 mm; boss1 thì tốt hơn
    // 152.2 → 99.8 mm). Chưa có cách chọn tự động đáng tin (2 proxy
    // khoảng-cách-tới-đỉnh đều chọn sai trên boss1) nên rig vẫn đặt bằng
    // tỉ lệ cố định đã kiểm; số đo hiện ở đây + docs/BASICACCURIG-DEFORM.md §4.
    let measuredNote = '';
    try {
      const yLong = S.height >= 1.2 * Math.max(S.bbox.max[0] - S.bbox.min[0], S.bbox.max[2] - S.bbox.min[2]);
      const mp = measureBodyProportions(S.sampledTriples, null, yLong ? { upAxis: 'y' } : {});
      if (mp?.measured) {
        const probe = generateRig(profileId, S.height, { proportions: mp });
        const pct = (v) => (v != null ? (v * 100).toFixed(0) + '%H' : '?');
        measuredNote = `<br><span class="bac-note">Đo tỉ lệ thật: vai ${pct(mp.shoulderYFrac)} · hông ${pct(mp.hipYFrac)} · tay ${pct(mp.armLenFrac)} · chân ${pct(mp.legLenFrac)} → dạng “${esc(probe.variantLabel)}”. Chưa dùng để đặt khớp (đo tay chưa tin được trên file áo dài/chibi).</span>`;
        log(`Bước 3: đo tỉ lệ thật — vai ${pct(mp.shoulderYFrac)}, hông ${pct(mp.hipYFrac)}, tay ${pct(mp.armLenFrac)}, chân ${pct(mp.legLenFrac)}, dạng ${probe.variantLabel} (chỉ báo cáo, chưa dùng đặt khớp).`);
      }
    } catch (e) { measuredNote = ''; }
    let rig = generateRig(profileId, S.height);
    if (fingerCount !== 5) {
      // 0/3/5: filter có sẵn; 4/6: bản mở rộng (4 = bỏ Pinky, 6 = thêm ngón Extra).
      const f = (fingerCount === 4 || fingerCount === 6)
        ? filterFingersExtended(rig.joints, fingerCount)
        : filterFingerJoints(rig.joints, fingerCount);
      rig = { ...rig, joints: f.joints, jointCount: f.joints.length };
      log(`Bước 3: bỏ ${f.removed.length} khớp ngón (chọn ${fingerCount} ngón)${f.added?.length ? `, thêm ${f.added.length} khớp ngón phụ` : ''}.`);
    }
    S.lastRigMs = Math.round(performance.now() - tRigStart);
    S.stepTimes = { rig: S.lastRigMs };
    S.restJoints = rig.joints.map((j) => ({ ...j, position: [...j.position] }));
    S.rig = rig;
    S.rigNative = false;
    S.rigSource = 'generated';
    S.profile = profileId;
    S.fingerCount = fingerCount;
    S.worldJoints = worldJointsOf(rig.joints);
    S.boneOrder = rig.joints.map((j) => j.name);
    S.undoStack = [];
    const hingeNote = hingeRollNote(rig.joints);
    if (!quiet) Prog.setStep(2, 'Mapping 23 vai trò giải phẫu…', 0.5);
    const map = computeMapping();
    const cov = skeletonCoverage(rig.joints);
    if (!quiet) Prog.setStep(3, 'Cập nhật viewport…', 0.8);
    updateOverlay();
    fillPaintBoneSelect();
    setResult('bac-step3-result',
      `<b>Đã tạo rig ${profileId}</b> — ${rig.jointCount} xương, phủ skeleton chuẩn AccuRIG ${cov.covered}/${cov.total}${cov.missing.length ? ` (thiếu: ${cov.missing.join(', ')})` : ''}.<br>` +
      `Mapping: ${map.summary || `${map.mapped}/${map.total}`} (vai trò chưa map: ${(map.unresolved || []).map((u) => u.role || u).join(', ') || 'không có'}).<br>` +
      `Kéo các chấm cam trên viewport để chỉnh vai/khuỷu/hông/gối (Undo + Reset + mirror ở trên). Bấm “Calibrate” để chạy 14 tư thế kiểm tra, rồi sang Bước 4 Bind.` +
      measuredNote + hingeNote);
    log(`Bước 3: Auto-Rig ${profileId} — ${rig.jointCount} xương, coverage ${cov.covered}/${cov.total}, mapping ${map.mapped}/${map.total}.`);
    if (!quiet) Prog.finish(`Đã tạo rig ${profileId} — ${rig.jointCount} xương.`, 100);
    updateButtons();
    return { profileId, joints: rig.jointCount, coverage: cov, mapping: map };
  } catch (err) {
    setResult('bac-step3-result', 'Auto-Rig lỗi: ' + esc(err.message));
    if (!quiet) Prog.finish('Auto-Rig lỗi.', 0);
    return null;
  } finally { S.running = false; }
}
$('bac-autorig-btn')?.addEventListener('click', () => runAutoRig());
$('bac-autorig-force-btn')?.addEventListener('click', () => runAutoRig({ force: true }));
$('bac-profile-select')?.addEventListener('change', (e) => { S.profile = e.target.value; });
$('bac-finger-select')?.addEventListener('change', (e) => { S.fingerCount = parseInt(e.target.value, 10); });

// Marker drag (pointer events on the viewport canvas).
const raycaster = new THREE.Raycaster();
const pointerNDC = new THREE.Vector2();
let dragPlane = null;
function markerAt(clientX, clientY) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointerNDC.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(pointerNDC, camera);
  const hits = raycaster.intersectObjects(markerGroup.children.filter((o) => o.userData.jointName), false);
  return hits.length ? hits[0] : null;
}
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (S.paintMode) return; // paint mode owns pointerdown
  if (!S.rig) return;
  if (S.rigNative) return; // Fix #2: rig gốc — marker chỉ để xem, kéo sẽ lệch khỏi xương thật.
  const hit = markerAt(e.clientX, e.clientY);
  if (!hit) return;
  const name = hit.object.userData.jointName;
  S.undoStack.push(S.rig.joints.map((j) => ({ name: j.name, position: [...j.position] })));
  if (S.undoStack.length > 20) S.undoStack.shift();
  const normal = new THREE.Vector3();
  camera.getWorldDirection(normal);
  dragPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, hit.object.position);
  S.markerDrag = { name, plane: dragPlane };
  controls.enabled = false;
  renderer.domElement.setPointerCapture(e.pointerId);
  setStatus(`Đang kéo khớp ${name} — thả chuột để xong (mirror tự động).`);
});
renderer.domElement.addEventListener('pointermove', (e) => {
  if (!S.markerDrag) return;
  const rect = renderer.domElement.getBoundingClientRect();
  pointerNDC.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(pointerNDC, camera);
  const pt = new THREE.Vector3();
  if (!raycaster.ray.intersectPlane(S.markerDrag.plane, pt)) return;
  const rigPos = toRig([pt.x, pt.y, pt.z]);
  const res = moveJoint(S.rig.joints, S.markerDrag.name, rigPos, { mirror: true, centerX: 0 });
  S.rig = { ...S.rig, joints: res.joints };
  S.worldJoints = worldJointsOf(S.rig.joints);
  updateOverlay();
});
renderer.domElement.addEventListener('pointerup', () => {
  if (!S.markerDrag) return;
  const name = S.markerDrag.name;
  S.markerDrag = null;
  controls.enabled = true;
  updateOverlay();
  setStatus(`Đã chỉnh khớp ${name}${S.skinnedMeshes.length ? ' — đã Bind, bấm Bind lại ở Bước 4 để áp dụng.' : '.'}`);
  log(`Bước 3: kéo khớp ${name} (mirror tự động).`);
});
$('bac-undo-btn')?.addEventListener('click', () => {
  const prev = S.undoStack.pop();
  if (!prev || !S.rig) { setStatus('Không có gì để Undo.'); return; }
  S.rig = { ...S.rig, joints: prev.map((j) => ({ ...(S.rig.joints.find((x) => x.name === j.name) || {}), name: j.name, position: [...j.position] })) };
  S.worldJoints = worldJointsOf(S.rig.joints);
  updateOverlay();
  setStatus('Đã Undo 1 bước chỉnh khớp.');
});
$('bac-reset-btn')?.addEventListener('click', () => {
  if (!S.rig) return;
  runAutoRig({ profileId: S.profile, fingerCount: S.fingerCount });
});
$('bac-mirror-btn')?.addEventListener('click', () => {
  if (!S.rig) { setResult('bac-step3-result', 'Chưa có rig.'); return; }
  if (S.rigNative) { setResult('bac-step3-result', 'Rig gốc của file — mirror chỉ có tác dụng trên rig tự tạo. Bấm “Rig lại từ đầu” rồi mirror.'); return; }
  S.undoStack.push(S.rig.joints.map((j) => ({ name: j.name, position: [...j.position] })));
  const out = mirrorJoints(S.rig.joints, 0);
  S.rig = { ...S.rig, joints: out.joints || out };
  S.worldJoints = worldJointsOf(S.rig.joints);
  updateOverlay();
  setResult('bac-step3-result', `Đã mirror trái ↔ phải (chênh lệch lớn nhất trước mirror ${out.maxBefore != null ? out.maxBefore.toFixed(3) : '?'} m).`);
  log('Bước 3: mirror joints trái ↔ phải.');
});

// Calibrate: run the real 14 Test Rig poses as a joint-placement check.
function measureInputForRig(joints, segments) {
  const geo = collectMeasureGeometry();
  const posByName = {};
  joints.forEach((j) => { posByName[j.name] = j.position; });
  return {
    positions: geo.positions, indices: geo.indices,
    joints, segments, jointNames: joints.map((j) => j.name),
    // jointPositions is REQUIRED by measureTestRig's 14 pose checks and
    // by the inside/symmetry score categories: without it every pose
    // fails with "missing bone" and the score drops (found live: batch
    // Test Rig reported 0/14 poses, 75/100 instead of 13/14, 83/100).
    jointPositions: posByName,
    height: S.height, feetMinY: S.feetY, mapping: S.mapping || null,
  };
}
function testRigInput() {
  const mesh = largestMesh();
  if (!mesh) return null;
  if (mesh.isSkinnedMesh && S.skeleton) {
    const pos = mesh.geometry.attributes.position;
    const flat = new Float64Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) { flat[i * 3] = pos.getX(i); flat[i * 3 + 1] = pos.getY(i); flat[i * 3 + 2] = pos.getZ(i); }
    const si = mesh.geometry.attributes.skinIndex.array;
    const sw = mesh.geometry.attributes.skinWeight.array;
    return {
      positions: Array.from(flat),
      indices: mesh.geometry.index ? Array.from(mesh.geometry.index.array) : null,
      jointPositions: S.worldJoints, jointNames: S.boneOrder,
      height: S.height, feetMinY: S.feetY,
      skinJoints: si, skinWeights: sw,
    };
  }
  if (!S.rig) return null;
  const segs = rigSegmentsFor(S.rig.joints, S.worldJoints);
  return measureInputForRig(S.rig.joints, segs);
}
function poseTableHTML(m) {
  if (!m?.poseChecks?.results) return '';
  const rows = m.poseChecks.results.map((p) =>
    `<tr><td>${esc(p.label || p.id)}</td><td>${p.p95 != null ? p.p95.toFixed(2) + '×' : '?'}</td><td>${p.max != null ? p.max.toFixed(2) + '×' : '?'}</td><td>${p.passed ? '<span class="bac-pass">ĐẠT</span>' : '<span class="bac-fail">LỖI</span>'}</td></tr>`).join('');
  return `<table class="bac-table"><tr><th>Tư thế</th><th>p95</th><th>Tối đa</th><th>Kết quả</th></tr>${rows}</table>`;
}
async function runCalibrate() {
  if (!S.rig && !S.rigged) { setResult('bac-step3-result', 'Chưa có rig — chạy Auto-Rig trước.'); return null; }
  const input = testRigInput();
  if (!input) { setResult('bac-step3-result', 'Không đo được — chưa có mesh/rig.'); return null; }
  Prog.start('Calibrate — 14 tư thế', 1, { cancellable: false });
  try {
    Prog.setStep(0, 'Đo 14 tư thế…', 0.5);
    await sleep(0);
    const m = measureTestRig(input);
    const poses = m.poseChecks?.results || [];
    const passed = poses.filter((p) => p.passed).length;
    setResult('bac-step3-result',
      `<b>Calibrate — 14 tư thế kiểm tra khớp:</b> ${passed}/${poses.length} ĐẠT.` +
      (passed < poses.length ? '<br><span class="bac-warn">Tư thế LỖI thường do khớp vai/khuỷu/hông/gối đặt lệch — kéo marker ở trên rồi Calibrate lại, hoặc sửa weight ở Bước 4.</span>' : '<br><span class="bac-pass">Khớp đặt tốt ở mọi tư thế.</span>') +
      poseTableHTML(m));
    log(`Bước 3: Calibrate ${passed}/${poses.length} tư thế ĐẠT.`);
    Prog.finish(`Calibrate xong — ${passed}/${poses.length} ĐẠT.`, 100);
    return { passed, total: poses.length };
  } catch (err) {
    setResult('bac-step3-result', 'Calibrate lỗi: ' + esc(err.message));
    Prog.finish('Calibrate lỗi.', 0);
    return null;
  }
}
$('bac-calibrate-btn')?.addEventListener('click', () => { if (!S.running) runCalibrate(); });

// ---------- Step 4: Skin Weight + tinh chỉnh ----------
function weightsToAttributes(weights, vertCount) {
  const skinIndex = new Uint16Array(vertCount * 4);
  const skinWeight = new Float32Array(vertCount * 4);
  for (let vi = 0; vi < vertCount; vi++) {
    const list = (weights[vi] || []).slice(0, 4);
    let sum = list.reduce((a, e) => a + e.w, 0) || 1;
    for (let k = 0; k < 4; k++) {
      skinIndex[vi * 4 + k] = list[k] ? list[k].bone : 0;
      skinWeight[vi * 4 + k] = list[k] ? list[k].w / sum : 0;
    }
  }
  return { skinIndex, skinWeight };
}
async function runBind(opts = {}) {
  if (!S.rig) { setResult('bac-step4-result', 'Chưa có rig — chạy Auto-Rig ở Bước 3 trước.'); return null; }
  if (S.running) return null;
  S.running = true;
  if (S.rigNative) {
    // Fix #2 — file đã bind sẵn: CHỈ KIỂM TRA weight gốc, không tính lại
    // (tính lại sẽ thay skin gốc bằng Bone Heat xấp xỉ).
    Prog.start('Bind — kiểm tra weight gốc', 1, { cancellable: false });
    try {
      let totalVerts = 0, totalUnweighted = 0, maxDev = 0;
      for (const m of S.skinnedMeshes) {
        const sw = m.geometry.attributes.skinWeight;
        if (!sw) continue;
        const n = sw.count;
        totalVerts += n;
        for (let i = 0; i < n; i++) {
          const s = sw.getX(i) + sw.getY(i) + sw.getZ(i) + sw.getW(i);
          if (s < 0.01) totalUnweighted++;
          else maxDev = Math.max(maxDev, Math.abs(s - 1));
        }
      }
      const tr = runTestRigOnBound();
      S.testRig = tr;
      const report = { bones: S.rig.jointCount, verts: totalVerts, unweighted: totalUnweighted, maxDev, ms: 0, testRig: tr, mode: 'native', source: 'file' };
      S.bindReport = report;
      setResult('bac-step4-result',
        `<b>Đã bind sẵn trong file — giữ nguyên weight gốc:</b> ${report.bones} xương · ${report.verts.toLocaleString()} đỉnh · <b>${report.unweighted} đỉnh chưa gán</b> · sai lệch tổng weight tối đa ${report.maxDev.toExponential(1)}.` +
        (tr ? `<br>Test Rig: <b>${tr.score}/100 ${tr.passed ? 'ĐẠT' : 'CHƯA ĐẠT'}</b> (${tr.poses ?? '?'} / 14 tư thế).` : '') +
        (report.unweighted ? '<br><span class="bac-warn">Còn đỉnh chưa gán trong file gốc — muốn sửa thì bấm “Rig lại từ đầu” ở Bước 3 rồi Bind lại.</span>' : '<br><span class="bac-pass">0 đỉnh chưa gán — da bám đủ xương.</span>'));
      log(`Bước 4: Bind native — giữ weight gốc, ${report.bones} xương, ${report.verts} đỉnh, ${report.unweighted} chưa gán, Test Rig ${tr ? tr.score : '?'}/100.`);
      Prog.finish('Đã kiểm tra weight gốc.', 100);
      updateButtons();
      return { native: true, ...report };
    } finally { S.running = false; }
  }
  const mode = opts.mode || S.bindMode;
  Prog.start('Bind Bone Heat', 2, { cancellable: true });
  const t0 = performance.now();
  try {
    Prog.setStep(0, 'Tính weight (Bone Heat)…', 0);
    const segs = rigSegmentsFor(S.rig.joints, S.worldJoints);
    const meshes = meshList().filter((m) => !m.isSkinnedMesh && m.name !== 'NeckAutofix');
    const fixMesh = meshList().find((m) => m.name === 'NeckAutofix');
    const targets = fixMesh ? [...meshes, fixMesh] : meshes;
    const computed = [];
    let totalVerts = 0, totalUnweighted = 0, maxDev = 0, source = null;
    for (let mi = 0; mi < targets.length; mi++) {
      if (Prog.isCancelled()) { setResult('bac-step4-result', 'Đã hủy Bind.'); Prog.finish('Đã hủy Bind.', 0); return { cancelled: true }; }
      const mesh = targets[mi];
      const pos = mesh.geometry.attributes.position;
      const n = pos.count;
      const positions = [];
      for (let i = 0; i < n; i++) positions.push([pos.getX(i), pos.getY(i), pos.getZ(i)]);
      const idx = mesh.geometry.index ? Array.from(mesh.geometry.index.array) : null;
      const w = computeAutoWeights(positions, idx, segs, { mode: mode === 'boneheat' ? 'bone-heat' : 'nearest-bone', height: S.height });
      if (!source) source = w.source;
      else if (source !== w.source) source = 'mixed';
      totalVerts += n; totalUnweighted += w.unweighted;
      maxDev = Math.max(maxDev, w.maxDev);
      computed.push({ mesh, w, idx, n });
      Prog.setStepFrac((mi + 1) / targets.length);
      await sleep(0);
    }
    Prog.setStep(1, 'Tạo SkinnedMesh + skeleton…', 0.5);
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
      newSkinned.push({ mesh: sk, weights: c.w.weights, adjacency: c.idx ? buildAdjacency(c.idx, c.n) : null });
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
    for (const sk of newSkinned) sk.mesh.bind(skeleton);
    S.bones = byName;
    S.boneOrder = S.rig.joints.map((j) => j.name);
    S.skeleton = skeleton;
    S.skinnedMeshes = newSkinned.map((s) => s.mesh);
    S.skinMeshes = newSkinned;
    for (const b of bones) b.userData.rest = { pos: b.position.clone(), quat: b.quaternion.clone() };
    const tr = runTestRigOnBound();
    S.testRig = tr;
    const ms = Math.round(performance.now() - t0);
    const report = { bones: S.rig.jointCount, verts: totalVerts, unweighted: totalUnweighted, maxDev, ms, testRig: tr, mode, source: source || mode };
    S.bindReport = report;
    setResult('bac-step4-result',
      `<b>Bind xong (${mode === 'boneheat' ? 'Bone Heat' : 'Nearest-bone'} — nguồn thực: ${report.source}):</b> ${report.bones} xương · ${report.verts.toLocaleString()} đỉnh · <b>${report.unweighted} đỉnh chưa gán</b> · sai lệch tổng weight tối đa ${report.maxDev.toExponential(1)} · ${report.ms} ms.` +
      (tr ? `<br>Test Rig sau Bind: <b>${tr.score}/100 ${tr.passed ? 'ĐẠT' : 'CHƯA ĐẠT'}</b> (${tr.poses ?? '?'} / 14 tư thế).` : '') +
      (report.unweighted ? '<br><span class="bac-warn">Còn đỉnh chưa gán — kiểm tra lại mesh (có thể có đỉnh xa mọi xương) hoặc Bind lại chế độ Nearest-bone.</span>' : '<br><span class="bac-pass">0 đỉnh chưa gán — da bám đủ xương.</span>'));
    log(`Bước 4: Bind ${mode} — ${report.bones} xương, ${report.verts} đỉnh, ${report.unweighted} chưa gán, Test Rig ${tr ? tr.score : '?'}/100.`);
    Prog.finish(`Bind xong — ${report.unweighted} đỉnh chưa gán.`, 100);
    updateButtons();
    return report;
  } catch (err) {
    setResult('bac-step4-result', 'Bind lỗi: ' + esc(err.message));
    Prog.finish('Bind lỗi.', 0);
    return null;
  } finally { S.running = false; }
}
function runTestRigOnBound() {
  const mesh = largestMesh();
  if (!mesh?.isSkinnedMesh) return null;
  const input = testRigInput();
  if (!input) return null;
  const m = measureTestRig(input);
  const s = scoreTestRig(m);
  const poses = m.poseChecks && typeof m.poseChecks.passed === 'number' ? m.poseChecks.passed : null;
  return { score: s.score, passed: s.passed, poses, issues: s.issueCount };
}
$('bac-bind-btn')?.addEventListener('click', () => runBind());
$('bac-bind-mode')?.addEventListener('change', (e) => { S.bindMode = e.target.value; });

// Weight Paint: click the character while paint mode is on.
function fillPaintBoneSelect() {
  const sel = $('bac-paint-bone');
  if (!sel) return;
  sel.innerHTML = '<option value="">— chọn xương —</option>' + S.boneOrder.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
}
$('bac-paint-bone')?.addEventListener('change', (e) => { S.paintBone = e.target.value; });
$('bac-paint-toggle')?.addEventListener('click', () => {
  S.paintMode = !S.paintMode;
  $('bac-paint-toggle').textContent = S.paintMode ? '🖌 Tắt Weight Paint' : '🖌 Bật Weight Paint';
  setStatus(S.paintMode ? 'Weight Paint BẬT — chọn xương rồi click vào nhân vật để tô.' : 'Weight Paint tắt.');
});
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (!S.paintMode || !S.paintBone || !S.skinnedMeshes.length) return;
  const rect = renderer.domElement.getBoundingClientRect();
  pointerNDC.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(pointerNDC, camera);
  const hits = raycaster.intersectObjects(S.skinnedMeshes, false);
  if (!hits.length) return;
  const mesh = hits[0].object;
  const center = [hits[0].point.x, hits[0].point.y, hits[0].point.z];
  const pos = mesh.geometry.attributes.position;
  const flat = new Float64Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) { flat[i * 3] = pos.getX(i); flat[i * 3 + 1] = pos.getY(i); flat[i * 3 + 2] = pos.getZ(i); }
  const si = mesh.geometry.attributes.skinIndex.array;
  const sw = mesh.geometry.attributes.skinWeight.array;
  const boneIndex = S.boneOrder.indexOf(S.paintBone);
  if (boneIndex < 0) return;
  const radius = parseFloat($('bac-paint-radius')?.value || '0.05');
  const mode = $('bac-paint-mode')?.value || 'add';
  const strength = mode === 'smooth' ? 0.5 : 1;
  const res = paintWeights(Array.from(flat), si, sw, boneIndex, center, radius, strength, mode);
  mesh.geometry.attributes.skinWeight.needsUpdate = true;
  // Recolour the mesh by the painted bone's weight (red = heavy, blue = light).
  const colors = weightsToColors(si, sw, boneIndex);
  const colAttr = new THREE.BufferAttribute(new Float32Array(colors), 3);
  mesh.geometry.setAttribute('color', colAttr);
  if (mesh.material) { mesh.material.vertexColors = true; mesh.material.needsUpdate = true; }
  log(`Bước 4: Weight Paint ${mode} trên ${S.paintBone} — ${res.changed} đỉnh đổi, ${res.affected} đỉnh trong bán kính ${radius} m.`);
  setResult('bac-step4-result', `Weight Paint ${mode} trên <b>${esc(S.paintBone)}</b>: ${res.changed} đỉnh đổi trọng số (đỏ = nặng, xanh = nhẹ). Bind lại không cần — weight đã ghi thẳng vào mesh.`);
});

// Rig health check + auto-fix.
$('bac-health-btn')?.addEventListener('click', () => {
  if (!S.rig) { setResult('bac-step4-result', 'Chưa có rig.'); return; }
  // diagnoseRig returns {issues, counts, score} — NOT an array (found
  // live: the old code called .reduce/.length/.map on the object and the
  // button crashed instead of showing the issue table).
  const diag = diagnoseRig(S.rig.joints, S.height);
  const issues = diag.issues || [];
  const score = 100 - issues.reduce((s, i) => s + (i.severity === 'High' ? 15 : i.severity === 'Medium' ? 7 : 3), 0);
  const rows = issues.length ? issues.map((i) =>
    `<tr><td>${esc(i.bone || i.id || '?')}</td><td>${esc(i.severity)}</td><td>${esc(i.detail || i.message || '')}</td><td>${i.fixable ? 'tự sửa được (nút dưới)' : 'sửa tay'}</td></tr>`).join('')
    : '<tr><td colspan="4"><span class="bac-pass">Không có lỗi — rig khỏe.</span></td></tr>';
  setResult('bac-step4-result', `<b>Sức khoẻ rig: ${Math.max(0, score)}/100</b> — ${issues.length} vấn đề.` +
    `<table class="bac-table"><tr><th>Xương</th><th>Mức</th><th>Vấn đề</th><th>Cách sửa</th></tr>${rows}</table>`);
  log(`Bước 4: health check ${issues.length} vấn đề, điểm ${Math.max(0, score)}/100.`);
});
$('bac-health-fix-btn')?.addEventListener('click', () => {
  if (!S.rig) { setResult('bac-step4-result', 'Chưa có rig.'); return; }
  const diag = diagnoseRig(S.rig.joints, S.height);
  const issues = diag.issues || [];
  const fixed = autoFixRig(S.rig.joints, issues);
  const before = issues.length;
  S.rig = { ...S.rig, joints: fixed.joints || fixed };
  S.worldJoints = worldJointsOf(S.rig.joints);
  updateOverlay();
  const after = (diagnoseRig(S.rig.joints, S.height).issues || []).length;
  setResult('bac-step4-result', `<b>Đã tự sửa rig:</b> ${before} vấn đề → còn ${after} vấn đề.${S.skinnedMeshes.length ? ' Đã Bind — bấm Bind lại để áp dụng khớp đã sửa.' : ''}`);
  log(`Bước 4: auto-fix rig ${before} -> ${after.length} vấn đề.`);
});

// Corrective Shape Keys (elbow/knee 90°).
$('bac-corrective-btn')?.addEventListener('click', async () => {
  if (!S.rig) { setResult('bac-step4-result', 'Chưa có rig — chạy Auto-Rig trước.'); return; }
  if (S.running) return;
  S.running = true;
  Prog.start('Corrective Shape Keys', 4, { cancellable: false });
  try {
    const input = buildMeasureInput();
    if (!input) { setResult('bac-step4-result', 'Không đo được — chưa có mesh/rig.'); Prog.finish('Không đo được.', 0); return; }
    const rows = [];
    const keys = [];
    for (let i = 0; i < 4; i++) {
      const jk = ['elbowL', 'elbowR', 'kneeL', 'kneeR'][i];
      Prog.setStep(i, `Đo + tạo key ${jk}…`, 0.5);
      await sleep(0);
      const before = measureCollapse(input, jk);
      if (before.collapse == null) { rows.push(`<tr><td>${jk}</td><td colspan="2">không đo được (${esc(before.reason || '')})</td><td>—</td></tr>`); continue; }
      const k = buildCorrectiveKey(input, jk);
      if (!k.ok) { rows.push(`<tr><td>${jk}</td><td>${before.collapse.toFixed(4)}</td><td>không tạo được key (${esc(k.reason || '')})</td><td>—</td></tr>`); continue; }
      keys.push(k);
      rows.push(`<tr><td>${jk}</td><td>${k.collapseBefore.toFixed(4)}</td><td>${k.collapseAfter.toFixed(4)}</td><td>${k.improved ? '<span class="bac-pass">Giảm bẹp ✓</span>' : '<span class="bac-warn">Không cải thiện</span>'}</td></tr>`);
    }
    // Apply the keys to the mesh geometry (rest-space deltas).
    const mesh = largestMesh();
    if (mesh && keys.length) {
      const pos = mesh.geometry.attributes.position;
      let flat = new Float64Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) { flat[i * 3] = pos.getX(i); flat[i * 3 + 1] = pos.getY(i); flat[i * 3 + 2] = pos.getZ(i); }
      for (const k of keys) flat = Float64Array.from(applyShapeKeyDeltas(Array.from(flat), k.deltas));
      for (let i = 0; i < pos.count; i++) pos.setXYZ(i, flat[i * 3], flat[i * 3 + 1], flat[i * 3 + 2]);
      pos.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
    }
    S.correctiveKeys = keys;
    setResult('bac-step4-result',
      `<b>Corrective Shape Keys — giữ thể tích khi gập khuỷu/gối 90°:</b> ${keys.length}/4 key đã tạo và áp vào mesh.` +
      `<table class="bac-table"><tr><th>Khớp</th><th>Độ bẹp trước</th><th>Sau corrective</th><th>Kết quả</th></tr>${rows.join('')}</table>` +
      `<p class="bac-note">Độ bẹp = thể tích mất đi khi gập (0 = không bẹp). Key đẩy đỉnh ra ngoài theo hướng cong để giữ thể tích — đo lại bằng Bước 5.</p>`);
    log(`Bước 4: corrective ${keys.length}/4 key, ` + keys.map((k) => `${k.jointKey} ${k.collapseBefore.toFixed(4)}→${k.collapseAfter.toFixed(4)}`).join(', '));
    Prog.finish(`Corrective xong — ${keys.length}/4 key.`, 100);
  } catch (err) {
    setResult('bac-step4-result', 'Corrective lỗi: ' + esc(err.message));
    Prog.finish('Corrective lỗi.', 0);
  } finally { S.running = false; updateButtons(); }
});

// Shared measurement input for extreme tests / corrective (world space).
function buildMeasureInput() {
  if (!S.rig) return null;
  const geo = collectMeasureGeometry();
  const segs = rigSegmentsFor(S.rig.joints, S.worldJoints);
  const mesh = largestMesh();
  let weightFor;
  if (mesh?.isSkinnedMesh) {
    weightFor = weightForFromSkin(mesh.geometry.attributes.skinIndex.array, mesh.geometry.attributes.skinWeight.array, S.boneOrder);
  } else {
    weightFor = weightForFromSegments(geo.positions, segs);
  }
  return {
    positions: geo.positions, indices: geo.indices,
    jointPositions: S.worldJoints, mapping: S.mapping || null,
    weightFor, height: S.height,
  };
}

// ---------- Step 5: Test Animation ----------
const CLIP_KEY_TO_ROLE = { hips: 'hips', spine: 'spine', armL: 'upperArmL', armR: 'upperArmR', legL: 'thighL', legR: 'thighR', head: 'head' };
function roleJoint(role) {
  if (!S.mapping || !role) return null;
  return S.mapping[role] || null;
}
function sampleTrackValues(tr, t) {
  const times = tr.times || [];
  const vals = tr.values || [];
  if (!times.length) return vals[0] ?? 0;
  if (t <= times[0]) return vals[0];
  if (t >= times[times.length - 1]) return vals[vals.length - 1];
  for (let i = 0; i < times.length - 1; i++) {
    if (t >= times[i] && t <= times[i + 1]) {
      const f = (t - times[i]) / (times[i + 1] - times[i] || 1);
      return vals[i] + (vals[i + 1] - vals[i]) * f;
    }
  }
  return vals[vals.length - 1];
}
function procClipToThreeClip(procClip) {
  const dur = procClip.duration || 0;
  const tracks = [];
  const byBone = {};
  for (const tr of procClip.tracks || []) {
    if (tr.quats) { tracks.push(new THREE.QuaternionKeyframeTrack(`${tr.bone}.quaternion`, tr.times, tr.quats)); continue; }
    if (tr.unit === 'm') continue;
    const joint = roleJoint(CLIP_KEY_TO_ROLE[tr.bone]);
    if (!joint) continue;
    if (!byBone[joint]) byBone[joint] = [];
    byBone[joint].push(tr);
  }
  for (const [joint, trs] of Object.entries(byBone)) {
    const times = [], values = [];
    const n = Math.max(2, Math.round(dur * 24));
    for (let f = 0; f <= n; f++) {
      const t = (f / n) * dur;
      const e = new THREE.Euler();
      for (const tr of trs) {
        const deg = THREE.MathUtils.degToRad(sampleTrackValues(tr, t) || 0);
        if (tr.axis === 'x') e.x = deg; else if (tr.axis === 'y') e.y = deg; else e.z = deg;
      }
      times.push(t);
      const q = new THREE.Quaternion().setFromEuler(e);
      values.push(q.x, q.y, q.z, q.w);
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${joint}.quaternion`, times, values));
  }
  return tracks.length ? new THREE.AnimationClip(procClip.name || 'clip', dur, tracks) : null;
}
function playClip(clip) {
  if (!clip) return false;
  if (!S.rig && !S.rigged) { setResult('bac-step5-result', 'Chưa có rig — chạy Auto-Rig ở Bước 3 trước rồi mới phát clip.'); return false; }
  if (!S.mixer) S.mixer = new THREE.AnimationMixer(charGroup);
  const threeClip = procClipToThreeClip(clip);
  if (!threeClip) { setResult('bac-step5-result', `Clip “${clip.name}” không có track nào map được lên xương hiện tại.`); return false; }
  S.mixer.stopAllAction();
  S.currentAction = S.mixer.clipAction(threeClip);
  S.currentAction.setLoop(THREE.LoopRepeat);
  S.currentAction.play();
  S.playing = true;
  S.currentClip = clip;
  $('bac-play-btn').textContent = '⏸ Dừng';
  setResult('bac-step5-result', `Đang phát “${clip.name}” (${clip.duration?.toFixed(2) ?? '?'}s · procedural — không phải mocap).`);
  updateButtons();
  return true;
}
$('bac-play-btn')?.addEventListener('click', () => {
  if (S.playing) {
    S.mixer?.stopAllAction();
    S.playing = false;
    $('bac-play-btn').textContent = '▶ Phát';
    return;
  }
  if (S.currentClip) playClip(S.currentClip);
  else setResult('bac-step5-result', 'Chọn 1 clip trong danh sách gói rồi bấm Phát.');
});
function renderPackList() {
  const el = $('bac-clip-list');
  if (!el) return;
  el.innerHTML = '';
  for (const pack of PACKS) {
    const h = document.createElement('div');
    h.className = 'bac-pack-head';
    h.innerHTML = `<b>${esc(pack.name)}</b> <span class="bac-muted">(${pack.clips.length} clip · ${esc(packJointsLabel(pack))})</span>`;
    el.appendChild(h);
    for (const c of pack.clips) {
      const row = document.createElement('div');
      row.className = 'bac-clip-row';
      row.innerHTML = `<button type="button" class="bac-clip-play" data-pack="${pack.id}" data-clip="${c.id}">▶ ${esc(c.name)}</button>` +
        `<span class="bac-muted">${c.duration.toFixed(1)}s</span>` +
        `<button type="button" class="bac-btn" data-apply="${c.id}">Apply</button>`;
      el.appendChild(row);
    }
  }
  el.querySelectorAll('[data-clip]').forEach((b) => b.addEventListener('click', () => {
    const clip = PACKS.find((p) => p.id === b.dataset.pack)?.clips.find((c) => c.id === b.dataset.clip);
    if (!clip) return;
    playClip(generateProceduralClip(clip));
  }));
  el.querySelectorAll('[data-apply]').forEach((b) => b.addEventListener('click', () => {
    if (!S.appliedClipIds.includes(b.dataset.apply)) S.appliedClipIds.push(b.dataset.apply);
    b.textContent = '✓ Đã Apply';
    b.disabled = true;
    log(`Bước 5: Apply clip ${b.dataset.apply} (xuất GLB ở Bước 6 sẽ kèm clip này).`);
    updateButtons();
  }));
}
async function runExtreme() {
  if (!S.rig) { setResult('bac-step5-result', 'Chưa có rig — chạy Auto-Rig ở Bước 3 trước.'); return null; }
  if (S.running) return null;
  S.running = true;
  Prog.start('Test cực đoan — 5 tư thế', EXTREME_POSES.length + 1, { cancellable: false });
  try {
    Prog.setStep(0, 'Chuẩn bị dữ liệu đo…', 0);
    const input = buildMeasureInput();
    if (!input) { setResult('bac-step5-result', 'Không đo được.'); Prog.finish('Không đo được.', 0); return null; }
    await sleep(0);
    Prog.setStep(1, 'Chạy 5 tư thế cực đoan…', 0.3);
    const suite = runExtremeSuite(input, { cap: 1500 });
    S.extreme = suite;
    Prog.setStep(2, 'Chẩn đoán chi tiết (vai/nách/khuỷu/ngón/áo)…', 0.6);
    await sleep(0);
    const details = diagnoseExtremeDetails(input, { cap: 1500 });
    S.extremeDetails = details;
    const suiteRows = suite.results.map((r) =>
      `<tr><td>${esc(r.label)}</td><td>${r.p95 != null ? r.p95.toFixed(2) + '×' : '?'}</td><td>${r.max != null ? r.max.toFixed(2) + '×' : '?'}</td><td>${r.passed ? '<span class="bac-pass">ĐẠT</span>' : '<span class="bac-fail">LỖI</span>'}</td></tr>`).join('');
    const detailRows = details.map((d) => {
      const fix = d.fixStep === 'step3' ? 'Về Bước 3 chỉnh khớp' : 'Về Bước 4 sửa weight / corrective';
      return `<tr><td>${esc(d.label)}</td><td>${d.measured ? (d.value != null ? d.value.toFixed(4) : '?') : 'không đo được'}</td><td>${d.threshold}</td><td>${d.passed == null ? '<span class="bac-warn">?</span>' : d.passed ? '<span class="bac-pass">ĐẠT</span>' : '<span class="bac-fail">LỖI</span>'}</td><td>${esc(d.detail)}<br><span class="bac-muted">${fix}</span></td></tr>`;
    }).join('');
    setResult('bac-step5-result',
      `<b>Test hết 1 lượt — 5 tư thế cực đoan: ${suite.passed}/${suite.total} ĐẠT (điểm ${suite.score}/100).</b>` +
      (suite.passed < suite.total ? '<br><span class="bac-warn">Tư thế LỖI là bình thường trên chibi áo choàng — xem bảng chẩn đoán để sửa đúng chỗ, đừng rig lại từ đầu.</span>' : '<br><span class="bac-pass">Mọi tư thế cực đoan đều ĐẠT.</span>') +
      `<table class="bac-table"><tr><th>Tư thế</th><th>p95</th><th>Tối đa</th><th>Kết quả</th></tr>${suiteRows}</table>` +
      `<div class="bac-subhead">Chẩn đoán chi tiết</div>` +
      `<table class="bac-table"><tr><th>Lỗi đo</th><th>Giá trị</th><th>Ngưỡng</th><th>Kết quả</th><th>Chi tiết + gợi ý sửa</th></tr>${detailRows}</table>`);
    log(`Bước 5: extreme suite ${suite.passed}/${suite.total} (điểm ${suite.score}) — ` + suite.results.map((r) => `${r.id} p95=${r.p95?.toFixed(2)}`).join(', '));
    Prog.finish(`Test cực đoan xong — ${suite.passed}/${suite.total} ĐẠT.`, 100);
    return suite;
  } catch (err) {
    setResult('bac-step5-result', 'Test cực đoan lỗi: ' + esc(err.message));
    Prog.finish('Test cực đoan lỗi.', 0);
    return null;
  } finally { S.running = false; updateButtons(); }
}
$('bac-extreme-btn')?.addEventListener('click', () => runExtreme());
$('bac-testrig-btn')?.addEventListener('click', async () => {
  if (!S.rig && !S.rigged) { setResult('bac-step5-result', 'Chưa có rig.'); return; }
  const input = testRigInput();
  if (!input) { setResult('bac-step5-result', 'Không đo được.'); return; }
  Prog.start('Test Rig — 14 tư thế', 1, { cancellable: false });
  try {
    Prog.setStep(0, 'Đo 14 tư thế…', 0.5);
    await sleep(0);
    const m = measureTestRig(input);
    const s = scoreTestRig(m);
    const poses = m.poseChecks && typeof m.poseChecks.passed === 'number' ? m.poseChecks.passed : null;
    S.testRig = { score: s.score, passed: s.passed, poses, issues: s.issueCount };
    setResult('bac-step5-result',
      `<b>Test Rig: ${s.score}/100 ${s.passed ? 'ĐẠT' : 'CHƯA ĐẠT'}</b> (ngưỡng ${TEST_RIG_PASS}) · ${poses ?? '?'}/14 tư thế ĐẠT · ${s.issueCount} vấn đề.` +
      poseTableHTML(m));
    log(`Bước 5: Test Rig ${s.score}/100 ${s.passed ? 'ĐẠT' : 'CHƯA ĐẠT'} (${poses}/14 tư thế).`);
    Prog.finish(`Test Rig xong — ${s.score}/100.`, 100);
  } catch (err) {
    setResult('bac-step5-result', 'Test Rig lỗi: ' + esc(err.message));
    Prog.finish('Test Rig lỗi.', 0);
  }
});

// ---------- Step 6: Export + Pipeline ----------
function renderPresetTable() {
  const pid = S.exportPreset;
  const p = EXPORT_PRESETS[pid];
  const v = validatePreset(pid);
  const table = presetBoneTable(pid, S.mapping || {});
  const rows = table.map((t) =>
    `<tr><td>${esc(t.role)}</td><td>${t.rigBone ? esc(t.rigBone) : '<span class="bac-warn">chưa map</span>'}</td><td>${esc(t.exportName || '?')}</td></tr>`).join('');
  const checks = p.checklist.map((c) => `<li>${esc(c)}</li>`).join('');
  setResult('bac-step6-result',
    `<b>Preset: ${esc(p.label)}</b> — ${esc(p.note)}<br>` +
    `Kiểm tra preset: ${v.ok ? '<span class="bac-pass">đủ 23 vai trò, không trùng tên chưa giải thích</span>' : `<span class="bac-fail">thiếu: ${v.missing.join(', ') || 'không có'}; trùng: ${v.duplicates.map((d) => d.name).join(', ') || 'không có'}</span>`}` +
    `<table class="bac-table"><tr><th>Vai trò</th><th>Xương trên rig này</th><th>Tên xuất (${esc(p.engine)})</th></tr>${rows}</table>` +
    `<div class="bac-subhead">Checklist kiểm tra sau import (${esc(p.engine)})</div><ol class="bac-bp-list" style="list-style:decimal;padding-left:20px">${checks}</ol>`);
}
$('bac-export-preset')?.addEventListener('change', (e) => { S.exportPreset = e.target.value; renderPresetTable(); });
$('bac-preset-table-btn')?.addEventListener('click', renderPresetTable);
async function exportGLBFile() {
  if (!S.object) { setResult('bac-step6-result', 'Chưa nhập nhân vật.'); return null; }
  const packClips = PACKS.flatMap((p) => p.clips);
  const applied = S.appliedClipIds.map((id) => {
    const pack = packClips.find((c) => c.id === id);
    return pack ? generateProceduralClip(pack) : null;
  }).filter(Boolean);
  const blob = await exportCharacterGLB(charGroup, applied, S.mapping || {});
  downloadBlob(blob, 'basicaccurig-export.glb');
  return { bytes: blob.size, clips: applied.length };
}
$('bac-export-glb-btn')?.addEventListener('click', async () => {
  if (S.running) return;
  S.running = true;
  Prog.start('Xuất GLB', 1, { cancellable: false });
  try {
    Prog.setStep(0, 'Xuất GLB — đang ghi file…', 0.5);
    const res = await exportGLBFile();
    if (!res) return;
    S.lastExportBytes = res.bytes;
    setResult('bac-step6-result', `Đã xuất <b>basicaccurig-export.glb</b> (${(res.bytes / 1024).toFixed(0)} KB) kèm ${res.clips} clip đã Apply. GLB giữ tên xương gốc — muốn tên theo preset ${esc(S.exportPreset)} thì xuất BVH / script Blender (đã đổi tên theo preset). Mở trong Blender để xem lại rồi xuất FBX nếu cần (trình duyệt không xuất được FBX).`);
    log(`Xuất GLB ${(res.bytes / 1024).toFixed(0)} KB + ${res.clips} clip.`);
    Prog.finish(`Đã xuất basicaccurig-export.glb — ${(res.bytes / 1024).toFixed(0)} KB.`, 100);
  } catch (err) {
    setResult('bac-step6-result', 'Xuất GLB lỗi: ' + esc(err.message));
    Prog.finish('Xuất GLB lỗi.', 0);
  } finally { S.running = false; }
});
$('bac-export-bvh-btn')?.addEventListener('click', () => {
  if (!S.currentClip || !S.rig) { setResult('bac-step6-result', 'Cần rig + 1 clip đang chọn (phát clip ở Bước 5 trước).'); return; }
  try {
    const renamed = renameJointsToExport(S.rig.joints, S.mapping || {}, S.exportPreset);
    // Đổi tên xương thì role map cũng phải đổi theo tên mới: procClipToBVHFrames
    // tra track theo tên trong map, mà map gốc giữ tên xương cũ nên không khớp
    // khớp nào — BVH xuất ra sẽ đứng yên (toàn góc 0). Dịch map qua tên mới
    // (mẫu đúng ở js/basicrig.js).
    const renamedByOrig = new Map(S.rig.joints.map((j, i) => [j.name, renamed[i].name]));
    const renamedMap = {};
    for (const [role, bone] of Object.entries(S.mapping || {})) {
      if (bone && renamedByOrig.has(bone)) renamedMap[role] = renamedByOrig.get(bone);
    }
    // procClipToBVHFrames trả {frames, dt} — phải destructure, không đưa cả
    // object vào buildBVH (lỗi cũ "frames is not iterable"); buildBVH trả
    // {text, ...} — Blob phải nhận bvh.text, không phải object.
    const { frames, dt } = procClipToBVHFrames(S.currentClip, renamedMap, renamed);
    const bvh = buildBVH(renamed, frames, { dt });
    downloadBlob(new Blob([bvh.text], { type: 'text/plain' }), `basicaccurig-${S.exportPreset}-${S.currentClip.id}.bvh`);
    setResult('bac-step6-result', `Đã xuất BVH “${esc(S.currentClip.name)}” (${bvh.frames} frame, ${renamed.length} xương, tên xương theo preset ${esc(S.exportPreset)}).`);
    log(`Xuất BVH ${bvh.frames} frame (preset ${S.exportPreset}).`);
  } catch (err) {
    setResult('bac-step6-result', 'Xuất BVH lỗi: ' + esc(err.message));
    log(`Xuất BVH lỗi: ${err.message}`);
  }
});
$('bac-export-blender-btn')?.addEventListener('click', () => {
  if (!S.rig) { setResult('bac-step6-result', 'Chưa có rig — chạy Auto-Rig ở Bước 3 trước.'); return; }
  const renamed = renameJointsToExport(S.rig.joints, S.mapping || {}, S.exportPreset);
  const script = buildBlenderScript(renamed, { meshObjectName: S.file ? S.file.name.replace(/\.(glb|fbx)$/i, '') : 'character' });
  downloadBlob(new Blob([script], { type: 'text/plain' }), `basicaccurig-${S.exportPreset}-rig_blender.py`);
  if (S.skinMeshes.length) {
    const weights = buildWeightsJson(S.skinMeshes[0].weights, S.boneOrder);
    downloadJson(weights, 'basicaccurig-rig_weights.json');
  }
  setResult('bac-step6-result', `Đã xuất <b>basicaccurig-${S.exportPreset}-rig_blender.py</b> (${renamed.length} xương, tên xương theo preset ${esc(S.exportPreset)})${S.skinMeshes.length ? ' + <b>basicaccurig-rig_weights.json</b>' : ''} — chạy trong Blender (Scripting → Run), rồi xuất FBX bằng File → Export → FBX.`);
  log(`Xuất script Blender ${renamed.length} xương (preset ${S.exportPreset}).`);
});
$('bac-export-receipt-btn')?.addEventListener('click', () => {
  const manifest = buildManifest({
    character: { name: S.file?.name || 'character', verts: S.stats?.verts, tris: S.stats?.tris, height: S.height },
    pack: { id: 'basicaccurig', name: 'Basic AccuRIG' },
    clipIds: S.appliedClipIds, excluded: [], date: new Date().toISOString(),
  });
  const receipt = {
    page: 'Basic AccuRIG (tools/basicaccurig.html)',
    file: S.file?.name || null,
    profile: S.profile, fingerCount: S.fingerCount,
    prep: S.prep ? { passed: S.prep.passed, warned: S.prep.warned, failed: S.prep.failed } : null,
    detect: S.detect ? { kind: S.detect.kind, refuse: S.detect.refuse, overall: S.detect.overall, facing: S.detect.facing?.facing } : null,
    skeletonCoverage: S.rig ? skeletonCoverage(S.rig.joints) : null,
    testRig: S.testRig,
    mapping: S.mapReport ? { mapped: S.mapReport.mapped, total: S.mapReport.total, coverage: S.mapReport.coverage } : null,
    bind: S.bindReport,
    extreme: S.extreme,
    correctiveKeys: S.correctiveKeys.map((k) => ({ jointKey: k.jointKey, before: k.collapseBefore, after: k.collapseAfter, improved: k.improved })),
    exportPreset: S.exportPreset,
    appliedClips: S.appliedClipIds,
    manifest,
    honestLimits: 'Trang là AccuRIG tái hiện trong trình duyệt, không phải phần mềm AccuRIG thật của Reallusion. Không xuất được FBX trong trình duyệt. Không facial rig chi tiết. Không creature/quadruped. Deform skeleton, không phải control rig chuyên nghiệp. Bone Heat là xấp xỉ.',
  };
  downloadJson(receipt, 'basicaccurig-receipt.json');
  setResult('bac-step6-result', `<b>Biên nhận đầy đủ đã tải (basicaccurig-receipt.json):</b> profile ${S.profile} · Test Rig ${S.testRig ? S.testRig.score + '/100' : '?'} · mapping ${S.mapReport ? S.mapReport.summary : '?'} · ${S.appliedClipIds.length} clip đã Apply · preset ${esc(S.exportPreset)} · extreme ${S.extreme ? S.extreme.passed + '/' + S.extreme.total : '?'}.`);
  log('Xuất biên nhận basicaccurig-receipt.json.');
});

// ---------- Knowledge: error-group shortcuts + 15 best practices ----------
document.querySelectorAll('[data-goto]')?.forEach((b) => b.addEventListener('click', () => {
  const target = $(b.dataset.goto);
  if (!target) return;
  target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  target.click();
}));
const BEST_PRACTICES = [
  'Đưa nhân vật về T/A-pose rõ ràng trước khi import.',
  'Tách tay/chân khỏi thân — không để mesh dính vào nhau.',
  'Apply transform/scale trong Blender (Ctrl+A) trước khi import.',
  'Scale thực tế: 1 unit = 1 m, nhân vật cao 0.5–2.5 m.',
  'Đặt origin ở giữa 2 chân, chân chạm đất (y = 0).',
  'Kiểm tra cổ trước khi rig — thiếu cổ thì sửa cổ rồi mới rig.',
  'Bắt đầu bằng profile Standard 64; chỉ dùng Advanced 133 khi cần chi tiết.',
  'Calibrate 14 tư thế sau khi đặt khớp — đừng tin mắt thường.',
  'Bind xong kiểm tra 0 đỉnh chưa gán trước khi test animation.',
  'Test tư thế cực đoan (gập 90°, ngồi, xoay hông) trước khi xuất.',
  'Sửa weight ở nách/háng/gối/khuỷu/cổ trước — đó là nơi lỗi nhiều nhất.',
  'Dùng Corrective Shape Keys khi khuỷu/gối bẹp ở 90°.',
  'Đặt tên xương nhất quán theo engine đích (bảng map Bước 6) trước khi export.',
  'Xuất biên nhận (.json) kèm mỗi lần xuất — để sau này biết file này rig bằng profile nào.',
  'Không rig creature/4 chân bằng AccuRIG — dùng rig quadruped ở trang Hoạt ảnh.',
];
const BP_KEY = 'basicaccurig-bp-v1';
function renderBestPractices() {
  const el = $('bac-bp-list');
  if (!el) return;
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(BP_KEY) || '{}'); } catch { saved = {}; }
  el.innerHTML = '';
  BEST_PRACTICES.forEach((text, i) => {
    const li = document.createElement('li');
    const label = document.createElement('label');
    if (saved[i]) label.classList.add('done');
    label.innerHTML = `<input type="checkbox" data-bp="${i}" ${saved[i] ? 'checked' : ''}><span>${esc(text)}</span>`;
    li.appendChild(label);
    el.appendChild(li);
  });
  el.querySelectorAll('[data-bp]').forEach((cb) => cb.addEventListener('change', () => {
    let cur = {};
    try { cur = JSON.parse(localStorage.getItem(BP_KEY) || '{}'); } catch { cur = {}; }
    cur[cb.dataset.bp] = cb.checked;
    localStorage.setItem(BP_KEY, JSON.stringify(cur));
    cb.closest('label')?.classList.toggle('done', cb.checked);
  }));
}

// ---------- buttons / init ----------
function updateButtons() {
  const hasFile = !!S.object;
  const hasRig = !!S.rig || S.rigged;
  $('bac-prep-btn').disabled = !hasFile;
  $('bac-autofix-btn').disabled = !hasFile;
  $('bac-neckfix-btn').disabled = !hasFile || S.running; // M2: khóa cả lúc đang nhập
  $('bac-detect-btn').disabled = !hasFile;
  $('bac-autorig-btn').disabled = !hasFile;
  $('bac-autorig-force-btn').disabled = !hasFile || !S.rigged; // Fix #2: chỉ có nghĩa khi file đã rig sẵn
  $('bac-undo-btn').disabled = !S.rig || !S.undoStack.length;
  $('bac-reset-btn').disabled = !S.rig;
  $('bac-mirror-btn').disabled = !S.rig;
  $('bac-calibrate-btn').disabled = !S.rig;
  $('bac-bind-btn').disabled = !S.rig;
  $('bac-paint-toggle').disabled = !S.skinnedMeshes.length;
  $('bac-health-btn').disabled = !S.rig;
  $('bac-health-fix-btn').disabled = !S.rig;
  $('bac-corrective-btn').disabled = !S.rig;
  $('bac-extreme-btn').disabled = !S.rig;
  $('bac-testrig-btn').disabled = !hasRig;
  $('bac-export-glb-btn').disabled = !hasFile;
  $('bac-export-bvh-btn').disabled = !hasRig || !S.currentClip;
  $('bac-export-blender-btn').disabled = !S.rig;
  $('bac-export-receipt-btn').disabled = !hasFile;
}
renderPackList();
renderBestPractices();
resizeViewport();
updateButtons();
setStatus('Basic AccuRIG — nhập nhân vật ở Bước 1 để bắt đầu.');

// ---------- AccuRIG Nâng cao (CC) + Mở rộng tối đa ----------
// Wiring for panels #bac-adv and #bac-max. Every handler calls the pure
// modules on REAL page data (current mesh / rig / clips) and renders
// measured numbers; nothing here invents a result. Handlers that change
// the rig go through applyJoints() so viewport + mapping stay in sync.
// Long-running handlers (batch, comprehensive, decimate, wrist, volume,
// weight-paint) use the page's own Prog bar (%, step, elapsed, ETA when
// measurable, Cancel) or yield with sleep(0) so the UI stays responsive.
const ALL_CLIPS = PACKS.flatMap((p) => p.clips.map((c) => ({ ...c, packId: p.id })));
const needFile = (id) => { if (!S.object) { setResult(id, 'Chưa nhập nhân vật — nhập file ở Bước 1 trước.'); return false; } return true; };
const needRig = (id) => { if (!S.rig) { setResult(id, 'Chưa có rig — chạy Auto-Rig ở Bước 3 trước.'); return false; } return true; };
const rigFlat = () => S.sampledTriples.map(toRig).flat();
function advInput() {
  const base = buildMeasureInput();
  if (!base) return null;
  return { ...base, segments: rigSegmentsFor(S.rig.joints, S.worldJoints), joints: S.rig.joints };
}
function applyJoints(joints) {
  S.rig = { ...S.rig, joints, jointCount: joints.length };
  S.worldJoints = worldJointsOf(joints);
  S.boneOrder = joints.map((j) => j.name);
  updateOverlay();
  fillPaintBoneSelect();
  fillMaxWpBoneSelect();
  updateButtons();
}
const fmtM = (v, d = 3) => (v == null || !Number.isFinite(v) ? '?' : Number(v).toFixed(d));

// --- ADV-1: Selective Rigging ---
const ADV_REGION_MAP = {
  soft: ['head', 'torso', 'armL', 'armR', 'legL', 'legR', 'handL', 'handR'],
  hard: ['armL', 'armR', 'legL', 'legR'],
  all: ['head', 'torso', 'armL', 'armR', 'legL', 'legR', 'handL', 'handR'],
};
async function runAdvSelective() {
  if (!needRig('bac-adv-selective-result')) return null;
  const region = $('bac-adv-region').value;
  const res = selectRigRegions(S.rig.joints, ADV_REGION_MAP[region] || ADV_REGION_MAP.all);
  const rows = res.perRegion.map((r) => `<tr><td>${esc(r.label)}</td><td>${r.before}</td><td>${r.after}</td></tr>`).join('');
  setResult('bac-adv-selective-result',
    `<b>Selective Rigging — ${region === 'hard' ? 'hard-surface (giáp: tay + chân)' : region === 'soft' ? 'soft-mesh (toàn thân)' : 'cả hai vùng'}:</b> giữ ${res.joints.length} xương (gồm ${res.anchorsKept} neo gốc) · bỏ ${res.removed.length} xương ngoài vùng.<br>` +
    `<span class="bac-muted">Mesh này là 1 mesh duy nhất nên phân vùng theo giải phẫu (giáp thường gắn ở tay/chân); file có nhiều mesh riêng thì mỗi mesh chọn 1 vùng.</span>` +
    `<table class="bac-table"><tr><th>Vùng</th><th>Trước</th><th>Sau khi chọn</th></tr>${rows}</table>` +
    `<span class="bac-muted">Chỉ đo/kiểm tra — rig trên viewport KHÔNG đổi (bấm Auto-Rig lại ở Bước 3 nếu muốn rig thật theo vùng).</span>`);
  S.advResults.selective = { region, kept: res.joints.length, removed: res.removed.length };
  log(`CC-1 selective ${region}: giữ ${res.joints.length}, bỏ ${res.removed.length}.`);
  return res;
}
$('bac-adv-selective-btn')?.addEventListener('click', runAdvSelective);

// --- ADV-2: Optimize / Decimate ---
async function runAdvDecimate() {
  if (!needRig('bac-adv-decimate-result')) return null;
  const input = advInput();
  if (!input || !input.indices) { setResult('bac-adv-decimate-result', 'Không đo được — mesh không có mặt tam giác.'); return null; }
  const ratio = parseFloat($('bac-adv-decimate-target').value) || 0.5;
  const tris = Math.floor(input.indices.length / 3);
  const target = Math.max(100, Math.round(tris * ratio));
  setResult('bac-adv-decimate-result', 'Đang decimate + đo biến dạng khuỷu 90°…');
  await sleep(0);
  const r = measureDecimateDeformation(input, input.segments, target);
  setResult('bac-adv-decimate-result',
    `<b>Decimate (edge-collapse — KHÔNG phải InstaLOD thật):</b> ${r.beforeTris.toLocaleString()} → ${r.afterTris.toLocaleString()} tris (${((r.afterTris / Math.max(r.beforeTris, 1)) * 100).toFixed(0)}%).<br>` +
    `Biến dạng khuỷu 90° (p95): trước ${fmtM(r.beforeP95, 2)}× → sau ${fmtM(r.afterP95, 2)}× (chênh ${r.delta != null ? (r.delta >= 0 ? '+' : '') + r.delta.toFixed(2) : '?'}×, ngưỡng +0.5×). ${r.ok ? '<span class="bac-pass">ĐẠT — giảm tris mà biến dạng không tăng quá ngưỡng.</span>' : '<span class="bac-fail">KHÔNG ĐẠT — decimate mạnh quá làm biến dạng tăng.</span>'}`);
  S.advResults.decimate = { beforeTris: r.beforeTris, afterTris: r.afterTris, beforeP95: r.beforeP95, afterP95: r.afterP95, ok: r.ok };
  log(`CC-2 decimate ${r.beforeTris}→${r.afterTris} tris, p95 ${r.beforeP95}→${r.afterP95}.`);
  return r;
}
$('bac-adv-decimate-btn')?.addEventListener('click', runAdvDecimate);

// --- ADV-3: Physics & Spring Bones ---
async function runAdvSpring() {
  if (!needRig('bac-adv-spring-result')) return null;
  const anchor = $('bac-adv-spring-anchor').value;
  const count = parseInt($('bac-adv-spring-count').value, 10) || 3;
  const stiff = parseFloat($('bac-adv-spring-stiff').value) || 0.5;
  const r = addPhysicsSpring(S.rig.joints, anchor, { count, stiffness: stiff, damping: 0.25 });
  if (r.error || !r.spring) { setResult('bac-adv-spring-result', 'Không gắn được spring: ' + esc(r.error || 'không rõ lý do')); return null; }
  applyJoints(r.joints);
  setResult('bac-adv-spring-result',
    `<b>Spring bones — neo ${esc(anchor)}:</b> +${r.linkCount} đốt lò xo (độ cứng ${stiff}).<br>` +
    `Độ đung đưa tối đa khi dao động thử (0,1 m · 2 Hz · 2 s): <b>${r.maxSwing.toFixed(3)} m / ${r.maxSwingDeg.toFixed(1)}°</b>.<br>` +
    `<span class="bac-muted">Mô phỏng verlet đơn giản — không va chạm / tự giao nhau như mô phỏng tóc/vải thật. Xương mới đã thêm vào rig (xem marker trên viewport).</span>`);
  S.advResults.spring = { anchor, linkCount: r.linkCount, maxSwing: r.maxSwing, maxSwingDeg: r.maxSwingDeg };
  log(`CC-3 spring ${anchor}: +${r.linkCount} đốt, swing ${r.maxSwing.toFixed(3)} m.`);
  return r;
}
$('bac-adv-spring-btn')?.addEventListener('click', runAdvSpring);

// --- ADV-4: Force Symmetry ---
async function runAdvSymmetry() {
  if (!needRig('bac-adv-symmetry-result')) return null;
  const r = forceSymmetry(S.rig.joints, 0);
  applyJoints(r.joints);
  setResult('bac-adv-symmetry-result',
    `<b>Force Symmetry:</b> lệch trái–phải tối đa ${fmtM(r.before.maxDev)} m (trung bình ${fmtM(r.before.meanDev)} m, ${r.before.pairs} cặp) → <b>${fmtM(r.after.maxDev)} m</b> (trung bình ${fmtM(r.after.meanDev)} m).<br>` +
    `Khớp lệch nhất trước: ${esc((r.before.worst || []).slice(0, 2).join(' ↔ ') || '?')} (${fmtM(r.before.worst?.[2])} m). Đã snap ${r.snappedCenter} khớp trục giữa về x = 0.<br>` +
    `<span class="bac-muted">Bên phải được ép theo bên trái (trung bình đã mirror). Rig đã cập nhật — bấm Reset khớp ở Bước 3 để về gốc.</span>`);
  S.advResults.symmetry = { beforeMax: r.before.maxDev, afterMax: r.after.maxDev, beforeMean: r.before.meanDev, afterMean: r.after.meanDev };
  log(`CC-4 symmetry max ${r.before.maxDev}→${r.after.maxDev} m.`);
  return r;
}
$('bac-adv-symmetry-btn')?.addEventListener('click', runAdvSymmetry);

// --- ADV-5: Hand Rig chuyên sâu ---
function runAdvHandView() {
  if (!needRig('bac-adv-hand-result')) return null;
  const hand = S.worldJoints['Hand_L'] || S.worldJoints['LeftHand'];
  if (!hand) { setResult('bac-adv-hand-result', 'Không thấy khớp tay trái trên rig này.'); return null; }
  controls.target.set(hand[0], hand[1], hand[2]);
  camera.position.set(hand[0] + 0.25, hand[1] + 0.1, hand[2] + 0.35);
  controls.update();
  setResult('bac-adv-hand-result', `Đã zoom tới bàn tay trái (${hand.map((v) => v.toFixed(2)).join(', ')}). Kéo chuột để xoay quanh bàn tay; dùng các nút khác để chỉnh ngón.`);
  log('CC-5 hand view: zoom tới Hand_L.');
  return { hand };
}
$('bac-adv-handview-btn')?.addEventListener('click', runAdvHandView);
async function runAdvThumb() {
  if (!needRig('bac-adv-hand-result')) return null;
  const r = rotateThumb(S.rig.joints, 'L', -15);
  if (!r.rotated.length) { setResult('bac-adv-hand-result', 'Không xoay được ngón cái: ' + esc(r.reason || 'không thấy khớp ngón cái.')); return null; }
  applyJoints(r.joints);
  setResult('bac-adv-hand-result', `<b>Ngón cái trái xoay −15°</b> quanh trục cổ tay → gốc ngón cái: ${r.rotated.length} khớp di chuyển (${r.rotated.map(esc).join(', ')}). Tránh rách màng da khi ngón cái bẻ xa.`);
  S.advResults.thumb = { rotated: r.rotated.length };
  log(`CC-5 thumb -15°: ${r.rotated.length} khớp.`);
  return r;
}
$('bac-adv-thumb-btn')?.addEventListener('click', runAdvThumb);
async function runAdvAxis() {
  if (!needRig('bac-adv-hand-result')) return null;
  const r = setJointAxis(S.rig.joints, 'UpperArm_L', [0, 0, 1]);
  if (!r.ok) { setResult('bac-adv-hand-result', 'Không đổi được trục: ' + esc(r.reason || '')); return null; }
  applyJoints(r.joints);
  setResult('bac-adv-hand-result', '<b>UpperArm_L:</b> trục xoay đổi sang [0, 0, 1] (metadata axis — trình chỉnh marker dùng trục này khi kéo khớp).');
  S.advResults.axis = { ok: true };
  return r;
}
$('bac-adv-axis-btn')?.addEventListener('click', runAdvAxis);
async function runAdvMidpoint() {
  if (!needRig('bac-adv-hand-result')) return null;
  const geo = collectMeasureGeometry();
  if (!geo.indices) { setResult('bac-adv-hand-result', 'Không đo được — mesh không có mặt tam giác (cần indices để ray-cast trong/ngoài).'); return null; }
  setResult('bac-adv-hand-result', 'Đang kiểm tra khớp lòi ra ngoài mesh…');
  await sleep(0);
  const flat = flatToTriples(geo.positions).map(toRig).flat();
  const r = midpointPlace(S.rig.joints, flat, geo.indices, {});
  if (r.moved.length) applyJoints(r.joints);
  setResult('bac-adv-hand-result',
    `<b>Midpoint Placement:</b> khớp lòi ra ngoài mesh: ${r.outsideBefore} → <b>${r.outsideAfter}</b> sau khi kéo về tâm khối lưới.` +
    (r.moved.length ? `<br>Đã kéo ${r.moved.length} khớp: ${r.moved.map((m) => esc(m.name)).join(', ')}.` : '<br>Không có khớp nào lòi ra — rig đã nằm trong mesh.') +
    (r.stillOutside?.length ? `<br><span class="bac-warn">Vẫn lòi: ${r.stillOutside.map(esc).join(', ')} — kéo tay trong Blender rồi rig lại.</span>` : ''));
  S.advResults.midpoint = { outsideBefore: r.outsideBefore, outsideAfter: r.outsideAfter, moved: r.moved.length };
  log(`CC-5 midpoint: lòi ${r.outsideBefore}→${r.outsideAfter}.`);
  return r;
}
$('bac-adv-midpoint-btn')?.addEventListener('click', runAdvMidpoint);

// --- ADV-6: Pose Offset ---
async function runAdvFootGap() {
  if (!needRig('bac-adv-poseoffset-result')) return null;
  // Demo trên bản sao nâng +5 cm (mô phỏng clip retarget từ người cao hơn):
  // đo khoảng hở, sửa bằng Pose Offset, đo lại. Rig thật KHÔNG đổi.
  const lifted = S.rig.joints.map((j) => ({ ...j, position: [j.position[0], j.position[1] + 0.05, j.position[2]] }));
  const before = measureFootGap(lifted, 0);
  const fixed = fixFootGround(lifted, 0);
  const after = measureFootGap(fixed.joints, 0);
  setResult('bac-adv-poseoffset-result',
    `<b>Pose Offset — chân không chạm đất:</b> bản sao nâng +5 cm (mô phỏng motion khác cỡ người): khoảng hở chân ${fmtM(before.gap)} m (khớp ${esc(before.foot || '?')}) → sau khi hạ root ${fmtM(after.gap)} m ${Math.abs(after.gap || 0) < 0.002 ? '<span class="bac-pass">ĐẠT — chân chạm đất.</span>' : '<span class="bac-fail">vẫn hở.</span>'}<br>` +
    `<span class="bac-muted">Demo trên bản sao — rig thật không đổi. Lưu ý: hàm đo khoảng hở của KHỚP bàn chân (không phải đế giày), nên chỉ dùng để sửa lỗi do retarget, không phải để hạ rig thật.</span>`);
  S.advResults.footGap = { before: before.gap, after: after.gap };
  log(`CC-6 foot gap demo: ${before.gap}→${after.gap} m.`);
  return { before, after };
}
$('bac-adv-footgap-btn')?.addEventListener('click', runAdvFootGap);
$('bac-adv-exaggerate')?.addEventListener('input', (e) => { $('bac-adv-exaggerate-val').textContent = `×${Number(e.target.value).toFixed(2)}`; });
async function runAdvExaggerate() {
  if (!needRig('bac-adv-poseoffset-result')) return null;
  const factor = parseFloat($('bac-adv-exaggerate').value) || 1.2;
  const head0 = S.rig.joints.find((j) => j.name === 'Head');
  const root0 = S.rig.joints.find((j) => j.name === 'Root' || j.name === 'Hips');
  const d0 = head0 && root0 ? Math.hypot(head0.position[0] - root0.position[0], head0.position[1] - root0.position[1], head0.position[2] - root0.position[2]) : null;
  const r = exaggeratePose(S.rig.joints, factor, 'Root');
  applyJoints(r.joints);
  const head1 = S.rig.joints.find((j) => j.name === 'Head');
  const root1 = S.rig.joints.find((j) => j.name === 'Root' || j.name === 'Hips');
  const d1 = head1 && root1 ? Math.hypot(head1.position[0] - root1.position[0], head1.position[1] - root1.position[1], head1.position[2] - root1.position[2]) : null;
  setResult('bac-adv-poseoffset-result',
    `<b>Phóng đại cartoon ×${factor}:</b> khoảng cách Root → Head ${d0 != null ? d0.toFixed(3) : '?'} m → ${d1 != null ? d1.toFixed(3) : '?'} m (tỉ lệ ${d0 && d1 ? (d1 / d0).toFixed(2) : '?'}×).<br>` +
    `<span class="bac-muted">Rig đã phóng đại — bấm “Reset khớp về gốc” ở Bước 3 để về rig ban đầu.</span>`);
  S.advResults.exaggerate = { factor, ratio: d0 && d1 ? d1 / d0 : null };
  log(`CC-6 exaggerate ×${factor}: head dist ratio ${d0 && d1 ? (d1 / d0).toFixed(2) : '?'}.`);
  return r;
}
$('bac-adv-exaggerate-btn')?.addEventListener('click', runAdvExaggerate);

// --- ADV-7: Twist Bones + Preserve Volume ---
async function runAdvTwist() {
  if (!needRig('bac-adv-twist-result')) return null;
  const r = addTwistBones(S.rig.joints);
  if (!r.added.length) {
    setResult('bac-adv-twist-result', 'Rig này đã đủ twist bones (Standard 64 có sẵn 8) — không thêm gì. Bấm “Đo xẹp cổ tay” để so sánh trước/sau twist.');
    S.advResults.twist = { added: 0 };
    return r;
  }
  applyJoints(r.joints);
  setResult('bac-adv-twist-result', `<b>Đã thêm ${r.added.length} xương xoắn:</b> ${r.added.map(esc).join(', ')}. Bấm “Đo xẹp cổ tay 90°” để so sánh trước/sau.`);
  S.advResults.twist = { added: r.added };
  log(`CC-7 twist: +${r.added.length} (${r.added.join(', ')}).`);
  return r;
}
$('bac-adv-twist-btn')?.addEventListener('click', runAdvTwist);
async function runAdvWrist() {
  if (!needRig('bac-adv-twist-result')) return null;
  const input = advInput();
  if (!input) { setResult('bac-adv-twist-result', 'Không đo được — chưa có mesh/rig.'); return null; }
  setResult('bac-adv-twist-result', 'Đang đo xẹp cổ tay 90°…');
  await sleep(0);
  const before = measureWristTwist(input, 'L', { cap: 1500 });
  const hasTwist = S.rig.joints.some((j) => j.name === 'ForeArmTwist_L');
  const after = hasTwist ? measureWristTwist(input, 'L', { cap: 1500, twistBone: 'ForeArmTwist_L' }) : null;
  setResult('bac-adv-twist-result',
    `<b>Xoay cổ tay 90° — độ xẹp vùng cổ tay (p95):</b> không twist ${fmtM(before.p95, 2)}× (tối đa ${fmtM(before.max, 2)}×, ${before.count} đỉnh) → ` +
    (after ? `có twist <b>${fmtM(after.p95, 2)}×</b> (tối đa ${fmtM(after.max, 2)}×). ${after.p95 != null && before.p95 != null && after.p95 < before.p95 ? '<span class="bac-pass">Giảm xẹp — twist chia lực xoắn làm đôi.</span>' : '<span class="bac-warn">Không giảm rõ trên mesh này (twist chỉ giúp khi weight được tính cùng twist — xem docs).</span>'}` : 'chưa đo được sau — bấm “Thêm Twist Bones” trước rồi đo lại.'));
  S.advResults.wrist = { beforeP95: before.p95, afterP95: after?.p95 ?? null };
  log(`CC-7 wrist p95 ${before.p95}→${after?.p95 ?? '?'}.`);
  return { before, after };
}
$('bac-adv-wrist-btn')?.addEventListener('click', runAdvWrist);
async function runAdvVolume() {
  if (!needRig('bac-adv-twist-result')) return null;
  const input = advInput();
  if (!input) { setResult('bac-adv-twist-result', 'Không đo được — chưa có mesh/rig.'); return null; }
  setResult('bac-adv-twist-result', 'Đang đo mất thể tích khuỷu 90°…');
  await sleep(0);
  const r = measurePreserveVolume(input, 'elbowL', { cap: 4000 });
  if (!r.ok) { setResult('bac-adv-twist-result', 'Không đo được Preserve Volume: ' + esc(r.reason || 'không rõ lý do')); return null; }
  setResult('bac-adv-twist-result',
    `<b>Preserve Volume — gập khuỷu 90°:</b> mất thể tích ${fmtM(r.lossBeforePct, 1)}% → <b>${fmtM(r.lossAfterPct, 1)}%</b> sau corrective (cải thiện ${fmtM(r.improvementPct, 1)}%, ${r.verts} đỉnh trong vùng sửa).<br>` +
    `<span class="bac-muted">Đo bằng corrective shape key (xấp xỉ giữ thể tích) — không phải solver thể tích thật của Character Creator.</span>`);
  S.advResults.volume = { before: r.before, after: r.after, improvementPct: r.improvementPct };
  log(`CC-7 preserve volume loss ${r.lossBeforePct}%→${r.lossAfterPct}%.`);
  return r;
}
$('bac-adv-volume-btn')?.addEventListener('click', runAdvVolume);

// --- ADV-8: Joint Masking ---
const ADV_MASK_LIMBS = {
  armL: { label: 'tay trái', test: (n) => /_L$/.test(n) && /Shoulder|UpperArm|ForeArm|Hand|Thumb|Index|Middle|Ring|Pinky|Extra/.test(n), role: 'upperArmL', axis: [0, 0, 1], angle: 120 },
  armR: { label: 'tay phải', test: (n) => /_R$/.test(n) && /Shoulder|UpperArm|ForeArm|Hand|Thumb|Index|Middle|Ring|Pinky|Extra/.test(n), role: 'upperArmR', axis: [0, 0, 1], angle: 120 },
  legL: { label: 'chân trái', test: (n) => /_L$/.test(n) && /UpLeg|Thigh|Leg|Calf|Foot|Toe/.test(n), role: 'thighL', axis: [1, 0, 0], angle: 90 },
  legR: { label: 'chân phải', test: (n) => /_R$/.test(n) && /UpLeg|Thigh|Leg|Calf|Foot|Toe/.test(n), role: 'thighR', axis: [1, 0, 0], angle: 90 },
};
async function runAdvMask() {
  if (!needRig('bac-adv-mask-result')) return null;
  const limb = $('bac-adv-mask-limb').value;
  const spec = ADV_MASK_LIMBS[limb];
  const names = S.rig.joints.filter((j) => spec.test(j.name)).map((j) => j.name);
  if (!names.length) { setResult('bac-adv-mask-result', 'Không thấy khớp của chi này trên rig.'); return null; }
  const input = advInput();
  if (!input) { setResult('bac-adv-mask-result', 'Không đo được — chưa có mesh/rig.'); return null; }
  const pose = [{ role: spec.role, axis: spec.axis, angleDeg: spec.angle }];
  setResult('bac-adv-mask-result', `Đang đo biến dạng vùng ${spec.label} khi xoay ${spec.role} ${spec.angle}°…`);
  await sleep(0);
  // "Trước": biến dạng của các đỉnh thuộc chi khi xoay với weight ĐẦY ĐỦ.
  // (measureMaskedDeformation với mask rỗng đếm 0 đỉnh theo thiết kế —
  // nó chỉ đếm đỉnh thuộc xương bị mask — nên đo "trước" trực tiếp bằng
  // poseSamples thay vì gọi nó với [].)
  const { poseJoints, missingRole } = poseJointsFromRoles(pose, input.jointPositions, input.mapping || null);
  if (!poseJoints) { setResult('bac-adv-mask-result', `Không đo được — thiếu xương cho vai trò ${esc(missingRole || '?')}.`); return null; }
  const armSet = new Set(names);
  const samples = buildSamples(input.positions, input.weightFor, 4000);
  let beforeMax = 0, beforeCount = 0;
  for (const s of samples) {
    const ws = s.weights || [];
    if (!ws.length) continue;
    const top = ws.reduce((a, b) => (b.w > a.w ? b : a), ws[0]);
    if (!armSet.has(top.jointKey)) continue;
    beforeCount++;
    const posed = poseSamples([s], poseJoints)[0];
    const dd = Math.hypot(posed[0] - s.pos[0], posed[1] - s.pos[1], posed[2] - s.pos[2]);
    if (dd > beforeMax) beforeMax = dd;
  }
  const before = { maxDisp: beforeCount ? beforeMax : null, count: beforeCount };
  const after = measureMaskedDeformation(input, names, pose);
  setResult('bac-adv-mask-result',
    `<b>Joint Masking — ${spec.label} (${names.length} xương):</b> ${names.map(esc).join(', ')}.<br>` +
    `Biến dạng vùng mask khi xoay ${spec.role} ${spec.angle}°: trước ${fmtM(before.maxDisp)} m (${before.count} đỉnh) → sau mask <b>${fmtM(after.maxDisp)} m</b> (${after.count} đỉnh) ${after.ok ? '<span class="bac-pass">ĐẠT — biến dạng vùng mask = 0.</span>' : '<span class="bac-fail">vẫn biến dạng — xem lại danh sách mask.</span>'}<br>` +
    `<span class="bac-muted">Đo bằng weight đã mask (xương mask không ảnh hưởng skinning). Rig trên viewport không đổi — mask chỉ áp dụng khi Bind (chưa nối vào nút Bind, xem docs).</span>`);
  S.advResults.mask = { limb, bones: names.length, beforeMax: before.maxDisp, afterMax: after.maxDisp, ok: after.ok };
  log(`CC-8 mask ${limb}: disp ${before.maxDisp}→${after.maxDisp} m.`);
  return { before, after };
}
$('bac-adv-mask-btn')?.addEventListener('click', runAdvMask);

// --- ADV-9: Semantic Search (rule-based) ---
function renderSemanticResult(r, elId) {
  if (!r.top) { setResult(elId, `Không tìm được nhóm clip nào cho “${esc(r.query)}” — thử từ khác (VD: chạy, đánh, chào, đau, lén lút).`); return; }
  const t = r.top;
  const clips = t.clips.slice(0, 8).map((c) => `${esc(c.id)} (${c.duration.toFixed(1)}s)`).join(', ');
  setResult(elId,
    `<b>Nhóm khớp nhất: ${esc(t.label)}</b>${t.nearest ? ' — <span class="bac-warn">nhóm GẦN NHẤT (không có clip đúng ý này trong thư viện)</span>' : ''} · từ khóa khớp: ${t.matched.map(esc).join(', ') || '—'}.<br>` +
    `Clip: ${clips}${t.clips.length > 8 ? ` … +${t.clips.length - 8} clip nữa` : ''}.<br>` +
    `<span class="bac-muted">Rule-based theo từ khóa + từ đồng nghĩa — KHÔNG phải semantic search AI thật.</span>`);
}
async function runAdvSearch(q) {
  const query = (q ?? $('bac-adv-search-input').value ?? '').trim();
  if (!query) { setResult('bac-adv-search-result', 'Nhập mô tả rồi bấm Tìm (VD: "ouch", "đau", "crouch walk and peek around").'); return null; }
  const r = searchSemanticClips(ALL_CLIPS, query);
  renderSemanticResult(r, 'bac-adv-search-result');
  S.advResults.search = { query, top: r.top?.id || null };
  log(`CC-9 search "${query}" → ${r.top?.id || 'không có'}.`);
  return r;
}
$('bac-adv-search-btn')?.addEventListener('click', () => runAdvSearch());
function renderSearchSamples(elId, samples, runner) {
  const el = $(elId);
  if (!el) return;
  el.innerHTML = '';
  for (const s of samples) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'bac-btn';
    b.textContent = `${s.lang === 'VI' ? '🇻🇳' : '🇬🇧'} “${s.query}”`;
    b.addEventListener('click', () => runner(s.query));
    el.appendChild(b);
  }
}

// ---------- Mở rộng tối đa (15 mục) ----------
// --- MAX-1: Batch Rig ---
async function runMaxBatch(files) {
  const list = files || [...($('bac-max-batch-files').files || [])];
  if (!list.length) { setResult('bac-max-batch-result', 'Chọn ít nhất 1 file GLB/FBX trước.'); return null; }
  const btn = $('bac-max-batch-btn');
  btn.disabled = true;
  Prog.start('Batch Rig', list.length, { cancellable: true });
  const rows = [];
  const t0 = Date.now();
  try {
    for (let i = 0; i < list.length; i++) {
      if (Prog.isCancelled()) {
        rows.push({ name: list[i].name, status: 'cancelled', reason: 'Người dùng hủy giữa các file.' });
        for (let j = i + 1; j < list.length; j++) rows.push({ name: list[j].name, status: 'skipped', reason: 'Hủy theo hàng đợi.' });
        break;
      }
      const f = list[i];
      Prog.setStep(i, `Đang rig ${f.name}…`, i / list.length);
      const tf = Date.now();
      await onImportFile(f);
      const r = await runAutoRig({ quiet: true });
      let score = null, poses = null;
      if (r) {
        const input = testRigInput();
        if (input) {
          const m = measureTestRig(input);
          const s = scoreTestRig(m);
          score = s.score;
          poses = m.poseChecks ? `${m.poseChecks.passed}/${m.poseChecks.total}` : null;
        }
      }
      rows.push({ name: f.name, status: r ? 'done' : 'failed', profile: S.profile, joints: r?.joints ?? null, mapping: r ? `${r.mapping.mapped}/${r.mapping.total}` : null, testRig: score, poses, ms: Date.now() - tf });
      await sleep(0);
    }
  } finally { btn.disabled = false; }
  const done = rows.filter((x) => x.status === 'done').length;
  const tableRows = rows.map((x) => `<tr><td>${esc(x.name)}</td><td>${esc(x.status)}</td><td>${esc(x.profile || '—')}</td><td>${x.joints ?? '—'}</td><td>${x.mapping || '—'}</td><td>${x.testRig ?? '—'}</td><td>${x.poses || '—'}</td><td>${x.ms != null ? (x.ms / 1000).toFixed(1) + 's' : '—'}</td></tr>`).join('');
  setResult('bac-max-batch-result',
    `<b>Batch Rig: ${done}/${list.length} file xong</b> trong ${((Date.now() - t0) / 1000).toFixed(1)}s (cùng cấu hình ${esc(S.profile)} · ${S.fingerCount} ngón).` +
    `<table class="bac-table"><tr><th>File</th><th>Trạng thái</th><th>Profile</th><th>Xương</th><th>Mapping</th><th>Test Rig</th><th>Tư thế</th><th>Thời gian</th></tr>${tableRows}</table>` +
    `<span class="bac-muted">File cuối cùng trong hàng đợi đang hiển thị trên viewport.</span>`);
  Prog.finish(`Batch Rig xong — ${done}/${list.length} file.`, 100);
  S.maxResults.batch = { done, total: list.length, rows };
  log(`MAX-1 batch: ${done}/${list.length} done in ${Date.now() - t0} ms.`);
  return { done, total: list.length, rows };
}
$('bac-max-batch-btn')?.addEventListener('click', () => runMaxBatch());

// --- MAX-2: Rig Presets ---
function applyPresetConfig(cfg, label) {
  S.profile = cfg.profileId;
  S.fingerCount = cfg.fingerCount;
  S.exportPreset = cfg.exportPreset || S.exportPreset;
  $('bac-profile-select').value = cfg.profileId;
  $('bac-finger-select').value = String(cfg.fingerCount);
  $('bac-export-preset').value = S.exportPreset;
  S.advFlags = { twistBones: !!cfg.twistBones, springBones: !!cfg.springBones };
  setResult('bac-max-preset-result',
    `<b>Đã áp preset ${esc(label || cfg.profileId)}:</b> profile ${esc(cfg.profileId)} · ${cfg.fingerCount} ngón · xuất ${esc(S.exportPreset)} · twist ${cfg.twistBones ? 'bật' : 'tắt'} · spring ${cfg.springBones ? 'bật' : 'tắt'} · phóng đại ×${cfg.exaggerate ?? 1}.<br>` +
    `<span class="bac-muted">Cấu hình áp cho lần Auto-Rig tiếp theo ở Bước 3 (rig hiện tại không đổi).</span>`);
  S.maxResults.preset = { ...cfg };
  log(`MAX-2 preset ${cfg.profileId} applied.`);
  return cfg;
}
async function runMaxPresetApply() {
  const id = $('bac-max-preset-select').value;
  const p = RIG_PRESETS[id];
  if (!p) { setResult('bac-max-preset-result', 'Preset không tồn tại: ' + esc(id)); return null; }
  return applyPresetConfig({ profileId: p.profileId, fingerCount: p.fingerCount, exportPreset: p.exportPreset, exaggerate: p.exaggerate, twistBones: p.twistBones, springBones: p.springBones }, p.label || id);
}
$('bac-max-preset-apply-btn')?.addEventListener('click', runMaxPresetApply);
async function runMaxPresetSave() {
  const cfg = { profileId: S.profile, fingerCount: S.fingerCount, exportPreset: S.exportPreset, exaggerate: 1, twistBones: !!S.advFlags.twistBones, springBones: !!S.advFlags.springBones };
  const json = saveRigPreset(cfg);
  downloadBlob(new Blob([json], { type: 'application/json' }), 'basicaccurig-preset.json');
  setResult('bac-max-preset-result', `<b>Đã tải preset hiện tại:</b> ${esc(cfg.profileId)} · ${cfg.fingerCount} ngón · xuất ${esc(cfg.exportPreset)} (file basicaccurig-preset.json).`);
  return cfg;
}
$('bac-max-preset-save-btn')?.addEventListener('click', runMaxPresetSave);
$('bac-max-preset-load-btn')?.addEventListener('click', () => $('bac-max-preset-file').click());
async function runMaxPresetLoad(file) {
  const f = file || $('bac-max-preset-file').files?.[0];
  if (!f) { setResult('bac-max-preset-result', 'Chọn 1 file preset .json trước.'); return null; }
  const text = await f.text();
  const r = loadRigPreset(text);
  if (!r.ok) { setResult('bac-max-preset-result', 'Preset lỗi: ' + esc(r.error || 'không đọc được.')); return null; }
  return applyPresetConfig(r.config, r.config.profileId);
}
$('bac-max-preset-file')?.addEventListener('change', (e) => { const f = e.target.files?.[0]; if (f) runMaxPresetLoad(f); });

// --- MAX-3: Hand poses + Finger IK ---
function renderHandPoseButtons() {
  const row = $('bac-max-handpose-row');
  if (!row) return;
  row.innerHTML = '';
  for (const [id, p] of Object.entries(HAND_POSES)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'bac-btn';
    b.textContent = p.label;
    b.addEventListener('click', () => runMaxHandPose(id));
    row.appendChild(b);
  }
}
async function runMaxHandPose(poseId) {
  if (!needRig('bac-max-handpose-result')) return null;
  let joints = S.rig.joints;
  let moved = 0;
  for (const side of ['L', 'R']) {
    const r = applyHandPose(joints, side, poseId);
    if (!r.ok) { setResult('bac-max-handpose-result', 'Không áp được tư thế tay: ' + esc(r.reason || '')); return null; }
    joints = r.joints;
    moved += r.moved.length;
  }
  applyJoints(joints);
  const label = HAND_POSES[poseId]?.label || poseId;
  setResult('bac-max-handpose-result', `<b>Tư thế tay: ${esc(label)}</b> — áp lên cả 2 tay (${moved} khớp ngón di chuyển, xem marker trên viewport).`);
  S.maxResults.handPose = { pose: poseId, moved };
  log(`MAX-3 hand pose ${poseId}: ${moved} khớp.`);
  return { pose: poseId, moved };
}
async function runMaxFingerIK() {
  if (!needRig('bac-max-handpose-result')) return null;
  const tip = S.rig.joints.find((j) => j.name === 'Index03_L') || S.rig.joints.find((j) => j.name === 'Index02_L');
  const hand = S.rig.joints.find((j) => j.name === 'Hand_L');
  if (!tip || !hand) { setResult('bac-max-handpose-result', 'Không thấy đầu ngón trỏ / bàn tay trái — rig này có thể là Basic 35 (chỉ 1 đốt/ngón, không đủ đốt làm Finger IK).'); return null; }
  // Kéo đầu ngón VỀ PHÍA lòng bàn tay 1,5 cm (nằm trong tầm với của chuỗi
  // ngón). Đẩy RA NGOÀI 2 cm như bản đầu thì quá tầm (ngón đã duỗi thẳng)
  // và IK báo unreachable — đúng nhưng không demo được gì.
  const dir = [tip.position[0] - hand.position[0], tip.position[1] - hand.position[1], tip.position[2] - hand.position[2]];
  const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  const target = [tip.position[0] - (dir[0] / len) * 0.015, tip.position[1] - (dir[1] / len) * 0.015, tip.position[2] - (dir[2] / len) * 0.015];
  const r = fingerIK(S.rig.joints, 'L', 'Index', target);
  if (!r.ok) { setResult('bac-max-handpose-result', 'Finger IK không chạy được: ' + esc(r.reason || '')); return null; }
  applyJoints(r.joints);
  setResult('bac-max-handpose-result', `<b>Finger IK — ngón trỏ trái:</b> kéo đầu ngón về phía lòng bàn tay 1,5 cm → ${r.reachable ? 'tới được' : 'KHÔNG tới được (quá tầm)'} · sai số còn lại ${r.error.toExponential(1)} m · góc gập ${r.bendDeg != null ? r.bendDeg.toFixed(1) + '°' : '?'}.`);
  S.maxResults.fingerIK = { reachable: r.reachable, error: r.error };
  log(`MAX-3 finger IK: reachable=${r.reachable} error=${r.error}.`);
  return r;
}
$('bac-max-fingerik-btn')?.addEventListener('click', runMaxFingerIK);

// --- MAX-4: Foot IK + foot-roll ---
async function runMaxFootRoll() {
  if (!needRig('bac-max-foot-result')) return null;
  let joints = S.rig.joints;
  let heelL = null, heelR = null;
  for (const side of ['L', 'R']) {
    const r = applyFootRoll(joints, side, { heel: 30, foot: 45, toe: 30 });
    if (!r.ok) { setResult('bac-max-foot-result', 'Foot-roll không chạy được: ' + esc(r.reason || '')); return null; }
    joints = r.joints;
    if (side === 'L') heelL = r.heelAngleDeg; else heelR = r.heelAngleDeg;
  }
  applyJoints(joints);
  setResult('bac-max-foot-result', `<b>Foot-roll:</b> gót 30° → bàn 45° → ngón 30° (cả 2 chân). Góc gót đo lại thực tế: trái ${heelL}° · phải ${heelR}° (góc giữa đoạn gót→bàn và mặt đất).`);
  S.maxResults.footRoll = { heelL, heelR };
  log(`MAX-4 foot-roll heel ${heelL}°/${heelR}°.`);
  return { heelL, heelR };
}
$('bac-max-footroll-btn')?.addEventListener('click', runMaxFootRoll);
async function runMaxFootIK() {
  if (!needRig('bac-max-foot-result')) return null;
  const foot = S.rig.joints.find((j) => j.name === 'Foot_L');
  if (!foot) { setResult('bac-max-foot-result', 'Không thấy khớp Foot_L.'); return null; }
  const target = [foot.position[0] + 0.05, foot.position[1] + 0.02, foot.position[2]];
  const r = footIK(S.rig.joints, 'L', target);
  if (!r.ok) { setResult('bac-max-foot-result', 'Foot IK không chạy được: ' + esc(r.reason || '')); return null; }
  applyJoints(r.joints);
  setResult('bac-max-foot-result', `<b>Foot IK — chân trái:</b> kéo bàn chân +5 cm X / +2 cm Y → ${r.reachable ? 'tới được' : 'KHÔNG tới được'} · sai số ${r.error.toExponential(1)} m.`);
  S.maxResults.footIK = { reachable: r.reachable, error: r.error };
  log(`MAX-4 foot IK: reachable=${r.reachable} error=${r.error}.`);
  return r;
}
$('bac-max-footik-btn')?.addEventListener('click', runMaxFootIK);

// --- MAX-5: Xương phụ váy/cape/tóc ---
async function runMaxCloth() {
  if (!needRig('bac-max-cloth-result')) return null;
  const flat = rigFlat();
  const det = detectClothRegion(flat, S.height);
  if (det.region.kind === 'none') {
    setResult('bac-max-cloth-result', 'Không phát hiện vùng vải dài (váy/cape/tóc) trên mesh này.');
    S.maxResults.cloth = { kind: 'none' };
    return det;
  }
  const r = addClothChain(S.rig.joints, flat, S.height, { count: 3 });
  if (!r.ok) { setResult('bac-max-cloth-result', 'Không gắn được chain: ' + esc(r.reason || '')); return null; }
  applyJoints(r.joints);
  setResult('bac-max-cloth-result',
    `<b>Vùng vải: ${esc(det.region.label)}</b> — ${det.region.count.toLocaleString()} đỉnh (${(det.region.frac * 100).toFixed(1)}% mesh).<br>` +
    `Chain: ${r.chain.length} đốt dưới ${esc(r.anchor)} (dài mỗi đốt ${r.linkLength.toFixed(3)} m) + spring. Độ đung đưa tối đa khi dao động thử: <b>${r.maxSwing.toFixed(3)} m / ${r.maxSwingDeg.toFixed(1)}°</b>.`);
  S.maxResults.cloth = { kind: det.region.kind, frac: det.region.frac, maxSwing: r.maxSwing, maxSwingDeg: r.maxSwingDeg, chain: r.chain };
  log(`MAX-5 cloth ${det.region.kind}: chain ${r.chain.length}, swing ${r.maxSwing.toFixed(3)} m.`);
  return r;
}
$('bac-max-cloth-btn')?.addEventListener('click', runMaxCloth);

// --- MAX-6: Weight Paint nâng cao ---
function fillMaxWpBoneSelect() {
  const el = $('bac-max-wp-bone');
  const src = $('bac-paint-bone');
  if (!el || !src || el.options.length > 1) return;
  for (const o of src.options) {
    if (!o.value) continue;
    el.add(new Option(o.textContent, o.value));
  }
}
function advancedWeightData() {
  if (!S.rig) return null;
  const geo = collectMeasureGeometry();
  if (!geo.positions.length || !geo.indices) return null;
  const segs = rigSegmentsFor(S.rig.joints, S.worldJoints);
  const wf = weightForFromSegments(geo.positions, segs);
  const n = geo.positions.length / 3;
  // The max module's weight functions use {bone, w} entries, but
  // weightForFromSegments returns {jointKey, w} — normalize here (found
  // live: blur collapsed every vertex to a single {bone: undefined} entry
  // so mean/max went to 0, and gradient silently added a spurious entry
  // to every vertex instead of changing the real weight).
  const weights = new Array(n);
  for (let vi = 0; vi < n; vi++) weights[vi] = (wf(vi) || []).map(({ jointKey, w }) => ({ bone: jointKey, w }));
  const adj = buildMaxAdjacency(geo.indices, n);
  return { weights, adj, positions: geo.positions, n };
}
async function runMaxWeightBlur() {
  if (!needRig('bac-max-wp-result')) return null;
  setResult('bac-max-wp-result', 'Đang tính weight + blur toàn vùng…');
  await sleep(0);
  const d = advancedWeightData();
  if (!d) { setResult('bac-max-wp-result', 'Không đo được — mesh không có mặt tam giác.'); return null; }
  const before = neighborWeightDeviation(d.weights, d.adj);
  const blurred = blurWeights(d.weights, d.adj, 2);
  const after = neighborWeightDeviation(blurred, d.adj);
  setResult('bac-max-wp-result',
    `<b>Blur toàn vùng (2 lượt):</b> độ lệch trọng số giữa đỉnh kề — trung bình ${fmtM(before.mean)} → ${fmtM(after.mean)} · tối đa ${fmtM(before.max)} → <b>${fmtM(after.max)}</b> (${before.n.toLocaleString()} cặp kề).<br>` +
    `<span class="bac-muted">Blur làm mượt đường biên weight (max giảm, mean gần như giữ nguyên — đúng tính chất của blur). Đo trên weight tính từ rig hiện tại, chưa ghi vào mesh.</span>`);
  S.maxResults.weightBlur = { beforeMean: before.mean, afterMean: after.mean, beforeMax: before.max, afterMax: after.max };
  log(`MAX-6 blur: max ${before.max}→${after.max}.`);
  return { before, after };
}
$('bac-max-wp-blur-btn')?.addEventListener('click', runMaxWeightBlur);
async function runMaxWeightGradient() {
  if (!needRig('bac-max-wp-result')) return null;
  fillMaxWpBoneSelect();
  const bone = $('bac-max-wp-bone').value;
  if (!bone) { setResult('bac-max-wp-result', 'Chọn 1 xương trước (VD: ForeArm_L).'); return null; }
  setResult('bac-max-wp-result', `Đang tính gradient ${bone} theo trục Y…`);
  await sleep(0);
  const d = advancedWeightData();
  if (!d) { setResult('bac-max-wp-result', 'Không đo được — mesh không có mặt tam giác.'); return null; }
  const g = gradientWeights(d.weights, d.positions, bone, 'y', 0, 1);
  let min = 1, max = 0, count = 0, loSum = 0, loN = 0, hiSum = 0, hiN = 0;
  let yMin = Infinity, yMax = -Infinity;
  for (let i = 0; i + 2 < d.positions.length; i += 3) { const y = d.positions[i + 1]; if (y < yMin) yMin = y; if (y > yMax) yMax = y; }
  const third = (yMax - yMin) / 3;
  for (let vi = 0; vi < d.n; vi++) {
    const e = g[vi].find((x) => x.bone === bone);
    if (!e) continue;
    count++;
    min = Math.min(min, e.w); max = Math.max(max, e.w);
    const y = d.positions[vi * 3 + 1];
    if (y < yMin + third) { loSum += e.w; loN++; }
    if (y > yMax - third) { hiSum += e.w; hiN++; }
  }
  setResult('bac-max-wp-result', `<b>Gradient ${esc(bone)} theo trục Y:</b> ${count.toLocaleString()} đỉnh có weight · từ ${min.toFixed(2)} (dưới) tới ${max.toFixed(2)} (trên) · trung bình 1/3 dưới ${loN ? (loSum / loN).toFixed(2) : '?'} vs 1/3 trên ${hiN ? (hiSum / hiN).toFixed(2) : '?'} (trên phải nặng hơn vì gradient tăng dần theo Y).<br><span class="bac-muted">Đo trên weight tính từ rig hiện tại, chưa ghi vào mesh.</span>`);
  S.maxResults.weightGradient = { bone, count, min, max, loMean: loN ? loSum / loN : null, hiMean: hiN ? hiSum / hiN : null };
  log(`MAX-6 gradient ${bone}: ${count} đỉnh, ${min.toFixed(2)}→${max.toFixed(2)}.`);
  return { bone, count, min, max };
}
$('bac-max-wp-gradient-btn')?.addEventListener('click', runMaxWeightGradient);
async function runMaxWeightStroke() {
  if (!needRig('bac-max-wp-result')) return null;
  fillMaxWpBoneSelect();
  const bone = $('bac-max-wp-bone').value || 'ForeArm_L';
  const mode = $('bac-max-wp-mode').value;
  const radius = parseFloat($('bac-max-wp-radius').value) || 0.05;
  const strength = parseFloat($('bac-max-wp-strength').value) || 0.5;
  const d = advancedWeightData();
  if (!d) { setResult('bac-max-wp-result', 'Không đo được — mesh không có mặt tam giác.'); return null; }
  const jointPos = S.worldJoints[bone];
  if (!jointPos) { setResult('bac-max-wp-result', 'Không thấy khớp ' + esc(bone) + ' trên rig.'); return null; }
  const verts = [];
  const r2 = radius * radius;
  for (let vi = 0; vi < d.n; vi++) {
    const dx = d.positions[vi * 3] - jointPos[0], dy = d.positions[vi * 3 + 1] - jointPos[1], dz = d.positions[vi * 3 + 2] - jointPos[2];
    const dist2 = dx * dx + dy * dy + dz * dz;
    // weightPaintStroke takes [{vi, dist}] (dist 0..1 trong bán kính cọ)
    // — passing plain indices crashed it (found live: vi=undefined).
    if (dist2 <= r2) verts.push({ vi, dist: Math.sqrt(dist2) / radius });
  }
  if (!verts.length) { setResult('bac-max-wp-result', `Không có đỉnh nào trong bán kính ${radius} m quanh ${esc(bone)} — tăng bán kính lên.`); return null; }
  const painted = weightPaintStroke(d.weights, verts, bone, mode, strength);
  let changed = 0, maxDelta = 0;
  for (const { vi } of verts) {
    const b0 = (d.weights[vi].find((x) => x.bone === bone) || { w: 0 }).w;
    const b1 = (painted[vi].find((x) => x.bone === bone) || { w: 0 }).w;
    if (Math.abs(b1 - b0) > 1e-9) { changed++; maxDelta = Math.max(maxDelta, Math.abs(b1 - b0)); }
  }
  setResult('bac-max-wp-result', `<b>Tô 1 nét ${esc(mode)} quanh ${esc(bone)}</b> (bán kính ${radius} m, lực ${strength}): ${verts.length.toLocaleString()} đỉnh trong cọ · ${changed.toLocaleString()} đỉnh đổi weight · lệch tối đa ${maxDelta.toFixed(2)}.<br><span class="bac-muted">Demo trên weight tính từ rig hiện tại, chưa ghi vào mesh.</span>`);
  S.maxResults.weightStroke = { bone, mode, verts: verts.length, changed, maxDelta };
  log(`MAX-6 stroke ${mode} ${bone}: ${changed}/${verts.length} đỉnh đổi.`);
  return { verts: verts.length, changed, maxDelta };
}
$('bac-max-wp-stroke-btn')?.addEventListener('click', runMaxWeightStroke);

// --- MAX-7: Pose Library ---
const POSE_LS_KEY = (name) => `bac-pose-${name}`;
async function runMaxPoseSave() {
  if (!needRig('bac-max-pose-result')) return null;
  const name = ($('bac-max-pose-name').value || '').trim() || 'pose-1';
  const snap = snapshotPose(S.rig.joints);
  try { localStorage.setItem(POSE_LS_KEY(name), JSON.stringify(snap)); } catch { /* storage bị chặn/đầy — vẫn tải file */ }
  const json = savePoseFile(name, S.rig.joints);
  downloadBlob(new Blob([json], { type: 'application/json' }), `basicaccurig-pose-${name}.json`);
  setResult('bac-max-pose-result', `<b>Đã lưu pose “${esc(name)}”</b> (${snap.joints.length} khớp) — lưu trong trình duyệt + tải file .json.`);
  S.maxResults.poseSaved = name;
  log(`MAX-7 pose saved: ${name} (${snap.joints.length} khớp).`);
  return { name, joints: snap.joints.length };
}
$('bac-max-pose-save-btn')?.addEventListener('click', runMaxPoseSave);
$('bac-max-pose-load-btn')?.addEventListener('click', () => $('bac-max-pose-file').click());
async function runMaxPoseLoad(file) {
  if (!needRig('bac-max-pose-result')) return null;
  const f = file || $('bac-max-pose-file').files?.[0];
  if (!f) { setResult('bac-max-pose-result', 'Chọn 1 file pose .json trước.'); return null; }
  const text = await f.text();
  const r = loadPoseFile(text);
  if (!r.ok) { setResult('bac-max-pose-result', 'Pose lỗi: ' + esc(r.error || '')); return null; }
  const applied = applySnapshotPose(S.rig.joints, r.snapshot);
  applyJoints(applied.joints);
  setResult('bac-max-pose-result', `<b>Đã tải pose “${esc(r.name)}”:</b> áp ${applied.applied} khớp${applied.missing.length ? ` · ${applied.missing.length} khớp trong file không có trên rig này (bỏ qua)` : ''}.`);
  S.maxResults.poseLoaded = { name: r.name, applied: applied.applied };
  log(`MAX-7 pose loaded: ${r.name} (${applied.applied} khớp).`);
  return r;
}
$('bac-max-pose-file')?.addEventListener('change', (e) => { const f = e.target.files?.[0]; if (f) runMaxPoseLoad(f); });
async function runMaxPosePreset(kind) {
  if (!needRig('bac-max-pose-result')) return null;
  let r;
  if (kind === 't') r = posePresetTPose(S.rig.joints, 90);
  else if (kind === 'a') r = posePresetTPose(S.rig.joints, 45);
  else if (kind === 'rest') {
    if (!S.restJoints) { setResult('bac-max-pose-result', 'Chưa có pose gốc — chạy Auto-Rig ở Bước 3 trước.'); return null; }
    r = { joints: S.restJoints.map((j) => ({ ...j, position: [...j.position] })), ok: true };
  }
  if (!r.ok) { setResult('bac-max-pose-result', 'Không áp được pose: ' + esc(r.reason || '')); return null; }
  applyJoints(r.joints);
  const label = kind === 't' ? 'T-pose (90°)' : kind === 'a' ? 'A-pose (45°)' : 'Rest (về gốc)';
  setResult('bac-max-pose-result', `<b>Pose ${label}:</b> đã áp lên viewport. Bấm “Reset khớp về gốc” ở Bước 3 để về rig ban đầu.`);
  S.maxResults.posePreset = label;
  return r;
}
$('bac-max-pose-t-btn')?.addEventListener('click', () => runMaxPosePreset('t'));
$('bac-max-pose-a-btn')?.addEventListener('click', () => runMaxPosePreset('a'));
$('bac-max-pose-rest-btn')?.addEventListener('click', () => runMaxPosePreset('rest'));
async function runMaxPoseMirror() {
  if (!needRig('bac-max-pose-result')) return null;
  const r = mirrorPoseJoints(S.rig.joints, 0);
  applyJoints(r.joints);
  setResult('bac-max-pose-result', `<b>Mirror pose:</b> trái ↔ phải đã đổi chỗ (qua x = 0, ${r.mirrored} khớp).`);
  S.maxResults.poseMirror = { mirrored: r.mirrored };
  log(`MAX-7 mirror pose: ${r.mirrored} khớp.`);
  return r;
}
$('bac-max-pose-mirror-btn')?.addEventListener('click', runMaxPoseMirror);

// --- MAX-8: Animation Layers ---
function fillLayerSelects() {
  const base = $('bac-max-layer-base'), top = $('bac-max-layer-top');
  if (!base || !top || base.options.length) return;
  const walk = ALL_CLIPS.find((c) => c.kind === 'walk');
  const wave = ALL_CLIPS.find((c) => c.kind === 'wave');
  for (const c of ALL_CLIPS) {
    base.add(new Option(`${c.name} (${c.duration.toFixed(1)}s)`, c.id));
    top.add(new Option(`${c.name} (${c.duration.toFixed(1)}s)`, c.id));
  }
  if (walk) base.value = walk.id;
  if (wave) top.value = wave.id;
}
async function runMaxLayer() {
  const baseId = $('bac-max-layer-base').value, topId = $('bac-max-layer-top').value;
  const weight = parseFloat($('bac-max-layer-weight').value);
  const w = Number.isFinite(weight) ? weight : 1;
  const baseDef = ALL_CLIPS.find((c) => c.id === baseId);
  const topDef = ALL_CLIPS.find((c) => c.id === topId);
  if (!baseDef || !topDef) { setResult('bac-max-layer-result', 'Chọn 2 clip trước.'); return null; }
  const r = measureProceduralLayer(baseDef, topDef, w);
  const seam = clipSeamError(r.layered);
  setResult('bac-max-layer-result',
    `<b>Layer additive:</b> ${esc(topDef.name)} (trọng số ${w}) trên nền ${esc(baseDef.name)}.<br>` +
    `Độ lệch góc khớp so với clip gốc: tối đa <b>${r.deviation.maxDevDeg.toFixed(1)}°</b> (trung bình ${r.deviation.meanDevDeg.toFixed(1)}°) · đường nối vòng lặp: seam ${seam} ${seam === 0 ? '<span class="bac-pass">(khít — vòng lặp liền mạch)</span>' : '<span class="bac-fail">(HỞ — vòng lặp bị giật)</span>'}.`);
  S.maxResults.layer = { maxDevDeg: r.deviation.maxDevDeg, meanDevDeg: r.deviation.meanDevDeg, seam };
  log(`MAX-8 layer ${topDef.id} on ${baseDef.id}: maxDev ${r.deviation.maxDevDeg.toFixed(1)}°, seam ${seam}.`);
  return r;
}
$('bac-max-layer-btn')?.addEventListener('click', runMaxLayer);

// --- MAX-9: Root Motion ---
async function runMaxRootMotion() {
  const walk = ALL_CLIPS.find((c) => c.kind === 'walk');
  if (!walk) { setResult('bac-max-rootmotion-result', 'Không thấy clip walk trong thư viện.'); return null; }
  const proc = generateProceduralClip(walk);
  const rm = extractRootMotion(proc);
  setResult('bac-max-rootmotion-result',
    `<b>Root Motion — ${esc(walk.name)} (${walk.duration.toFixed(1)}s):</b> quãng đường ${rm.distance.toFixed(2)} m · tốc độ trung bình ${rm.meanSpeed.toFixed(2)} m/s · hướng ${rm.headingDeg ?? '?'}° · ${rm.hasRootTrack ? 'có track hips' : 'không có track root'} (in-place).<br>` +
    `<span class="bac-muted">${esc(rm.note || '')} Clip procedural của trang đi tại chỗ nên quãng đường = 0 là ĐÚNG, không phải lỗi. Bake root motion khi xuất: ${S.bakeRootMotion ? 'BẬT' : 'TẮT'} (tick ở trên — lưu vào biên nhận xuất).</span>`);
  S.maxResults.rootMotion = { distance: rm.distance, meanSpeed: rm.meanSpeed, hasRootTrack: rm.hasRootTrack };
  log(`MAX-9 root motion walk: dist=${rm.distance} speed=${rm.meanSpeed}.`);
  return rm;
}
$('bac-max-rootmotion-btn')?.addEventListener('click', runMaxRootMotion);
$('bac-max-rootmotion-bake')?.addEventListener('change', (e) => { S.bakeRootMotion = e.target.checked; log(`MAX-9 bake root motion ${S.bakeRootMotion ? 'BẬT' : 'TẮT'}.`); });

// --- MAX-10: Preset tỉ lệ cơ thể ---
async function runMaxBodyRatio() {
  if (!needFile('bac-max-bodyratio-result') || !needRig('bac-max-bodyratio-result')) return null;
  const br = measureBodyRatio(rigFlat(), S.height);
  if (br.headRatio == null) { setResult('bac-max-bodyratio-result', 'Không đo được tỉ lệ đầu: ' + esc(br.reason || '')); return null; }
  const sug = suggestBodyPreset(br.headRatio);
  // FIX-D: áp theo tỉ lệ ĐÃ ĐO (targetHeadRatio = br.headRatio), không
  // đẩy lên tỉ lệ canned của preset (chibi 0.26 trong khi đo 0.17–0.19).
  const applied = applyBodyPreset(S.rig.joints, sug.preset, S.height, { targetHeadRatio: br.headRatio });
  if (applied.ok) applyJoints(applied.joints);
  // Đồng bộ gợi ý preset vào select Bước 3 để lần Auto-Rig sau dùng
  // đúng profile/ngón (trước đây handler không hề chạm tới 2 select này).
  const profileSel = $('bac-profile-select'), fingerSel = $('bac-finger-select');
  if (profileSel && applied.profileId) { profileSel.value = applied.profileId; S.profile = applied.profileId; }
  if (fingerSel && applied.fingerCount != null) { fingerSel.value = String(applied.fingerCount); S.fingerCount = applied.fingerCount; }
  setResult('bac-max-bodyratio-result',
    `<b>Tỉ lệ đầu/thân: ${(br.headRatio * 100).toFixed(1)}%</b> (đầu cao ${br.headHeight.toFixed(2)} m / tổng ${S.height.toFixed(2)} m, ${br.headCount.toLocaleString()} đỉnh vùng đầu) → gợi ý preset <b>${esc(sug.preset)}</b> (${esc(BODY_PRESETS[sug.preset]?.label || '')})${sug.nearBoundary ? ` — <span class="bac-warn">gần ngưỡng phân loại (cách ${sug.boundaryGap} — gần như preset “${esc(sug.nearestOther || '')}”, tự chọn lại nếu cần)</span>` : ''}.<br>` +
    (applied.ok ? `Đã áp preset theo tỉ lệ đã đo: tỉ lệ đầu ${fmtM(applied.headRatioBefore)} → ${fmtM(applied.headRatioAfter)} (scale đầu ×${applied.headScale}). Profile Bước 3 đã đổi sang “${esc(applied.profileId)}”, ngón → ${applied.fingerCount}. Bấm Reset khớp ở Bước 3 để về gốc.` : 'Không áp được preset: ' + esc(applied.reason || '')));
  S.maxResults.bodyRatio = { headRatio: br.headRatio, suggested: sug.preset, after: applied.headRatioAfter, nearBoundary: sug.nearBoundary };
  log(`MAX-10 body ratio ${br.headRatio} → preset ${sug.preset}${sug.nearBoundary ? ' (gần ngưỡng)' : ''}.`);
  return { br, sug, applied };
}
$('bac-max-bodyratio-btn')?.addEventListener('click', runMaxBodyRatio);

// --- MAX-11: Facial ước lượng ---
async function runMaxFacial() {
  if (!needRig('bac-max-facial-result')) return null;
  const r = estimateFacialBones(S.rig.joints, rigFlat(), S.height);
  if (!r.ok) { setResult('bac-max-facial-result', 'Không thêm được xương mặt: ' + esc(r.reason || '')); return null; }
  applyJoints(r.joints);
  setResult('bac-max-facial-result',
    `<b>Đã thêm ${r.bones.length} xương mặt ước lượng:</b> ${r.bones.map((b) => `${esc(b.name)} (${esc(b.confidence)})`).join(', ')}.<br>` +
    `<span class="bac-note">Đo mắt (sliver mặt trước): đối xứng trái/phải ${r.eyeSymMm != null ? r.eyeSymMm + ' mm' : '—'} · mắt lùi sau mặt trước ${r.eyeZGapMm != null ? r.eyeZGapMm + ' mm' : '—'} · ${r.sliverN ?? '—'} đỉnh sliver · hàm y=${r.jawY != null ? r.jawY.toFixed(3) + ' m' : '—'} (${esc(r.jawMethod || '')}).</span><br>` +
    `<span class="bac-warn">${esc(r.note || 'AccuRIG thật không có facial rig — đây chỉ là xương ước lượng từ hình học; biểu cảm thật phải làm trong DCC.')}</span>`);
  S.maxResults.facial = { bones: r.bones.map((b) => b.name), eyeSymMm: r.eyeSymMm, eyeZGapMm: r.eyeZGapMm };
  log(`MAX-11 facial: +${r.bones.length} xương ước lượng.`);
  return r;
}
$('bac-max-facial-btn')?.addEventListener('click', runMaxFacial);

// --- MAX-12: Retarget so sánh song song ---
const MIXAMO_21 = ['Hips', 'Spine', 'Spine1', 'Neck', 'Head', 'LeftShoulder', 'RightShoulder', 'LeftArm', 'RightArm', 'LeftForeArm', 'RightForeArm', 'LeftHand', 'RightHand', 'LeftUpLeg', 'RightUpLeg', 'LeftLeg', 'RightLeg', 'LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase'];
async function runMaxRetarget() {
  if (!needRig('bac-max-retarget-result')) return null;
  const basic35 = generateRig('basic35', S.height);
  const mixamoJoints = basic35.joints.filter((j) => MIXAMO_21.includes(j.name));
  if (mixamoJoints.length < 15) { setResult('bac-max-retarget-result', `Không đủ khớp Mixamo 21 để so sánh (chỉ thấy ${mixamoJoints.length}).`); return null; }
  const rots = [
    { role: 'upperArmL', axis: [0, 0, 1], angleDeg: 90 },
    { role: 'upperArmR', axis: [0, 0, 1], angleDeg: -90 },
    { role: 'thighL', axis: [1, 0, 0], angleDeg: -45 },
  ];
  // So sánh like-for-like: rig AccuRIG 64 MỚI (chưa chỉnh sửa) vs rig
  // Mixamo 21 mới, cùng chiều cao. compareRetarget đo lệch theo hướng
  // đoạn xương lúc nghỉ nên rất nhạy với vị trí khớp nghỉ — dùng rig hiện
  // tại (đã qua Midpoint/Symmetry/Exaggerate) sẽ đo cả drift do chỉnh
  // sửa, không phải lỗi retarget (đã thấy live: 140,29° trên rig đã sửa
  // vs 0,00° trên rig mới).
  const fresh64 = generateRig('standard64', S.height);
  const cmp = compareRetarget(rots, { joints: fresh64.joints }, { joints: mixamoJoints }, { height: S.height });
  const rows = (cmp.perRole || []).map((r) => `<tr><td>${esc(r.role)}</td><td>${r.devDeg != null ? r.devDeg.toFixed(2) + '°' : '—'}</td><td>${r.devMm != null ? r.devMm.toFixed(1) + ' mm' : '—'}</td><td>${r.devMmPerH != null ? r.devMmPerH.toFixed(1) + ' mm/H' : '—'}</td><td>${esc(r.reason || '')}</td></tr>`).join('');
  setResult('bac-max-retarget-result',
    `<b>Retarget song song (rig mới, chưa chỉnh sửa):</b> ${cmp.compared} vai trò so sánh · lệch góc tối đa <b>${cmp.maxDevDeg != null ? cmp.maxDevDeg.toFixed(2) + '°' : '?'}</b> · trung bình ${cmp.meanDevDeg != null ? cmp.meanDevDeg.toFixed(2) + '°' : '?'} · lệch vị trí tối đa <b>${cmp.maxDevMm != null ? cmp.maxDevMm.toFixed(1) + ' mm' : '?'}</b> (${cmp.maxDevMmPerH != null ? cmp.maxDevMmPerH.toFixed(1) + ' mm/H' : '?'}).<br>` +
    `<table class="bac-table"><tr><th>Vai trò</th><th>Lệch góc (3D)</th><th>Lệch vị trí</th><th>Lệch / chiều cao</th><th>Ghi chú</th></tr>${rows}</table>` +
    `<span class="bac-note">Cùng 1 clip áp lên cả 2 rig. Lệch góc là góc 3D thật giữa 2 hướng đoạn xương sau pose (metric cũ đo hiệu góc nâng, mù hoàn toàn với clip xoay 90° quanh Z — đã sửa). Số đo nhạy với hướng xương lúc nghỉ — nếu đã chỉnh khớp bằng Midpoint/Symmetry, lệch sẽ lớn hơn và đó là drift do chỉnh sửa, không phải lỗi retarget.</span>`);
  S.maxResults.retarget = { compared: cmp.compared, maxDevDeg: cmp.maxDevDeg, meanDevDeg: cmp.meanDevDeg, maxDevMm: cmp.maxDevMm, maxDevMmPerH: cmp.maxDevMmPerH };
  log(`MAX-12 retarget: compared=${cmp.compared} maxDev=${cmp.maxDevDeg}°.`);
  return cmp;
}
$('bac-max-retarget-btn')?.addEventListener('click', runMaxRetarget);

// --- MAX-13: Rig Report Card ---
async function runMaxReportCard() {
  if (!needFile('bac-max-reportcard-result')) return null;
  const card = buildReportCard({
    fileName: S.file?.name || null,
    jointCount: S.boneOrder.length || null,
    vertCount: S.stats?.verts ?? null,
    triCount: S.stats?.tris ?? null,
    profileId: S.profile, fingerCount: S.fingerCount,
    testRig: S.testRig || null, extreme: S.extreme || null,
    mapping: S.mapReport || null, health: S.health || null,
    exportSizeBytes: S.lastExportBytes,
    stepTimesMs: S.stepTimes || {},
    notes: [
      S.bakeRootMotion ? 'Bake root motion khi xuất: BẬT.' : 'Bake root motion khi xuất: TẮT.',
      'Report Card tổng hợp từ trạng thái hiện tại của trang.',
    ],
  });
  S.lastReportCard = card.json;
  const c = card.card;
  setResult('bac-max-reportcard-result',
    `<b>Rig Report Card — ${esc(c.file || '?')}</b><br>` +
    `Xương: ${c.bones ?? '—'} · Đỉnh: ${c.vertices?.toLocaleString() ?? '—'} · Tris: ${c.triangles?.toLocaleString() ?? '—'} · Profile: ${esc(c.profile || '—')} · Ngón: ${c.fingerCount ?? '—'}.<br>` +
    `Test Rig: ${c.testRig ? `${c.testRig.score}/100 ${c.testRig.passed ? 'ĐẠT' : 'CHƯA ĐẠT'} (${c.testRig.poses || '—'} tư thế)` : 'chưa chạy'} · Extreme: ${c.extreme ? `${c.extreme.passed}/${c.extreme.total} (điểm ${c.extreme.score})` : 'chưa chạy'} · Mapping: ${c.mapping ? `${c.mapping.mapped}/${c.mapping.total}` : 'chưa map'} · Health: ${c.health ? `${c.health.issues ?? '—'} vấn đề` : 'chưa chạy'}.<br>` +
    `Kích thước xuất GLB: ${c.exportSize ? (c.exportSize / 1024).toFixed(0) + ' KB' : 'chưa xuất'} · Thời gian rig: ${c.stepTimesMs?.rig != null ? c.stepTimesMs.rig + ' ms' : '—'}.<br>` +
    ((c.unmeasured || []).length ? `<span class="bac-warn">Chưa đo (${c.unmeasured.length}): ${c.unmeasured.map((u) => esc(u.field) + ' — ' + esc(u.reason)).join(' · ')}</span><br>` : '') +
    `<span class="bac-muted">Bấm “Tải Report Card (.json)” để tải bản đầy đủ.</span>`);
  S.maxResults.reportCard = { bones: c.bones, file: c.file };
  log('MAX-13 report card created.');
  return card;
}
$('bac-max-reportcard-btn')?.addEventListener('click', runMaxReportCard);
$('bac-max-reportcard-dl-btn')?.addEventListener('click', () => {
  if (!S.lastReportCard) { setResult('bac-max-reportcard-result', 'Chưa tạo Report Card — bấm “Tạo Report Card” trước.'); return; }
  downloadBlob(new Blob([S.lastReportCard], { type: 'application/json' }), 'basicaccurig-report-card.json');
});

// --- MAX-14: Kiểm tra toàn diện ---
async function runMaxComprehensive() {
  if (!needRig('bac-max-comprehensive-result')) return null;
  const input = advInput();
  if (!input) { setResult('bac-max-comprehensive-result', 'Không đo được — chưa có mesh/rig.'); return null; }
  Prog.start('Kiểm tra toàn diện', 4, { cancellable: false });
  try {
    Prog.setStep(0, 'Chuẩn bị dữ liệu đo…', 0);
    await sleep(0);
    Prog.setStep(1, 'Chạy Test Rig + extreme + mapping + health…', 0.4);
    const comp = runComprehensiveCheck(input);
    Prog.setStep(3, 'Vẽ bảng kết quả…', 0.9);
    const rows = comp.rows.map((r) => `<tr><td>${esc(r.label)}</td><td>${esc(r.value)}</td><td>${r.passed ? '<span class="bac-pass">ĐẠT</span>' : '<span class="bac-fail">CHƯA ĐẠT</span>'}</td></tr>`).join('');
    setResult('bac-max-comprehensive-result',
      `<b>Kiểm tra toàn diện: ${comp.passed}/${comp.total} mục ĐẠT</b> (${(comp.totalMs / 1000).toFixed(1)}s).` +
      `<table class="bac-table"><tr><th>Mục</th><th>Kết quả</th><th>Đánh giá</th></tr>${rows}</table>` +
      (comp.allPass ? '<span class="bac-pass">Tất cả đều ĐẠT.</span>' : '<span class="bac-muted">Mục CHƯA ĐẠT là bình thường trên chibi áo choàng (xem Bước 5 để sửa đúng chỗ) — không cần rig lại từ đầu.</span>'));
    S.maxResults.comprehensive = { passed: comp.passed, total: comp.total, rows: comp.rows.map((r) => ({ id: r.id, passed: r.passed, value: r.value })) };
    // Nối kết quả vào trạng thái chung để Rig Report Card (MAX-13) lấy
    // được testRig/extreme đã đo — trước đây card.testRig luôn null vì
    // comprehensive không ghi vào S.testRig (thấy live ở Phase H).
    if (comp.testRig) S.testRig = comp.testRig;
    if (comp.extreme) S.extreme = comp.extreme;
    if (comp.health) S.health = comp.health;
    log(`MAX-14 comprehensive ${comp.passed}/${comp.total}.`);
    Prog.finish(`Kiểm tra toàn diện xong — ${comp.passed}/${comp.total} ĐẠT.`, 100);
    return comp;
  } catch (err) {
    setResult('bac-max-comprehensive-result', 'Kiểm tra toàn diện lỗi: ' + esc(err.message));
    Prog.finish('Kiểm tra toàn diện lỗi.', 0);
    return null;
  }
}
$('bac-max-comprehensive-btn')?.addEventListener('click', runMaxComprehensive);

// --- MAX-15: Semantic Search mở rộng ---
async function runMaxSearch(q) {
  const query = (q ?? $('bac-max-search-input').value ?? '').trim();
  if (!query) { setResult('bac-max-search-result', 'Nhập mô tả rồi bấm Tìm.'); return null; }
  const filters = {};
  const part = $('bac-max-search-part').value;
  if (part) filters.part = part;
  const dur = parseFloat($('bac-max-search-dur').value);
  if (Number.isFinite(dur) && dur > 0) filters.maxDuration = dur;
  const style = $('bac-max-search-style').value;
  if (style) filters.style = style;
  const r = searchSemanticClipsFiltered(ALL_CLIPS, query, filters);
  if (!r.top) { setResult('bac-max-search-result', `Không tìm được clip nào cho “${esc(query)}” với bộ lọc hiện tại — thử bỏ bớt lọc.`); return null; }
  const t = r.top;
  const clips = t.clips.slice(0, 8).map((c) => `${esc(c.id)} (${c.duration.toFixed(1)}s)`).join(', ');
  setResult('bac-max-search-result',
    `<b>Nhóm khớp nhất: ${esc(t.label)}</b>${t.nearest ? ' — <span class="bac-warn">nhóm GẦN NHẤT</span>' : ''} · bộ phận: ${esc(filters.part || 'tất cả')} · dài tối đa: ${filters.maxDuration ? filters.maxDuration + 's' : '—'} · phong cách: ${esc(filters.style || 'tất cả')}.<br>` +
    `Clip: ${clips}${t.clips.length > 8 ? ` … +${t.clips.length - 8} clip nữa` : ''}.<br>` +
    `<span class="bac-muted">Rule-based theo từ khóa + từ đồng nghĩa — KHÔNG phải semantic search AI thật.</span>`);
  S.maxResults.search = { query, top: t.id, filters };
  log(`MAX-15 search "${query}" → ${t.id}.`);
  return r;
}
$('bac-max-search-btn')?.addEventListener('click', () => runMaxSearch());

// Init for the two new panels (static controls only — no file/rig needed).
renderHandPoseButtons();
renderSearchSamples('bac-adv-search-samples', SEMANTIC_SAMPLES, (q) => { $('bac-adv-search-input').value = q; runAdvSearch(q); });
renderSearchSamples('bac-max-search-samples', SEMANTIC_SAMPLES_10, (q) => { $('bac-max-search-input').value = q; runMaxSearch(q); });
fillLayerSelects();
fillMaxWpBoneSelect();

// ---------- driver API (for the CDP verification harness) ----------
window.__basicaccurig = {
  S,
  importFile: onImportFile,
  runPrep, runDetect, runAutoRig, runBind, runExtreme, runCalibrate,
  exportGLBFile,
  // AccuRIG Nâng cao (CC) + Mở rộng tối đa
  runAdvSelective, runAdvDecimate, runAdvSpring, runAdvSymmetry,
  runAdvHandView, runAdvThumb, runAdvAxis, runAdvMidpoint,
  runAdvFootGap, runAdvExaggerate, runAdvTwist, runAdvWrist, runAdvVolume,
  runAdvMask, runAdvSearch,
  runMaxBatch, runMaxPresetApply, runMaxPresetSave, runMaxPresetLoad,
  runMaxHandPose, runMaxFingerIK, runMaxFootRoll, runMaxFootIK, runMaxCloth,
  runMaxWeightBlur, runMaxWeightGradient, runMaxWeightStroke,
  runMaxPoseSave, runMaxPoseLoad, runMaxPosePreset, runMaxPoseMirror,
  runMaxLayer, runMaxRootMotion, runMaxBodyRatio, runMaxFacial,
  runMaxRetarget, runMaxReportCard, runMaxComprehensive, runMaxSearch,
  getState: () => ({
    hasFile: !!S.object, rigged: S.rigged,
    prep: S.prep ? { passed: S.prep.passed, warned: S.prep.warned, failed: S.prep.failed } : null,
    detect: S.detect ? { kind: S.detect.kind, refuse: S.detect.refuse, overall: S.detect.overall, reason: S.detect.reason } : null,
    profile: S.profile, bones: S.boneOrder.length,
    testRig: S.testRig, mapping: S.mapReport,
    bind: S.bindReport,
    extreme: S.extreme,
    applied: S.appliedClipIds, neckFixed: S.neckFixed,
    skinnedMeshes: S.skinnedMeshes.length,
    adv: S.advResults, max: S.maxResults,
  }),
};
