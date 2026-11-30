// basicai.js — Basic AI Studio page controller (tools/basicAI.html).
// ONE page that consolidates every rig + animation feature of the repo:
// import -> AI Rig (best of 3 profiles + Bone Heat bind + Auto Gen) ->
// AI Fix + advanced rig (health, corrective shape keys, parent switcher,
// spline/3-bone IK, bone-from-curve, IK/FK, mirror, normalize, poses,
// presets, springs, root motion) -> AI Animate (81 procedural clips,
// mocap import, video-mocap Auto Gen, locomotion, layers, retarget) ->
// AI Export (control/deform split, Action Bakery, GLB/BVH/Blender/manifest).
//
// The page REUSES the stable pure modules (imported below) and writes only
// thin wiring of its own. It never edits the Animation tool's files.
// Language: Vietnamese by default; the page manages its own strings
// (it does NOT use the Animation tool's js/i18n.js).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { loadCharacterFile } from './import.js';
import { generateRig, checkNeckHeadGeometry } from './rig.js';
import { computeNeckAutofix } from './neck-autofix.js';
import { measureTestRig } from './testrig-measure.js';
import { scoreTestRig, TEST_RIG_PASS } from './testrig.js';
import { measureRig, autoGenRig, weightForFromSkin, weightForFromSegments, measureClipPeak } from './rig-autogen.js';
import { computeAutoWeights, buildAdjacency } from './auto-weights.js';
import { pickBestProfile, profileComparisonRows } from './autogen-profile.js';
import { autoMap } from './mapping.js';
import { generateRetarget, applySelected } from './retarget.js';
import { PACKS, generateProceduralClip, packJointsLabel } from './packs.js';
import { detectQuadruped, generateQuadrupedRig, quadrupedRoleMap } from './rig-quadruped.js';
import { diagnoseRig, autoFixRig } from './rig-health.js';
import { measureCollapse, buildCorrectiveKey, CORRECTIVE_JOINTS } from './basicai-corrective.js';
import { switchParent, recordSwitch, parentAtTime } from './basicai-parent.js';
import { solveThreeBoneIK, splineIKJoints } from './basicai-splineik.js';
import { buildBoneChainFromCurve, presetCurves } from './basicai-curve.js';
import { blendLayers } from './basicai-layers.js';
import { splitRig, clipBonesMissingFromDeform, cleanHierarchy } from './basicai-gamerig.js';
import { bakeClipToDeform, bakeCoverage } from './basicai-bakery.js';
import { runVideoMocapAutoGen, BASICAI_VIDEOMOCAP_STEPS } from './basicai-videomocap.js';
import { createProgressTracker, formatElapsed } from './basicai-progress.js';
import { extractFromVideoFile } from './mediapipe-capture.js';
import { landmarksToClip } from './mediapipe-map.js';
import { scoreVideoSimilarity } from './video-similarity.js';
import { parseBVH } from './mocap-bvh.js';
import { importMocap } from './mocap-import.js';
import { generateLocomotionClip, measureFootSlide } from './autogen-locomotion.js';
import { buildBlenderScript, buildWeightsJson } from './rig-blender-export.js';
import { buildControlRig, footRollAngles } from './rig-control.js';
import { solveTwoBoneIK, applyIKToJoints, CHAINS } from './rig-ik.js';
import { normalizeToPose, normalizeHeight, measureArmAngles } from './rig-normalize.js';
import { mirrorJoints, mirrorWeights, findMidPlane } from './rig-mirror.js';
import { POSE_PRESETS, applyPose, snapshotPose, applySnapshot } from './rig-poses.js';
import { EXTRA_PRESETS, listExtraPresets, renameJointsToStandard } from './rig-presets-extra.js';
import { addSpringChain, estimateSwing } from './rig-spring.js';
import { extractRootMotion, bakeRootMotionOff } from './rig-rootmotion.js';
import { autoGenFaceAndFingers } from './autogen-face.js';
import { pickMappingFix, rankCandidates } from './autogen-mapping.js';
import { measureWeightsFix } from './autogen-weights.js';
import { procClipToBVHFrames, buildBVH } from './bvh-export.js';
import { buildManifest, downloadJson, downloadBlob, exportCharacterGLB } from './export.js';
import { buildRigOverlayData } from './rig-overlay.js';
import { paintWeights, weightsToColors } from './weight-paint.js';

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CLIP_KEY_TO_ROLE = { hips: 'hips', spine: 'spine', armL: 'upperArmL', armR: 'upperArmR', legL: 'thighL', legR: 'thighR', head: 'head' };

// ---------- state ----------
const S = {
  file: null, object: null, stats: null,
  rigged: false, bakeReport: [],
  height: 1, feetY: 0, cx: 0, cz: 0,
  bbox: null, sampledWorld: [], // [x,y,z] triples, world space
  rig: null, worldJoints: {}, boneOrder: [],
  bones: {}, skeleton: null, skinnedMeshes: [], skinMeshes: [],
  neckFixed: false, isQuadruped: false, quadInfo: null,
  mapping: null, mapReport: null,
  testRig: null, profileTable: null, bestProfile: null,
  bindMode: 'boneheat', bindReport: null,
  clips: [], // proc/mocap/video/locomotion/layered clips (axis-track shape)
  appliedClipIds: [], retargetResults: [],
  currentClip: null, layeredClip: null,
  correctiveKeys: [], switchTrack: [],
  split: null, bakedClip: null,
  videoReceipt: null, videoClip: null,
  mixer: null, currentAction: null, playing: false,
  progress: null, abort: null, running: false,
};
const logLines = [];
function log(msg) {
  logLines.push(`[${new Date().toLocaleTimeString()}] ${msg}`);
  const el = $('bai-log');
  if (el) { el.textContent = logLines.slice(-40).join('\n'); el.scrollTop = el.scrollHeight; }
}
function setStatus(msg) { const el = $('bai-status'); if (el) el.textContent = msg; }
function setResult(id, html) { const el = $(id); if (el) el.innerHTML = html; }

// ---------- viewport ----------
const container = $('bai-viewport');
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
const charGroup = new THREE.Group(); scene.add(charGroup);
const markerGroup = new THREE.Group(); scene.add(markerGroup); // rig overlay (dots + segments)
const propGroup = new THREE.Group(); scene.add(propGroup); // attached props (parent switcher demo)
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
function collectWorldPositions() {
  S.sampledWorld = [];
  const v = new THREE.Vector3();
  charGroup.traverse((o) => {
    if (!o.isMesh && !o.isSkinnedMesh) return;
    const pos = o.geometry.attributes.position;
    if (!pos) return;
    const step = Math.max(1, Math.floor(pos.count / 4000));
    for (let i = 0; i < pos.count; i += step) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      S.sampledWorld.push([v.x, v.y, v.z]);
    }
  });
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
function worldJointsOf(joints) {
  const out = {};
  joints.forEach((j) => { out[j.name] = toWorld(j.position); });
  return out;
}

// ---------- progress bar (own implementation for this page) ----------
// Bar + % + step name + elapsed + ETA (only when a real speed exists) +
// Cancel. The tracker is pure (js/basicai-progress.js); this wires it to
// the DOM. A step that cannot be cancelled disables the button and says so.
const Prog = {
  tracker: null, total: 1, label: '', abort: null, startedAt: 0, timer: null, stack: [],
  start(label, totalSteps, { cancellable = true } = {}) {
    // Nested start (e.g. Video Auto Gen -> AI Rig): save the outer run
    // and restore it on finish, so the outer bar resumes correctly.
    if (this.tracker) this.stack.push({ tracker: this.tracker, label: this.label, total: this.total, abort: this.abort, startedAt: this.startedAt });
    this.stopTimer();
    this.label = label;
    this.total = totalSteps;
    this.tracker = createProgressTracker(totalSteps);
    this.tracker.start(label);
    this.startedAt = Date.now();
    this.abort = cancellable ? new AbortController() : null;
    const bar = $('bai-progress'); if (bar) bar.style.display = 'block';
    const cancelBtn = $('bai-progress-cancel');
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
  // Override the displayed ETA with a measured one (e.g. the video
  // extractor's frames-remaining / speed). Null clears the override.
  etaOverride: null,
  setETA(etaSec) { this.etaOverride = etaSec; this.paint(); },
  paint() {
    if (!this.tracker) return;
    const s = this.tracker.snapshot();
    const pctEl = $('bai-progress-pct'), labelEl = $('bai-progress-label'),
      barEl = $('bai-progress-fill'), timeEl = $('bai-progress-time');
    if (pctEl) pctEl.textContent = `${s.pct.toFixed(0)}%`;
    if (labelEl) labelEl.textContent = `${this.label} — bước ${s.stepIndex + 1}/${this.total}: ${s.stepLabel || ''}`;
    if (barEl) barEl.style.width = `${s.pct}%`;
    const etaText = this.etaOverride != null ? `còn ~${formatElapsed(this.etaOverride)}` : null;
    if (timeEl) timeEl.textContent = `đã chạy ${s.elapsedText}${etaText ? ` · ${etaText}` : ' · chưa đo được ETA'}`;
  },
  finish(msg, pct = 100) {
    if (!this.tracker) return;
    const s = this.tracker.snapshot();
    const pctEl = $('bai-progress-pct'), labelEl = $('bai-progress-label'),
      barEl = $('bai-progress-fill'), timeEl = $('bai-progress-time');
    if (pctEl) pctEl.textContent = `${pct}%`;
    if (labelEl) labelEl.textContent = msg;
    if (barEl) barEl.style.width = `${pct}%`;
    if (timeEl) timeEl.textContent = `xong trong ${formatElapsed(s.elapsedSec)}`;
    this.stopTimer();
    this.tracker = null;
    const prev = this.stack.pop();
    if (prev) {
      // Restore the outer run (e.g. the video pipeline) — its bar resumes.
      this.tracker = prev.tracker; this.label = prev.label; this.total = prev.total;
      this.abort = prev.abort; this.startedAt = prev.startedAt;
      this.paint();
      this.timer = setInterval(() => this.paint(), 250);
    } else {
      setTimeout(() => { const bar = $('bai-progress'); if (bar) bar.style.display = 'none'; }, 4000);
    }
  },
  stopTimer() { if (this.timer) { clearInterval(this.timer); this.timer = null; } },
  stop() { this.stopTimer(); this.tracker = null; this.abort = null; this.stack = []; },
  isCancelled() { return !!(this.abort && this.abort.signal.aborted); },
  cancel() { if (this.abort) this.abort.abort(); },
};
$('bai-progress-cancel')?.addEventListener('click', () => { Prog.cancel(); setStatus('Đã yêu cầu hủy — dừng sau bước hiện tại…'); });

// ---------- rig overlay (bones in the viewport) ----------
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
      segPos[i * 6] = s.a[0]; segPos[i * 6 + 1] = s.a[1]; segPos[i * 6 + 2] = s.a[2];
      segPos[i * 6 + 3] = s.b[0]; segPos[i * 6 + 4] = s.b[1]; segPos[i * 6 + 5] = s.b[2];
    });
    const segGeo = new THREE.BufferGeometry();
    segGeo.setAttribute('position', new THREE.BufferAttribute(segPos, 3));
    const lines = new THREE.LineSegments(segGeo, new THREE.LineBasicMaterial({ color: 0x00e5ff, depthTest: false, transparent: true }));
    lines.renderOrder = 999;
    markerGroup.add(lines);
  }
}

// ---------- STEP 1: import ----------
function clearCharacter() {
  while (charGroup.children.length) charGroup.remove(charGroup.children[0]);
  while (markerGroup.children.length) markerGroup.remove(markerGroup.children[0]);
  while (propGroup.children.length) propGroup.remove(propGroup.children[0]);
  Object.assign(S, {
    object: null, stats: null, rigged: false, rig: null, worldJoints: {}, boneOrder: [],
    bones: {}, skeleton: null, skinnedMeshes: [], skinMeshes: [], neckFixed: false,
    isQuadruped: false, quadInfo: null, mapping: null, mapReport: null, testRig: null,
    profileTable: null, bestProfile: null, clips: [], appliedClipIds: [], retargetResults: [],
    currentClip: null, layeredClip: null, correctiveKeys: [], switchTrack: [],
    split: null, bakedClip: null, videoReceipt: null, videoClip: null,
  });
  if (S.mixer) { S.mixer.stopAllAction(); S.mixer = null; }
  S.currentAction = null; S.playing = false;
  $('bai-clip-list').innerHTML = '';
  $('bai-mocap-list').innerHTML = '';
  renderPackList();
}
async function onImportFile(file) {
  if (!file) return;
  try {
    setStatus(`Đang nhập ${file.name}…`);
    const { object, stats } = await loadCharacterFile(file);
    clearCharacter();
    S.file = file; S.object = object; S.stats = stats;
    S.rigged = stats.skinnedMeshes > 0 && stats.bones.length >= 15;
    if (!S.rigged) {
      // Bake transforms into the geometry (Blender Ctrl+A): mesh-only files.
      const meshes = [];
      object.traverse((o) => { if (o.isMesh && !o.isSkinnedMesh) meshes.push(o); });
      for (const m of meshes) {
        m.updateWorldMatrix(true, false);
        const mw = m.matrixWorld.clone();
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
      // Imported rig: keep the original bones.
      const bones = [];
      object.traverse((o) => { if (o.isBone) bones.push(o); });
      S.boneOrder = bones.map((b) => b.name);
      S.bones = {};
      for (const b of bones) S.bones[b.name] = b;
      S.skeleton = largestMesh()?.skeleton || null;
      S.skinnedMeshes = meshList().filter((m) => m.isSkinnedMesh);
    }
    charGroup.updateMatrixWorld(true);
    computeBBox();
    collectWorldPositions();
    frameCamera();
    resizeViewport();
    const neck = checkNeckHeadGeometry(S.sampledWorld.map(toRig), S.height);
    setStatus(`${file.name} — ${stats.verts.toLocaleString()} đỉnh · ${stats.tris.toLocaleString()} tris · cao ${S.height.toFixed(2)} m${S.rigged ? ` · đã rig (${stats.bones.length} xương)` : ' · chưa rig'}`);
    setResult('bai-step1-result',
      `<b>Đã nhập ${file.name}</b> (${stats.meshes} mesh, ${stats.verts.toLocaleString()} đỉnh, ${stats.tris.toLocaleString()} tris, cao ${S.height.toFixed(2)} m).<br>` +
      (S.rigged
        ? `File đã rig sẵn — giữ nguyên ${stats.bones.length} xương gốc.`
        : `Chưa rig. Cổ/đầu: ${neck.usable ? `đủ hình học (cổ tối đa ${neck.neck.max} đỉnh, đầu ${neck.head.max})` : 'THIẾU — AI Rig sẽ tự sửa cổ trước khi tạo rig.'}`));
    log(`Bước 1: nhập ${file.name} (${stats.verts} đỉnh, ${stats.tris} tris, cao ${S.height.toFixed(2)}m${S.rigged ? ', đã rig' : ''}).`);
    updateButtons();
  } catch (err) {
    setStatus('Lỗi nhập file');
    setResult('bai-step1-result', 'Không nhập được file: ' + err.message);
    console.error(err);
  }
}
$('bai-import-file')?.addEventListener('change', (e) => { const f = e.target.files?.[0]; if (f) onImportFile(f); });
$('bai-import-btn')?.addEventListener('click', () => $('bai-import-file').click());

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
  const neck = checkNeckHeadGeometry(S.sampledWorld.map(toRig), S.height);
  if (neck.usable) return { needed: false, fixed: false, neck };
  const fix = computeNeckAutofix(S.sampledWorld.map(toRig), S.height);
  if (!fix.ok) return { needed: true, fixed: false, reason: fix.reason, neck };
  addNeckFixMesh(fix);
  S.neckFixed = true;
  charGroup.updateMatrixWorld(true);
  computeBBox();
  collectWorldPositions();
  const after = checkNeckHeadGeometry(S.sampledWorld.map(toRig), S.height);
  return { needed: true, fixed: true, fix, neck: after };
}

// ---------- Test Rig measurement ----------
function runTestRigOnBound() {
  const mesh = largestMesh();
  if (!mesh?.isSkinnedMesh) return null;
  let jointPositions = S.worldJoints, jointNames = S.boneOrder;
  if (!S.rig && S.rigged) {
    jointPositions = {};
    const v = new THREE.Vector3();
    for (const name of S.boneOrder) {
      const b = S.bones[name];
      if (b) { b.getWorldPosition(v); jointPositions[name] = [v.x, v.y, v.z]; }
    }
  }
  if (!S.rig && !S.rigged) return null;
  const pos = mesh.geometry.attributes.position;
  const n = pos.count;
  const flat = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) { flat[i * 3] = pos.getX(i); flat[i * 3 + 1] = pos.getY(i); flat[i * 3 + 2] = pos.getZ(i); }
  const si = mesh.geometry.attributes.skinIndex.array;
  const sw = mesh.geometry.attributes.skinWeight.array;
  const m = measureTestRig({
    positions: Array.from(flat),
    indices: mesh.geometry.index ? Array.from(mesh.geometry.index.array) : null,
    jointPositions, jointNames,
    height: S.height, feetMinY: S.feetY,
    skinJoints: si, skinWeights: sw,
  });
  const s = scoreTestRig(m);
  const poses = m.poseChecks && typeof m.poseChecks.passed === 'number' ? m.poseChecks.passed : null;
  return { score: s.score, passed: s.passed, poses, issues: s.issueCount };
}
function measureInputForRig(joints, segments, skinJoints = null, skinWeights = null) {
  const geo = collectMeasureGeometry();
  const posByName = {};
  joints.forEach((j) => { posByName[j.name] = j.position; });
  return {
    positions: geo.positions, indices: geo.indices,
    joints, segments, jointNames: joints.map((j) => j.name),
    jointPositions: Object.fromEntries(joints.map((j) => [j.name, j.position])),
    skinJoints, skinWeights,
    height: S.height, feetMinY: 0, mapping: S.mapping || null,
  };
}

// ---------- Bind (Bone Heat, real THREE bones + SkinnedMesh) ----------
function weightsToAttributes(weights, vertCount) {
  const si = new Uint16Array(vertCount * 4);
  const sw = new Float32Array(vertCount * 4);
  weights.forEach((w, vi) => {
    w.forEach((e, k) => { si[vi * 4 + k] = e.bone; sw[vi * 4 + k] = e.w; });
  });
  return { skinIndex: si, skinWeight: sw };
}
function cpuSkinnedSample(mesh, sampleCount = 200) {
  const pos = mesh.geometry.attributes.position;
  const si = mesh.geometry.attributes.skinIndex.array;
  const sw = mesh.geometry.attributes.skinWeight.array;
  const n = pos.count;
  const step = Math.max(1, Math.floor(n / sampleCount));
  const out = [];
  const v = new THREE.Vector3(), tmp = new THREE.Vector3();
  const m = new THREE.Matrix4();
  for (let vi = 0; vi < n; vi += step) {
    v.fromBufferAttribute(pos, vi);
    const acc = new THREE.Vector3();
    for (let k = 0; k < 4; k++) {
      const w = sw[vi * 4 + k];
      if (!w) continue;
      const bi = si[vi * 4 + k];
      m.multiplyMatrices(mesh.skeleton.bones[bi].matrixWorld, mesh.skeleton.boneInverses[bi]);
      tmp.copy(v).applyMatrix4(m).multiplyScalar(w);
      acc.add(tmp);
    }
    out.push({ vi, rest: v.clone(), skinned: acc });
  }
  return out;
}
function rotateTest() {
  const mesh = largestMesh();
  const bone = S.bones.UpperArm_R || S.bones.UpperArm_L || S.bones[Object.keys(S.bones)[0]];
  if (!mesh || !mesh.skeleton || !bone) return { moved: 'không đo được', restored: 'không đo được' };
  charGroup.updateMatrixWorld(true);
  const before = cpuSkinnedSample(mesh, 200);
  const saved = bone.quaternion.clone();
  bone.quaternion.setFromEuler(new THREE.Euler(0, 0, THREE.MathUtils.degToRad(30)));
  charGroup.updateMatrixWorld(true);
  const moved = cpuSkinnedSample(mesh, 200);
  let maxMove = 0;
  for (let i = 0; i < before.length; i++) maxMove = Math.max(maxMove, before[i].skinned.distanceTo(moved[i].skinned));
  bone.quaternion.copy(saved);
  charGroup.updateMatrixWorld(true);
  const after = cpuSkinnedSample(mesh, 200);
  let maxRestore = 0;
  for (let i = 0; i < before.length; i++) maxRestore = Math.max(maxRestore, before[i].skinned.distanceTo(after[i].skinned));
  return { moved: `${(maxMove * 1000).toFixed(1)} mm`, restored: `${(maxRestore * 1000).toFixed(3)} mm` };
}
async function bindRig({ mode = null, onProgress = null } = {}) {
  if (!S.rig) return null;
  mode = mode || S.bindMode || 'boneheat';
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
    const w = computeAutoWeights(positions, idx, segs, { mode: mode === 'boneheat' ? 'bone-heat' : 'nearest-bone', height: S.height });
    // Record the REAL source per mesh: computeAutoWeights falls back to
    // nearest-bone when Bone Heat throws or leaves verts unweighted. The
    // report must show the real source, not the requested mode (the old
    // label compared bind.mode === 'bone-heat' but bindRig stores mode as
    // 'boneheat', so it always printed "nearest-bone" even when Bone Heat ran).
    if (!source) source = w.source;
    else if (source !== w.source) source = 'mixed';
    totalVerts += n; totalUnweighted += w.unweighted;
    maxDev = Math.max(maxDev, w.maxDev);
    computed.push({ mesh, w, idx, n });
    if (onProgress) onProgress((mi + 1) / targets.length, `Bind — ${mesh.name || 'mesh'} (${mi + 1}/${targets.length})`);
    await sleep(0); // let the panel paint + Cancel land
  }
  // Apply: SkinnedMesh per mesh, bone tree under charGroup (not under one mesh).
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
  const rotTest = rotateTest();
  const tr = runTestRigOnBound();
  S.testRig = tr;
  const ms = Math.round(performance.now() - t0);
  return { bones: S.rig.jointCount, verts: totalVerts, unweighted: totalUnweighted, maxDev, ms, rotTest, testRig: tr, mode, source: source || mode };
}

// ---------- mapping (auto + fix) ----------
function computeMapping() {
  const map = autoMap(S.boneOrder);
  S.mapping = map.map;
  S.mapReport = map;
  return map;
}
function fixMappingWithSmoke() {
  if (!S.mapping || !S.rig) return { fixed: [], unresolved: [] };
  const wave = generateProceduralClip({ id: 'wave', name: 'Wave', duration: 2, kind: 'wave' });
  const geo = collectMeasureGeometry();
  const weightFor = S.skinnedMeshes.length
    ? weightForFromSkin(largestMesh().geometry.attributes.skinIndex.array, largestMesh().geometry.attributes.skinWeight.array, S.boneOrder)
    : weightForFromSegments(geo.positions, rigSegments(S.rig.joints, S.worldJoints));
  const smokeByCandidate = {};
  // Same contract as in the retarget handler: requiredUnresolved() does NOT
  // check role names against the map — passing ['spine','chest'] always
  // returned both roles, so the smoke-fix used to re-test (and could
  // re-pick) spine/chest even when autoMap had already mapped them 23/23.
  // Only smoke-test roles that are REALLY unmapped.
  const unresolved = ['spine', 'chest']
    .filter((r) => !S.mapping[r])
    .map((r) => ({ role: r, level: 'High', text: `${r} unresolved — required role has no usable bone.` }));
  for (const w of unresolved) {
    // Candidates ranked by name + position; smoke-test the top 3 each.
    const cands = rankCandidates(w.role, S.boneOrder, S.worldJoints, S.height).slice(0, 3);
    for (const c of cands) {
      const bone = c.bone;
      const fakeMap = { ...S.mapping, [w.role]: bone };
      const peak = measureClipPeak(geo.positions, weightFor, S.worldJoints, fakeMap, wave);
      if (peak) smokeByCandidate[`${w.role}:${bone}`] = peak;
    }
  }
  const res = pickMappingFix(S.mapping, S.boneOrder, smokeByCandidate, S.worldJoints, S.height);
  for (const f of res.fixed) S.mapping[f.role] = f.bone;
  return res;
}

// ---------- STEP 2: AI Rig — 1 click ----------
// Biped: detect -> neck fix -> Test Rig on all 3 profiles -> keep the best
// -> Bind Bone Heat -> deformation check -> Auto Gen refit (<=3 rounds).
// Quadruped: quadruped rig + bind (no 3-profile race — a biped profile
// cannot fit a horizontal body; the report says so).
async function runAIRig(opts = {}) {
  if (!S.object) { setResult('bai-step2-result', 'Chưa nhập nhân vật — làm Bước 1 trước.'); return null; }
  if (S.running) return null;
  S.running = true;
  const totalSteps = 8;
  // Cancelled either by this run's own Cancel button or by an outer
  // pipeline (e.g. Video Auto Gen) that called us with its signal.
  const cancelled = () => Prog.isCancelled() || (opts.signal && opts.signal.aborted);
  Prog.start('AI Rig', totalSteps, { cancellable: true });
  const t0 = performance.now();
  try {
    // Step 1 — detect biped / quadruped.
    Prog.setStep(0, 'Nhận diện dạng cơ thể', 0);
    const bbox3 = S.bbox ? { min: [S.bbox.minX, S.bbox.minY, S.bbox.minZ], max: [S.bbox.maxX, S.bbox.maxY, S.bbox.maxZ] } : null;
    const quad = detectQuadruped(bbox3, S.sampledWorld);
    S.isQuadruped = quad.isQuadruped;
    S.quadInfo = quad;
    Prog.setStep(0, `Nhận diện: ${quad.isQuadruped ? '4 chân' : '2 chân'} (tỉ lệ ${quad.ratio.toFixed(2)})`, 1);
    await sleep(0);
    if (cancelled()) { Prog.finish('Đã hủy AI Rig.', 0); return { cancelled: true }; }

    if (quad.isQuadruped) {
      Prog.setStep(1, 'Tạo rig 4 chân', 0);
      const q = generateQuadrupedRig(S.height, Math.max(S.bbox.maxX - S.bbox.minX, S.bbox.maxZ - S.bbox.minZ), Math.min(S.bbox.maxX - S.bbox.minX, S.bbox.maxZ - S.bbox.minZ));
      S.rig = { profile: q.profile, label: q.label, jointCount: q.jointCount, height: S.height, joints: q.joints };
      S.worldJoints = worldJointsOf(S.rig.joints);
      S.mapping = quadrupedRoleMap();
      updateOverlay();
      Prog.setStep(1, 'Tạo rig 4 chân', 1);
      Prog.setStep(2, 'Bind Bone Heat (4 chân)', 0);
      const bind = await bindRig({ onProgress: (f, d) => Prog.setStep(2, d, f) });
      if (bind?.cancelled) { Prog.finish('Đã hủy AI Rig.', 0); return { cancelled: true }; }
      Prog.setStep(2, 'Bind Bone Heat (4 chân)', 1);
      Prog.setStep(3, 'Test Rig', 1);
      const tr = S.testRig;
      const lines = [
        `<b>AI Rig — 4 chân:</b> ${q.jointCount} xương · ${bind?.verts?.toLocaleString() || '?'} đỉnh · ${bind?.unweighted ?? '?'} đỉnh chưa gán · ${bind?.ms ?? '?'} ms`,
        `<b>Kiểm tra xoay:</b> xoay 30° → da dịch ${bind?.rotTest?.moved || '?'} · trả về sai số ${bind?.rotTest?.restored || '?'}`,
        tr ? `<b>Test Rig:</b> ${tr.score}/100 ${tr.passed ? 'PASS' : 'REVIEW'} · ${tr.poses ?? '?'}/14 tư thế` : 'Test Rig: chưa đo được.',
        `<i>Không chạy đua 3 profile biped — thân ngang không dùng được profile 2 chân.</i>`,
      ];
      setResult('bai-step2-result', lines.join('<br>'));
      log(`Bước 2: AI Rig 4 chân — ${q.jointCount} xương, Test Rig ${tr ? tr.score + '/100' : '?'}.`);
      Prog.finish(`AI Rig xong — 4 chân · Test Rig ${tr ? tr.score + '/100' : 'chưa đo'}.`, 100);
      updateButtons();
      return { quadruped: true, rig: S.rig, bind, testRig: tr };
    }

    // Step 2 — neck fix when broken.
    Prog.setStep(1, 'Kiểm tra + sửa cổ', 0);
    const neckRes = await ensureNeck();
    Prog.setStep(1, `Cổ: ${neckRes.needed ? (neckRes.fixed ? `đã tự sửa (+${neckRes.fix.addedVerts} đỉnh)` : 'không sửa được') : 'đủ hình học'}`, 1);
    if (neckRes.needed && !neckRes.fixed) {
      setResult('bai-step2-result', `Không tự sửa được cổ: ${neckRes.reason}`);
      Prog.finish('AI Rig dừng — cổ không sửa được.', 0);
      return { cancelled: false, error: neckRes.reason };
    }
    await sleep(0);
    if (cancelled()) { Prog.finish('Đã hủy AI Rig.', 0); return { cancelled: true }; }

    // Steps 3–5 — Test Rig on all 3 profiles (nearest-bone skin, no bind yet).
    const table = [];
    const profileIds = ['basic35', 'standard64', 'advanced133'];
    for (let i = 0; i < profileIds.length; i++) {
      const pid = profileIds[i];
      Prog.setStep(2 + i, `Test Rig profile ${pid}`, 0);
      const rig = generateRig(pid, S.height);
      const posByName = {};
      rig.joints.forEach((j) => { posByName[j.name] = j.position; });
      const segments = rig.joints.map((j) => ({
        a: j.parent ? posByName[j.parent] : j.position, b: j.position, joint: j.name,
      }));
      const mapping = autoMap(rig.joints.map((j) => j.name)).map;
      const geo = collectMeasureGeometry();
      const res = measureRig({ positions: geo.positions, indices: geo.indices, joints: rig.joints,
        segments, height: S.height, feetMinY: 0, mapping, jointNames: rig.joints.map((j) => j.name) });
      table.push({ profileId: pid, score: res.score, poses: res.poses, posesTotal: res.posesTotal, joints: rig.jointCount });
      Prog.setStep(2 + i, `Test Rig ${pid}: ${res.score}/100 · ${res.poses}/${res.posesTotal}`, 1);
      await sleep(0);
      if (cancelled()) { Prog.finish('Đã hủy AI Rig.', 0); return { cancelled: true }; }
    }
    S.profileTable = table;
    const best = pickBestProfile(table);
    S.bestProfile = best;
    const bestRig = generateRig(best.profileId, S.height);
    S.rig = bestRig;
    S.worldJoints = worldJointsOf(S.rig.joints);
    updateOverlay();
    log(`Bước 2: bảng 3 profile — ${table.map((t) => `${t.profileId} ${t.score}/100 ${t.poses}/${t.posesTotal}`).join(' | ')} → chọn ${best.profileId}.`);

    // Step 6 — Bind Bone Heat.
    Prog.setStep(5, 'Bind — Bone Heat', 0);
    const bind = await bindRig({ onProgress: (f, d) => Prog.setStep(5, d, f) });
    if (bind?.cancelled) { Prog.finish('Đã hủy AI Rig — skin chưa đổi.', 0); return { cancelled: true }; }
    Prog.setStep(5, 'Bind — Bone Heat', 1);

    // Step 7 — mapping + auto-fix.
    Prog.setStep(6, 'Mapping 23 vai trò', 0);
    const map = computeMapping();
    let fixNote = '';
    if (map.coverage < 0.8) {
      const fixed = fixMappingWithSmoke();
      fixNote = fixed.fixed.length ? ` · tự sửa mapping: ${fixed.fixed.map((f) => `${f.role}→${f.bone}`).join(', ')}` : ' · không sửa thêm được vai trò nào';
    }
    Prog.setStep(6, `Mapping ${map.mapped}/23 (${Math.round(map.coverage * 100)}%)${fixNote}`, 1);

    // Step 8 — deformation check, Auto Gen refit when FAIL.
    Prog.setStep(7, 'Kiểm tra biến dạng', 0);
    let tr = S.testRig;
    let fixRounds = [];
    if (tr && !tr.passed) {
      const input = measureInputForRig(S.rig.joints, rigSegments(S.rig.joints, S.worldJoints));
      const gen = autoGenRig(input, { maxRounds: 3 });
      fixRounds = gen.rounds || [];
      // autoGenRig returns the BEST joints it found; only rebind when the
      // score (or poses on a tie) actually improved, or the target was hit.
      const improved = gen.after && gen.before && (
        gen.after.score > gen.before.score ||
        (gen.after.score === gen.before.score && gen.after.poses > gen.before.poses));
      if (gen.reached || improved) {
        S.rig = { ...S.rig, joints: gen.joints };
        S.worldJoints = worldJointsOf(S.rig.joints);
        await bindRig({});
        tr = S.testRig;
        fixNote += ` · Auto Gen ${gen.rounds.length} vòng: ${gen.before.score} → ${gen.after.score}`;
      }
    }
    Prog.setStep(7, `Test Rig: ${tr ? `${tr.score}/100 ${tr.passed ? 'PASS' : 'REVIEW'}` : 'chưa đo'}`, 1);

    const rows = profileComparisonRows(table);
    const lines = [
      `<b>AI Rig — 1 bấm:</b> ${best.profileId} thắng (${best.score}/100 · ${best.poses}/${best.posesTotal} tư thế, ${best.joints} xương)${neckRes.needed ? ' · đã tự sửa cổ' : ''}`,
      `<b>Bảng 3 profile:</b><br>${rows.map((r) => `&nbsp;&nbsp;${r.profileId}: ${r.score}/100 · ${r.poses}/${r.posesTotal} tư thế · ${r.joints} xương${r.profileId === best.profileId ? ' ← chọn' : ''}`).join('<br>')}`,
      `<b>Bind (${bind.source === 'bone-heat' ? 'Bone Heat' : bind.source === 'mixed' ? 'Bone Heat + nearest-bone (hỗn hợp)' : 'nearest-bone'}):</b> ${bind.bones} xương · ${bind.verts.toLocaleString()} đỉnh · ${bind.unweighted} đỉnh chưa gán · ${bind.ms} ms`,
      `<b>Kiểm tra xoay:</b> xoay UpperArm 30° → da dịch ${bind.rotTest.moved} · trả về sai số ${bind.rotTest.restored}`,
      `<b>Mapping:</b> ${map.summary}${fixNote}`,
      tr ? `<b>Test Rig (sau Bind${fixRounds.length ? ' + Auto Gen' : ''}):</b> ${tr.score}/100 ${tr.passed ? 'PASS' : 'REVIEW'} · ${tr.poses ?? '?'}/14 tư thế` : 'Test Rig: chưa đo được.',
    ];
    setResult('bai-step2-result', lines.join('<br>'));
    log(`Bước 2: AI Rig xong — ${best.profileId} ${tr ? tr.score + '/100' : '?'} (${Math.round(performance.now() - t0)}ms).`);
    Prog.finish(`AI Rig xong — ${best.profileId} · Test Rig ${tr ? tr.score + '/100' : 'chưa đo'}.`, 100);
    updateButtons();
    return { quadruped: false, best, table, bind, testRig: tr, mapping: map };
  } catch (e) {
    // A throw anywhere above used to freeze the bar at the last step with no
    // message (found live: bindRig passed S.rig instead of S.rig.joints).
    // Surface it in the log + result panel and finish the bar, so the user
    // always sees what failed instead of a stuck 62.5%.
    const msg = e && e.message ? e.message : String(e);
    log(`Bước 2: AI Rig LỖI — ${msg}`);
    setResult('bai-step2-result', `<b>AI Rig lỗi:</b> ${msg}<br><i>Thử lại sau khi kiểm tra file — nếu lỗi lặp lại, gửi tên file + dòng lỗi này.</i>`);
    Prog.finish(`AI Rig lỗi: ${msg}`, 0);
    updateButtons();
    return { error: msg };
  } finally {
    S.running = false;
  }
}
$('bai-ai-rig-btn')?.addEventListener('click', () => runAIRig());

// ---------- STEP 2 manual: profile pick, re-Bind, Weight Paint ----------
$('bai-manual-rig-btn')?.addEventListener('click', async () => {
  if (!S.object || S.running) return;
  const pid = $('bai-profile-select').value;
  S.running = true;
  // 3 bước lớn: (1) kiểm tra cổ, (2) tạo rig, (3) Bind — bước 3 báo tiến
  // độ con theo từng mesh qua bindRig({onProgress}).
  Prog.start('Rig tay', 3, { cancellable: true });
  try {
    Prog.setStep(0, 'Kiểm tra cổ…', 0);
    const neckRes = await ensureNeck();
    if (neckRes.needed && !neckRes.fixed) { setResult('bai-step2-result', `Không tự sửa được cổ: ${neckRes.reason}`); Prog.finish('Không tự sửa được cổ.', 0); return; }
    if (Prog.isCancelled()) { Prog.finish('Đã hủy Rig tay.', 0); return; }
    Prog.setStep(1, `Tạo rig (${pid})…`, 0);
    S.rig = generateRig(pid, S.height);
    S.worldJoints = worldJointsOf(S.rig.joints);
    updateOverlay();
    Prog.setStep(2, 'Bind — Bone Heat…', 0);
    const bind = await bindRig({ onProgress: (frac, label) => Prog.setStep(2, label, frac) });
    if (!bind || bind.cancelled || Prog.isCancelled()) {
      setResult('bai-step2-result', 'Đã hủy ở bước Bind — rig đã tạo nhưng chưa Bind. Bấm “Bind lại” để bind tiếp.');
      Prog.finish('Đã hủy Rig tay ở bước Bind.', 0);
      return;
    }
    computeMapping();
    const tr = S.testRig;
    setResult('bai-step2-result',
      `<b>Rig tay (${pid}):</b> ${S.rig.jointCount} xương · Bind ${bind?.verts?.toLocaleString() || '?'} đỉnh · ${bind?.unweighted ?? '?'} chưa gán · xoay thử ${bind?.rotTest?.moved || '?'}<br>` +
      (tr ? `<b>Test Rig:</b> ${tr.score}/100 ${tr.passed ? 'PASS' : 'REVIEW'} · ${tr.poses ?? '?'}/14` : 'Test Rig: chưa đo được.'));
    log(`Bước 2 tay: profile ${pid}, Test Rig ${tr ? tr.score + '/100' : '?'}.`);
    Prog.finish(`Rig tay (${pid}) xong — ${S.rig.jointCount} xương.`, 100);
    updateButtons();
  } finally { S.running = false; }
});
$('bai-rebind-btn')?.addEventListener('click', async () => {
  if (!S.rig || S.running) return;
  S.running = true;
  // 1 bước lớn: Bind lại — tiến độ con theo từng mesh qua onProgress.
  Prog.start('Bind lại', 1, { cancellable: true });
  try {
    const bind = await bindRig({ onProgress: (frac, label) => Prog.setStep(0, label, frac) });
    if (!bind || bind.cancelled || Prog.isCancelled()) { Prog.finish('Đã hủy Bind lại — skin chưa đổi.', 0); return; }
    const tr = S.testRig;
    setResult('bai-step2-result',
      `<b>Bind lại (${S.bindMode}):</b> ${bind.bones} xương · ${bind.verts.toLocaleString()} đỉnh · ${bind.unweighted} chưa gán · xoay thử ${bind.rotTest.moved}<br>` +
      (tr ? `<b>Test Rig:</b> ${tr.score}/100 ${tr.passed ? 'PASS' : 'REVIEW'} · ${tr.poses ?? '?'}/14` : ''));
    log(`Bind lại: ${bind.verts} đỉnh, Test Rig ${tr ? tr.score + '/100' : '?'}.`);
    Prog.finish(`Bind lại xong — ${bind.verts.toLocaleString()} đỉnh.`, 100);
  } finally { S.running = false; }
});
$('bai-weight-mode')?.addEventListener('change', (e) => { S.bindMode = e.target.value; });
// Weight Paint: click on the viewport to paint the selected bone's weight.
let paintTarget = null;
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (!$('bai-paint-toggle')?.checked) return;
  const mesh = largestMesh();
  if (!mesh?.isSkinnedMesh) return;
  const rect = renderer.domElement.getBoundingClientRect();
  const mouse = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
  const ray = new THREE.Raycaster();
  ray.setFromCamera(mouse, camera);
  const hits = ray.intersectObject(mesh);
  if (!hits.length) return;
  const boneName = $('bai-paint-bone').value;
  const boneIndex = S.boneOrder.indexOf(boneName);
  if (boneIndex < 0) return;
  const local = mesh.worldToLocal(hits[0].point.clone());
  const pos = mesh.geometry.attributes.position;
  const flat = [];
  for (let i = 0; i < pos.count; i++) flat.push(pos.getX(i), pos.getY(i), pos.getZ(i));
  const si = mesh.geometry.attributes.skinIndex.array;
  const sw = mesh.geometry.attributes.skinWeight.array;
  const radius = parseFloat($('bai-paint-radius').value) || 0.05;
  const strength = parseFloat($('bai-paint-strength').value) || 0.5;
  const mode = $('bai-paint-mode').value;
  const res = paintWeights(flat, si, sw, boneIndex, [local.x, local.y, local.z], radius, strength, mode);
  mesh.geometry.attributes.skinIndex.needsUpdate = true;
  mesh.geometry.attributes.skinWeight.needsUpdate = true;
  paintTarget = { bone: boneName, mode, changed: res.changed, maxDelta: res.maxDelta };
  setResult('bai-step2-result', `Weight Paint — ${boneName} (${mode}): ${res.changed} đỉnh đổi, lệch tối đa ${res.maxDelta.toFixed(3)}.`);
  log(`Weight Paint ${boneName} ${mode}: ${res.changed} đỉnh.`);
});
$('bai-paint-show')?.addEventListener('click', () => {
  const mesh = largestMesh();
  // Was a silent no-op when there is no skinned mesh yet (mesh-only file
  // before Rig + Bind, or nothing imported) — automated checks read that
  // as a dead button. Answer honestly instead. (English, no diacritics:
  // new hardcoded Vietnamese strings in JS are not allowed this round.)
  if (!mesh?.isSkinnedMesh) { setResult('bai-step2-result', 'No skinned mesh yet — import a rigged file, or run Rig + Bind in Step 2 first, then try again.'); return; }
  const boneIndex = S.boneOrder.indexOf($('bai-paint-bone').value);
  if (boneIndex < 0) { setResult('bai-step2-result', 'No bone selected for weight display — pick a bone first, then try again.'); return; }
  const si = mesh.geometry.attributes.skinIndex.array;
  const sw = mesh.geometry.attributes.skinWeight.array;
  const colors = weightsToColors(si, sw, boneIndex);
  const arr = new Float32Array(colors.length * 3);
  colors.forEach((c, i) => { arr[i * 3] = c[0]; arr[i * 3 + 1] = c[1]; arr[i * 3 + 2] = c[2]; });
  mesh.geometry.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  mesh.material.vertexColors = true;
  mesh.material.needsUpdate = true;
  setResult('bai-step2-result', `Đang hiển thị trọng số của ${$('bai-paint-bone').value} (đỏ = 1, xanh = 0).`);
});
function fillBoneSelects() {
  const sel = $('bai-paint-bone');
  if (!sel) return;
  const cur = sel.value;
  sel.innerHTML = S.boneOrder.map((n) => `<option value="${n}">${n}</option>`).join('');
  if (S.boneOrder.includes(cur)) sel.value = cur;
  const parentSel = $('bai-parent-child'), parentNew = $('bai-parent-new');
  if (parentSel) {
    parentSel.innerHTML = S.boneOrder.map((n) => `<option value="${n}">${n}</option>`).join('');
    parentNew.innerHTML = `<option value="">(gốc cảnh — không parent)</option>` + S.boneOrder.map((n) => `<option value="${n}">${n}</option>`).join('');
  }
  const springSel = $('bai-spring-anchor');
  if (springSel) springSel.innerHTML = S.boneOrder.map((n) => `<option value="${n}">${n}</option>`).join('');
}

// ---------- STEP 3: AI Fix + nâng cao ----------
$('bai-health-btn')?.addEventListener('click', () => {
  if (!S.rig) { setResult('bai-step3-result', 'Chưa có rig — chạy AI Rig ở Bước 2 trước.'); return; }
  const diag = diagnoseRig(S.rig.joints, S.height);
  const lines = [`<b>Sức khỏe rig: ${diag.score}/100</b> — ${diag.issues.length} vấn đề:`];
  for (const i of diag.issues) lines.push(`&nbsp;&nbsp;• [${i.severity || 'Medium'}] ${i.detail || i.id} (${i.bone || ''})`);
  if (!diag.issues.length) lines.push('&nbsp;&nbsp;Không có vấn đề nào.');
  setResult('bai-step3-result', lines.join('<br>'));
  S._lastDiag = diag;
  log(`Sức khỏe rig: ${diag.score}/100, ${diag.issues.length} vấn đề.`);
});
$('bai-health-fix-btn')?.addEventListener('click', () => {
  if (!S.rig || !S._lastDiag) { setResult('bai-step3-result', 'Bấm “Kiểm tra sức khỏe rig” trước.'); return; }
  const before = S._lastDiag.score;
  const res = autoFixRig(S.rig.joints, S._lastDiag.issues);
  S.rig = { ...S.rig, joints: res.joints };
  S.worldJoints = worldJointsOf(S.rig.joints);
  updateOverlay();
  const after = diagnoseRig(S.rig.joints, S.height);
  setResult('bai-step3-result',
    `<b>Tự sửa sức khỏe:</b> ${before} → ${after.score}/100 · đã sửa ${res.fixed.length} lỗi:` +
    res.fixed.map((f) => `<br>&nbsp;&nbsp;• ${f.id} ${f.bone}: ${f.before} → ${f.after}`).join(''));
  log(`Tự sửa sức khỏe: ${before} → ${after.score}/100 (${res.fixed.length} lỗi).`);
});
$('bai-corrective-btn')?.addEventListener('click', () => {
  if (!S.rig) { setResult('bai-step3-result', 'Chưa có rig — chạy AI Rig ở Bước 2 trước.'); return; }
  const geo = collectMeasureGeometry();
  const weightFor = S.skinnedMeshes.length
    ? weightForFromSkin(largestMesh().geometry.attributes.skinIndex.array, largestMesh().geometry.attributes.skinWeight.array, S.boneOrder)
    : weightForFromSegments(geo.positions, rigSegments(S.rig.joints, S.worldJoints));
  const input = { positions: geo.positions, weightFor, jointPositions: S.worldJoints, mapping: S.mapping || null, height: S.height };
  const lines = ['<b>Corrective Shape Keys (giữ thể tích khi gập):</b>'];
  const keys = [];
  for (const keyId of Object.keys(CORRECTIVE_JOINTS)) {
    const k = buildCorrectiveKey(input, keyId);
    if (!k.ok) { lines.push(`&nbsp;&nbsp;• ${CORRECTIVE_JOINTS[keyId].label}: không đo được (${k.reason})`); continue; }
    keys.push(k);
    lines.push(`&nbsp;&nbsp;• ${CORRECTIVE_JOINTS[keyId].label}: xẹp ${k.collapseBefore.toFixed(4)} → ${k.collapseAfter.toFixed(4)} (${k.verts} đỉnh, ${k.name})`);
  }
  S.correctiveKeys = keys;
  // Apply as morph targets on the skinned meshes (driven by bend angle at playback).
  if (keys.length && S.skinnedMeshes.length) {
    for (const mesh of S.skinnedMeshes) {
      const pos = mesh.geometry.attributes.position;
      const n = pos.count;
      const morphs = [];
      for (const k of keys) {
        const arr = new Float32Array(n * 3);
        for (const d of k.deltas) {
          if (d.vi >= n) continue;
          arr[d.vi * 3] = d.d[0]; arr[d.vi * 3 + 1] = d.d[1]; arr[d.vi * 3 + 2] = d.d[2];
        }
        morphs.push(new THREE.BufferAttribute(arr, 3));
      }
      mesh.geometry.morphAttributes = mesh.geometry.morphAttributes || {};
      mesh.geometry.morphAttributes.position = morphs;
      mesh.morphTargetInfluences = keys.map(() => 0);
      mesh.updateMorphTargets();
    }
    lines.push('&nbsp;&nbsp;<i>Đã gắn shape key dạng morph target — độ ảnh hưởng tự động theo góc gập khi phát clip.</i>');
  }
  setResult('bai-step3-result', lines.join('<br>'));
  log(`Corrective Shape Keys: ${keys.length} key — ${keys.map((k) => `${k.jointKey} ${k.collapseBefore.toFixed(3)}→${k.collapseAfter.toFixed(3)}`).join(', ')}.`);
});
$('bai-parent-switch-btn')?.addEventListener('click', async () => {
  if (!S.rig) { setResult('bai-step3-result', 'Chưa có rig — chạy AI Rig ở Bước 2 trước.'); return; }
  const childName = $('bai-parent-child').value;
  const newParent = $('bai-parent-new').value || null;
  const child = S.rig.joints.find((j) => j.name === childName);
  if (!child) return;
  const parents = {};
  for (const j of S.rig.joints) parents[j.name] = { position: S.worldJoints[j.name], quaternion: [0, 0, 0, 1] };
  const childWorld = { name: childName, position: child.position, quaternion: [0, 0, 0, 1],
    worldPosition: S.worldJoints[childName], worldQuaternion: [0, 0, 0, 1] };
  const sw = switchParent(childWorld, newParent, parents);
  if (!sw.ok) { setResult('bai-step3-result', 'Đổi parent thất bại: ' + sw.reason); return; }
  const oldParent = child.parent;
  child.parent = newParent;
  // World positions are preserved by construction (snap); rebuild + rebind.
  S.worldJoints = worldJointsOf(S.rig.joints);
  updateOverlay();
  const t = S.mixer ? S.mixer.time : 0;
  S.switchTrack = recordSwitch(S.switchTrack, { time: t, child: childName, from: oldParent, to: newParent });
  setResult('bai-step3-result',
    `<b>Parent Switcher:</b> ${childName}: parent ${oldParent || '(gốc)'} → ${newParent || '(gốc)'} — vị trí thế giới giữ nguyên (snap), đã ghi keyframe chuyển parent tại t=${t.toFixed(2)}s.<br>` +
    `Hiện tại ở t=${t.toFixed(2)}s parent = ${parentAtTime(S.switchTrack, childName, t, oldParent) || '(gốc)'}.`);
  log(`Parent Switcher: ${childName} ${oldParent} → ${newParent} (snap, keyframe t=${t.toFixed(2)}s).`);
});
$('bai-ik3-btn')?.addEventListener('click', () => {
  if (!S.rig) { setResult('bai-step3-result', 'Chưa có rig — chạy AI Rig ở Bước 2 trước.'); return; }
  if (S.isQuadruped) { setResult('bai-step3-result', 'IK 3 xương chỉ có chuỗi biped (tay/chân 2 chân) — rig 4 chân dùng chuỗi riêng của nó.'); return; }
  const chainName = $('bai-ik3-chain').value;
  const chain = CHAINS.standard64?.[chainName];
  if (!chain) { setResult('bai-step3-result', `Không có chuỗi IK ${chainName} cho kiểu rig này.`); return; }
  const tx = parseFloat($('bai-ik3-x').value) || 0;
  const ty = parseFloat($('bai-ik3-y').value) || 0.5;
  const tz = parseFloat($('bai-ik3-z').value) || 0;
  const target = toWorld([tx, ty, tz]);
  // 3-bone chain: walk up 4 joints from the chain end (end, mid2, mid1, root).
  const joints = S.rig.joints;
  const byName = new Map(joints.map((j) => [j.name, j]));
  const chainJoints = [];
  let cur = chain.end;
  while (cur && byName.has(cur) && chainJoints.length < 4) { chainJoints.unshift(byName.get(cur)); cur = byName.get(cur).parent; }
  if (chainJoints.length < 4) {
    // Fall back to the analytic 2-bone solver when the chain is shorter.
    const res2 = solveTwoBoneIK(
      S.worldJoints[chain.root], S.worldJoints[chain.mid], S.worldJoints[chain.end], target);
    const errMm = Math.hypot(res2.end[0] - target[0], res2.end[1] - target[1], res2.end[2] - target[2]) * 1000;
    setResult('bai-step3-result', `IK 2 xương (chuỗi chỉ có ${chainJoints.length} khớp): sai số ${errMm.toFixed(1)} mm · ${res2.reachable ? 'chạm được' : 'ngoài tầm với — đã kẹp'}.`);
    return;
  }
  const pts = chainJoints.map((j) => [...S.worldJoints[j.name]]);
  const pole = chainJoints[1] ? [...S.worldJoints[chainJoints[1].name]] : null;
  const res = solveThreeBoneIK(pts, target, pole);
  // Write the solved positions back into the rig (world -> rig space).
  res.positions.forEach((p, i) => { chainJoints[i].position = toRig(p); });
  S.worldJoints = worldJointsOf(S.rig.joints);
  updateOverlay();
  setResult('bai-step3-result',
    `<b>IK 3 xương (${chainName}):</b> chạm mục tiêu sai số ${(res.error * 1000).toFixed(2)} mm · ${res.iterations} vòng lặp · ${res.reached ? 'ĐẠT (< 2mm)' : 'chưa đạt — mục tiêu ngoài tầm với'}.`);
  log(`IK 3 xương ${chainName}: sai số ${(res.error * 1000).toFixed(2)}mm, ${res.reached ? 'đạt' : 'chưa đạt'}.`);
});
$('bai-spline-btn')?.addEventListener('click', () => {
  if (!S.rig) { setResult('bai-step3-result', 'Chưa có rig — chạy AI Rig ở Bước 2 trước.'); return; }
  const preset = $('bai-spline-preset').value;
  const boneCount = parseInt($('bai-spline-count').value, 10) || 5;
  const curves = presetCurves(S.height);
  const pts = curves[preset].points;
  const res = splineIKJoints(pts, boneCount, preset === 'ponytail' ? 'Hair' : preset === 'rope' ? 'Rope' : 'Tail');
  // Spline joints live in rig space already (preset curves are rig-space);
  // attach them under the head (ponytail) / pelvis (tail) / hand (rope).
  const anchor = preset === 'ponytail' ? 'Head' : preset === 'tail' ? 'Pelvis' : 'UpperArm_R';
  res.joints[0].parent = S.rig.joints.some((j) => j.name === anchor) ? anchor : null;
  S.rig.joints.push(...res.joints);
  S.worldJoints = worldJointsOf(S.rig.joints);
  updateOverlay();
  setResult('bai-step3-result',
    `<b>Spline IK — ${curves[preset].label}:</b> ${res.joints.length} khớp trên đường cong dài ${res.length.toFixed(2)} m, khoảng cách đều theo độ dài cung. Đã gắn vào rig (neo ${anchor}). Bấm “Bind lại” ở Bước 2 để da theo xương mới.`);
  log(`Spline IK ${preset}: ${res.joints.length} khớp, dài ${res.length.toFixed(2)}m.`);
});
$('bai-curve-btn')?.addEventListener('click', () => {
  if (!S.rig) { setResult('bai-step3-result', 'Chưa có rig — chạy AI Rig ở Bước 2 trước.'); return; }
  const raw = $('bai-curve-points').value.trim();
  const pts = raw.split(';').map((p) => p.split(',').map((v) => parseFloat(v.trim()))).filter((p) => p.length === 3 && p.every(Number.isFinite));
  if (pts.length < 2) { setResult('bai-step3-result', 'Cần ít nhất 2 điểm, mỗi điểm “x,y,z” (m, hệ rig), cách nhau bằng “;”.'); return; }
  const boneCount = parseInt($('bai-curve-count').value, 10) || 5;
  const res = buildBoneChainFromCurve(pts, { boneCount, namePrefix: 'CurveBone' });
  if (!res.ok) { setResult('bai-step3-result', 'Không tạo được chuỗi xương: ' + res.reason); return; }
  S.rig.joints.push(...res.joints);
  S.worldJoints = worldJointsOf(S.rig.joints);
  updateOverlay();
  setResult('bai-step3-result',
    `<b>Xương từ đường cong:</b> ${res.joints.length} khớp, dài ${res.length.toFixed(2)} m, tỉ lệ đoạn dài/ngắn ${res.maxMinRatio} (≈1 = đều). Bấm “Bind lại” ở Bước 2 để da theo xương mới.`);
  log(`Bone-from-curve: ${res.joints.length} khớp, ratio ${res.maxMinRatio}.`);
});
$('bai-ikfk-btn')?.addEventListener('click', () => {
  if (!S.rig) { setResult('bai-step3-result', 'Chưa có rig — chạy AI Rig ở Bước 2 trước.'); return; }
  const ctrl = buildControlRig(S.rig.joints);
  const lines = [`<b>Control Rig (${ctrl.style}):</b> ${ctrl.controls.length} control — ${ctrl.controls.map((c) => `${c.label} (${c.joint})`).join(', ')}`];
  // Foot-roll slider is 0..100 (% of the full roll); the module takes 0..1.
  const rollPct = parseFloat($('bai-footroll').value) || 0;
  const fr = footRollAngles(Math.max(0, Math.min(100, rollPct)) / 100);
  lines.push(`<b>Foot-roll ${rollPct}%:</b> gót ${fr.heelDeg.toFixed(1)}° · bàn ${fr.ballDeg.toFixed(1)}° · ngón ${fr.toeDeg.toFixed(1)}°`);
  setResult('bai-step3-result', lines.join('<br>'));
  log(`Control Rig: ${ctrl.controls.length} control, foot-roll ${rollPct}°.`);
});
$('bai-mirror-btn')?.addEventListener('click', () => {
  if (!S.rig) { setResult('bai-step3-result', 'Chưa có rig — chạy AI Rig ở Bước 2 trước.'); return; }
  const plane = findMidPlane(S.rig.joints);
  if (!plane.ok) { setResult('bai-step3-result', 'Không mirror được: ' + plane.reason); return; }
  const x0 = plane.x0;
  const res = mirrorJoints(S.rig.joints, x0);
  S.rig = { ...S.rig, joints: res.joints };
  S.worldJoints = worldJointsOf(S.rig.joints);
  updateOverlay();
  let weightNote = '';
  // Mirror the WEIGHT LISTS (per-vertex [{bone, w}]), not the flat arrays:
  // mirrorWeights measures asymmetry against the nearest mirrored vertex.
  const entry = S.skinMeshes && S.skinMeshes[0];
  if (entry && entry.weights) {
    const mesh = entry.mesh;
    const pos = mesh.geometry.attributes.position;
    const triples = [];
    for (let i = 0; i < pos.count; i++) triples.push([pos.getX(i), pos.getY(i), pos.getZ(i)]);
    const mirrored = mirrorWeights(entry.weights, triples, S.boneOrder, x0);
    entry.weights = mirrored.weights;
    const { skinIndex, skinWeight } = weightsToAttributes(mirrored.weights, pos.count);
    mesh.geometry.attributes.skinIndex.array.set(skinIndex);
    mesh.geometry.attributes.skinWeight.array.set(skinWeight);
    mesh.geometry.attributes.skinIndex.needsUpdate = true;
    mesh.geometry.attributes.skinWeight.needsUpdate = true;
    weightNote = ` · trọng số: lệch ${mirrored.asymmetryBefore?.toFixed(4) ?? '?'} → ${mirrored.asymmetryAfter?.toFixed(4) ?? '?'} (${mirrored.mirrored} đỉnh mirror)`;
  }
  setResult('bai-step3-result',
    `<b>Mirror khớp + trọng số:</b> mặt phẳng x=${x0.toFixed(3)} · ${res.pairs.length} cặp L/R · lệch tối đa ${res.maxDeltaBefore.toFixed(4)} m → ${res.maxDeltaAfter.toFixed(4)} m${weightNote}`);
  log(`Mirror: lệch khớp ${res.maxBefore.toFixed(4)} → ${res.maxAfter.toFixed(4)}m.`);
});
$('bai-normalize-btn')?.addEventListener('click', () => {
  if (!S.rig) { setResult('bai-step3-result', 'Chưa có rig — chạy AI Rig ở Bước 2 trước.'); return; }
  const targetDeg = parseFloat($('bai-normalize-pose').value) || 90;
  const before = measureArmAngles(S.rig.joints);
  const res = normalizeToPose(S.rig.joints, targetDeg);
  const hRes = normalizeHeight(res.joints, 1.0);
  S.rig = { ...S.rig, joints: hRes.joints };
  S.worldJoints = worldJointsOf(S.rig.joints);
  updateOverlay();
  setResult('bai-step3-result',
    `<b>Chuẩn hóa tư thế:</b> tay trái ${before.armL?.toFixed(1) ?? '?'}° → ${res.after.armL?.toFixed(1) ?? '?'}° · tay phải ${before.armR?.toFixed(1) ?? '?'}° → ${res.after.armR?.toFixed(1) ?? '?'}° (mục tiêu ${targetDeg}°)<br>` +
    `<b>Chuẩn hóa chiều cao:</b> ${hRes.before?.toFixed(2) ?? '?'} m → ${hRes.after?.toFixed(2) ?? '?'} m (tỉ lệ ${hRes.scale?.toFixed(3) ?? '?'})`);
  log(`Chuẩn hóa: tay ${before.armL?.toFixed(1)}°/${before.armR?.toFixed(1)}° → ${targetDeg}°, cao → 1.0m.`);
});
$('bai-pose-apply-btn')?.addEventListener('click', () => {
  if (!S.rig) { setResult('bai-step3-result', 'Chưa có rig — chạy AI Rig ở Bước 2 trước.'); return; }
  const presetId = $('bai-pose-select').value;
  const preset = POSE_PRESETS[presetId];
  if (!preset) return;
  const res = applyPose(S.rig.joints, preset.angles || preset);
  S.rig = { ...S.rig, joints: res.joints };
  S.worldJoints = worldJointsOf(S.rig.joints);
  updateOverlay();
  setResult('bai-step3-result', `<b>Thư viện tư thế:</b> đã áp “${preset.label || presetId}” — ${res.applied} khớp đổi, ${res.skipped} khớp bỏ qua.`);
  log(`Pose library: áp ${presetId} (${res.applied} khớp).`);
});
$('bai-pose-save-btn')?.addEventListener('click', () => {
  if (!S.rig) return;
  const name = $('bai-pose-name').value.trim();
  if (!name) { setResult('bai-step3-result', 'Nhập tên tư thế để lưu.'); return; }
  // Saved poses are joint POSITION snapshots (snapshotPose), stored under
  // this page's own key — not the Animation tool's angle-based pose store.
  const all = JSON.parse(window.localStorage.getItem('basicai-poses-v1') || '{}');
  all[name] = snapshotPose(S.rig.joints);
  window.localStorage.setItem('basicai-poses-v1', JSON.stringify(all));
  renderSavedPoses();
  setResult('bai-step3-result', `Đã lưu tư thế “${name}”.`);
});
function renderSavedPoses() {
  const el = $('bai-pose-saved');
  if (!el) return;
  const all = JSON.parse(window.localStorage.getItem('basicai-poses-v1') || '{}');
  el.innerHTML = Object.keys(all).length
    ? Object.keys(all).map((n) => `<button type="button" class="bai-chip" data-pose="${n}">${n}</button>`).join(' ')
    : '<span class="bai-muted">Chưa có tư thế lưu.</span>';
  el.querySelectorAll('[data-pose]').forEach((b) => b.addEventListener('click', () => {
    if (!S.rig) return;
    const snap = JSON.parse(window.localStorage.getItem('basicai-poses-v1') || '{}')[b.dataset.pose];
    if (!snap) return;
    const res = applySnapshot(S.rig.joints, snap);
    S.rig = { ...S.rig, joints: res.joints };
    S.worldJoints = worldJointsOf(S.rig.joints);
    updateOverlay();
    setResult('bai-step3-result', `Đã áp tư thế đã lưu “${b.dataset.pose}” (${res.applied}/${res.total} khớp).`);
  }));
}
$('bai-preset-rename-btn')?.addEventListener('click', () => {
  if (!S.rig) { setResult('bai-step3-result', 'Chưa có rig — chạy AI Rig ở Bước 2 trước.'); return; }
  const presetId = $('bai-preset-select').value;
  const res = renameJointsToStandard(S.rig.joints, S.mapping || {}, presetId);
  S.rig = { ...S.rig, joints: res.joints };
  S.boneOrder = res.joints.map((j) => j.name);
  S.worldJoints = worldJointsOf(S.rig.joints);
  updateOverlay();
  fillBoneSelects();
  setResult('bai-step3-result',
    `<b>Đổi tên theo preset ${presetId}:</b> ${res.mappedCount}/${res.table.length} khớp map được · ${res.collisions} trùng tên đã xử lý · ${res.unmapped.length} khớp không map (${res.unmapped.slice(0, 5).join(', ') || 'không có'}).`);
  log(`Đổi tên preset ${presetId}: ${res.mappedCount}/${res.table.length} map được.`);
});
$('bai-spring-btn')?.addEventListener('click', () => {
  if (!S.rig) { setResult('bai-step3-result', 'Chưa có rig — chạy AI Rig ở Bước 2 trước.'); return; }
  const anchor = $('bai-spring-anchor').value || 'Head';
  const count = parseInt($('bai-spring-count').value, 10) || 3;
  const res = addSpringChain(S.rig.joints, anchor, { count, stiffness: 0.5, damping: 0.1 });
  S.rig = { ...S.rig, joints: res.joints };
  S.worldJoints = worldJointsOf(S.rig.joints);
  updateOverlay();
  const swing = estimateSwing(res.spring, 0.1, 2, 2, 24);
  setResult('bai-step3-result',
    `<b>Xương lò xo:</b> ${res.spring.joints.length} đoạn gắn tại ${anchor} (cứng ${res.spring.stiffness}, giảm chấn ${res.spring.damping}) · đu đưa tối đa ${(swing.maxSwing * 100).toFixed(1)} cm (${swing.maxSwingDeg.toFixed(1)}°) khi dao động 0,1 m / 2 Hz.`);
  log(`Spring bones: ${res.spring.joints.length} đoạn tại ${anchor}.`);
});
$('bai-rootmotion-btn')?.addEventListener('click', () => {
  if (!S.currentClip) { setResult('bai-step3-result', 'Chưa có clip đang chọn — chọn 1 clip ở Bước 4 trước.'); return; }
  const rm = extractRootMotion(S.currentClip);
  if (!rm.measured) {
    setResult('bai-step3-result', 'Clip này không có track root — không đo được root motion (không bịa số).');
    return;
  }
  setResult('bai-step3-result',
    `<b>Root motion (${S.currentClip.name}):</b> quãng đường ${rm.totalDistance.toFixed(2)} m · tịnh tiến ròng ${rm.netDisplacement.toFixed(2)} m · hướng ${rm.directionDeg.toFixed(0)}° · tốc độ TB ${rm.avgSpeed.toFixed(2)} m/s · ${rm.samples} mẫu.`);
  log(`Root motion ${S.currentClip.name}: ${rm.totalDistance.toFixed(2)}m, ${rm.avgSpeed.toFixed(2)} m/s.`);
});
$('bai-face-btn')?.addEventListener('click', () => {
  if (!S.rig) { setResult('bai-step3-result', 'Chưa có rig — chạy AI Rig ở Bước 2 trước.'); return; }
  const geo = collectMeasureGeometry();
  // autoGenFaceAndFingers measures in the SAME space as `positions`
  // (rig space here) — pass rig-space joint positions, not world ones.
  const rigPos = {};
  S.rig.joints.forEach((j) => { rigPos[j.name] = j.position; });
  const res = autoGenFaceAndFingers({ positions: geo.positions, height: S.height, jointPositions: rigPos, mapping: S.mapping || {} });
  const bones = res.addedBones || [];
  if (bones.length) {
    // Bone positions are already rig-space (measured from rig positions).
    S.rig.joints.push(...bones.map((b) => ({ name: b.name, parent: b.parent || null, position: [...b.position] })));
    S.worldJoints = worldJointsOf(S.rig.joints);
    updateOverlay();
  }
  setResult('bai-step3-result',
    `<b>Xương mặt + ngón tay (tự sinh):</b> mặt ${res.summary.faceBones} xương (tin cậy ${res.summary.faceConfidence}) · ngón trái ${res.summary.fingersLeft} · ngón phải ${res.summary.fingersRight} · tay tách ngón được: ${res.summary.fingersSeparable ? 'có' : 'không (bàn tay khối đặc — không sinh ngón giả)'}. Đã thêm ${bones.length} xương vào rig — bấm “Bind lại” ở Bước 2 để da theo xương mới.`);
  log(`Face+fingers: mặt ${res.summary.faceBones}, ngón ${res.summary.fingersLeft}/${res.summary.fingersRight}.`);
});
$('bai-weights-fix-btn')?.addEventListener('click', () => {
  if (!S.rig) { setResult('bai-step3-result', 'Chưa có rig — chạy AI Rig ở Bước 2 trước.'); return; }
  const input = measureInputForRig(S.rig.joints, rigSegments(S.rig.joints, S.worldJoints));
  const res = measureWeightsFix(input, S.rig.joints);
  setResult('bai-step3-result',
    `<b>Tự sửa trọng số:</b> Test Rig ${res.before.score}/100 (${res.before.poses}/${res.before.posesTotal}) → ${res.after.score}/100 (${res.after.poses}/${res.after.posesTotal}) · vùng xấu nhất p95 ${res.before.stretchP95?.toFixed(2) ?? '?'} → ${res.after.stretchP95?.toFixed(2) ?? '?'} · gán lại ${res.reassigned} đỉnh · cross-region ${res.crossBefore} → ${res.crossAfter} · ${res.improved ? 'CẢI THIỆN' : 'không cải thiện'}.`);
  log(`Tự sửa trọng số: ${res.before.score} → ${res.after.score}/100.`);
});

// ---------- STEP 4: AI Animate ----------
function roleJoint(role) {
  return (S.mapping && S.mapping[role]) || null;
}
function sampleTrackValues(tr, t) {
  const { times, values } = tr;
  if (!times || !times.length) return 0;
  if (t <= times[0]) return values[0];
  if (t >= times[times.length - 1]) return values[values.length - 1];
  let i = 0;
  while (i < times.length - 2 && times[i + 1] < t) i++;
  const span = times[i + 1] - times[i] || 1;
  return values[i] + (values[i + 1] - values[i]) * ((t - times[i]) / span);
}
// Axis-track clip (procedural / mocap / video / locomotion / layered) ->
// THREE.AnimationClip. 'm' tracks (hips bob) are skipped (same as the
// BasicRig page). Quats tracks (baked clips) are used directly.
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
  if (!S.rig && !S.rigged) { setResult('bai-step4-result', 'Chưa có rig — chạy AI Rig ở Bước 2 trước rồi mới phát clip.'); return false; }
  if (!S.mixer) S.mixer = new THREE.AnimationMixer(charGroup);
  const threeClip = procClipToThreeClip(clip);
  if (!threeClip) { setResult('bai-step4-result', `Clip “${clip.name}” không có track nào map được lên xương hiện tại.`); return false; }
  S.mixer.stopAllAction();
  S.currentAction = S.mixer.clipAction(threeClip);
  S.currentAction.setLoop(THREE.LoopRepeat);
  S.currentAction.play();
  S.playing = true;
  S.currentClip = clip;
  $('bai-play-btn').textContent = '⏸ Dừng';
  setResult('bai-step4-result', `Đang phát “${clip.name}” (${clip.duration?.toFixed(2) ?? '?'}s · ${clip.procedural ? 'procedural' : clip.mocap ? 'mocap' : clip.locomotion ? 'locomotion' : 'video'}).`);
  updateButtons(); // bật nút Xuất BVH (nó cần S.currentClip)
  return true;
}
$('bai-play-btn')?.addEventListener('click', () => {
  if (S.playing) {
    S.mixer?.stopAllAction();
    S.playing = false;
    $('bai-play-btn').textContent = '▶ Phát';
    return;
  }
  if (S.currentClip) playClip(S.currentClip);
  else setResult('bai-step4-result', 'Chọn 1 clip trong danh sách gói rồi bấm Phát.');
});
function renderPackList() {
  const el = $('bai-clip-list');
  if (!el) return;
  el.innerHTML = '';
  for (const pack of PACKS) {
    const h = document.createElement('div');
    h.className = 'bai-pack-head';
    h.innerHTML = `<b>${pack.name}</b> <span class="bai-muted">(${pack.clips.length} clip · ${packJointsLabel(pack)})</span>`;
    el.appendChild(h);
    for (const c of pack.clips) {
      const row = document.createElement('div');
      row.className = 'bai-clip-row';
      row.innerHTML = `<button type="button" class="bai-clip-play" data-pack="${pack.id}" data-clip="${c.id}">▶ ${c.name}</button>` +
        `<span class="bai-muted">${c.duration.toFixed(1)}s</span>` +
        `<label class="bai-retarget-pick" title="Chọn để retarget"><input type="checkbox" data-retarget="${c.id}"> Retarget</label>`;
      el.appendChild(row);
    }
  }
  el.querySelectorAll('[data-clip]').forEach((b) => b.addEventListener('click', () => {
    const clip = PACKS.find((p) => p.id === b.dataset.pack)?.clips.find((c) => c.id === b.dataset.clip);
    if (!clip) return;
    const proc = generateProceduralClip(clip);
    playClip(proc);
  }));
}
// Mocap import: BVH (parsed + converted) and FBX/GLB (native THREE clips).
$('bai-mocap-file')?.addEventListener('change', async (e) => {
  const files = [...(e.target.files || [])];
  if (!files.length) return;
  const added = [];
  for (const f of files) {
    try {
      if (/\.bvh$/i.test(f.name)) {
        const text = await f.text();
        const parsed = parseBVH(text, f.name);
        const res = importMocap(parsed.parsed, { targetMapping: S.mapping || null, existingIds: S.clips.map((c) => c.id) });
        for (const c of res.clips) { if (c.mappable) { S.clips.push(c); added.push(c.name); } }
        log(`Mocap BVH ${f.name}: ${res.imported}/${res.totalAnimations} clip.`);
      } else if (/\.(fbx|glb|gltf)$/i.test(f.name)) {
        const { animations, stats } = await loadCharacterFile(f);
        for (const a of animations) {
          const rec = { id: `three-${f.name}-${a.name}`, name: `${f.name} — ${a.name || '(unnamed)'}`, duration: a.duration, kind: 'three', threeClip: a, procedural: false, mocap: true, sourceFile: f.name };
          S.clips.push(rec); added.push(rec.name);
        }
        log(`Mocap ${f.name}: ${animations.length} clip THREE (${stats.bones.length} xương nguồn).`);
      } else {
        setResult('bai-step4-result', `Không hỗ trợ ${f.name} — chỉ .bvh / .fbx / .glb.`);
      }
    } catch (err) {
      setResult('bai-step4-result', `Không nhập được ${f.name}: ${err.message}`);
    }
  }
  renderMocapList();
  if (added.length) setResult('bai-step4-result', `Đã nhập mocap: ${added.join(', ')}.`);
});
function renderMocapList() {
  const el = $('bai-mocap-list');
  if (!el) return;
  el.innerHTML = S.clips.length
    ? S.clips.map((c, i) => `<div class="bai-clip-row"><button type="button" class="bai-clip-play" data-mocap="${i}">▶ ${c.name}</button><span class="bai-muted">${c.duration?.toFixed(1) ?? '?'}s · ${c.kind || 'mocap'}</span><label class="bai-retarget-pick"><input type="checkbox" data-retarget-mocap="${i}"> Retarget</label></div>`).join('')
    : '<span class="bai-muted">Chưa có clip mocap nào.</span>';
  fillLayerClipSelect();
  el.querySelectorAll('[data-mocap]').forEach((b) => b.addEventListener('click', () => {
    const c = S.clips[parseInt(b.dataset.mocap, 10)];
    if (!c) return;
    if (c.kind === 'three' && c.threeClip) {
      if (!S.mixer) S.mixer = new THREE.AnimationMixer(charGroup);
      S.mixer.stopAllAction();
      S.currentAction = S.mixer.clipAction(c.threeClip);
      S.currentAction.setLoop(THREE.LoopRepeat);
      S.currentAction.play();
      S.playing = true;
      S.currentClip = c;
      $('bai-play-btn').textContent = '⏸ Dừng';
      setResult('bai-step4-result', `Đang phát clip THREE “${c.name}” (gốc FBX/GLB — phát trực tiếp, không qua retarget).`);
      updateButtons(); // bật nút Xuất BVH (nó cần S.currentClip)
      return;
    }
    playClip(c);
  }));
}
// ---------- Video-mocap Auto Gen (own 9-step orchestrator) ----------
function probeVideo(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    v.onloadedmetadata = () => {
      const info = { durationSec: v.duration, width: v.videoWidth, height: v.videoHeight };
      URL.revokeObjectURL(url);
      resolve(info);
    };
    v.onerror = () => { URL.revokeObjectURL(url); reject(new Error('cannot load video file')); };
    v.src = url;
  });
}
async function runVideoAutoGen(file) {
  if (!file) { setResult('bai-step4-result', 'Chọn 1 file video trước.'); return null; }
  if (S.running) return null;
  S.running = true;
  Prog.start('Video → Animation', 9, { cancellable: true });
  const signal = Prog.abort ? Prog.abort.signal : null;
  const STEP_LABELS = {
    check: 'Kiểm tra video + chọn cài đặt', extract: 'Trích landmark MediaPipe',
    clean: 'Làm sạch (loại ngoại lệ + One Euro)', rig: 'Đảm bảo rig',
    cleanup: 'Cleanup Rokoko (Root/Foot Lock, Knee-Pop, Smoothing)',
    'trim-loop': 'Cắt đầu/cuối đứng yên + nối vòng', deform: 'Kiểm tra biến dạng',
    similarity: 'Kiểm tra giống video', save: 'Lưu clip',
  };
  try {
    const deps = {
      source: { videoFile: file },
      signal,
      probeVideo,
      extractVideo: (f, settings, onProgress, sig) => extractFromVideoFile(f, onProgress, { ...settings, signal: sig }),
      buildClip: (frames, { extraction }) => landmarksToClip(frames, {
        id: `video-${Date.now()}`, name: `Video ${file.name}`,
        fps: extraction ? extraction.fps : 10, source: 'video',
        smooth: true, smoothMode: 'one-euro', outlierThreshold: 0.25, extraction,
      }),
      ensureRig: async () => {
        if (S.rig) return { created: false, profile: S.rig.profile || S.rig.label, joints: S.rig.jointCount };
        const res = await runAIRig({ signal });
        if (res?.cancelled) { const err = new Error('Auto Gen cancelled by user'); err.code = 'CANCELLED'; throw err; }
        if (!res || res.error) throw new Error('cannot build rig: ' + (res?.error || 'unknown'));
        return { created: true, neckFixed: S.neckFixed, profile: S.bestProfile?.profileId || 'quadruped', joints: S.rig?.jointCount || 0 };
      },
      measureDeformation: async (clip) => {
        if (!S.skinnedMeshes.length || !S.rig) return null;
        const geo = collectMeasureGeometry();
        const mesh = largestMesh();
        const weightFor = weightForFromSkin(
          mesh.geometry.attributes.skinIndex.array,
          mesh.geometry.attributes.skinWeight.array, S.boneOrder);
        return measureClipPeak(geo.positions, weightFor, S.worldJoints, S.mapping || null, clip);
      },
      autoGenFix: async () => {
        const input = measureInputForRig(S.rig.joints, rigSegments(S.rig.joints, S.worldJoints));
        const gen = autoGenRig(input, { maxRounds: 3 });
        const improved = gen.after && gen.before && (
          gen.after.score > gen.before.score ||
          (gen.after.score === gen.before.score && gen.after.poses > gen.before.poses));
        const applied = gen.reached || improved;
        if (applied) {
          S.rig = { ...S.rig, joints: gen.joints };
          S.worldJoints = worldJointsOf(S.rig.joints);
          await bindRig({});
          updateOverlay();
        }
        return { rounds: gen.rounds || [], before: gen.before || null, after: gen.after || null, applied };
      },
      checkSimilarity: async (clip) => {
        if (!clip.landmarkFrames || !S.rig) return null;
        let lf = clip.landmarkFrames;
        if (clip.autogenTrim) {
          const { startSec, endSec } = clip.autogenTrim;
          lf = lf.filter((f) => f.time >= startSec && f.time <= endSec)
            .map((f) => ({ ...f, time: f.time - startSec }));
        }
        return scoreVideoSimilarity({ ...clip, landmarkFrames: lf }, S.rig.joints, S.mapping || null);
      },
    };
    const onStep = ({ id, stepIndex, detail, progress, stepFrac, stepEtaSec }) => {
      Prog.setStep(stepIndex - 1, STEP_LABELS[id] || id, stepFrac || 0);
      Prog.setETA(stepEtaSec != null ? stepEtaSec : null);
      if (detail && detail.frac != null) {
        Prog.setStep(stepIndex - 1, `${STEP_LABELS[id]} — ${(detail.frac * 100).toFixed(0)}%`, detail.frac);
      }
    };
    const { clip, receipt } = await runVideoMocapAutoGen(deps, onStep);
    S.videoClip = clip;
    S.videoReceipt = receipt;
    S.clips.push(clip);
    renderMocapList();
    const sim = receipt.similarity;
    setResult('bai-step4-result',
      `<b>Auto Gen — Video → Animation xong:</b> clip ${clip.frames} frame · ${clip.duration.toFixed(2)}s · tin cậy TB ${receipt.meanConfidence ?? '?'} · loại ${receipt.outlierDropped} frame ngoại lệ<br>` +
      `Cắt đầu/cuối: ${receipt.trim.cutStartSec}s / ${receipt.trim.cutEndSec}s · nối vòng: sai số ${receipt.loop.seamBefore}° → ${receipt.loop.seamAfter}°<br>` +
      `Biến dạng: p95 ${receipt.deformation?.p95?.toFixed(2) ?? '?'} · tối đa ${receipt.deformation?.max?.toFixed(2) ?? '?'} · ${receipt.deformation?.passed ? 'ĐẠT' : 'REVIEW'}${receipt.fix ? ` · Auto Gen sửa rig ${receipt.fix.rounds.length} vòng` : ''}<br>` +
      (sim ? `<b>Giống video (M6): ${sim.score ?? 'không đo được'}/100 · ${sim.status}${sim.reason ? ` (${sim.reason})` : ''} · sai số TB ${sim.meanErr ?? '?'}</b> — điểm thấp là giới hạn mesh chibi-vs-người, không phải lỗi trích.` : 'Giống video: không đo được.'));
    log(`Video Auto Gen: ${clip.frames} frame, similarity ${sim?.score ?? '?'}/100 (${sim?.status ?? '?'})`);
    Prog.finish(`Video → Animation xong — ${clip.frames} frame · giống video ${sim?.score ?? '?'}/100.`, 100);
    playClip(clip);
    updateButtons(); // bật nút Kiểm tra giống video (nó cần S.videoClip)
    return { clip, receipt };
  } catch (err) {
    if (err.code === 'CANCELLED') {
      Prog.finish('Đã hủy Video Auto Gen.', 0);
      setResult('bai-step4-result', 'Đã hủy — clip nháp đã lưu (nếu đã trích xong) để chạy lại không cần trích lại.');
      if (err.partialFrames && err.partialFrames.length >= 2) {
        const draft = landmarksToClip(err.partialFrames, {
          id: `video-draft-${Date.now()}`, name: `Video (nháp) ${file.name}`,
          fps: 10, source: 'video', smooth: true, smoothMode: 'one-euro',
          outlierThreshold: 0.25, extraction: err.extraction || null,
        });
        S.clips.push(draft);
        renderMocapList();
        setResult('bai-step4-result', `Đã hủy — đã lưu clip nháp (${draft.frames} frame) để chạy lại không cần trích lại video.`);
      }
      return { cancelled: true };
    }
    Prog.finish('Video Auto Gen lỗi.', 0);
    setResult('bai-step4-result', 'Video Auto Gen lỗi: ' + (err.message || err));
    console.error(err);
    return null;
  } finally {
    S.running = false;
  }
}
$('bai-video-file')?.addEventListener('change', (e) => { const f = e.target.files?.[0]; if (f) setResult('bai-step4-result', `Đã chọn video ${f.name} — bấm “Auto Gen — Video → Animation”.`); });
$('bai-video-autogen-btn')?.addEventListener('click', () => {
  const f = $('bai-video-file').files?.[0];
  if (f) runVideoAutoGen(f);
  else setResult('bai-step4-result', 'Chọn 1 file video trước.');
});
// Locomotion (walk/run theo tham số).
$('bai-locomotion-btn')?.addEventListener('click', () => {
  const kind = $('bai-loco-kind').value;
  const speed = parseFloat($('bai-loco-speed').value) || 1.2;
  const stride = parseFloat($('bai-loco-stride').value) || 0;
  const clip = generateLocomotionClip({ kind, speed, strideLength: stride > 0 ? stride : null, height: S.height, fps: 24 });
  const slide = measureFootSlide(clip, { speed, strideLength: clip.params.strideLength, height: S.height, kind });
  S.clips.push(clip);
  renderMocapList();
  setResult('bai-step4-result',
    `<b>Locomotion ${kind} ${speed} m/s (sải ${clip.params.strideLength.toFixed(2)} m):</b> foot slide tối đa ${slide.slideMax?.toFixed(4) ?? '?'} m · p95 ${slide.slideP95?.toFixed(4) ?? '?'} m · ${slide.passed ? 'ĐẠT (≤ 0,02 m)' : 'CHƯA ĐẠT'} · ${slide.stanceFrames} frame chống chân.`);
  log(`Locomotion ${kind} ${speed} m/s: slide max ${slide.slideMax?.toFixed(4)}m, ${slide.passed ? 'đạt' : 'chưa đạt'}.`);
  playClip(clip);
});
// Animation Layers (base + additive/override).
$('bai-layer-btn')?.addEventListener('click', () => {
  if (!S.currentClip) { setResult('bai-step4-result', 'Chọn 1 clip base (phát thử) trước.'); return; }
  const layerId = $('bai-layer-clip').value;
  const layerClip = S.clips.find((c) => c.id === layerId)
    || PACKS.flatMap((p) => p.clips).find((c) => c.id === layerId);
  if (!layerClip) { setResult('bai-step4-result', 'Không tìm thấy clip lớp.'); return; }
  const layerProc = layerClip.tracks ? layerClip : generateProceduralClip(layerClip);
  const weight = Math.max(0, Math.min(1, parseFloat($('bai-layer-weight').value) || 0.5));
  const mode = $('bai-layer-mode').value;
  const { clip, report } = blendLayers(S.currentClip, [{ clip: layerProc, weight, mode }]);
  S.layeredClip = clip;
  S.clips.push(clip);
  renderMocapList();
  setResult('bai-step4-result',
    `<b>Animation Layers:</b> base “${report.base}” + lớp “${layerProc.name}” (${mode}, ${Math.round(weight * 100)}%) → ${report.tracks} track. Đang phát clip đã blend.`);
  log(`Layers: base + ${layerProc.name} ${mode} ${Math.round(weight * 100)}%.`);
  playClip(clip);
});
// Retarget + auto-Apply.
function selectedRetargetClips() {
  const out = [];
  document.querySelectorAll('#bai-clip-list [data-retarget]:checked').forEach((cb) => {
    const id = cb.dataset.retarget;
    const clip = PACKS.flatMap((p) => p.clips).find((c) => c.id === id);
    if (clip) out.push(generateProceduralClip(clip));
  });
  document.querySelectorAll('#bai-mocap-list [data-retarget-mocap]:checked').forEach((cb) => {
    const c = S.clips[parseInt(cb.dataset.retargetMocap, 10)];
    if (c && c.tracks) out.push(c);
  });
  return out;
}
$('bai-retarget-btn')?.addEventListener('click', () => {
  if (!S.rig && !S.rigged) { setResult('bai-step4-result', 'Chưa có rig — chạy AI Rig ở Bước 2 trước.'); return; }
  const selected = selectedRetargetClips();
  if (!selected.length) { setResult('bai-step4-result', 'Tick chọn ít nhất 1 clip (ô “Retarget” bên cạnh mỗi clip) rồi bấm lại.'); return; }
  const coverage = S.mapReport ? S.mapReport.coverage : (S.mapping ? Object.values(S.mapping).filter(Boolean).length / 23 : 0);
  // requiredUnresolved(mapping, list) treats `list` as an ALREADY-COMPUTED
  // list of unresolved roles — it does NOT check the names against the map.
  // Passing ['spine','chest'] literally always FAILed every retarget with
  // "Spine/Chest unresolved" even at 23/23 mapping (found live 2026-11-29).
  // Check the map here and pass only the roles that are REALLY missing.
  const unresolvedRequired = ['spine', 'chest'].filter((r) => !S.mapping || !S.mapping[r]);
  const results = generateRetarget(selected, {
    coverage, rigUsable: true, mapping: S.mapping || {},
    unresolvedRequired,
    testRigScore: S.testRig ? S.testRig.score : null, rigAccepted: true,
  });
  S.retargetResults = results;
  const confirmedReview = $('bai-retarget-confirm')?.checked || false;
  const applied = applySelected(results, { confirmedReview });
  S.appliedClipIds = applied.applied;
  const byStatus = {};
  for (const r of results) byStatus[r.status] = (byStatus[r.status] || 0) + 1;
  setResult('bai-step4-result',
    `<b>Retarget:</b> ${results.length} clip — ${Object.entries(byStatus).map(([k, v]) => `${k}: ${v}`).join(' · ')}<br>` +
    `<b>Auto-Apply:</b> đã áp ${applied.applied.length} clip (${applied.applied.join(', ') || 'không có'})${applied.blocked.length ? ` · chặn ${applied.blocked.length}: ${applied.blocked.map((b) => `${b.clipId} (${b.reason})`).join('; ')}` : ''}<br>` +
    (results.some((r) => r.status === 'REVIEW') && !confirmedReview ? '<i>Có clip REVIEW — tick “Tôi đã xem biến dạng và xác nhận” rồi bấm lại để áp.</i>' : ''));
  log(`Retarget ${results.length} clip → áp ${applied.applied.length}, chặn ${applied.blocked.length}.`);
});
$('bai-similarity-btn')?.addEventListener('click', async () => {
  if (!S.videoClip || !S.rig) { setResult('bai-step4-result', 'Cần 1 clip video đã Auto Gen + rig — chạy Video Auto Gen ở trên trước.'); return; }
  const clip = S.currentClip || S.videoClip;
  let lf = clip.landmarkFrames;
  if (!lf) { setResult('bai-step4-result', 'Clip hiện tại không có landmark video để so sánh.'); return; }
  if (clip.autogenTrim) {
    const { startSec, endSec } = clip.autogenTrim;
    lf = lf.filter((f) => f.time >= startSec && f.time <= endSec).map((f) => ({ ...f, time: f.time - startSec }));
  }
  const sim = scoreVideoSimilarity({ ...clip, landmarkFrames: lf }, S.rig.joints, S.mapping || null);
  setResult('bai-step4-result',
    sim.score == null
      ? `Giống video: không đo được (${sim.reason || '?'}) — không bịa điểm.`
      : `<b>Giống video (M6): ${sim.score}/100 · ${sim.status}</b> · sai số TB ${sim.meanErr.toFixed(4)} · p95 ${sim.p95.toFixed(4)} · khớp lệch nhất ${sim.worstJoint?.role || '?'} (${sim.worstJoint?.meanErr?.toFixed(4) ?? '?'}) · ${sim.framesCompared} frame so sánh.`);
  log(`Similarity: ${sim.score ?? '?'}/100 ${sim.status}.`);
});

// ---------- STEP 5: AI Export ----------
$('bai-split-btn')?.addEventListener('click', () => {
  if (!S.rig) { setResult('bai-step5-result', 'Chưa có rig — chạy AI Rig ở Bước 2 trước.'); return; }
  const ctrl = buildControlRig(S.rig.joints);
  const controlExtra = ctrl.controls.map((c) => ({ name: `Control_${c.id}`, parent: c.joint, position: [...c.position] }));
  const split = splitRig(S.rig.joints, { skinBoneNames: S.boneOrder, controlExtra });
  const cleaned = cleanHierarchy(split.deformJoints);
  S.split = { ...split, cleanedDeform: cleaned.joints, cleanReport: cleaned.report };
  const clip = S.currentClip;
  const missing = clip ? clipBonesMissingFromDeform(clip, S.mapping || {}, cleaned.joints.map((j) => j.name)) : { missing: [], covered: 0, total: 0 };
  setResult('bai-step5-result',
    `<b>Control / Deform split:</b> control ${split.controlCount} xương (gồm ${controlExtra.length} control) · deform ${split.deformCount} xương → sau dọn hierarchy ${cleaned.joints.length} xương (bỏ ${cleaned.report.droppedZero.length} xương dài 0, sửa ${cleaned.report.orphans.length} orphan)<br>` +
    (clip ? `Clip “${clip.name}”: ${missing.covered}/${missing.total} xương cần có trong deform${missing.missing.length ? ` — THIẾU: ${missing.missing.join(', ')} (không mất clip, báo rõ)` : ' — không mất clip nào'}.` : 'Chưa chọn clip để kiểm tra mất mát.'));
  log(`Split: control ${split.controlCount}, deform ${split.deformCount} → dọn ${cleaned.joints.length}.`);
  updateButtons(); // bật nút Bakery (nó chỉ bật khi S.split tồn tại)
});
$('bai-bakery-btn')?.addEventListener('click', () => {
  if (!S.split) { setResult('bai-step5-result', 'Bấm “Tách Control / Deform Rig” trước.'); return; }
  if (!S.currentClip) { setResult('bai-step5-result', 'Chọn 1 clip đang phát ở Bước 4 trước.'); return; }
  const deformNames = S.split.cleanedDeform.map((j) => j.name);
  const cov = bakeCoverage(S.currentClip, deformNames, S.mapping || {});
  const baked = bakeClipToDeform(S.currentClip, deformNames, S.mapping || {}, 24);
  S.bakedClip = baked.clip;
  setResult('bai-step5-result',
    `<b>Action Bakery:</b> clip “${S.currentClip.name}” bake lên deform rig — ${baked.frames} frame · ${baked.bones} xương chuyển động · ${baked.skipped.length} xương đứng yên (không bake giả) · ${cov.movedCount}/${cov.deformCount} xương deform được dùng.`);
  log(`Bakery: ${baked.frames} frame, ${baked.bones} xương.`);
  updateButtons(); // bật nút Xuất GLB (baked) — nó chỉ bật khi S.bakedClip tồn tại
});
async function exportGLBFile() {
  if (!S.object) { setResult('bai-step5-result', 'Chưa nhập nhân vật.'); return null; }
  // Applied clips come from TWO places: mocap/video clips stored in S.clips,
  // and pack clips (procedural) that selectedRetargetClips() materialises on
  // the fly via generateProceduralClip — they are NEVER stored in S.clips.
  // Filtering only S.clips exported a GLB with 0 clips even after Apply
  // (found live 2026-11-29: export after applying 3 attack clips → clips: 0).
  // Resolve applied ids against both sources, like selectedRetargetClips().
  const packClips = PACKS.flatMap((p) => p.clips);
  const applied = S.appliedClipIds.map((id) => {
    const stored = S.clips.find((c) => c.id === id && c.tracks);
    if (stored) return stored;
    const pack = packClips.find((c) => c.id === id);
    return pack ? generateProceduralClip(pack) : null;
  }).filter(Boolean);
  const blob = await exportCharacterGLB(charGroup, applied, S.mapping || {});
  downloadBlob(blob, 'basicai-export.glb');
  return { bytes: blob.size, clips: applied.length };
}
$('bai-export-glb-btn')?.addEventListener('click', async () => {
  if (S.running) return;
  S.running = true;
  Prog.start('Xuất GLB', 1, { cancellable: false });
  try {
    Prog.setStep(0, 'Xuất GLB — đang ghi file…', 0.5);
    const res = await exportGLBFile();
    if (!res) return;
    setResult('bai-step5-result', `Đã xuất <b>basicai-export.glb</b> (${(res.bytes / 1024).toFixed(0)} KB) kèm ${res.clips} clip đã Apply. Mở trong Blender để xem lại rồi xuất FBX nếu cần (trình duyệt không xuất được FBX).`);
    log(`Xuất GLB ${(res.bytes / 1024).toFixed(0)} KB + ${res.clips} clip.`);
    Prog.finish(`Đã xuất basicai-export.glb — ${(res.bytes / 1024).toFixed(0)} KB.`, 100);
  } catch (err) {
    setResult('bai-step5-result', 'Xuất GLB lỗi: ' + err.message);
    Prog.finish('Xuất GLB lỗi.', 0);
  } finally { S.running = false; }
});
$('bai-export-baked-btn')?.addEventListener('click', async () => {
  if (!S.bakedClip) { setResult('bai-step5-result', 'Bấm “Action Bakery” trước để có clip đã bake.'); return; }
  if (S.running) return;
  S.running = true;
  try {
    const threeClip = procClipToThreeClip(S.bakedClip);
    const exportRoot = new THREE.Group();
    const meshes = (S.skinnedMeshes.length ? S.skinnedMeshes : [largestMesh()]).filter(Boolean);
    const moved = [];
    const isDesc = (obj, anc) => { let p = obj; while (p) { if (p === anc) return true; p = p.parent; } return false; };
    for (const m of meshes) { moved.push([m, m.parent]); exportRoot.add(m); }
    const rootBone = S.skeleton?.bones?.[0] || null;
    if (rootBone && !meshes.some((m) => isDesc(rootBone, m))) { moved.push([rootBone, rootBone.parent]); exportRoot.add(rootBone); }
    const exporter = new GLTFExporter();
    const buf = await exporter.parseAsync(exportRoot, { binary: true, animations: threeClip ? [threeClip] : [] });
    for (let i = moved.length - 1; i >= 0; i--) { const [obj, parent] = moved[i]; if (parent) parent.add(obj); }
    const blob = new Blob([buf], { type: 'model/gltf-binary' });
    downloadBlob(blob, 'basicai-baked-deform.glb');
    setResult('bai-step5-result', `Đã xuất <b>basicai-baked-deform.glb</b> (${(buf.byteLength / 1024).toFixed(0)} KB) — deform rig + clip đã bake (${S.bakedClip.frames} frame).`);
    log(`Xuất GLB bake ${(buf.byteLength / 1024).toFixed(0)} KB.`);
  } catch (err) {
    setResult('bai-step5-result', 'Xuất GLB bake lỗi: ' + err.message);
  } finally { S.running = false; }
});
$('bai-export-bvh-btn')?.addEventListener('click', () => {
  if (!S.currentClip || !S.rig) { setResult('bai-step5-result', 'Cần rig + 1 clip đang chọn.'); return; }
  const sampled = procClipToBVHFrames(S.currentClip, S.mapping || {}, S.rig.joints);
  const bvh = buildBVH(S.rig.joints, sampled.frames, { dt: sampled.dt });
  const blob = new Blob([bvh.text], { type: 'text/plain' });
  downloadBlob(blob, `basicai-${S.currentClip.id}.bvh`);
  setResult('bai-step5-result', `Đã xuất BVH “${S.currentClip.name}” (${bvh.frames} frame, ${S.rig.jointCount} xương).`);
  log(`Xuất BVH ${bvh.frames} frame.`);
});
$('bai-export-blender-btn')?.addEventListener('click', () => {
  if (!S.rig) { setResult('bai-step5-result', 'Chưa có rig — chạy AI Rig ở Bước 2 trước.'); return; }
  const script = buildBlenderScript(S.rig.joints, { meshObjectName: S.file ? S.file.name.replace(/\.(glb|fbx)$/i, '') : 'character' });
  const blob = new Blob([script], { type: 'text/plain' });
  downloadBlob(blob, 'basicai-rig_blender.py');
  if (S.skinMeshes.length) {
    const weights = buildWeightsJson(S.skinMeshes[0].weights, S.boneOrder);
    downloadJson(weights, 'basicai-rig_weights.json');
  }
  setResult('bai-step5-result', `Đã xuất <b>basicai-rig_blender.py</b> (${S.rig.jointCount} xương)${S.skinMeshes.length ? ' + <b>basicai-rig_weights.json</b>' : ''} — chạy trong Blender (Scripting → Run), rồi xuất FBX bằng File → Export → FBX.`);
  log(`Xuất script Blender ${S.rig.jointCount} xương.`);
});
$('bai-export-receipt-btn')?.addEventListener('click', () => {
  const manifest = buildManifest({
    character: { name: S.file?.name || 'character', verts: S.stats?.verts, tris: S.stats?.tris, height: S.height },
    pack: { id: 'basicai', name: 'Basic AI Studio' },
    clipIds: S.appliedClipIds, excluded: [], date: new Date().toISOString(),
  });
  const receipt = {
    page: 'Basic AI Studio (tools/basicAI.html)',
    file: S.file?.name || null,
    quadruped: S.isQuadruped,
    profileTable: S.profileTable || null,
    bestProfile: S.bestProfile ? { profileId: S.bestProfile.profileId, score: S.bestProfile.score, poses: S.bestProfile.poses } : null,
    testRig: S.testRig,
    mapping: S.mapReport ? { mapped: S.mapReport.mapped, total: S.mapReport.total, coverage: S.mapReport.coverage } : null,
    appliedClips: S.appliedClipIds,
    videoReceipt: S.videoReceipt,
    split: S.split ? { control: S.split.controlCount, deform: S.split.deformCount, cleaned: S.split.cleanedDeform.length } : null,
    bakedClip: S.bakedClip ? { name: S.bakedClip.name, frames: S.bakedClip.frames } : null,
    manifest,
  };
  downloadJson(receipt, 'basicai-receipt.json');
  setResult('bai-step5-result', `<b>Biên nhận đầy đủ đã tải (basicai-receipt.json):</b> Test Rig ${S.testRig ? S.testRig.score + '/100' : '?'} · mapping ${S.mapReport ? S.mapReport.summary : '?'} · ${S.appliedClipIds.length} clip đã Apply · profile tốt nhất ${S.bestProfile?.profileId || '?'}.`);
  log('Xuất biên nhận basicai-receipt.json.');
});

// ---------- buttons / init ----------
function updateButtons() {
  const hasFile = !!S.object;
  const hasRig = !!S.rig || S.rigged;
  $('bai-ai-rig-btn').disabled = !hasFile;
  $('bai-manual-rig-btn').disabled = !hasFile;
  $('bai-rebind-btn').disabled = !S.rig;
  const step3Btns = ['bai-health-btn', 'bai-health-fix-btn', 'bai-corrective-btn', 'bai-parent-switch-btn', 'bai-ik3-btn', 'bai-spline-btn', 'bai-curve-btn', 'bai-ikfk-btn', 'bai-mirror-btn', 'bai-normalize-btn', 'bai-pose-apply-btn', 'bai-pose-save-btn', 'bai-preset-rename-btn', 'bai-spring-btn', 'bai-rootmotion-btn', 'bai-face-btn', 'bai-weights-fix-btn'];
  for (const id of step3Btns) { const b = $(id); if (b) b.disabled = !hasRig; }
  $('bai-video-autogen-btn').disabled = !hasFile;
  $('bai-locomotion-btn').disabled = !hasFile;
  $('bai-layer-btn').disabled = !hasFile;
  $('bai-retarget-btn').disabled = !hasRig;
  $('bai-similarity-btn').disabled = !S.videoClip;
  $('bai-split-btn').disabled = !hasRig;
  $('bai-bakery-btn').disabled = !S.split;
  $('bai-export-glb-btn').disabled = !hasFile;
  $('bai-export-baked-btn').disabled = !S.bakedClip;
  $('bai-export-bvh-btn').disabled = !hasRig || !S.currentClip;
  $('bai-export-blender-btn').disabled = !hasRig;
  $('bai-export-receipt-btn').disabled = !hasFile;
  fillBoneSelects();
}
function fillLayerClipSelect() {
  const sel = $('bai-layer-clip');
  if (!sel) return;
  const opts = [];
  for (const c of S.clips) opts.push(`<option value="${c.id}">${c.name} (mocap/video)</option>`);
  for (const p of PACKS) for (const c of p.clips) opts.push(`<option value="${c.id}">${p.name} — ${c.name}</option>`);
  sel.innerHTML = opts.join('');
}
function fillPoseSelect() {
  const sel = $('bai-pose-select');
  if (!sel) return;
  sel.innerHTML = Object.entries(POSE_PRESETS).map(([id, p]) => `<option value="${id}">${p.label}</option>`).join('');
}
function fillPresetSelect() {
  const sel = $('bai-preset-select');
  if (!sel) return;
  sel.innerHTML = listExtraPresets().map((p) => `<option value="${p.id}">${p.label}</option>`).join('');
}
renderPackList();
renderMocapList();
renderSavedPoses();
fillLayerClipSelect();
fillPoseSelect();
fillPresetSelect();
resizeViewport();
updateButtons();
setStatus('Basic AI Studio — nhập nhân vật ở Bước 1 để bắt đầu.');

// ---------- driver API (for the CDP verification harness) ----------
window.__basicai = {
  S,
  importFile: onImportFile,
  runAIRig: (opts) => runAIRig(opts || {}),
  runVideoAutoGen,
  playClip,
  exportGLBFile,
  bindRig,
  getState: () => ({
    hasFile: !!S.object, rigged: S.rigged, isQuadruped: S.isQuadruped,
    profileTable: S.profileTable, bestProfile: S.bestProfile,
    testRig: S.testRig, mapping: S.mapReport,
    clips: S.clips.length, applied: S.appliedClipIds,
    videoReceipt: S.videoReceipt, split: S.split ? { control: S.split.controlCount, deform: S.split.deformCount } : null,
    baked: !!S.bakedClip, bones: S.boneOrder.length, skinnedMeshes: S.skinnedMeshes.length,
  }),
};
