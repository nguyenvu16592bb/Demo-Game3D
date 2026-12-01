// basicrig.js — Basic Rig page (tools/basicrig.html).
// Blender-style rig + animation in the browser, 6 steps + Auto Gen.
// Own page module: it IMPORTS stable repo modules (read-only) but edits
// none of them, and does NOT import the in-progress Auto Rig files.
//   Stable imports: import.js, rig.js, neck-autofix.js, testrig-measure.js,
//   testrig.js, packs.js, mocap-bvh.js, mapping.js.
//   Own pure modules: basicrig-ik.js, basicrig-weights.js, basicrig-keys.js,
//   basicrig-prepare.js (all tested in test/test-basicrig.js).
// Everything runs locally in the browser. FBX export is NOT possible in a
// browser — the page exports GLB only and says so (see Step 6 + docs).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { loadCharacterFile } from './import.js';
import { fitDistanceForSphere, zoomLimitsFor } from './viewer-fit.js';
import { parseFbxUnitScale, metersFromRawHeight, describeUnitBasis } from './basicrig-units.js';
import { generateRig, skinWeights, checkNeckHeadGeometry } from './rig.js';
import { computeNeckAutofix } from './neck-autofix.js';
import { measureTestRig } from './testrig-measure.js';
import { scoreTestRig, TEST_RIG_PASS } from './testrig.js';
import { PACKS, getPack, getClip, generateProceduralClip } from './packs.js';
import { parseBVH, fuzzyBoneToRole } from './mocap-bvh.js';
import { autoMap } from './mapping.js';
import { solveTwoBoneIK } from './basicrig-ik.js';
import {
  boneHeatWeights, boneHeatWeightsChunked, smoothPaintWeights, buildAdjacency, weightColor,
} from './basicrig-weights.js';
import { overallPercent, estimateETA, formatElapsed, formatETA, clampPercent } from './basicrig-progress.js';
import { sampleTrack, samplePose, poseDuration, poseKeyframeCount, sortKeys } from './basicrig-keys.js';
import { bakeCheck, rigWorldPositions, rigSegments, topologyCounts, classifyPose } from './basicrig-prepare.js';
import {
  measureProportions, suggestPreset, applyPresetToRig, proportionReport, BODY_PRESETS,
  humanSkeleton, humanSkeletonCoverage, countSkeleton, filterFingerCount,
  faceBonesForRig, expressionPose,
  bendVolume, correctiveShapeKey,
  detectAccessoryRegions, addAccessoryChain, previewAccessorySwing,
  solveSpineFabrik, footRollAngles, headLookAt, ikChainReport,
  HUMAN_POSES, getPose, validatePose, poseToTracks, serializePose, parsePoseJson,
  humanLocomotion, retargetReport, retargetDeviation, RETARGET_SAMPLE_POSES,
  paintWeightsDeltaMap, blurWeights, neighbourVarianceBeforeAfter, mirrorWeights,
  breathingLayer, sampleProcTrack, additiveBlend,
  handPoseAngles, fingerIK, spineBendAngles, renameJoints,
} from './basicrig-human.js';
import { procClipToBVHFrames, buildBVH } from './bvh-export.js';
import { buildBlenderScript, buildWeightsJson, blenderUsageSteps } from './rig-blender-export.js';

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------- state ----------------
const S = {
  file: null, object: null, stats: null,
  rigged: false, // imported file already has a real skeleton
  bbox: null, height: 1, feetY: 0, cx: 0, cz: 0,
  // Display height in metres (converted from raw bbox units — see
  // basicrig-units.js) + parsed FBX unit headers. S.height stays in RAW
  // scene units: every geometry/rig computation uses raw units, so a
  // 100-unit Mixamo file rigs exactly like a 1.8 m one; only labels change.
  heightMeters: null, unitInfo: null, unitBasis: null,
  // Camera fit (bounding sphere), set by frameCamera() on import.
  fitDistance: 0, fitRadius: 0, fitCenter: null,
  worldPositions: [], // full mesh positions (world == charGroup space)
  sampledWorld: [], // <= 4000 evenly sampled world positions
  rig: null, // generateRig() output (positions in RIG space)
  worldJoints: {}, // name -> world [x,y,z]
  bones: {}, // name -> THREE.Bone (after Bind, or imported)
  boneOrder: [], // joint names in skeleton order
  skeleton: null,
  skinnedMeshes: [],
  skin: null, // { weights, mode, sigma, mesh }
  skinAdjacency: null,
  neckFixed: false,
  testRig: null, // { score, poses } after Bind
  manualBones: [], // [{ name, parent, position(rig space) }]
  ikChains: {}, // key -> { root, mid, end, target(Mesh), pole }
  poseMode: false,
  selectedBone: null,
  poseTracks: {}, // { bone: { pos: [{t,v,ease}], rot: [{t,v,ease}] } }
  clip: null, // { kind:'procedural', proc, duration } | { kind:'bvh', duration, tracks }
  playing: false, playTime: 0, playStart: 0,
  paintMode: false, paintBone: null,
  paintBusy: false, paintPending: null, // coalesced Weight Paint strokes
  bindMode: 'boneheat',
  autogenRunning: false,
  bindRunning: false,
  exportRunning: false,
  cancelRequested: false, // mirrored from Prog for the debug hook
  // Humanoid Nâng cao (panel #br-human): breath layer + last measurements.
  breath: null, // breathingLayer() clip (additive)
  breathOn: false,
  human: {}, // last measured results per section (for the debug hook)
};

// ---------------- progress panel (thanh tiến độ + % + Hủy) ----------------
// ONE panel for every long operation (Auto Gen, Bind, GLB export, slow
// Weight Paint strokes). Rules:
//   * % = (finished steps + current step fraction) / total steps — see
//     js/basicrig-progress.js (pure, Node-tested).
//   * A step with measurable sub-progress (Bind: vertices processed) shows
//     its REAL fraction + a rate-based ETA ("còn ~X s"). A step without
//     measurable sub-progress shows the step fraction only + elapsed time —
//     the ETA field stays EMPTY, never invented.
//   * Cancel is honoured BETWEEN batches/steps (the chunked work yields to
//     the main thread, so the click handler runs). The scene keeps the last
//     COMPLETED step's state; a cancelled Bind changes no skin at all.
//   * Export has no Cancel: GLTFExporter.parseAsync is one call with no
//     abort hook — the button is disabled during export and the docs say so.
const Prog = {
  active: false, startMs: 0, timer: null, totalSteps: 1,
  cancelRequested: false, cancellable: false,
  start(label, totalSteps = 1, opts = {}) {
    if (this.active) return false;
    this.cancelRequested = false;
    S.cancelRequested = false;
    this.cancellable = opts.cancellable !== false;
    this.totalSteps = totalSteps;
    this.startMs = performance.now();
    this.active = true;
    $('br-progress').hidden = false;
    $('br-prog-label').textContent = label;
    this.setBar(0);
    $('br-prog-eta').textContent = '';
    $('br-prog-elapsed').textContent = '0.0 s';
    $('btn-br-cancel').disabled = !this.cancellable;
    $('btn-br-cancel').textContent = 'Hủy';
    $('btn-br-cancel').title = this.cancellable ? 'Dừng sau lô/bước hiện tại' : 'Không hủy được trong bước này';
    this.tickElapsed();
    this.timer = setInterval(() => this.tickElapsed(), 100);
    return true;
  },
  tickElapsed() {
    if (!this.active) return;
    $('br-prog-elapsed').textContent = formatElapsed(performance.now() - this.startMs);
  },
  setBar(pct) {
    const p = clampPercent(pct);
    $('br-prog-fill').style.width = p.toFixed(1) + '%';
    $('br-prog-fill').parentElement.setAttribute('aria-valuenow', String(Math.round(p)));
    $('br-prog-pct').textContent = Math.round(p) + '%';
  },
  // Step-based progress: stepIndex 0-based, frac 0..1 inside the step.
  setStep(stepIndex, totalSteps, name, frac = 0) {
    if (!this.active) return;
    this.totalSteps = totalSteps;
    $('br-prog-label').textContent = `Bước ${stepIndex + 1}/${totalSteps}: ${name}`;
    this.setBar(overallPercent(stepIndex, frac, totalSteps));
    $('br-prog-eta').textContent = '';
  },
  // Measured sub-progress inside one step (e.g. Bind vertices).
  setMeasured(stepIndex, totalSteps, name, done, total, unit = '') {
    if (!this.active) return;
    const frac = total > 0 ? done / total : 0;
    const elapsed = performance.now() - this.startMs;
    $('br-prog-label').textContent =
      `Bước ${stepIndex + 1}/${totalSteps}: ${name} — ${done.toLocaleString()}/${total.toLocaleString()}${unit ? ' ' + unit : ''}`;
    this.setBar(overallPercent(stepIndex, frac, totalSteps));
    $('br-prog-eta').textContent = formatETA(estimateETA(done, total, elapsed));
  },
  // Direct ETA setter (used when the caller already computed the rate).
  setETA(etaSec) {
    if (!this.active) return;
    $('br-prog-eta').textContent = formatETA(etaSec);
  },
  requestCancel() {
    if (!this.active || !this.cancellable) return;
    this.cancelRequested = true;
    S.cancelRequested = true;
    $('btn-br-cancel').disabled = true;
    $('btn-br-cancel').textContent = 'Đang hủy…';
    $('br-prog-label').textContent += ' (đang hủy sau lô/bước hiện tại…)';
  },
  isCancelled() { return this.cancelRequested; },
  // pct: final bar value (100 = success, null = keep the bar where it stopped).
  finish(msg, pct = null) {
    if (!this.active) return;
    this.active = false;
    clearInterval(this.timer); this.timer = null;
    this.tickElapsed();
    if (pct != null) this.setBar(pct);
    $('br-prog-label').textContent = msg;
    $('btn-br-cancel').disabled = true;
  },
};

// Procedural clip role key -> rig role id (mapping.js roles).
const ROLE_TO_JOINT_STD64 = {
  hips: 'Pelvis', spine: 'Spine01', spine2: 'Spine02', chest: 'Chest',
  upperChest: 'UpperChest', neck: 'Neck01', head: 'Head',
  shoulderL: 'Clavicle_L', shoulderR: 'Clavicle_R',
  upperArmL: 'UpperArm_L', upperArmR: 'UpperArm_R',
  foreArmL: 'ForeArm_L', foreArmR: 'ForeArm_R',
  handL: 'Hand_L', handR: 'Hand_R',
  thighL: 'Thigh_L', thighR: 'Thigh_R',
  calfL: 'Calf_L', calfR: 'Calf_R',
  footL: 'Foot_L', footR: 'Foot_R',
  toeL: 'Toe_L', toeR: 'Toe_R',
};
// Procedural clip bone keys (js/packs.js KIND_TRACKS) -> role id.
const CLIP_KEY_TO_ROLE = {
  hips: 'hips', spine: 'spine', head: 'head',
  armL: 'upperArmL', armR: 'upperArmR', legL: 'thighL', legR: 'thighR',
};

function log(msg) {
  const el = $('br-log');
  el.textContent = el.textContent === 'Chưa chạy Auto Gen.' ? msg : el.textContent + '\n' + msg;
  el.scrollTop = el.scrollHeight;
  console.log('[basicrig]', msg);
}
function setResult(id, html) { $(id).innerHTML = html; }
function setStatus(t) { $('br-status').textContent = t; }
// Display height: metres when the unit conversion is known, otherwise raw
// scene units (never a guessed "m"). Geometry always uses S.height (raw).
function fmtHeight() {
  return S.heightMeters != null ? `${S.heightMeters.toFixed(2)} m` : `${S.height.toFixed(2)} đơn vị`;
}

// ---------------- viewport ----------------
const viewport = $('br-viewport');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
viewport.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x101218);
const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 100);
camera.position.set(0.9, 1.15, 1.7);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0.55, 0);
// Keep the orbit target near the model so panning cannot lose it.
controls.addEventListener('change', clampTarget);
scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 1.1));
const dirLight = new THREE.DirectionalLight(0xffffff, 1.6);
dirLight.position.set(2, 3, 2);
scene.add(dirLight);
const grid = new THREE.GridHelper(4, 20, 0x445566, 0x223344);
scene.add(grid);
const charGroup = new THREE.Group();
scene.add(charGroup);
const markerGroup = new THREE.Group();
scene.add(markerGroup);
const lineGroup = new THREE.Group();
scene.add(lineGroup);
const ikGroup = new THREE.Group();
scene.add(ikGroup);

function resizeViewport() {
  const w = viewport.clientWidth || 600, h = viewport.clientHeight || 420;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
// Resize re-fits: on a narrow screen the horizontal half-angle is the
// limiting one, so the fit distance must grow (see viewer-fit.js) —
// otherwise a model that fit at 1280 px overflows at 390 px.
new ResizeObserver(() => { resizeViewport(); ensureFramed(); }).observe(viewport);
resizeViewport();

let lastFrame = performance.now();
function frameLoop(now) {
  requestAnimationFrame(frameLoop);
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  if (S.playing) tickPlayback(dt);
  controls.update();
  renderer.render(scene, camera);
}
requestAnimationFrame(frameLoop);

// ---------------- coordinate helpers ----------------
// Rig space: feet at y = 0, centred x = 0 / z = 0 (generateRig's frame).
// World space: charGroup space (mesh baked so local == world).
const toRig = (p) => [p[0] - S.cx, p[1] - S.feetY, p[2] - S.cz];
const toWorld = (p) => [p[0] + S.cx, p[1] + S.feetY, p[2] + S.cz];
function sampledPositions(positions, cap = 4000) {
  const step = Math.max(1, Math.floor(positions.length / cap));
  const out = [];
  for (let i = 0; i < positions.length; i += step) out.push(positions[i]);
  return out;
}
function computeBBox() {
  const box = new THREE.Box3().setFromObject(charGroup);
  S.bbox = { min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z] };
  S.height = Math.max(0.01, box.max.y - box.min.y);
  S.feetY = box.min.y;
  S.cx = (box.min.x + box.max.x) / 2;
  S.cz = (box.min.z + box.max.z) / 2;
}
function collectWorldPositions() {
  const out = [];
  charGroup.traverse((o) => {
    if (!o.isMesh && !o.isSkinnedMesh) return;
    const pos = o.geometry?.attributes?.position;
    if (!pos) return;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      out.push([v.x, v.y, v.z]);
    }
  });
  S.worldPositions = out;
  S.sampledWorld = sampledPositions(out);
}
// Default view direction (3/4 front, slightly above) — same as js/viewer.js.
const FIT_DIR = new THREE.Vector3(0.55, 0.27, 0.79).normalize();
function frameCamera() {
  if (!S.bbox) return;
  // Bounding SPHERE (not a fixed offset): the old code put the camera at
  // centre + (0.9, 0.6, 1.7) — ~2.0 units away whatever the model size —
  // so a 100-unit Mixamo file filled the frame with one close-up of the
  // robe, and even a 1.8 m file was cropped top/bottom. The fit distance
  // now comes from the real sphere radius + fov + aspect (viewer-fit.js),
  // and zoom is bounded so the camera can never enter the mesh or shrink
  // the model to a dot. The model's own scale is never touched.
  const box = new THREE.Box3(
    new THREE.Vector3(S.bbox.min[0], S.bbox.min[1], S.bbox.min[2]),
    new THREE.Vector3(S.bbox.max[0], S.bbox.max[1], S.bbox.max[2]));
  const sphere = box.isEmpty()
    ? new THREE.Sphere(new THREE.Vector3(0, 0.6, 0), 0.5)
    : box.getBoundingSphere(new THREE.Sphere());
  const center = sphere.center;
  const radius = Math.max(sphere.radius, 0.05);
  applyFit(center, radius);
  // Grid under the feet, scaled to the model (was a fixed 4-unit grid —
  // invisible under a 100-unit model, oversized for a 1 m one).
  grid.position.y = S.feetY;
  grid.scale.setScalar(Math.max(1, radius / 2));
}
// Apply a bounding-sphere fit: distance + zoom limits + near/far follow
// the model scale. Shared by frameCamera() (import / "Vừa khít").
function applyFit(center, radius) {
  const fit = fitDistanceForSphere(radius, camera.fov, camera.aspect);
  const { min, max } = zoomLimitsFor(radius, fit);
  S.fitRadius = radius;
  S.fitCenter = center.clone();
  S.fitDistance = fit;
  controls.minDistance = min;
  controls.maxDistance = max;
  camera.near = Math.max(0.001, min * 0.02);
  camera.far = Math.max(1000, max * 4);
  camera.updateProjectionMatrix();
  camera.position.copy(center).addScaledVector(FIT_DIR, fit);
  controls.target.copy(center);
  controls.update();
}
// Pull the camera back just enough to frame the whole model — only ever
// zooms OUT, never yanks a deliberate close-up inward. Called on resize.
function ensureFramed() {
  if (!S.fitRadius || !S.fitCenter) return;
  const fit = fitDistanceForSphere(S.fitRadius, camera.fov, camera.aspect);
  const { min, max } = zoomLimitsFor(S.fitRadius, fit);
  S.fitDistance = fit;
  controls.minDistance = min;
  controls.maxDistance = max;
  camera.near = Math.max(0.001, min * 0.02);
  camera.far = Math.max(1000, max * 4);
  camera.updateProjectionMatrix();
  const dist = camera.position.distanceTo(controls.target);
  if (dist >= fit * 0.999) return;
  const dir = camera.position.clone().sub(controls.target);
  if (dir.lengthSq() < 1e-8) dir.copy(FIT_DIR);
  dir.normalize();
  camera.position.copy(controls.target).addScaledVector(dir, fit);
  controls.update();
}
// Keep the orbit target near the model so panning cannot lose it.
function clampTarget() {
  if (!S.fitRadius || !S.fitCenter) return;
  const maxOff = S.fitRadius * 2;
  const off = controls.target.clone().sub(S.fitCenter);
  if (off.length() > maxOff) {
    controls.target.copy(S.fitCenter).addScaledVector(off.normalize(), maxOff);
  }
}

// ---------------- import + Step 1 ----------------
function clearCharacter() {
  for (const g of [charGroup, markerGroup, lineGroup, ikGroup]) {
    while (g.children.length) g.remove(g.children[0]);
  }
  Object.assign(S, {
    object: null, stats: null, rigged: false, heightMeters: null, unitInfo: null, unitBasis: null,
    fitDistance: 0, fitRadius: 0, fitCenter: null, rig: null, worldJoints: {},
    bones: {}, boneOrder: [], skeleton: null, skinnedMeshes: [], skin: null,
    skinAdjacency: null, neckFixed: false, testRig: null, manualBones: [],
    ikChains: {}, poseTracks: {}, clip: null, playing: false, playTime: 0,
    paintMode: false, paintBone: null,
  });
  $('br-pose-bone').innerHTML = '';
  $('br-paint-bone').innerHTML = '';
  $('br-manual-parent').innerHTML = '<option value="">(gốc)</option>';
  $('br-key-list').innerHTML = '';
  $('br-graph-list').innerHTML = '';
  updateButtons();
}

async function onImportFile(file) {
  try {
    setStatus('Đang nhập ' + file.name + '…');
    const { object, stats } = await loadCharacterFile(file);
    clearCharacter();
    S.file = file;
    S.object = object;
    S.stats = stats;
    S.rigged = stats.skinnedMeshes > 0 && stats.bones.length >= 15;
    if (!S.rigged) {
      // Bake transforms into the geometry (Blender Ctrl+A): mesh-only files.
      const bakeReport = [];
      const meshes = [];
      object.traverse((o) => { if (o.isMesh && !o.isSkinnedMesh) meshes.push(o); });
      for (const m of meshes) {
        m.updateWorldMatrix(true, false);
        const mw = m.matrixWorld.clone();
        const p = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
        mw.decompose(p, q, sc);
        const e = new THREE.Euler().setFromQuaternion(q);
        bakeReport.push({ scale: [sc.x, sc.y, sc.z], rot: [e.x, e.y, e.z] });
        m.geometry.applyMatrix4(mw);
        m.position.set(0, 0, 0); m.rotation.set(0, 0, 0); m.scale.set(1, 1, 1);
        m.updateMatrix();
        charGroup.add(m);
      }
      S.bakeReport = bakeReport;
    } else {
      charGroup.add(object);
      // Imported rig: record the bone list NOW (same traverse as Bind
      // step 3) so currentJoints()/resolveChain() work right after import.
      // The IK-report button is already enabled for rigged files
      // (updateHumanButtons: hasRig = S.rigged), but before this fix
      // S.boneOrder was [] until Bind, so the report always answered
      // "Chưa có rig" on an already-rigged file. Bind re-populates these
      // idempotently later; onGenerateRig resets them for a new rig.
      const bones = [];
      object.traverse((o) => { if (o.isBone) bones.push(o); });
      S.boneOrder = bones.map((b) => b.name);
      S.bones = {};
      for (const b of bones) S.bones[b.name] = b;
    }
    charGroup.updateMatrixWorld(true);
    computeBBox();
    // Display units (labels only — S.height stays raw for all geometry):
    // parse the FBX GlobalSettings headers for real, then convert the raw
    // bbox height to metres with the measured range rule (basicrig-units.js).
    // Never throws: a parse failure just leaves the height as raw units.
    try {
      const kind = /\.glb$/i.test(file.name) ? 'glb' : /\.fbx$/i.test(file.name) ? 'fbx' : 'other';
      if (kind === 'fbx') S.unitInfo = parseFbxUnitScale(await file.arrayBuffer());
      const conv = metersFromRawHeight(S.height, kind, S.unitInfo);
      S.heightMeters = conv.meters;
      S.unitBasis = conv.basis;
    } catch { /* keep raw units */ }
    collectWorldPositions();
    frameCamera();
    setStatus(`${file.name} — ${stats.verts.toLocaleString()} đỉnh · ${stats.tris.toLocaleString()} tris · cao ${fmtHeight()}${S.rigged ? ` · đã rig (${stats.bones.length} xương)` : ' · chưa rig'}`);
    setResult('br-step1-result', `Đã nhập <b>${file.name}</b> (${stats.meshes} mesh, ${stats.verts.toLocaleString()} đỉnh, cao ${fmtHeight()} — ${describeUnitBasis(S.unitBasis, S.height, S.unitInfo)}). Bấm “Chạy kiểm tra chuẩn bị”.`);
    updateButtons();
  } catch (err) {
    setStatus('Lỗi nhập file');
    setResult('br-step1-result', 'Không nhập được file: ' + err.message);
    console.error(err);
  }
}

async function runPrepare() {
  if (!S.object) return null;
  await sleep(10);
  const bake = bakeCheck(
    S.bakeReport?.[0]?.scale || [1, 1, 1],
    S.bakeReport?.[0]?.rot || [0, 0, 0]);
  const rigSampled = S.sampledWorld.map(toRig);
  let neck = checkNeckHeadGeometry(rigSampled, S.height);
  let neckFix = null;
  if (!neck.usable && !S.rigged) {
    const fix = computeNeckAutofix(rigSampled, S.height);
    if (fix.ok) {
      addNeckFixMesh(fix);
      neckFix = fix;
      S.neckFixed = true;
      charGroup.updateMatrixWorld(true);
      computeBBox();
      collectWorldPositions();
      neck = checkNeckHeadGeometry(S.sampledWorld.map(toRig), S.height);
    } else {
      setResult('br-step1-result', `Không tự sửa được cổ: ${fix.reason}`);
      return { bake, neck, neckFix: fix, ok: false };
    }
  }
  const rig = generateRig('standard64', S.height); // provisional, for joint points
  const topo = topologyCounts(S.sampledWorld, rig, S.bbox, S.height);
  const pose = classifyPose(S.sampledWorld, S.height, S.bbox);
  const lines = [
    `<b>Bake transform:</b> scale ${bake.scaleBefore.map((v) => v.toFixed(2)).join(', ')} → 1, 1, 1 · xoay ${bake.rotationBefore.map((v) => (v * 180 / Math.PI).toFixed(1)).join(', ')}° → 0° ${bake.needsBake ? '(đã bake)' : '(đã sạch)'}`,
    `<b>Cổ/đầu:</b> ${S.rigged ? `file đã rig sẵn — bỏ qua kiểm tra cổ (xương gốc đã có, không cần hình học cổ để đặt khớp)` : neck.usable ? `đủ hình học (cổ tối đa ${neck.neck.max} đỉnh, đầu ${neck.head.max})` : 'THIẾU — ' + (neck.error || '')}${neckFix ? ` · đã tự sửa: +${neckFix.addedVerts} đỉnh, điểm thấp nhất sau sửa ${neckFix.minCount} đỉnh` : ''}`,
    `<b>Topology khớp:</b> khuỷu tay ${topo.elbow} đỉnh · đầu gối ${topo.knee} đỉnh (cần ≥ ${20}) — ${topo.ok ? 'đủ edge loop' : 'CẢNH BÁO: ' + topo.warn}`,
    `<b>Tư thế:</b> ${pose.pose === 'T' ? 'T-Pose' : pose.pose === 'A' ? 'A-Pose' : pose.pose === 'arms-down' ? 'Tay buông thõng' : 'Không xác định'} (${pose.angleDeg ?? '?'}° — ${pose.reason})`,
  ];
  setResult('br-step1-result', lines.join('\n'));
  // A rigged file skips the neck gate: the neck check measures MESH geometry
  // for auto-rig joint placement, which an already-rigged file doesn't need.
  return { bake, neck, neckFix, topo, pose, ok: neck.usable || S.rigged };
}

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

// ---------------- Step 2: rig, markers, control rig, IK, manual ----------------
function jointColor(name) {
  return name === 'Root' || name === 'Pelvis' || name === 'Hips' ? 0xffd23f : 0xffa500;
}
function buildMarkers() {
  while (markerGroup.children.length) markerGroup.remove(markerGroup.children[0]);
  if (!S.rig) return;
  const r = 0.012 * S.height;
  for (const j of S.rig.joints) {
    const m = new THREE.Mesh(
      new THREE.SphereGeometry(r, 12, 10),
      new THREE.MeshBasicMaterial({ color: jointColor(j.name), depthTest: false, transparent: true, opacity: 0.95 }));
    m.position.fromArray(S.worldJoints[j.name]);
    m.renderOrder = 999;
    m.userData.joint = j.name;
    markerGroup.add(m);
  }
  rebuildBoneLines();
}
function rebuildBoneLines() {
  while (lineGroup.children.length) lineGroup.remove(lineGroup.children[0]);
  if (!S.rig) return;
  const pts = [];
  for (const j of S.rig.joints) {
    if (!j.parent || !S.worldJoints[j.parent]) continue;
    pts.push(new THREE.Vector3().fromArray(S.worldJoints[j.parent]),
      new THREE.Vector3().fromArray(S.worldJoints[j.name]));
  }
  const geo = new THREE.BufferGeometry().setFromPoints(pts);
  const lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x00e5ff, depthTest: false, transparent: true, opacity: 0.9 }));
  lines.renderOrder = 998;
  lineGroup.add(lines);
}
function fillBoneSelects() {
  const names = S.rig ? S.rig.joints.map((j) => j.name) : Object.keys(S.bones);
  const opts = names.map((n) => `<option value="${n}">${n}</option>`).join('');
  $('br-paint-bone').innerHTML = opts;
  $('br-pose-bone').innerHTML = opts;
  $('br-manual-parent').innerHTML = '<option value="">(gốc)</option>' + opts;
  if (names.length) { S.selectedBone = names[0]; $('br-pose-bone').value = names[0]; $('br-paint-bone').value = names[0]; }
}

function onGenerateRig(profileId) {
  if (!S.object) return null;
  const rig = generateRig(profileId || $('br-profile').value, S.height);
  S.rig = rig;
  S.worldJoints = rigWorldPositions(rig, S.bbox);
  S.bones = {}; S.boneOrder = []; S.skeleton = null; S.skinnedMeshes = [];
  buildMarkers();
  fillBoneSelects();
  setResult('br-step2-result', `<b>${rig.label}:</b> ${rig.jointCount} khớp đã đặt theo tỉ lệ chiều cao (${fmtHeight()}). Kéo chấm cam để chỉnh khớp (Mirror đang ${$('br-mirror').checked ? 'BẬT' : 'TẮT'}). Bấm “Generate Control Rig” để có tay cầm IK, hoặc Bind ở Bước 3.`);
  log(`Bước 2: ${rig.label} — ${rig.jointCount} khớp.`);
  updateButtons();
  return rig;
}

// Chain name resolution for the current rig (standard64 / basic35 / manual).
function resolveChain(key) {
  const has = (n) => S.rig ? S.rig.joints.some((j) => j.name === n) : !!S.bones[n];
  const table = {
    armL: [['Clavicle_L', 'UpperArm_L', 'ForeArm_L', 'Hand_L'], ['LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand']],
    armR: [['Clavicle_R', 'UpperArm_R', 'ForeArm_R', 'Hand_R'], ['RightShoulder', 'RightArm', 'RightForeArm', 'RightHand']],
    legL: [['Thigh_L', 'Calf_L', 'Foot_L'], ['LeftUpLeg', 'LeftLeg', 'LeftFoot']],
    legR: [['Thigh_R', 'Calf_R', 'Foot_R'], ['RightUpLeg', 'RightLeg', 'RightFoot']],
  };
  for (const cand of table[key]) {
    if (cand.every(has)) return cand;
  }
  return null;
}
function chainPole(key) {
  // Elbows point backward (-z), knees point forward (+z) — Blender IK pole.
  return key.startsWith('arm') ? [0, 0, -1] : [0, 0, 1];
}

function onGenerateControlRig() {
  if (!S.rig && !S.rigged) return;
  let made = 0;
  for (const key of ['armL', 'armR', 'legL', 'legR']) {
    if (addIKChain(key)) made++;
  }
  setResult('br-step2-result', `Control Rig: đã tạo <b>${made}/4</b> tay cầm IK (tay/chân). Kéo chấm xanh lá để tay/chân theo mục tiêu (two-bone IK). Xoay xương trực tiếp = FK (Pose Mode ở Bước 5).`);
  log(`Bước 2: Control Rig — ${made}/4 chuỗi IK.`);
  updateButtons();
  return made;
}
function addIKChain(key) {
  const chain = resolveChain(key);
  if (!chain) return false;
  const endName = chain[chain.length - 1];
  const endPos = S.worldJoints[endName] || boneWorldPos(endName);
  if (!endPos) return false;
  const target = new THREE.Mesh(
    new THREE.SphereGeometry(0.02 * S.height, 12, 10),
    new THREE.MeshBasicMaterial({ color: 0x37b24d, depthTest: false, transparent: true, opacity: 0.95 }));
  target.position.fromArray(endPos);
  target.renderOrder = 999;
  target.userData.ikChain = key;
  ikGroup.add(target);
  S.ikChains[key] = { chain, target, pole: chainPole(key) };
  return true;
}
function boneWorldPos(name) {
  const b = S.bones[name];
  if (!b) return null;
  charGroup.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  b.getWorldPosition(v);
  return [v.x, v.y, v.z];
}

// Rotate a bone so the segment (bone -> child direction) points at `toWorld`.
// fromWorld/toWorld are world positions; the bone rotates about its own origin.
function rotateBoneTo(bone, fromWorld, toWorld) {
  const bp = new THREE.Vector3();
  bone.getWorldPosition(bp);
  const d0 = new THREE.Vector3().fromArray(fromWorld).sub(bp).normalize();
  const d1 = new THREE.Vector3().fromArray(toWorld).sub(bp).normalize();
  if (d0.lengthSq() < 1e-12 || d1.lengthSq() < 1e-12) return;
  const q = new THREE.Quaternion().setFromUnitVectors(d0, d1);
  const parentQ = new THREE.Quaternion();
  if (bone.parent) bone.parent.getWorldQuaternion(parentQ);
  const boneQ = new THREE.Quaternion();
  bone.getWorldQuaternion(boneQ);
  const newWorldQ = q.multiply(boneQ);
  bone.quaternion.copy(parentQ.invert().multiply(newWorldQ));
}

function applyIK(key, targetPos) {
  const ik = S.ikChains[key];
  if (!ik) return null;
  const [rootN, midN, endN] = ik.chain;
  const rootPos = S.worldJoints[rootN] || boneWorldPos(rootN);
  const midPos = S.worldJoints[midN] || boneWorldPos(midN);
  const endPos = S.worldJoints[endN] || boneWorldPos(endN);
  if (!rootPos || !midPos || !endPos) return null;
  const sol = solveTwoBoneIK(rootPos, midPos, endPos, targetPos, ik.pole);
  const rootBone = S.bones[rootN], midBone = S.bones[midN];
  if (rootBone && midBone) {
    charGroup.updateMatrixWorld(true);
    const r0 = rootBone.getWorldPosition(new THREE.Vector3()).toArray();
    const m0 = midBone.getWorldPosition(new THREE.Vector3()).toArray();
    const s2 = solveTwoBoneIK(r0, m0, S.bones[endN].getWorldPosition(new THREE.Vector3()).toArray(), targetPos, ik.pole);
    rotateBoneTo(rootBone, m0, s2.midPos);
    charGroup.updateMatrixWorld(true);
    const m1 = midBone.getWorldPosition(new THREE.Vector3()).toArray();
    rotateBoneTo(midBone, m1, s2.endPos);
    charGroup.updateMatrixWorld(true);
  } else {
    // Not bound yet: move the markers/lines only (visual preview).
    S.worldJoints[midN] = sol.midPos;
    S.worldJoints[endN] = sol.endPos;
    syncMarkersToJoints();
    rebuildBoneLines();
  }
  return sol;
}
function syncMarkersToJoints() {
  for (const m of markerGroup.children) {
    const p = S.worldJoints[m.userData.joint];
    if (p) m.position.fromArray(p);
  }
}

// ---- manual rig (Blender: Single Bone + extrude) ----
function onAddBone() {
  const n = S.manualBones.length + 1;
  const name = `Bone${n}`;
  const base = S.selectedBone && S.worldJoints[S.selectedBone]
    ? S.worldJoints[S.selectedBone] : [S.cx, S.feetY + 0.5 * S.height, S.cz];
  S.manualBones.push({ name, parent: null, position: toRig(base) });
  fillManualParent();
  setResult('br-step2-result', `Rig thủ công: đã thêm <b>${name}</b> (${S.manualBones.length} xương). Chọn cha rồi bấm “Dùng rig thủ công” để Bind.`);
}
function onExtrude() {
  const parent = $('br-manual-parent').value;
  if (!parent) { setResult('br-step2-result', 'Extrude cần chọn xương cha ở ô “Cha”.'); return; }
  const pb = S.manualBones.find((b) => b.name === parent);
  if (!pb) return;
  const n = S.manualBones.length + 1;
  const name = `Bone${n}`;
  S.manualBones.push({ name, parent, position: [pb.position[0], pb.position[1] - 0.1 * S.height, pb.position[2]] });
  fillManualParent();
  setResult('br-step2-result', `Đã extrude <b>${name}</b> từ ${parent} (dài 0.10 × chiều cao).`);
}
function fillManualParent() {
  const opts = '<option value="">(gốc)</option>' + S.manualBones.map((b) => `<option value="${b.name}">${b.name}</option>`).join('');
  $('br-manual-parent').innerHTML = opts;
}
function onUseManualRig() {
  if (!S.manualBones.length) return;
  S.rig = {
    profile: 'manual', label: `Manual (${S.manualBones.length} xương)`,
    jointCount: S.manualBones.length, height: S.height,
    joints: S.manualBones.map((b) => ({ name: b.name, parent: b.parent, position: [...b.position] })),
  };
  S.worldJoints = rigWorldPositions(S.rig, S.bbox);
  buildMarkers();
  fillBoneSelects();
  setResult('br-step2-result', `Đã dùng rig thủ công: <b>${S.manualBones.length} xương</b>. Bind ở Bước 3 để gắn da.`);
  log(`Bước 2: rig thủ công — ${S.manualBones.length} xương.`);
  updateButtons();
}

// ---------------- Step 3: Bind (Parenting) ----------------
function meshList() {
  const out = [];
  charGroup.traverse((o) => { if (o.isMesh || o.isSkinnedMesh) out.push(o); });
  return out;
}
function largestMesh() {
  const ms = meshList().filter((m) => m.isSkinnedMesh || m.isMesh);
  ms.sort((a, b) => (b.geometry.attributes.position?.count || 0) - (a.geometry.attributes.position?.count || 0));
  return ms[0] || null;
}

function weightsToAttributes(weights, vertCount) {
  const si = new Uint16Array(vertCount * 4);
  const sw = new Float32Array(vertCount * 4);
  weights.forEach((w, vi) => {
    w.forEach((e, k) => { si[vi * 4 + k] = e.bone; sw[vi * 4 + k] = e.w; });
  });
  return { skinIndex: si, skinWeight: sw };
}

async function onBind(opts = {}) {
  if (!S.object) return null;
  const mode = $('br-weight-mode').value;
  const sigma = parseFloat($('br-sigma').value) || 0.08;
  S.bindMode = mode;
  // Progress: when called from Auto Gen, the parent owns the panel and gets
  // sub-progress through opts.onProgress(frac, detail, etaSec). Standalone
  // (Bind button / Reset) drives the panel itself (1 step).
  const ownsProgress = !opts.onProgress;
  if (ownsProgress) {
    S.bindRunning = true; updateButtons();
    Prog.start(S.rigged ? 'Bind — kiểm tra skin có sẵn' : 'Bind — Bone Heat', 1, { cancellable: true });
  }
  const reportBind = (frac, detail, etaSec) => {
    if (opts.onProgress) { opts.onProgress(frac, detail, etaSec); return; }
    Prog.setStep(0, 1, detail || 'Bind — Bone Heat', frac);
    Prog.setETA(etaSec);
  };
  const finishBind = (msg, pct) => {
    if (ownsProgress) { Prog.finish(msg, pct); S.bindRunning = false; updateButtons(); }
  };
  setResult('br-step3-result', 'Đang Bind… (Bone Heat trên toàn bộ mesh, có thể mất vài giây)');
  await sleep(30);
  const t0 = performance.now();
  if (S.rigged) {
    if (Prog.isCancelled()) { finishBind('Đã hủy Bind — chưa đổi gì.', null); return { cancelled: true }; }
    // Imported rigged file: keep the original skeleton, verify its skin.
    const bones = [];
    S.object.traverse((o) => { if (o.isBone) bones.push(o); });
    S.boneOrder = bones.map((b) => b.name);
    S.bones = {};
    for (const b of bones) S.bones[b.name] = b;
    const mesh = largestMesh();
    let unweighted = null, maxDev = null;
    if (mesh?.geometry.attributes.skinWeight) {
      const sw = mesh.geometry.attributes.skinWeight.array;
      const n = mesh.geometry.attributes.position.count;
      unweighted = 0; maxDev = 0;
      for (let v = 0; v < n; v++) {
        let sum = 0, mx = 0;
        for (let k = 0; k < 4; k++) { const w = sw[v * 4 + k] || 0; sum += w; mx = Math.max(mx, w); }
        maxDev = Math.max(maxDev, Math.abs(sum - 1));
        if (mx === 0) unweighted++;
      }
    }
    S.skeleton = mesh?.skeleton || null;
    S.skinnedMeshes = meshList().filter((m) => m.isSkinnedMesh);
    const map = autoMap(S.boneOrder);
    reportBind(0.5, 'Bind — kiểm tra skin có sẵn', null);
    const tr = await runTestRig();
    S.testRig = tr;
    setResult('br-step3-result', `File đã rig sẵn — <b>giữ nguyên ${bones.length} xương gốc</b>, không tạo lại.\nTrọng số sẵn có: ${unweighted === null ? 'không đọc được' : `${unweighted} đỉnh chưa gán, lệch tổng tối đa ${maxDev.toExponential(1)}`}\nMapping 23 vai trò: ${map.summary}.\n` +
      (tr ? `<b>Test Rig:</b> ${tr.score}/100 ${tr.passed ? 'PASS' : 'REVIEW'} · ${tr.poses}/14 tư thế` : 'Test Rig: chưa đo được.'));
    log(`Bước 3: giữ xương gốc (${bones.length} xương), mapping ${map.summary}, Test Rig ${tr ? tr.score + '/100' : '?'}.`);
    fillBoneSelects();
    updateButtons();
    reportBind(1, 'Bind — xong (giữ xương gốc)', null);
    finishBind(`Bind xong — giữ ${bones.length} xương gốc · Test Rig ${tr ? tr.score + '/100' : 'chưa đo'}.`, 100);
    return { keptRig: true, bones: bones.length, unweighted, maxDev, mapping: map, testRig: tr };
  }
  if (!S.rig) {
    setResult('br-step3-result', 'Chưa có rig — tạo rig ở Bước 2 trước (Generate Rig hoặc rig thủ công).');
    finishBind('Chưa có rig — chưa Bind.', null);
    return null;
  }
  const segs = rigSegments(S.rig, S.worldJoints);
  // Include already-skinned meshes: a second Bind (e.g. after adding an
  // accessory chain) must re-compute weights for them. The old filter
  // `!m.isSkinnedMesh` found 0 meshes on re-Bind, so it bound 0 verts,
  // left S.skinnedMeshes empty (which disabled every bound button) and
  // left the old meshes on a stale skeleton.
  const meshes = meshList().filter((m) => m.name !== 'NeckAutofix');
  // NeckAutofix mesh binds with the same segments (it is part of the body).
  const fixMesh = meshList().find((m) => m.name === 'NeckAutofix');
  const targets = fixMesh ? [...meshes, fixMesh] : meshes;
  // Work units for real progress + ETA: Bone Heat counts verts + verts*passes
  // (falloff + Laplacian passes); nearest-bone counts verts only.
  const meshTotals = targets.map((m) => {
    const n = m.geometry.attributes.position.count;
    return mode === 'boneheat' ? n + (m.geometry.index ? n * 3 : 0) : n;
  });
  const weightsTotal = meshTotals.reduce((a, b) => a + b, 0) || 1;
  let weightsDoneBase = 0;
  const bindT0 = performance.now();
  // Phase 1 — compute weights for ALL meshes first (cancellable, batched).
  // Nothing is applied to the scene yet, so a cancel leaves the previous
  // skin untouched and the page in a clean state.
  const computed = [];
  let totalVerts = 0, totalUnweighted = 0, maxDev = 0;
  for (let mi = 0; mi < targets.length; mi++) {
    const mesh = targets[mi];
    if (Prog.isCancelled()) { finishBind('Đã hủy Bind — skin chưa đổi.', null); return { cancelled: true }; }
    const pos = mesh.geometry.attributes.position;
    const n = pos.count;
    const positions = [];
    for (let i = 0; i < n; i++) positions.push([pos.getX(i), pos.getY(i), pos.getZ(i)]);
    const idx = mesh.geometry.index ? Array.from(mesh.geometry.index.array) : null;
    let w;
    if (mode === 'boneheat') {
      w = await boneHeatWeightsChunked(positions, segs, idx, {
        height: S.height, sigma: sigma * S.height, passes: 3,
        isCancelled: () => Prog.isCancelled(),
        onProgress: ({ done, total }) => {
          const cumDone = weightsDoneBase + done;
          reportBind(0.9 * (cumDone / weightsTotal), 'Bind — Bone Heat',
            estimateETA(cumDone, weightsTotal, performance.now() - bindT0));
        },
      });
      if (w.cancelled) { finishBind('Đã hủy Bind — skin chưa đổi.', null); return { cancelled: true }; }
    } else {
      const nb = skinWeights(positions, segs.map((s) => ({ a: s.a, b: s.b })));
      w = { weights: nb.weights.map((list) => list.map((e) => ({ bone: e.bone, w: e.w }))), unweighted: nb.unweighted, maxDev: nb.maxDev };
      weightsDoneBase += meshTotals[mi];
      reportBind(0.9 * (weightsDoneBase / weightsTotal), 'Bind — nearest-bone',
        estimateETA(weightsDoneBase, weightsTotal, performance.now() - bindT0));
      await sleep(0); // let the panel paint + the Cancel click land
      if (Prog.isCancelled()) { finishBind('Đã hủy Bind — skin chưa đổi.', null); return { cancelled: true }; }
    }
    if (mode === 'boneheat') weightsDoneBase += meshTotals[mi];
    totalVerts += n; totalUnweighted += w.unweighted;
    maxDev = Math.max(maxDev, w.maxDev);
    computed.push({ mesh, w, idx, n });
  }
  // Phase 2 — apply: create the SkinnedMeshes (fast, no cancel point needed).
  // An already-skinned mesh is REUSED: update its skin attributes in place
  // and re-bind it to the new skeleton below (do not create a second mesh).
  const newSkinned = [];
  for (const c of computed) {
    const { mesh, w, idx, n } = c;
    const { skinIndex, skinWeight } = weightsToAttributes(w.weights, n);
    mesh.geometry.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4));
    mesh.geometry.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
    if (mesh.isSkinnedMesh) {
      newSkinned.push({ mesh, weights: w.weights, adjacency: idx ? buildAdjacency(idx, n) : null });
      continue;
    }
    const sk = new THREE.SkinnedMesh(mesh.geometry, mesh.material);
    sk.name = mesh.name;
    sk.position.copy(mesh.position); sk.rotation.copy(mesh.rotation); sk.scale.copy(mesh.scale);
    mesh.parent.add(sk);
    mesh.parent.remove(mesh);
    newSkinned.push({ mesh: sk, weights: w.weights, adjacency: idx ? buildAdjacency(idx, n) : null });
  }
  // Remove the previous bone tree (re-bind): otherwise the old root stays
  // under charGroup as an orphan and exports as extra joints.
  if (S.skeleton) {
    for (const b of S.skeleton.bones) {
      if (b.parent && !b.parent.isBone) b.parent.remove(b);
    }
  }
  // Build the THREE.Bone tree from the rig (local = joint - parent joint).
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
  // Bone tree lives under charGroup, NOT under one mesh: a GLB with several
  // primitives loads as several Mesh objects, and a bone can only have one
  // parent — parenting under a single mesh orphaned the bones for the other
  // meshes and broke GLB export (skin joints exported as null).
  charGroup.add(roots[0]);
  charGroup.updateMatrixWorld(true); // calculateInverses() reads matrixWorld as-is
  for (const sk of newSkinned) {
    sk.mesh.bind(skeleton);
  }
  S.bones = byName;
  S.boneOrder = S.rig.joints.map((j) => j.name);
  S.skeleton = skeleton;
  S.skinnedMeshes = newSkinned.map((s) => s.mesh);
  S.skin = {
    mode, sigma, mesh: newSkinned[0]?.mesh || null,
    weights: newSkinned[0]?.weights || [], adjacency: newSkinned[0]?.adjacency || null,
  };
  S.skinMeshes = newSkinned; // per-mesh weights (multi-primitive files have several)
  S.skinAdjacency = S.skin.adjacency;
  for (const b of bones) b.userData.rest = { pos: b.position.clone(), quat: b.quaternion.clone() };
  const ms = performance.now() - t0;
  // Rotate test: 30 deg on the shoulder, mesh must follow, then restore ~0.
  reportBind(0.92, 'Bind — kiểm tra xoay + Test Rig', null);
  const rotTest = rotateTest();
  const tr = await runTestRig();
  S.testRig = tr;
  setResult('br-step3-result',
    `<b>Đã Bind (${mode === 'boneheat' ? 'Bone Heat' : 'nearest-bone'}):</b> ${S.rig.joints.length} xương · ${totalVerts.toLocaleString()} đỉnh · ${totalUnweighted} đỉnh chưa gán · lệch tổng tối đa ${maxDev.toExponential(1)} · ${Math.round(ms)} ms\n` +
    `<b>Kiểm tra xoay:</b> xoay UpperArm 30° → da dịch chuyển tối đa ${rotTest.moved} · trả về sai số ${rotTest.restored}\n` +
    (tr ? `<b>Test Rig:</b> ${tr.score}/100 ${tr.passed ? 'PASS' : 'REVIEW'} (≥ ${TEST_RIG_PASS} đạt) · ${tr.poses}/14 tư thế` : 'Test Rig: chưa đo được.'));
  log(`Bước 3: Bind ${mode} — ${S.rig.joints.length} xương, ${totalVerts} đỉnh, ${totalUnweighted} chưa gán, xoay thử ${rotTest.moved}, Test Rig ${tr ? tr.score + '/100' : '?'}.`);
  fillBoneSelects();
  updateButtons();
  reportBind(1, 'Bind — xong', null);
  finishBind(`Bind xong — ${S.rig.joints.length} xương · ${totalVerts.toLocaleString()} đỉnh · Test Rig ${tr ? tr.score + '/100' : 'chưa đo'}.`, 100);
  return { bones: S.rig.joints.length, verts: totalVerts, unweighted: totalUnweighted, maxDev, ms: Math.round(ms), rotTest, testRig: tr };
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
  const bone = S.bones.UpperArm_L || S.bones.LeftArm || S.bones[Object.keys(S.bones)[0]];
  if (!mesh || !mesh.skeleton || !bone) return { moved: 'không đo được', restored: 'không đo được' };
  charGroup.updateMatrixWorld(true);
  const before = cpuSkinnedSample(mesh, 200);
  const saved = bone.quaternion.clone();
  bone.quaternion.setFromEuler(new THREE.Euler(0, 0, THREE.MathUtils.degToRad(30)));
  charGroup.updateMatrixWorld(true);
  const moved = cpuSkinnedSample(mesh, 200);
  let maxMove = 0;
  for (let i = 0; i < before.length; i++) {
    maxMove = Math.max(maxMove, before[i].skinned.distanceTo(moved[i].skinned));
  }
  bone.quaternion.copy(saved);
  charGroup.updateMatrixWorld(true);
  const after = cpuSkinnedSample(mesh, 200);
  let maxRestore = 0;
  for (let i = 0; i < before.length; i++) {
    maxRestore = Math.max(maxRestore, before[i].skinned.distanceTo(after[i].skinned));
  }
  return { moved: `${(maxMove * 1000).toFixed(1)} mm`, restored: `${(maxRestore * 1000).toFixed(3)} mm` };
}

async function runTestRig() {
  const mesh = largestMesh();
  if (!mesh?.isSkinnedMesh) return null;
  let jointPositions = S.worldJoints, jointNames = S.boneOrder;
  if (!S.rig && S.rigged) {
    // Imported rigged file: joint positions from the live bone world positions.
    jointPositions = {};
    const v = new THREE.Vector3();
    for (const name of S.boneOrder) {
      const b = S.bones[name];
      if (b) { b.getWorldPosition(v); jointPositions[name] = [v.x, v.y, v.z]; }
    }
    jointNames = S.boneOrder;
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

// ---------------- Step 4: Weight Paint ----------------
function paintMesh() { return S.skin?.mesh || largestMesh(); }
function paintTargets() {
  if (S.skinMeshes?.length) return S.skinMeshes.map((s) => s.mesh);
  const m = paintMesh();
  return m ? [m] : [];
}
// Weight entry ({mesh, weights, adjacency}) for one mesh. Generated rigs keep
// per-mesh entries in S.skinMeshes; rigged files (or a fallback) read the live
// skin attributes and cache the entry on the mesh.
function weightsForMesh(mesh) {
  const entry = (S.skinMeshes || []).find((s) => s.mesh === mesh);
  if (entry) return entry;
  if (S.skin?.mesh === mesh) return S.skin;
  if (mesh.userData.brWeights) return mesh.userData.brWeights;
  const pos = mesh.geometry.attributes.position;
  const si = mesh.geometry.attributes.skinIndex;
  const sw = mesh.geometry.attributes.skinWeight;
  if (!pos || !si || !sw) return null;
  const weights = [];
  for (let v = 0; v < pos.count; v++) {
    const list = [];
    for (let k = 0; k < 4; k++) {
      const w = sw.array[v * 4 + k];
      if (w) list.push({ bone: si.array[v * 4 + k], w });
    }
    weights.push(list);
  }
  const idx = mesh.geometry.index ? Array.from(mesh.geometry.index.array) : null;
  const built = { mesh, weights, adjacency: idx ? buildAdjacency(idx, pos.count) : null };
  mesh.userData.brWeights = built;
  return built;
}
function setPaintColors(mesh) {
  const targets = mesh ? [mesh] : paintTargets();
  for (const m of targets) {
    const entry = weightsForMesh(m);
    if (!m || !S.paintBone || !entry) continue;
    const boneIdx = S.boneOrder.indexOf(S.paintBone);
    const pos = m.geometry.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    for (let v = 0; v < pos.count; v++) {
      const list = entry.weights[v] || [];
      const w = list.find((e) => e.bone === boneIdx)?.w || 0;
      const [r, g, b] = weightColor(w);
      colors[v * 3] = r; colors[v * 3 + 1] = g; colors[v * 3 + 2] = b;
    }
    m.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    m.material = m.material.clone();
    m.material.vertexColors = true;
    m.material.needsUpdate = true;
  }
}
function clearPaintColors() {
  for (const m of paintTargets()) {
    if (!m) continue;
    m.geometry.deleteAttribute('color');
    m.material = m.material.clone();
    m.material.vertexColors = false;
    m.material.needsUpdate = true;
  }
}
async function applyPaintStroke(hit) {
  const mesh = hit.object;
  const entry = weightsForMesh(mesh);
  if (!mesh || !S.paintBone || !entry) return;
  const boneIdx = S.boneOrder.indexOf(S.paintBone);
  const radius = parseFloat($('br-brush-size').value);
  const strength = parseFloat($('br-brush-strength').value);
  const mode = $('br-brush-mode').value;
  const pos = mesh.geometry.attributes.position;
  const hitP = hit.point.clone();
  const total = pos.count;
  const batch = 8000;
  const v = new THREE.Vector3();
  const touched = [];
  // Chunked scan: fast strokes (a few ms) never show the panel; a slow
  // stroke (>150 ms, big mesh) shows real scan % + elapsed + Cancel.
  // Cancel discards the whole stroke — weights are untouched.
  const t0 = performance.now();
  let shown = false;
  for (let start = 0; start < total; start += batch) {
    if (Prog.isCancelled()) {
      if (shown) Prog.finish('Đã hủy nét tô — trọng số chưa đổi.', null);
      return;
    }
    const end = Math.min(total, start + batch);
    for (let i = start; i < end; i++) {
      v.fromBufferAttribute(pos, i);
      const d = v.distanceTo(hitP);
      if (d <= radius) touched.push({ vi: i, d });
    }
    if (!shown && performance.now() - t0 > 150 && !Prog.active) {
      Prog.start('Weight Paint — đang tô…', 1, { cancellable: true });
      shown = true;
    }
    if (shown) Prog.setStep(0, 1, 'Weight Paint — đang quét đỉnh', end / total);
    await sleep(0);
  }
  if (shown) Prog.finish('Đã tô xong.', 100);
  if (!touched.length) return;
  if (mode === 'smooth') {
    entry.weights = smoothPaintWeights(entry.weights, touched.map((t) => t.vi), entry.adjacency || []);
  } else {
    // Humanoid Nâng cao (mục 10): falloff cho cọ Add/Subtract — mặc định
    // smooth (smoothstep). 'none' = cọ cũ (delta đều cho mọi đỉnh chạm).
    const falloff = $('br-human-falloff')?.value || 'smooth';
    const deltas = touched.map(({ vi, d }) => {
      const u = 1 - d / radius;
      const f = falloff === 'linear' ? u : falloff === 'none' ? 1 : u * u * (3 - 2 * u);
      return { vi, delta: (mode === 'add' ? strength : -strength) * f };
    });
    entry.weights = paintWeightsDeltaMap(entry.weights, deltas, boneIdx);
  }
  // Write the new weights back into the bound skin.
  const { skinIndex, skinWeight } = weightsToAttributes(entry.weights, pos.count);
  mesh.geometry.attributes.skinIndex.array.set(skinIndex);
  mesh.geometry.attributes.skinWeight.array.set(skinWeight);
  mesh.geometry.attributes.skinIndex.needsUpdate = true;
  mesh.geometry.attributes.skinWeight.needsUpdate = true;
  setPaintColors(mesh);
  setResult('br-step4-result', `Đã tô ${touched.length} đỉnh cho xương <b>${S.paintBone}</b> (${mode === 'add' ? 'Add' : mode === 'subtract' ? 'Subtract' : 'Smooth'}) trên mesh <b>${mesh.name || '(không tên)'}</b>. Trọng số đã chuẩn hóa lại (tổng = 1). Xoay thử khớp để kiểm tra.`);
}
// Pointer strokes fire faster than a chunked scan: coalesce — if a stroke is
// running, keep only the latest point and paint it right after.
function queuePaintStroke(hit) {
  if (S.autogenRunning || S.bindRunning) return; // never paint mid-task
  if (S.paintBusy) { S.paintPending = hit; return; }
  S.paintBusy = true;
  applyPaintStroke(hit).finally(() => {
    S.paintBusy = false;
    if (S.paintPending) { const p = S.paintPending; S.paintPending = null; queuePaintStroke(p); }
  });
}

// ---------------- Step 5: Pose Mode, keyframes, clips ----------------
function resetPose() {
  for (const b of Object.values(S.bones)) {
    if (b.userData.rest) {
      b.position.copy(b.userData.rest.pos);
      b.quaternion.copy(b.userData.rest.quat);
    }
  }
  charGroup.updateMatrixWorld(true);
}
function applyPoseAt(t) {
  resetPose();
  const sampled = samplePose(S.poseTracks, t);
  for (const [bone, chans] of Object.entries(sampled)) {
    const b = S.bones[bone];
    if (!b) continue;
    if (chans.rot) b.quaternion.setFromEuler(new THREE.Euler(
      THREE.MathUtils.degToRad(chans.rot[0]),
      THREE.MathUtils.degToRad(chans.rot[1]),
      THREE.MathUtils.degToRad(chans.rot[2])));
    if (chans.pos && b.userData.rest) {
      b.position.set(
        b.userData.rest.pos.x + chans.pos[0],
        b.userData.rest.pos.y + chans.pos[1],
        b.userData.rest.pos.z + chans.pos[2]);
    }
  }
  if (S.clip) applyClipAt(S.clip, t);
  if (S.breathOn && S.breath) applyBreathAt(t);
  charGroup.updateMatrixWorld(true);
}
function roleJoint(roleId) {
  // Generated rig: standard64 table; imported rig: autoMap roles.
  if (S.rig && S.rig.profile !== 'manual' && ROLE_TO_JOINT_STD64[roleId] && S.bones[ROLE_TO_JOINT_STD64[roleId]]) {
    return ROLE_TO_JOINT_STD64[roleId];
  }
  if (S.rigged) {
    const map = autoMap(S.boneOrder);
    return map.map[roleId] || null;
  }
  return ROLE_TO_JOINT_STD64[roleId] || null;
}
function applyClipAt(clip, t) {
  if (clip.kind === 'procedural') {
    const u = clip.duration > 0 ? (t % clip.duration) : 0;
    for (const tr of clip.proc.tracks) {
      const roleId = CLIP_KEY_TO_ROLE[tr.bone];
      if (!roleId) continue;
      const joint = roleJoint(roleId);
      const b = joint && S.bones[joint];
      if (!b) continue;
      const v = sampleTrack(tr.times.map((tt, i) => ({ t: tt, v: tr.values[i], ease: 'linear' })), u);
      if (v == null) continue;
      if (tr.unit === 'm') {
        if (b.userData.rest) b.position.y = b.userData.rest.pos.y + v;
      } else {
        const e = new THREE.Euler().setFromQuaternion(b.quaternion);
        const deg = THREE.MathUtils.degToRad(v);
        if (tr.axis === 'x') e.x = deg; else if (tr.axis === 'y') e.y = deg; else e.z = deg;
        b.quaternion.setFromEuler(e);
      }
    }
  } else if (clip.kind === 'bvh') {
    for (const tr of clip.tracks) {
      const b = S.bones[tr.bone];
      if (!b || !tr.quats) continue;
      const n = tr.times.length;
      if (!n) continue;
      const tt = Math.min(t, tr.times[n - 1]);
      let i = 0;
      while (i < n - 2 && tr.times[i + 1] <= tt) i++;
      const t0 = tr.times[i], t1 = tr.times[i + 1];
      const u = t1 > t0 ? (tt - t0) / (t1 - t0) : 0;
      const q0 = new THREE.Quaternion(tr.quats[i * 4], tr.quats[i * 4 + 1], tr.quats[i * 4 + 2], tr.quats[i * 4 + 3]);
      const q1 = new THREE.Quaternion(tr.quats[(i + 1) * 4], tr.quats[(i + 1) * 4 + 1], tr.quats[(i + 1) * 4 + 2], tr.quats[(i + 1) * 4 + 3]);
      b.quaternion.slerpQuaternions(q0, q1, Math.max(0, Math.min(1, u)));
    }
  }
}
function clipDuration() {
  const pd = poseDuration(S.poseTracks);
  const cd = S.clip ? S.clip.duration : 0;
  return Math.max(2, pd, cd);
}
function tickPlayback(dt) {
  const dur = clipDuration();
  S.playTime += dt;
  if (S.playTime > dur) S.playTime = 0;
  applyPoseAt(S.playTime);
  updateTimelineUI();
}
function updateTimelineUI() {
  const dur = clipDuration();
  const tl = $('br-timeline');
  tl.value = String(Math.round((S.playTime / dur) * 1000) / 10);
  $('br-time-label').textContent = `${S.playTime.toFixed(2)} / ${dur.toFixed(2)} s`;
}
function stopPlayback() {
  S.playing = false;
  $('btn-br-play').textContent = '▶ Phát';
  applyPoseAt(S.playTime);
}
function insertKeyframe() {
  const bone = $('br-pose-bone').value;
  if (!bone || !S.bones[bone]) { setResult('br-step5-result', 'Chọn xương trước (Pose Mode).'); return; }
  const t = S.playTime;
  const rx = parseFloat($('br-rot-x').value), ry = parseFloat($('br-rot-y').value), rz = parseFloat($('br-rot-z').value);
  const px = parseFloat($('br-pos-x').value), py = parseFloat($('br-pos-y').value), pz = parseFloat($('br-pos-z').value);
  if (!S.poseTracks[bone]) S.poseTracks[bone] = { pos: [], rot: [] };
  S.poseTracks[bone].rot.push({ t, v: [rx, ry, rz], ease: 'linear' });
  S.poseTracks[bone].rot = sortKeys(S.poseTracks[bone].rot);
  if (px || py || pz) {
    S.poseTracks[bone].pos.push({ t, v: [px, py, pz], ease: 'linear' });
    S.poseTracks[bone].pos = sortKeys(S.poseTracks[bone].pos);
  }
  renderKeyLists();
  setResult('br-step5-result', `Đã chèn keyframe cho <b>${bone}</b> tại ${t.toFixed(2)} s (xoay ${rx}°, ${ry}°, ${rz}°). Tổng ${poseKeyframeCount(S.poseTracks)} keyframe.`);
}
function renderKeyLists() {
  const rows = [];
  for (const [bone, chans] of Object.entries(S.poseTracks)) {
    for (const ch of ['rot', 'pos']) {
      for (const k of chans[ch] || []) {
        rows.push({ bone, ch, k });
      }
    }
  }
  rows.sort((a, b) => a.k.t - b.k.t);
  $('br-key-list').innerHTML = rows.map((r, i) =>
    `<div class="key-row"><span><b>${r.bone}</b> · ${r.ch === 'rot' ? 'xoay' : 'dời'} · ${r.k.t.toFixed(2)} s · [${r.k.v.map((v) => (+v).toFixed(1)).join(', ')}]</span>
    <select data-key="${i}" class="br-ease"><option value="linear"${r.k.ease === 'linear' ? ' selected' : ''}>linear</option><option value="smooth"${r.k.ease === 'smooth' ? ' selected' : ''}>smooth</option><option value="step"${r.k.ease === 'step' ? ' selected' : ''}>step</option></select>
    <button data-del="${i}">Xóa</button></div>`).join('') || '<div class="muted">Chưa có keyframe nào.</div>';
  $('br-graph-list').innerHTML = rows.length
    ? `<div class="muted">Graph Editor — ${rows.length} keyframe. Đổi kiểu nội suy ở từng keyframe rồi bấm “Xem trước”.</div>` + $('br-key-list').innerHTML
    : '<div class="muted">Chưa có keyframe — Graph Editor trống.</div>';
  document.querySelectorAll('.br-ease').forEach((sel) => {
    sel.onchange = () => { rows[+sel.dataset.key].k.ease = sel.value; renderKeyLists(); };
  });
  document.querySelectorAll('[data-del]').forEach((btn) => {
    btn.onclick = () => {
      const r = rows[+btn.dataset.del];
      const arr = S.poseTracks[r.bone][r.ch];
      arr.splice(arr.indexOf(r.k), 1);
      renderKeyLists();
      setResult('br-step5-result', `Đã xóa keyframe ${r.bone} ${r.k.t.toFixed(2)} s. Còn ${poseKeyframeCount(S.poseTracks)} keyframe.`);
    };
  });
}

// ---------------- Step 6: export ----------------
function buildAnimationClip() {
  const dur = clipDuration();
  const tracks = [];
  if (Object.keys(S.poseTracks).length) {
    for (const [bone, chans] of Object.entries(S.poseTracks)) {
      if (chans.rot?.length) {
        const times = [], values = [];
        const n = Math.max(2, Math.round(dur * 24));
        for (let f = 0; f <= n; f++) {
          const t = (f / n) * dur;
          const s = samplePose(S.poseTracks, t)[bone];
          if (!s?.rot) continue;
          times.push(t);
          const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(
            THREE.MathUtils.degToRad(s.rot[0]), THREE.MathUtils.degToRad(s.rot[1]), THREE.MathUtils.degToRad(s.rot[2])));
          values.push(q.x, q.y, q.z, q.w);
        }
        if (times.length > 1) tracks.push(new THREE.QuaternionKeyframeTrack(`${bone}.quaternion`, times, values));
      }
    }
    return tracks.length ? new THREE.AnimationClip('BasicRig', dur, tracks) : null;
  }
  if (S.clip?.kind === 'procedural') {
    const proc = S.clip.proc;
    const byBone = {};
    for (const tr of proc.tracks) {
      const joint = roleJoint(CLIP_KEY_TO_ROLE[tr.bone]);
      if (!joint || tr.unit === 'm') continue;
      if (!byBone[joint]) byBone[joint] = [];
      byBone[joint].push(tr);
    }
    for (const [joint, trs] of Object.entries(byBone)) {
      const times = [], values = [];
      const n = Math.max(2, Math.round(proc.duration * 24));
      for (let f = 0; f <= n; f++) {
        const t = (f / n) * proc.duration;
        const e = new THREE.Euler();
        for (const tr of trs) {
          const v = sampleTrack(tr.times.map((tt, i) => ({ t: tt, v: tr.values[i], ease: 'linear' })), t);
          const deg = THREE.MathUtils.degToRad(v || 0);
          if (tr.axis === 'x') e.x = deg; else if (tr.axis === 'y') e.y = deg; else e.z = deg;
        }
        times.push(t);
        const q = new THREE.Quaternion().setFromEuler(e);
        values.push(q.x, q.y, q.z, q.w);
      }
      tracks.push(new THREE.QuaternionKeyframeTrack(`${joint}.quaternion`, times, values));
    }
    return tracks.length ? new THREE.AnimationClip(proc.name || 'clip', proc.duration, tracks) : null;
  }
  if (S.clip?.kind === 'bvh') {
    for (const tr of S.clip.tracks) {
      if (!tr.quats) continue;
      tracks.push(new THREE.QuaternionKeyframeTrack(`${tr.bone}.quaternion`, tr.times, tr.quats));
    }
    return tracks.length ? new THREE.AnimationClip(S.clip.name || 'bvh', S.clip.duration, tracks) : null;
  }
  return null;
}
async function exportGLBBytes(opts = {}) {
  const clip = opts.noClip ? null : buildAnimationClip();
  // Two real sub-steps: clip built (50%), file written (100%). The write is
  // one GLTFExporter.parseAsync call with no incremental callback, so the
  // bar waits at 50% during it — honest sub-step progress, no fake %.
  if (opts.onProgress) opts.onProgress(0.5, 'Xuất GLB — đang ghi file…');
  const exportRoot = new THREE.Group();
  const meshes = (S.skinnedMeshes.length ? S.skinnedMeshes : [largestMesh()]).filter(Boolean);
  if (!meshes.length) throw new Error('Chưa có mesh để xuất.');
  // Export every skinned mesh (multi-primitive files have several) + the bone
  // tree, otherwise the skin's joints export as null and the file won't load.
  const moved = [];
  const isDescendantOf = (obj, ancestor) => { let p = obj; while (p) { if (p === ancestor) return true; p = p.parent; } return false; };
  for (const m of meshes) { moved.push([m, m.parent]); exportRoot.add(m); }
  const rootBone = S.skeleton?.bones?.[0] || null;
  if (rootBone && !meshes.some((m) => isDescendantOf(rootBone, m))) {
    moved.push([rootBone, rootBone.parent]);
    exportRoot.add(rootBone);
  }
  const exporter = new GLTFExporter();
  const buf = await exporter.parseAsync(exportRoot, { binary: true, animations: clip ? [clip] : [] });
  for (let i = moved.length - 1; i >= 0; i--) { const [obj, parent] = moved[i]; if (parent) parent.add(obj); }
  return { buffer: buf, hasClip: !!clip, clipName: clip?.name || null };
}
async function onExportGLB() {
  if (S.exportRunning) return;
  S.exportRunning = true; updateButtons();
  // Export is one GLTFExporter.parseAsync call with no abort hook, so the
  // Cancel button stays disabled during export (the panel says why).
  Prog.start('Xuất GLB', 1, { cancellable: false });
  try {
    Prog.setStep(0, 1, 'Xuất GLB — tạo animation clip', 0);
    const { buffer, hasClip, clipName } = await exportGLBBytes({
      onProgress: (frac, detail) => Prog.setStep(0, 1, detail, frac),
    });
    const blob = new Blob([buffer], { type: 'model/gltf-binary' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'basicrig-export.glb';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    setResult('br-step6-result', `Đã xuất <b>basicrig-export.glb</b> (${(buffer.byteLength / 1024).toFixed(0)} KB)${hasClip ? ` · kèm animation “${clipName}”` : ' · không kèm animation (chưa có keyframe/clip)'}. Mở trong Blender để xem lại rồi xuất FBX nếu cần (trình duyệt không xuất được FBX).`);
    log(`Bước 6: xuất GLB ${(buffer.byteLength / 1024).toFixed(0)} KB${hasClip ? ` + clip ${clipName}` : ''}.`);
    Prog.finish(`Đã xuất basicrig-export.glb — ${(buffer.byteLength / 1024).toFixed(0)} KB.`, 100);
  } catch (err) {
    setResult('br-step6-result', 'Xuất GLB lỗi: ' + err.message);
    console.error(err);
    Prog.finish('Xuất GLB lỗi.', null);
  } finally {
    S.exportRunning = false; updateButtons();
  }
}

// ---------------- Auto Gen (1 click = all 6 steps) ----------------
async function runAutoGen() {
  if (!S.object || S.autogenRunning) return null;
  S.autogenRunning = true;
  updateButtons();
  $('br-log').textContent = '';
  Prog.start('Auto Gen — chạy hết 6 bước', 6, { cancellable: true });
  log('Auto Gen bắt đầu — chạy hết 6 bước…');
  const out = {};
  const stop = (stepNo, why) => {
    out.cancelled = true;
    log(`Đã hủy Auto Gen ở bước ${stepNo}/6 (${why}) — dừng sạch, giữ nguyên trạng thái của các bước đã xong.`);
    Prog.finish(`Đã hủy Auto Gen — dừng ở bước ${stepNo}/6.`, null);
    S.autogenRunning = false; updateButtons();
    return out;
  };
  // Rigbiendang (tích "Tích vào Auto Gen" ở hộp Rigbiendang): sửa biến
  // dạng bằng engine Auto AI TRƯỚC khi chuẩn bị/bind — pose-bake từ clip
  // cũ không được "nướng" vào rig mới. mount.run() là bản engine sau khi
  // tools/basicrig.html gắn attachAutoAi (chưa gắn thì là fix thường của
  // mount). Không có model / chưa mount / chưa tích: bỏ qua, Auto Gen
  // chạy như cũ. LƯU Ý: lần sửa này chưa hủy được giữa chừng (trang chưa
  // có nút Hủy cho lần chạy tay) — Hủy chỉ dừng Auto Gen SAU bước này.
  if (window.__rigbiendangPage && window.__rigbiendangPage.mount
    && window.__rigbiendangPage.mount.autoGenEnabled) {
    try {
      const fix = await window.__rigbiendangPage.mount.run();
      const fixed = fix && (fix.fixed === true || fix.status === 'clean' || fix.status === 'fixed');
      log(`Rigbiendang (Auto Gen): ${fixed ? `đã sửa xong${typeof fix.rounds === 'number' ? ` sau ${fix.rounds} vòng` : ''}` : 'chưa sửa xong — xem báo cáo ở hộp Rigbiendang'} (Test Rig/Mapping/Neck xem ở hộp Rigbiendang).`);
    } catch (e) {
      log(`Rigbiendang (Auto Gen): lỗi ${e && e.message ? e.message : e} — tiếp tục Auto Gen.`);
    }
    if (Prog.isCancelled()) return stop(0, 'đang sửa biến dạng');
  }
  // Bind reports sub-progress into the Auto Gen bar (step 3's range, or step
  // 4's range for the Basic-35 retry, so % never goes backwards).
  const bindProgress = (stepIndex) => (frac, detail, etaSec) => {
    Prog.setStep(stepIndex, 6, detail || 'Liên kết da (Bone Heat)', frac);
    Prog.setETA(etaSec);
  };
  try {
    // Step 1 — prepare (+ neck fix if needed).
    Prog.setStep(0, 6, 'Chuẩn bị mô hình');
    log('Bước 1/6 — Chuẩn bị mô hình…');
    out.prepare = await runPrepare();
    if (out.prepare && out.prepare.ok === false) {
      log('Bước 1: không sửa được cổ — dừng Auto Gen.');
      Prog.finish('Dừng Auto Gen — bước 1 chưa đạt.', null);
      S.autogenRunning = false; updateButtons();
      return out;
    }
    if (Prog.isCancelled()) return stop(1, 'sau bước chuẩn bị');
    await sleep(30);
    // Step 2 — rig (keep the original skeleton for rigged files).
    Prog.setStep(1, 6, 'Thiết lập xương');
    log('Bước 2/6 — Thiết lập xương…');
    if (S.rigged) {
      log('File đã rig sẵn — giữ xương gốc, bỏ qua tạo rig.');
      out.rig = { keptRig: true, bones: S.stats.bones.length };
      // Populate bone selects from the imported skeleton for later steps.
      S.boneOrder = S.stats.bones;
      S.bones = {};
      S.object.traverse((o) => { if (o.isBone) S.bones[o.name] = o; });
      fillBoneSelects();
    } else {
      out.rig = onGenerateRig('standard64');
      $('br-profile').value = 'standard64';
      onGenerateControlRig();
    }
    if (Prog.isCancelled()) return stop(2, 'sau bước tạo xương');
    await sleep(30);
    // Step 3 — bind + rotate test + Test Rig.
    Prog.setStep(2, 6, 'Liên kết da (Bone Heat)');
    log('Bước 3/6 — Liên kết da (Bone Heat)…');
    out.bind = await onBind({ onProgress: bindProgress(2) });
    if (out.bind?.cancelled) return stop(3, 'đang Bind');
    if (!out.bind) { log('Bước 3: Bind lỗi — dừng Auto Gen.'); Prog.finish('Dừng Auto Gen — Bind lỗi.', null); S.autogenRunning = false; updateButtons(); return out; }
    // Step 4 — Test Rig gate: < 70 -> retry with Basic 35.
    Prog.setStep(3, 6, 'Kiểm tra Test Rig');
    log('Bước 4/6 — Kiểm tra Test Rig…');
    const score = out.bind.testRig?.score;
    if (!S.rigged && typeof score === 'number' && score < TEST_RIG_PASS) {
      log(`Test Rig ${score}/100 < ${TEST_RIG_PASS} — thử lại với Basic 35…`);
      if (Prog.isCancelled()) return stop(4, 'trước khi thử lại Basic 35');
      const rig35 = onGenerateRig('basic35');
      $('br-profile').value = 'basic35';
      const bind35 = await onBind({ onProgress: bindProgress(3) });
      if (bind35?.cancelled) return stop(4, 'đang Bind lại với Basic 35');
      if (bind35?.testRig && bind35.testRig.score > score) {
        out.bind = bind35; out.retriedBasic35 = true;
        log(`Basic 35 tốt hơn: Test Rig ${bind35.testRig.score}/100 — giữ bản này.`);
      } else {
        log(`Basic 35 không tốt hơn (${bind35?.testRig?.score ?? '?'}/100) — quay lại Standard 64.`);
        if (Prog.isCancelled()) return stop(4, 'trước khi quay lại Standard 64');
        onGenerateRig('standard64');
        $('br-profile').value = 'standard64';
        out.bind = await onBind({ onProgress: bindProgress(3) });
        if (out.bind?.cancelled) return stop(4, 'đang Bind lại với Standard 64');
        out.retriedBasic35 = false;
      }
    }
    out.testRig = out.bind.testRig;
    if (Prog.isCancelled()) return stop(4, 'sau bước kiểm tra Test Rig');
    // Step 5 — attach a sample Idle clip.
    Prog.setStep(4, 6, 'Gắn clip mẫu Idle');
    log('Bước 5/6 — Gắn clip mẫu Idle…');
    const pack = getPack('basic-states-12');
    const idleClip = pack?.clips.find((c) => c.kind === 'idle');
    if (idleClip) {
      S.clip = { kind: 'procedural', proc: generateProceduralClip(idleClip), duration: idleClip.duration, name: idleClip.name };
      setResult('br-step5-result', `Đã gắn clip mẫu <b>${idleClip.name}</b> (${idleClip.duration}s, procedural). Bấm “Phát clip” hoặc “▶ Phát” để xem.`);
      log(`Bước 5: clip mẫu ${idleClip.name} (${idleClip.duration}s).`);
    } else {
      log('Bước 5: không tìm thấy clip Idle mẫu — bỏ qua.');
    }
    if (Prog.isCancelled()) return stop(5, 'sau bước gắn clip');
    // Step 6 — ready to export.
    Prog.setStep(5, 6, 'Sẵn sàng xuất');
    log('Bước 6/6 — Sẵn sàng xuất.');
    out.done = true;
    const tr = out.testRig;
    setResult('br-step6-result', `Auto Gen xong. ${tr ? `Test Rig <b>${tr.score}/100</b> ${tr.passed ? 'PASS' : 'REVIEW'} · ${tr.poses ?? '?'}/14 tư thế.` : ''} Bấm “Xuất GLB” để tải file (xương + skin + animation Idle).`);
    log(`Auto Gen XONG — Test Rig ${tr ? `${tr.score}/100` : 'chưa đo'} · sẵn sàng xuất GLB.`);
    Prog.finish(`Auto Gen xong — Test Rig ${tr ? `${tr.score}/100` : 'chưa đo'} · sẵn sàng xuất GLB.`, 100);
  } catch (err) {
    log('Auto Gen lỗi: ' + err.message);
    console.error(err);
    Prog.finish('Auto Gen lỗi — xem nhật ký.', null);
  }
  S.autogenRunning = false;
  updateButtons();
  return out;
}

// ---------------- pointer interaction (markers / IK / paint) ----------------
const raycaster = new THREE.Raycaster();
const pointerNDC = new THREE.Vector2();
let drag = null; // { kind: 'joint'|'ik', name|key, plane }
function setNDC(ev) {
  const r = renderer.domElement.getBoundingClientRect();
  pointerNDC.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
}
function pickMarker(ev) {
  setNDC(ev);
  raycaster.setFromCamera(pointerNDC, camera);
  const hits = raycaster.intersectObjects(markerGroup.children, false);
  return hits.length ? hits[0].object : null;
}
function pickIK(ev) {
  setNDC(ev);
  raycaster.setFromCamera(pointerNDC, camera);
  const hits = raycaster.intersectObjects(ikGroup.children, false);
  return hits.length ? hits[0].object : null;
}
function pickMesh(ev) {
  const targets = paintTargets();
  if (!targets.length) return null;
  setNDC(ev);
  raycaster.setFromCamera(pointerNDC, camera);
  const hits = raycaster.intersectObjects(targets, false);
  return hits.length ? hits[0] : null;
}
function dragPlaneThrough(point) {
  const plane = new THREE.Plane();
  const normal = new THREE.Vector3();
  camera.getWorldDirection(normal);
  plane.setFromNormalAndCoplanarPoint(normal, point);
  return plane;
}
renderer.domElement.addEventListener('pointerdown', (ev) => {
  if (S.paintMode) {
    const hit = pickMesh(ev);
    if (hit) {
      controls.enabled = false;
      drag = { kind: 'paint' };
      queuePaintStroke(hit);
      return;
    }
  }
  const ik = pickIK(ev);
  if (ik) {
    controls.enabled = false;
    drag = { kind: 'ik', key: ik.userData.ikChain, plane: dragPlaneThrough(ik.position) };
    return;
  }
  const marker = pickMarker(ev);
  if (marker) {
    controls.enabled = false;
    drag = { kind: 'joint', name: marker.userData.joint, plane: dragPlaneThrough(marker.position) };
    if (S.poseMode) selectBone(marker.userData.joint);
  }
});
renderer.domElement.addEventListener('pointermove', (ev) => {
  if (!drag) return;
  if (drag.kind === 'paint') {
    const hit = pickMesh(ev);
    if (hit) queuePaintStroke(hit);
    return;
  }
  setNDC(ev);
  raycaster.setFromCamera(pointerNDC, camera);
  const pt = new THREE.Vector3();
  if (!raycaster.ray.intersectPlane(drag.plane, pt)) return;
  if (drag.kind === 'joint') {
    const name = drag.name;
    S.worldJoints[name] = [pt.x, pt.y, pt.z];
    if ($('br-mirror').checked) {
      const twin = mirrorTwin(name);
      if (twin && S.worldJoints[twin]) {
        S.worldJoints[twin] = [2 * S.cx - pt.x, pt.y, pt.z];
      }
    }
    syncMarkersToJoints();
    rebuildBoneLines();
  } else if (drag.kind === 'ik') {
    const ik = S.ikChains[drag.key];
    if (ik) {
      ik.target.position.copy(pt);
      applyIK(drag.key, [pt.x, pt.y, pt.z]);
    }
  }
});
window.addEventListener('pointerup', () => {
  if (drag?.kind === 'joint') {
    setResult('br-step2-result', `Đã kéo khớp <b>${drag.name}</b> — vị trí mới sẽ dùng khi Bind lại (Mirror ${$('br-mirror').checked ? 'BẬT' : 'TẮT'}).`);
  }
  drag = null;
  controls.enabled = true;
});
function mirrorTwin(name) {
  if (name.endsWith('_L')) return name.slice(0, -2) + '_R';
  if (name.endsWith('_R')) return name.slice(0, -2) + '_L';
  if (name.startsWith('Left')) return 'Right' + name.slice(4);
  if (name.startsWith('Right')) return 'Left' + name.slice(5);
  return null;
}

// ---------------- pose mode UI ----------------
function selectBone(name) {
  S.selectedBone = name;
  $('br-pose-bone').value = name;
  $('br-paint-bone').value = name;
  const b = S.bones[name];
  if (b) {
    const e = new THREE.Euler().setFromQuaternion(b.quaternion);
    $('br-rot-x').value = String(Math.round(THREE.MathUtils.radToDeg(e.x)));
    $('br-rot-y').value = String(Math.round(THREE.MathUtils.radToDeg(e.y)));
    $('br-rot-z').value = String(Math.round(THREE.MathUtils.radToDeg(e.z)));
    syncRotLabels();
  }
}
function syncRotLabels() {
  $('br-rot-x-label').textContent = $('br-rot-x').value + '°';
  $('br-rot-y-label').textContent = $('br-rot-y').value + '°';
  $('br-rot-z-label').textContent = $('br-rot-z').value + '°';
  $('br-pos-x-label').textContent = (+$('br-pos-x').value).toFixed(2);
  $('br-pos-y-label').textContent = (+$('br-pos-y').value).toFixed(2);
  $('br-pos-z-label').textContent = (+$('br-pos-z').value).toFixed(2);
}
function applySlidersToBone() {
  const bone = $('br-pose-bone').value;
  const b = S.bones[bone];
  if (!b || !S.poseMode) return;
  b.quaternion.setFromEuler(new THREE.Euler(
    THREE.MathUtils.degToRad(parseFloat($('br-rot-x').value)),
    THREE.MathUtils.degToRad(parseFloat($('br-rot-y').value)),
    THREE.MathUtils.degToRad(parseFloat($('br-rot-z').value))));
  const isRoot = bone === 'Root' || bone === 'Pelvis' || bone === 'Hips';
  if (isRoot && b.userData.rest) {
    b.position.set(
      b.userData.rest.pos.x + parseFloat($('br-pos-x').value),
      b.userData.rest.pos.y + parseFloat($('br-pos-y').value),
      b.userData.rest.pos.z + parseFloat($('br-pos-z').value));
  }
  charGroup.updateMatrixWorld(true);
}

// ---------------- BVH import ----------------
async function onBVHFile(file) {
  try {
    const text = await file.text();
    const parsed = parseBVH(text, file.name);
    const anim = parsed.parsed.animations[0];
    const tracks = [];
    for (const tr of anim.tracks) {
      const m = tr.name.match(/^(.+)\.(quaternion|position)$/);
      if (!m || m[2] !== 'quaternion') continue; // root motion ignored: clip plays in place
      const role = fuzzyBoneToRole(m[1]);
      if (!role.role) continue;
      const joint = roleJoint(role.role);
      if (!joint || !S.bones[joint]) continue;
      tracks.push({ bone: joint, times: tr.times, quats: tr.values });
    }
    if (!tracks.length) {
      setResult('br-step5-result', `BVH ${file.name}: không map được xương nào sang rig hiện tại (cần Bind trước, hoặc tên xương BVH lạ).`);
      return null;
    }
    S.clip = { kind: 'bvh', name: file.name.replace(/\.bvh$/i, ''), duration: anim.duration, tracks };
    setResult('br-step5-result', `Đã nhập BVH <b>${file.name}</b>: ${tracks.length} track xương, ${anim.duration.toFixed(2)} s. Root motion bỏ qua — clip phát tại chỗ. Bấm “▶ Phát”.`);
    log(`BVH: ${file.name} — ${tracks.length} tracks, ${anim.duration.toFixed(2)}s.`);
    return S.clip;
  } catch (err) {
    setResult('br-step5-result', 'Nhập BVH lỗi: ' + err.message);
    return null;
  }
}

// ---------------- Humanoid Nâng cao (panel #br-human, mục 1-16) ----------------
// Every number here is measured from the mesh / rig (js/basicrig-human.js,
// Node-tested 131/0). Honest limits are repeated in the panel text + docs:
// face bones are geometry-ESTIMATED (not blendshapes), muscle bulge /
// corrective use a cylinder bend model (not a Blender muscle simulation),
// locomotion clips are procedural (not mocap), no FBX export in a browser.
function humanGuard({ rig = false, bound = false } = {}) {
  if (!S.object) return 'Nhập mô hình trước.';
  if (rig && !S.rig) {
    return S.rigged
      ? 'File đã rig sẵn — mục này cần rig tạo ở Bước 2 (file đã rig giữ xương gốc, không tạo lại được).'
      : 'Tạo rig ở Bước 2 trước.';
  }
  if (bound && !S.skinnedMeshes.length && !S.rigged) return 'Bind ở Bước 3 trước.';
  if (bound && !Object.keys(S.bones).length) return 'Chưa có xương để điều khiển — Bind ở Bước 3 trước.';
  return null;
}
function rigSpacePositions() { return S.sampledWorld.map(toRig); }
function rigSpaceBbox() {
  const w = S.bbox.max[0] - S.bbox.min[0], d = S.bbox.max[2] - S.bbox.min[2];
  return { min: [-w / 2, 0, -d / 2], max: [w / 2, S.height, d / 2] };
}
// Joint list for the pure functions: the generated rig, or the imported
// skeleton (positions from boneWorldPos, parents from the THREE tree).
function currentJoints() {
  if (S.rig) return S.rig.joints;
  if (S.rigged && S.boneOrder.length) {
    return S.boneOrder.map((name) => {
      const b = S.bones[name];
      const p = b?.parent?.isBone ? b.parent.name : null;
      const wp = boneWorldPos(name);
      return { name, parent: p, position: wp ? toRig(wp) : [0, 0, 0] };
    });
  }
  return null;
}
function setBoneEuler(name, deg) {
  const b = S.bones[name];
  if (!b) return false;
  b.quaternion.setFromEuler(new THREE.Euler(
    THREE.MathUtils.degToRad(deg[0]), THREE.MathUtils.degToRad(deg[1]), THREE.MathUtils.degToRad(deg[2])));
  return true;
}
function downloadFile(name, content, type) {
  const blob = content instanceof ArrayBuffer ? new Blob([content], { type }) : new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function writeWeightsBack(mesh, entry) {
  const { skinIndex, skinWeight } = weightsToAttributes(entry.weights, mesh.geometry.attributes.position.count);
  mesh.geometry.attributes.skinIndex.array.set(skinIndex);
  mesh.geometry.attributes.skinWeight.array.set(skinWeight);
  mesh.geometry.attributes.skinIndex.needsUpdate = true;
  mesh.geometry.attributes.skinWeight.needsUpdate = true;
  if (S.paintMode) setPaintColors(mesh);
}
// Breathing layer (mục 12): additive — applied AFTER poseTracks + clip in
// applyPoseAt, so it never overwrites the keyframes or the clip.
function applyBreathAt(t) {
  if (!S.breath) return;
  for (const tr of S.breath.tracks) {
    const roleId = CLIP_KEY_TO_ROLE[tr.bone];
    if (!roleId) continue;
    const joint = roleJoint(roleId);
    const b = joint && S.bones[joint];
    if (!b) continue;
    const v = sampleProcTrack(tr, t);
    if (tr.unit === 'm') {
      if (b.userData.rest) b.position.y = b.userData.rest.pos.y + v;
    } else {
      const e = new THREE.Euler().setFromQuaternion(b.quaternion);
      const deg = THREE.MathUtils.degToRad(v);
      if (tr.axis === 'x') e.x += deg; else if (tr.axis === 'y') e.y += deg; else e.z += deg;
      b.quaternion.setFromEuler(e);
    }
  }
}

// ---- 1. Body proportions ----
$('btn-br-human-measure').onclick = () => {
  const err = humanGuard();
  if (err) { setResult('br-human-preset-result', err); return; }
  const m = measureProportions(rigSpacePositions(), S.height, rigSpaceBbox());
  const sug = suggestPreset(m);
  S.human.proportions = m;
  S.human.suggestedPreset = sug?.preset.id || null;
  if (sug) $('br-human-preset').value = sug.preset.id;
  const fmt = (v, d = 2) => v == null ? 'không đo được' : v.toFixed(d);
  setResult('br-human-preset-result',
    `Đo được: đầu ${fmt(m.headUnits)} đơn vị đầu · sải tay ${fmt(m.armSpanRatio)}× chiều cao · vai/hông ${fmt(m.shoulderHip)} · chân ${fmt(m.legRatio)}× chiều cao.\n` +
    (sug
      ? `Gợi ý preset khớp nhất: <b>${sug.preset.label}</b> (khoảng cách ${sug.distance}; lệch từng chỉ số: ${Object.entries(sug.perMetric).map(([k, v]) => `${k} ${v > 0 ? '+' : ''}${v}`).join(', ')}).`
      : 'Không đủ số đo để gợi ý preset (cần ≥ 1 chỉ số đo được).') +
    '\nLưu ý: áo choàng rộng có thể làm sải tay đo ngắn lại — xem bảng so sánh ở mục 15.');
};
$('btn-br-human-apply-preset').onclick = () => {
  const err = humanGuard({ rig: true });
  if (err) { setResult('br-human-preset-result', err); return; }
  const preset = BODY_PRESETS[$('br-human-preset').value];
  const m = S.human.proportions || measureProportions(rigSpacePositions(), S.height, rigSpaceBbox());
  const res = applyPresetToRig(S.rig.joints, preset, S.height, m);
  S.rig.joints = res.joints;
  S.worldJoints = rigWorldPositions(S.rig, S.bbox);
  buildMarkers();
  fillBoneSelects();
  S.human.preset = res;
  setResult('br-human-preset-result',
    `Đã áp preset <b>${preset.label}</b>: scale vai ×${res.scaleFactors.shoulder != null ? res.scaleFactors.shoulder.toFixed(2) : '?'}${res.scaleFactors.shoulderSource ? ` (theo số đo ${res.scaleFactors.shoulderSource === 'mesh' ? 'mesh' : 'khớp rig'})` : ''} · scale đầu ×${res.scaleFactors.head != null ? res.scaleFactors.head.toFixed(2) : '?'}${res.scaleFactors.headCapped ? ' (đã giới hạn ở đỉnh đầu mesh)' : ''} · ${res.changes.length} khớp đã dời. Bind lại ở Bước 3 để da theo khớp mới.`);
};

// ---- 2. Full humanoid skeleton ----
$('btn-br-human-adv133').onclick = () => {
  const err = humanGuard();
  if (err) { setResult('br-human-skeleton-result', err); return; }
  const rig = onGenerateRig('advanced133');
  if (!rig) return;
  $('br-profile').value = 'advanced133';
  const cov = humanSkeletonCoverage(rig.joints, rigSpacePositions(), S.height);
  const counts = countSkeleton(rig.joints);
  S.human.coverage = cov;
  setResult('br-human-skeleton-result',
    `Advanced 133: <b>${counts.total} xương</b> (ngón tay ${counts.fingers}, ngón chân ${counts.toes}, twist ${counts.twists}, mặt ${counts.face}).\n` +
    `Phủ mesh: ${Math.round(cov.coverage * 100)}% đỉnh trong 5 cm · ${Math.round(cov.coverage10 * 100)}% trong 10 cm · ${Math.round(cov.coverage15 * 100)}% trong 15 cm · khoảng cách trung vị ${Math.round(cov.medianDist * 1000)} mm. Áo choàng rộng nên đỉnh xa xương là bình thường — Bind Bone Heat vẫn gắn được (sigma 0,08×chiều cao).`);
};
$('btn-br-human-fingers-apply').onclick = () => {
  const err = humanGuard({ rig: true });
  if (err) { setResult('br-human-skeleton-result', err); return; }
  const n = parseInt($('br-human-fingers').value, 10);
  const res = filterFingerCount(S.rig.joints, n);
  S.rig.joints = res.joints;
  S.worldJoints = rigWorldPositions(S.rig, S.bbox);
  buildMarkers();
  fillBoneSelects();
  setResult('br-human-skeleton-result',
    `Ngón tay = ${n}: còn <b>${res.counts.fingers} xương ngón</b> (đã bỏ ${res.removed.length}: ${res.removed.slice(0, 8).join(', ')}${res.removed.length > 8 ? '…' : ''}). Bind lại ở Bước 3.`);
};

// ---- 3. Estimated face rig + expressions ----
$('btn-br-human-face').onclick = () => {
  const err = humanGuard({ rig: true });
  if (err) { setResult('br-human-face-result', err); return; }
  const fb = faceBonesForRig(rigSpacePositions(), S.height, S.rig.joints);
  S.human.face = fb;
  if (fb.source === 'rig') {
    setResult('br-human-face-result', `Rig đã có <b>${fb.bones.length} xương mặt</b> (Advanced 133: hàm, mắt, lông mày, má, môi…). Bấm biểu cảm bên phải để xem — vẫn là xương ước lượng, không phải blendshape thật.`);
    return;
  }
  if (!fb.bones.length) { setResult('br-human-face-result', 'Không đo được đầu — kiểm tra lại mesh (cần đỉnh trên 0,84×chiều cao).'); return; }
  let added = 0;
  for (const b of fb.bones) {
    if (S.rig.joints.some((j) => j.name === b.name)) continue;
    S.rig.joints.push({ name: b.name, parent: 'Head', position: [...b.position] });
    added++;
  }
  S.worldJoints = rigWorldPositions(S.rig, S.bbox);
  buildMarkers();
  fillBoneSelects();
  setResult('br-human-face-result',
    `Đã thêm <b>${added} xương mặt ước lượng</b> (${fb.bones.map((b) => b.name).join(', ')}) — độ tin cậy: ${fb.confidence}. Đây là xương ƯỚC LƯỢNG từ hình học, không phải blendshape thật; biểu cảm production vẫn phải làm trong DCC. Bind lại ở Bước 3 để xương mặt gắn da, rồi bấm biểu cảm.`);
};
document.querySelectorAll('.br-human-expr').forEach((btn) => {
  btn.onclick = () => {
    const err = humanGuard({ bound: true });
    if (err) { setResult('br-human-face-result', err); return; }
    const pose = expressionPose(btn.dataset.expr);
    if (!pose) return;
    const missing = [];
    let applied = 0;
    for (const [bone, deg] of Object.entries(pose.offsets)) {
      if (setBoneEuler(bone, deg)) applied++;
      else missing.push(bone);
    }
    charGroup.updateMatrixWorld(true);
    S.human.expression = pose.id;
    setResult('br-human-face-result', applied
      ? `Biểu cảm <b>${pose.label}</b>: đã xoay ${applied} xương mặt (hàm mở ${pose.offsets.Jaw?.[0] ?? 0}°).${missing.length ? ` Thiếu trong rig đã Bind: ${missing.join(', ')} (Advanced 133 mới có MouthCorner).` : ''} Muốn giữ biểu cảm: bật Pose Mode (Bước 5) rồi chèn keyframe.`
      : 'Chưa áp được biểu cảm — rig đã Bind không có xương mặt. Bấm “Đo + thêm xương mặt” rồi Bind lại ở Bước 3.');
  };
});

// ---- 4. Muscle bulge ----
$('btn-br-human-bulge').onclick = () => {
  const deg = parseFloat($('br-human-bend').value);
  const rows = ['elbow', 'knee', 'shoulder', 'hip'].map((j) => correctiveShapeKey(j, deg, S.height));
  S.human.bulge = rows;
  setResult('br-human-bulge-result',
    `Gập ${deg}° (mô hình trụ gập — mặt cắt tại khớp xẹp theo cos(θ/2)):\n` +
    rows.map((r) => `· ${r.joint}: xẹp ${r.collapseBeforePct}% trước → bulge ${r.bulgeMm} mm → còn ${r.collapseAfterPct}% sau.`).join('\n') +
    '\nĐây là mô hình đo, không phải mô phỏng cơ Blender — bulge thật cần corrective shape key trong DCC.');
};
$('btn-br-human-bend-show').onclick = () => {
  const err = humanGuard({ bound: true });
  if (err) { setResult('br-human-bulge-result', err); return; }
  setBoneEuler('ForeArm_L', [-90, 0, 0]);
  setBoneEuler('ForeArm_R', [-90, 0, 0]);
  charGroup.updateMatrixWorld(true);
  setResult('br-human-bulge-result', 'Đã gập 2 khuỷu tay 90° (xem trong viewport). Bấm “Trả về tư thế gốc” để về bind pose.');
};
$('btn-br-human-bend-reset').onclick = () => {
  resetPose();
  setResult('br-human-bulge-result', 'Đã trả về tư thế gốc.');
};

// ---- 5. Accessory bones (hair / skirt / cape) ----
$('btn-br-human-acc-add').onclick = () => {
  const err = humanGuard({ rig: true });
  if (err) { setResult('br-human-acc-result', err); return; }
  const kind = $('br-human-acc').value;
  const regions = detectAccessoryRegions(rigSpacePositions(), S.height, rigSpaceBbox());
  const reg = regions[kind];
  const res = addAccessoryChain(S.rig.joints, kind, S.height);
  if (!res) { setResult('br-human-acc-result', 'Không thêm được — rig thiếu khớp neo (Head/Pelvis/UpperChest).'); return; }
  S.rig.joints = res.joints;
  S.worldJoints = rigWorldPositions(S.rig, S.bbox);
  S.human.accessory = { kind, spring: res.spring };
  buildMarkers();
  fillBoneSelects();
  setResult('br-human-acc-result',
    `Đã thêm chain <b>${kind}</b>: ${res.spring.joints.length} khớp spring (${res.spring.joints.join(', ')}), neo <b>${res.anchor}</b>, link ${(res.spring.linkLength * 1000).toFixed(0)} mm. Vùng mesh phát hiện: ${reg.vertCount.toLocaleString()} đỉnh${reg.found ? '' : ' (< 20 — có thể model không có vùng này, chain vẫn tạo từ khớp neo)'}.\nBind lại ở Bước 3 để chain gắn da.`);
};
$('btn-br-human-acc-swing').onclick = () => {
  const acc = S.human.accessory;
  if (!acc) { setResult('br-human-acc-result', 'Thêm chain trước (nút bên trái).'); return; }
  const swing = previewAccessorySwing(acc.spring, 0.1, 2, 2);
  S.human.swing = swing;
  setResult('br-human-acc-result',
    `Chain <b>${acc.kind}</b> — đung đưa tối đa khi neo dao động ±0,1 m, 2 Hz, 2 s: <b>${(swing.maxSwing * 1000).toFixed(0)} mm / ${swing.maxSwingDeg.toFixed(1)}°</b> (đầu chain).`);
};

// ---- 6. Full-body IK ----
function applySpineFabrik(offset) {
  const joints = currentJoints();
  if (!joints) return null;
  const neckPos = boneWorldPos('Neck01');
  if (!neckPos) { setResult('br-human-ik-result', 'Rig hiện tại không có Neck01 (cần Standard 64 / Advanced 133).'); return null; }
  const targetRig = toRig([neckPos[0] + offset[0], neckPos[1] + offset[1], neckPos[2] + offset[2]]);
  const fab = solveSpineFabrik(joints, targetRig);
  if (!fab) { setResult('br-human-ik-result', 'Rig hiện tại không có chuỗi cột sống 5 đốt (cần Standard 64 / Advanced 133).'); return null; }
  const rotChain = ['Spine01', 'Spine02', 'Chest', 'UpperChest'];
  for (let i = 0; i < rotChain.length; i++) {
    const bone = S.bones[rotChain[i]];
    const child = rotChain[i + 1] || 'Neck01';
    if (!bone) continue;
    const fromW = boneWorldPos(child);
    const toW = toWorld(fab.positions[child]);
    if (fromW && toW) rotateBoneTo(bone, fromW, toW);
    charGroup.updateMatrixWorld(true);
  }
  S.human.spineFabrik = fab;
  return fab;
}
document.querySelectorAll('.br-human-spine').forEach((btn) => {
  btn.onclick = () => {
    const err = humanGuard({ bound: true });
    if (err) { setResult('br-human-ik-result', err); return; }
    // Lean target: forward/side + slightly DOWN. The spine chain hangs
    // nearly straight down from the pelvis, so a purely horizontal offset
    // is geometrically out of reach (the old +0.05 m target ended 6.92 mm
    // short after 12 iterations); a real lean moves the head forward AND
    // down, which the chain can reach.
    const dir = { fwd: [0, -0.03, 0.04], back: [0, -0.03, -0.04], left: [0.04, -0.03, 0], right: [-0.04, -0.03, 0] }[btn.dataset.spine];
    const fab = applySpineFabrik(dir);
    if (fab) {
      setResult('br-human-ik-result',
        `IK cột sống (FABRIK) — mục tiêu lệch [${dir.map((v) => v.toFixed(2)).join(', ')}] m · sai số cuối <b>${fab.endErrorMm} mm</b> · ${fab.iterations} vòng · ${fab.converged ? 'đã tới' : 'chưa tới (ngoài tầm)'}.`);
    }
  };
});
$('btn-br-human-spine-reset').onclick = () => {
  resetPose();
  setResult('br-human-ik-result', 'Đã trả cột sống về thẳng.');
};
$('btn-br-human-footroll').onclick = () => {
  const err = humanGuard({ bound: true });
  if (err) { setResult('br-human-ik-result', err); return; }
  const roll = footRollAngles(+$('br-human-heel').value, +$('br-human-ball').value, +$('br-human-toe').value);
  const applied = [], missing = [];
  for (const [bone, deg] of Object.entries(roll)) {
    if (bone === 'total') continue;
    for (const side of ['_L', '_R']) {
      const name = bone + side;
      if (setBoneEuler(name, deg)) applied.push(name);
      else missing.push(name);
    }
  }
  charGroup.updateMatrixWorld(true);
  setResult('br-human-ik-result',
    `Foot-roll: gót ${roll.Heel[0]}° · bàn ${roll.Ball[0]}° · ngón ${roll.Toe[0]}° (tổng ${roll.total}°). Đã xoay ${applied.length} xương${missing.length ? ` · thiếu: ${[...new Set(missing)].join(', ')} (rig này không có Heel — Advanced 133 mới có)` : ''}.`);
};
document.querySelectorAll('.br-human-look').forEach((btn) => {
  btn.onclick = () => {
    const err = humanGuard({ bound: true });
    if (err) { setResult('br-human-ik-result', err); return; }
    const headPos = boneWorldPos('Head');
    if (!headPos) { setResult('br-human-ik-result', 'Rig hiện tại không có Head.'); return; }
    const dir = { left: [0.5, 0, 0], right: [-0.5, 0, 0], up: [0, 0.3, 0.5], down: [0, -0.3, 0.5] }[btn.dataset.look];
    const target = [headPos[0] + dir[0], headPos[1] + dir[1], headPos[2] + dir[2]];
    const la = headLookAt(headPos, target);
    if (!setBoneEuler('Neck02', [la.pitchDeg, la.yawDeg, 0])) setBoneEuler('Neck01', [la.pitchDeg, la.yawDeg, 0]);
    setBoneEuler('Head', [la.pitchDeg / 2, la.yawDeg / 2, 0]);
    charGroup.updateMatrixWorld(true);
    setResult('br-human-ik-result', `Đầu nhìn ${btn.textContent.toLowerCase()}: yaw ${la.yawDeg}° · pitch ${la.pitchDeg}° · khoảng cách mục tiêu ${la.distance} m.`);
  };
});
$('btn-br-human-look-reset').onclick = () => {
  resetPose();
  setResult('br-human-ik-result', 'Đã trả đầu về nhìn thẳng.');
};
$('btn-br-human-ik-report').onclick = () => {
  const joints = currentJoints();
  if (!joints) { setResult('br-human-ik-result', 'Chưa có rig — tạo rig ở Bước 2 trước.'); return; }
  const endFor = { armL: 'Hand_L', armR: 'Hand_R', legL: 'Foot_L', legR: 'Foot_R' };
  const altEnd = { armL: 'LeftHand', armR: 'RightHand', legL: 'LeftFoot', legR: 'RightFoot' };
  const near = {}, far = {};
  for (const key of Object.keys(endFor)) {
    const chain = resolveChain(key);
    if (!chain) continue;
    const endName = chain[chain.length - 1];
    const endPos = S.worldJoints[endName] || boneWorldPos(endName);
    if (!endPos) continue;
    // Near target: up 4 cm + forward 6 cm from the end — reachable (the
    // end is already at full chain length, so a straight +15 cm forward
    // move is out of reach and the report would read NGOÀI TẦM for a
    // target the solver should reach). Far target stays out of reach.
    near[key] = [endPos[0], endPos[1] + 0.04, endPos[2] + 0.06];
    far[key] = [endPos[0] + 0.9, endPos[1], endPos[2]];
  }
  const repNear = ikChainReport(joints, near);
  const repFar = ikChainReport(joints, far);
  S.human.ikReport = { near: repNear, far: repFar };
  const row = (rep, label) => rep.chains.map((c) => {
    const f = repFar.chains.find((x) => x.chain === c.chain);
    return `· ${c.chain}: tới mục tiêu gần ${c.endErrorMm} mm (${c.reachable ? 'trong tầm' : 'NGOÀI TẦM'}) · tới mục tiêu xa 0,9 m: ${f ? `${f.endErrorMm} mm (${f.reachable ? 'trong tầm' : 'NGOÀI TẦM'})` : '—'}`;
  }).join('\n');
  setResult('br-human-ik-result',
    `IK 4 chi (${repNear.style || 'không nhận dạng được kiểu rig'} — two-bone, đo từ vị trí khớp hiện tại):\n${row(repNear)}\nSai số chạm mục tiêu < 2 mm mới đạt (mục tiêu gần).`);
};

// ---- 7. Pose library ----
function populateHumanPoses() {
  $('br-human-pose').innerHTML = HUMAN_POSES.map((p) => `<option value="${p.id}">${p.name}</option>`).join('');
}
$('btn-br-human-pose-apply').onclick = () => {
  const err = humanGuard({ bound: true });
  if (err) { setResult('br-human-pose-result', err); return; }
  const pose = getPose($('br-human-pose').value);
  if (!pose) return;
  const names = currentJoints().map((j) => j.name);
  const v = validatePose(pose, names);
  if (!v.ok) { setResult('br-human-pose-result', `Tư thế ${pose.name} thiếu khớp: ${v.missing.join(', ')} — rig hiện tại không có.`); return; }
  S.poseTracks = poseToTracks(pose, 0);
  S.playTime = 0;
  applyPoseAt(0);
  renderKeyLists();
  S.human.pose = pose.id;
  setResult('br-human-pose-result',
    `Đã áp tư thế <b>${pose.name}</b> (${Object.keys(pose.joints).length} khớp${pose.rootY ? `, hạ hông ${pose.rootY} m` : ''}). Đã ghi vào keyframe (Bước 5) — bấm “Xuất GLB” để xuất cùng pose.`);
};
$('btn-br-human-pose-save').onclick = () => {
  if (!Object.keys(S.poseTracks).length) { setResult('br-human-pose-result', 'Chưa có keyframe nào để lưu — áp một tư thế hoặc chèn keyframe ở Bước 5 trước.'); return; }
  downloadFile('basicrig-pose.json', serializePose('basicrig-pose', S.poseTracks), 'application/json');
  setResult('br-human-pose-result', 'Đã tải pose hiện tại (.json).');
};
$('btn-br-human-pose-load').onclick = () => $('br-human-pose-file').click();
$('br-human-pose-file').onchange = async (ev) => {
  const f = ev.target.files[0];
  if (!f) return;
  const parsed = parsePoseJson(await f.text());
  ev.target.value = '';
  if (!parsed.ok) { setResult('br-human-pose-result', 'Tải pose lỗi: ' + parsed.error); return; }
  S.poseTracks = parsed.tracks;
  S.playTime = 0;
  applyPoseAt(0);
  renderKeyLists();
  setResult('br-human-pose-result', `Đã tải pose <b>${parsed.name}</b> (${Object.keys(parsed.tracks).length} khớp).`);
};

// ---- 8. Human locomotion ----
$('btn-br-human-loco').onclick = () => {
  const err = humanGuard({ bound: true });
  if (err) { setResult('br-human-loco-result', err); return; }
  const kind = $('br-human-loco-kind').value;
  const speed = parseFloat($('br-human-loco-speed').value);
  const res = humanLocomotion(kind, speed, S.height);
  S.clip = { kind: 'procedural', proc: res.clip, duration: res.clip.duration, name: res.clip.name };
  S.playTime = 0;
  S.playing = true;
  $('btn-br-play').textContent = '⏸ Tạm dừng';
  S.human.loco = res.measure;
  const m = res.measure;
  setResult('br-human-loco-result', kind === 'jump'
    ? `Clip <b>Nhảy</b> (procedural, 1,0 s): hông nâng tối đa ${m.hipsAmpM.toFixed(2)} m. Đang phát.`
    : `Clip <b>${kind === 'walk' ? 'Đi' : 'Chạy'} ${speed} m/s</b> (procedural, ${res.clip.duration.toFixed(2)} s): trượt chân tối đa <b>${(m.slideMax * 1000).toFixed(1)} mm</b> (giới hạn 20 mm) — ${m.passed ? 'ĐẠT' : 'CHƯA ĐẠT'} · stance ${m.stanceFrames} frame · hở chân tối thiểu ${(m.clearanceMin * 1000).toFixed(0)} mm. Đang phát.`);
};

// ---- 9. Mixamo retarget ----
$('btn-br-human-retarget').onclick = () => {
  const joints = currentJoints();
  if (!joints) { setResult('br-human-retarget-result', 'Chưa có rig — tạo rig ở Bước 2 trước.'); return; }
  const mixamo = generateRig('basic35', S.height); // Mixamo-style 35-bone source
  const rep = retargetReport(mixamo.joints.map((j) => j.name), joints.map((j) => j.name));
  const dev = retargetDeviation(mixamo.joints, joints, RETARGET_SAMPLE_POSES);
  S.human.retarget = { rep, dev };
  const missing = rep.roles.filter((r) => r.status !== 'ok').map((r) => `${r.role} (${r.status})`);
  const clip = getClip('motifect-daily', 'wave_hello');
  if (clip) {
    S.clip = { kind: 'procedural', proc: generateProceduralClip(clip), duration: clip.duration, name: clip.name };
    $('br-clip').value = 'motifect-daily:wave_hello';
    S.playTime = 0;
    S.playing = true;
    $('btn-br-play').textContent = '⏸ Tạm dừng';
  }
  setResult('br-human-retarget-result',
    `Retarget Mixamo (Basic 35) → rig hiện tại (${S.rig?.label || 'rig đã nhập'}): <b>${rep.mapped}/${rep.total} vai trò</b> khớp.\n` +
    (missing.length ? `Chưa map: ${missing.join(', ')}.\n` : '') +
    (rep.twistLoss.length ? `Mất xương twist ở: ${rep.twistLoss.join(', ')} (rig đích không có twist — xoay cẳng tay sẽ cứng hơn).\n` : '') +
    `Lệch góc khớp sau retarget (FK, 3 tư thế mẫu): tối đa <b>${dev.maxDeviationDeg}°</b>.\n` +
    (clip ? 'Đang phát clip <b>wave_hello</b> (procedural, 5,97 s).' : 'Không tìm thấy clip wave_hello trong thư viện.'));
};

// ---- 10. Advanced weight paint ----
$('btn-br-human-blur').onclick = () => {
  const err = humanGuard({ bound: true });
  if (err) { setResult('br-human-paint-result', err); return; }
  if (S.rig && S.boneOrder.length !== S.rig.joints.length) {
    setResult('br-human-paint-result', 'Rig đã đổi sau khi Bind (thêm/bớt xương) — Bind lại ở Bước 3 trước khi Blur, để chỉ số xương khớp với trọng số.');
    return;
  }
  const targets = paintTargets();
  let total = 0, before = 0, after = 0;
  for (const mesh of targets) {
    const entry = weightsForMesh(mesh);
    if (!entry || !entry.adjacency) continue;
    const idx = mesh.geometry.index ? Array.from(mesh.geometry.index.array) : null;
    if (!idx) continue;
    const blurred = blurWeights(entry.weights, entry.adjacency, 3);
    const v = neighbourVarianceBeforeAfter(entry.weights, blurred, idx);
    before += v.before; after += v.after;
    entry.weights = blurred;
    writeWeightsBack(mesh, entry);
    total++;
  }
  setResult('br-human-paint-result', total
    ? `Blur 3 lượt trên ${total} mesh: độ lệch trọng số kề ${before.toFixed(4)} → ${after.toFixed(4)} (giảm ${before > 0 ? ((1 - after / before) * 100).toFixed(0) : '0'}%).`
    : 'Không blur được — mesh thiếu chỉ số tam giác (adjacency).');
};
$('btn-br-human-mirror').onclick = () => {
  const err = humanGuard({ bound: true });
  if (err) { setResult('br-human-paint-result', err); return; }
  if (S.rig && S.boneOrder.length !== S.rig.joints.length) {
    setResult('br-human-paint-result', 'Rig đã đổi sau khi Bind (thêm/bớt xương) — Bind lại ở Bước 3 trước khi Mirror, để chỉ số xương khớp với trọng số.');
    return;
  }
  const targets = paintTargets();
  let total = 0, mirrored = 0, unmatched = 0;
  charGroup.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  for (const mesh of targets) {
    const entry = weightsForMesh(mesh);
    if (!entry) continue;
    const pos = mesh.geometry.attributes.position;
    const positions = [];
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      mesh.localToWorld(v);
      positions.push([v.x, v.y, v.z]);
    }
    const res = mirrorWeights(entry.weights, positions, S.boneOrder, S.cx);
    entry.weights = res.weights;
    writeWeightsBack(mesh, entry);
    total++;
    mirrored += res.mirroredCount;
    unmatched += res.unmatchedCount;
  }
  setResult('br-human-paint-result', total
    ? `Mirror trái ↔ phải trên ${total} mesh: ${mirrored.toLocaleString()} đỉnh đã mirror, ${unmatched.toLocaleString()} đỉnh không có đối xứng (giữ nguyên — áo choàng / phụ kiện lệch tâm là bình thường).`
    : 'Không mirror được — chưa có mesh đã Bind.');
};

// ---- 11. Corrective shape keys ----
$('btn-br-human-corrective').onclick = () => {
  const rows = ['elbow', 'knee', 'shoulder', 'hip'].map((j) => correctiveShapeKey(j, 90, S.height));
  S.human.corrective = rows;
  setResult('br-human-corrective-result',
    `Corrective ở 90° (mô hình trụ gập — xem mục 4):\n` +
    rows.map((r) => `· ${r.joint}: xẹp ${r.collapseBeforePct}% → bulge ${r.bulgeMm} mm → còn ${r.collapseAfterPct}%.`).join('\n') +
    '\nShape key thật phải tạo trong Blender (bản này chỉ đo).');
};

// ---- 12. Breathing / idle layer ----
function applyBreathSettings() {
  const rate = parseFloat($('br-human-breath-rate').value);
  S.breath = breathingLayer({ ratePerMin: rate, duration: 4 });
  S.breathOn = $('br-human-breath-on').checked;
  let extra = '';
  if (S.breathOn && S.clip?.kind === 'procedural') {
    const blended = additiveBlend(S.clip.proc, S.breath, 1);
    const seam = Math.max(...blended.tracks.map((t) => Math.abs(t.values[t.values.length - 1] - t.values[0])));
    extra = ` Clip gộp (kiểm tra): ${blended.tracks.length} track, seam ${seam.toFixed(2)}.`;
  }
  setResult('br-human-breath-result', S.breathOn
    ? `Lớp thở BẬT: ${rate} nhịp/phút · ngực ±2° · hông ±4 mm · tay ±1°. Cộng vào clip đang phát (additive) — keyframe gốc không đổi. Tắt checkbox để dừng.${extra}`
    : 'Lớp thở đã tạo nhưng checkbox chưa bật — bật “Bật lớp thở” rồi bấm lại.');
  applyPoseAt(S.playTime);
}
$('btn-br-human-breath-apply').onclick = () => applyBreathSettings();
$('br-human-breath-on').onchange = () => {
  S.breathOn = $('br-human-breath-on').checked;
  if (S.breathOn && !S.breath) S.breath = breathingLayer({ ratePerMin: parseFloat($('br-human-breath-rate').value), duration: 4 });
  applyPoseAt(S.playTime);
  setResult('br-human-breath-result', S.breathOn ? 'Lớp thở BẬT — đang cộng vào clip đang phát.' : 'Lớp thở TẮT.');
};

// ---- 13. Detailed hands ----
document.querySelectorAll('.br-human-hand').forEach((btn) => {
  btn.onclick = () => {
    const err = humanGuard({ bound: true });
    if (err) { setResult('br-human-hand-result', err); return; }
    const naming = S.rig?.profile === 'basic35' ? 'basic35' : 'standard64';
    const angles = { ...handPoseAngles(btn.dataset.hand, 'L', naming), ...handPoseAngles(btn.dataset.hand, 'R', naming) };
    let applied = 0;
    const missing = [];
    for (const [bone, deg] of Object.entries(angles)) {
      if (setBoneEuler(bone, deg)) applied++;
      else missing.push(bone);
    }
    charGroup.updateMatrixWorld(true);
    setResult('br-human-hand-result', applied
      ? `Tay: <b>${btn.textContent}</b> — đã xoay ${applied} xương ngón 2 tay.${missing.length ? ` Thiếu: ${[...new Set(missing)].slice(0, 6).join(', ')}… (rig này không có đủ xương ngón — Standard 64 / Advanced 133 mới đủ)` : ''}`
      : 'Rig đã Bind không có xương ngón tay — dùng Standard 64 / Advanced 133 rồi Bind lại.');
  };
});
$('btn-br-human-hand-reset').onclick = () => {
  resetPose();
  setResult('br-human-hand-result', 'Đã mở tay về tư thế gốc.');
};
$('btn-br-human-finger-ik').onclick = () => {
  const err = humanGuard({ bound: true });
  if (err) { setResult('br-human-hand-result', err); return; }
  const chain = ['Index01_R', 'Index02_R', 'Index03_R'].filter((n) => S.bones[n]);
  if (chain.length < 2) {
    setResult('br-human-hand-result', 'Không có chuỗi ngón trỏ phải trong rig đã Bind (cần Standard 64 / Advanced 133).');
    return;
  }
  const tipName = chain[chain.length - 1];
  const tipPos = boneWorldPos(tipName);
  if (!tipPos) return;
  const dx = parseFloat($('br-human-finger-x').value);
  const dy = parseFloat($('br-human-finger-y').value);
  const target = [tipPos[0] + dx, tipPos[1] + dy, tipPos[2]];
  const res = fingerIK(
    { base: boneWorldPos(chain[0]), mid: boneWorldPos(chain[1]), tip: tipPos }, target);
  const base = S.bones[chain[0]], mid = S.bones[chain[1]];
  if (base && mid) {
    rotateBoneTo(base, boneWorldPos(chain[1]), res.positions.mid);
    charGroup.updateMatrixWorld(true);
    rotateBoneTo(mid, boneWorldPos(tipName), res.positions.tip);
    charGroup.updateMatrixWorld(true);
  }
  S.human.fingerIK = res;
  setResult('br-human-hand-result',
    `Finger IK ngón trỏ phải: mục tiêu lệch (${dx.toFixed(2)}, ${dy.toFixed(2)}) m · sai số chạm <b>${res.endErrorMm} mm</b> · ${res.reachable ? 'trong tầm' : 'NGOÀI TẦM'} · gập ${res.bendDeg}°.`);
};

// ---- 14. Multi-segment spine ----
$('btn-br-human-spine-apply').onclick = () => {
  const err = humanGuard({ bound: true });
  if (err) { setResult('br-human-spine-result', err); return; }
  const bend = parseFloat($('br-human-spine-bend').value);
  const twist = parseFloat($('br-human-spine-twist').value);
  const angles = spineBendAngles(bend, twist);
  let applied = 0;
  for (const [bone, deg] of Object.entries(angles)) {
    if (setBoneEuler(bone, deg)) applied++;
  }
  charGroup.updateMatrixWorld(true);
  setResult('br-human-spine-result', applied
    ? `Cột sống: gập ${bend}° + xoắn ${twist}° — chia đều ${applied} đốt (${(bend / applied).toFixed(1)}° gập + ${(twist / applied).toFixed(1)}° xoắn mỗi đốt).`
    : 'Rig đã Bind không có xương cột sống — tạo rig ở Bước 2 rồi Bind lại.');
};
$('btn-br-human-spine-reset2').onclick = () => {
  resetPose();
  setResult('br-human-spine-result', 'Đã trả cột sống về thẳng.');
};

// ---- 15. Human proportion report ----
$('btn-br-human-report').onclick = () => {
  const err = humanGuard();
  if (err) { setResult('br-human-report-result', err); return; }
  const m = measureProportions(rigSpacePositions(), S.height, rigSpaceBbox());
  const rows = proportionReport(m);
  const sug = suggestPreset(m);
  S.human.report = { m, rows, suggested: sug?.preset.id || null };
  const fmt = (v) => v == null ? '—' : v.toFixed(2);
  setResult('br-human-report-result',
    `<table><tr><th>Chỉ số</th><th>Đo được</th><th>Người TB</th><th>Kết luận</th></tr>` +
    rows.map((r) => `<tr><td>${r.metric}</td><td>${fmt(r.measured)} ${r.unit}</td><td>${r.average} ${r.unit}</td><td>${r.verdict}</td></tr>`).join('') +
    `</table>` +
    (sug ? `Preset khớp nhất: <b>${sug.preset.label}</b> (khoảng cách ${sug.distance}).` : ''));
};

// ---- 16. Export (bone names per preset) ----
async function humanExportGLB(preset) {
  const err = humanGuard({ bound: true });
  if (err) { setResult('br-human-export-result', err); return; }
  const joints = currentJoints();
  if (!joints) { setResult('br-human-export-result', 'Chưa có rig để xuất.'); return; }
  const renamed = renameJoints(joints, preset);
  if (!renamed) { setResult('br-human-export-result', 'Preset không hợp lệ.'); return; }
  const nameMap = new Map(renamed.mapping.map((mm) => [mm.from, mm.to]));
  const saved = [];
  for (const b of Object.values(S.bones)) {
    saved.push([b, b.name]);
    if (nameMap.has(b.name)) b.name = nameMap.get(b.name);
  }
  try {
    Prog.start(`Xuất GLB (${preset})`, 1, { cancellable: false });
    Prog.setStep(0, 1, 'Xuất GLB — tạo file (không kèm animation)', 0);
    const { buffer } = await exportGLBBytes({
      noClip: true,
      onProgress: (f, d) => Prog.setStep(0, 1, d, f),
    });
    const name = `basicrig-export-${preset}.glb`;
    downloadFile(name, buffer, 'model/gltf-binary');
    setResult('br-human-export-result',
      `Đã xuất <b>${name}</b> (${(buffer.byteLength / 1024).toFixed(0)} KB) — ${renamed.mapping.length} xương đổi tên theo ${preset}, ${renamed.unmapped.length} xương giữ tên gốc (${renamed.unmapped.slice(0, 8).join(', ')}${renamed.unmapped.length > 8 ? '…' : ''}). Không kèm animation (tên track không khớp sau khi đổi tên xương) — BVH bên dưới kèm clip.`);
    Prog.finish(`Đã xuất ${name}.`, 100);
  } catch (e) {
    setResult('br-human-export-result', 'Xuất GLB lỗi: ' + e.message);
    Prog.finish('Xuất GLB lỗi.', null);
  } finally {
    for (const [b, n] of saved) b.name = n;
  }
}
$('btn-br-human-export-mixamo').onclick = () => humanExportGLB('mixamo');
$('btn-br-human-export-unity').onclick = () => humanExportGLB('unity');
$('btn-br-human-export-bvh').onclick = () => {
  const joints = currentJoints();
  if (!joints) { setResult('br-human-export-result', 'Chưa có rig — tạo rig ở Bước 2 trước.'); return; }
  const renamed = renameJoints(joints, 'mixamo');
  const proc = S.clip?.kind === 'procedural' ? S.clip.proc
    : generateProceduralClip({ id: 'idle', name: 'Idle', kind: 'idle', duration: 2 });
  const map = autoMap(joints.map((j) => j.name)).map;
  const nameMap = new Map(renamed.mapping.map((mm) => [mm.from, mm.to]));
  const roleBoneMap = {};
  for (const [role, bone] of Object.entries(map)) {
    if (bone) roleBoneMap[role] = nameMap.get(bone) || bone;
  }
  const { frames, dt } = procClipToBVHFrames(proc, roleBoneMap, renamed.joints);
  const bvh = buildBVH(renamed.joints, frames, { dt });
  downloadFile(`basicrig-mixamo-${proc.id || 'clip'}.bvh`, bvh.text, 'text/plain');
  setResult('br-human-export-result',
    `Đã xuất BVH <b>basicrig-mixamo-${proc.id || 'clip'}.bvh</b> (${bvh.frames} frame, ${(bvh.text.length / 1024).toFixed(1)} KB) — clip “${proc.name}” (${proc.duration} s), tên xương Mixamo, ${renamed.mapping.length} khớp đổi tên.`);
};
$('btn-br-human-export-blender').onclick = () => {
  const joints = currentJoints();
  if (!joints) { setResult('br-human-export-result', 'Chưa có rig — tạo rig ở Bước 2 trước.'); return; }
  const renamed = renameJoints(joints, 'mixamo');
  const script = buildBlenderScript(renamed.joints, {
    armatureName: 'Rig',
    meshObjectName: (S.file?.name || '').replace(/\.(glb|fbx)$/i, ''),
    weightsFile: 'rig_weights.json',
  });
  downloadFile('basicrig-rig.py', script, 'text/plain');
  let extra = '';
  if (S.skinMeshes?.[0]) {
    downloadFile('rig_weights.json', buildWeightsJson(S.skinMeshes[0].weights, S.boneOrder), 'application/json');
    extra = ' + rig_weights.json (trọng số mesh lớn nhất)';
  }
  setResult('br-human-export-result',
    `Đã xuất script Blender <b>basicrig-rig.py</b>${extra} — tên xương Mixamo, ${renamed.mapping.length} khớp.\n${blenderUsageSteps().join(' ')}`);
};

// Human button enable/disable (mirrors updateButtons' conditions).
function updateHumanButtons() {
  const hasFile = !!S.object;
  const hasRig = !!S.rig || S.rigged;
  const bound = S.skinnedMeshes.length > 0 || S.rigged;
  const running = S.autogenRunning || S.bindRunning || S.exportRunning;
  const set = (id, dis) => { const el = $(id); if (el) el.disabled = dis; };
  for (const id of ['btn-br-human-measure', 'btn-br-human-adv133', 'btn-br-human-report']) set(id, !hasFile || running);
  for (const id of ['btn-br-human-apply-preset', 'btn-br-human-fingers-apply', 'btn-br-human-face', 'btn-br-human-acc-add', 'btn-br-human-ik-report', 'btn-br-human-retarget', 'btn-br-human-corrective', 'btn-br-human-export-bvh', 'btn-br-human-export-blender']) set(id, !hasFile || !hasRig || running);
  for (const id of ['btn-br-human-bulge', 'btn-br-human-bend-show', 'btn-br-human-bend-reset', 'btn-br-human-acc-swing', 'btn-br-human-spine-reset', 'btn-br-human-footroll', 'btn-br-human-look-reset', 'btn-br-human-pose-apply', 'btn-br-human-pose-save', 'btn-br-human-pose-load', 'btn-br-human-loco', 'btn-br-human-blur', 'btn-br-human-mirror', 'btn-br-human-breath-apply', 'btn-br-human-hand-reset', 'btn-br-human-finger-ik', 'btn-br-human-export-mixamo', 'btn-br-human-export-unity', 'btn-br-human-spine-apply', 'btn-br-human-spine-reset2']) set(id, !bound || running);
  for (const b of document.querySelectorAll('.br-human-expr, .br-human-spine, .br-human-look, .br-human-hand')) b.disabled = !bound || running;
}

// ---------------- UI wiring ----------------
function updateButtons() {
  const hasFile = !!S.object;
  const hasRig = !!S.rig || S.rigged;
  const bound = S.skinnedMeshes.length > 0 || S.rigged;
  const running = S.autogenRunning || S.bindRunning || S.exportRunning;
  $('btn-br-autogen').disabled = !hasFile || running;
  $('btn-br-prepare').disabled = !hasFile || running;
  $('btn-br-genrig').disabled = !hasFile || running;
  $('btn-br-controlrig').disabled = !hasFile || !hasRig || running;
  $('btn-br-addbone').disabled = !hasFile || running;
  $('btn-br-extrude').disabled = !hasFile || running;
  $('btn-br-use-manual').disabled = !hasFile || !S.manualBones.length || running;
  $('btn-br-addik').disabled = !hasFile || !hasRig || running;
  $('btn-br-bind').disabled = !hasFile || running;
  $('btn-br-paint-on').disabled = !bound || running;
  $('btn-br-paint-off').disabled = !S.paintMode;
  $('btn-br-paint-reset').disabled = !bound || running;
  $('btn-br-pose-mode').disabled = !bound || running;
  $('btn-br-keyframe').disabled = !bound || !S.poseMode || running;
  $('btn-br-smooth-all').disabled = !poseKeyframeCount(S.poseTracks);
  $('btn-br-preview').disabled = !bound || running;
  $('btn-br-export').disabled = !bound || running;
  updateHumanButtons();
}
function populateClipSelect() {
  const sel = $('br-clip');
  sel.innerHTML = PACKS.map((p) =>
    `<optgroup label="${p.name}">${p.clips.map((c) => `<option value="${p.id}:${c.id}">${c.name} (${c.duration}s)</option>`).join('')}</optgroup>`).join('');
}

$('btn-br-import').onclick = () => $('br-file').click();
$('br-file').onchange = (ev) => { const f = ev.target.files[0]; if (f) onImportFile(f); ev.target.value = ''; };
$('btn-br-autogen').onclick = () => runAutoGen();
$('btn-br-cancel').onclick = () => Prog.requestCancel();
$('btn-br-prepare').onclick = async () => { await runPrepare(); };
$('btn-br-genrig').onclick = () => onGenerateRig();
$('btn-br-controlrig').onclick = () => onGenerateControlRig();
$('btn-br-addbone').onclick = () => onAddBone();
$('btn-br-extrude').onclick = () => onExtrude();
$('btn-br-use-manual').onclick = () => onUseManualRig();
$('btn-br-addik').onclick = () => {
  const key = $('br-ik-chain').value;
  if (addIKChain(key)) setResult('br-step2-result', `Đã thêm IK cho chuỗi <b>${key}</b>. Kéo chấm xanh lá để điều khiển.`);
  else setResult('br-step2-result', `Không tạo được IK cho ${key} — rig hiện tại thiếu khớp của chuỗi này.`);
};
$('btn-br-bind').onclick = async () => { await onBind(); };
$('btn-br-paint-on').onclick = () => {
  S.paintMode = true;
  S.paintBone = $('br-paint-bone').value || S.boneOrder[0];
  setPaintColors();
  setResult('br-step4-result', `Weight Paint BẬT — xương <b>${S.paintBone}</b>. Đỏ = ảnh hưởng cao, xanh = thấp. Tô trực tiếp lên mesh.`);
  updateButtons();
};
$('btn-br-paint-off').onclick = () => {
  S.paintMode = false;
  clearPaintColors();
  setResult('br-step4-result', 'Weight Paint TẮT — màu trọng số đã gỡ, skin giữ nguyên bản đã tô.');
  updateButtons();
};
$('btn-br-paint-reset').onclick = async () => {
  await onBind();
  setResult('br-step4-result', 'Đã reset trọng số về Bone Heat (chạy lại Bind).');
};
$('br-paint-bone').onchange = () => { S.paintBone = $('br-paint-bone').value; if (S.paintMode) setPaintColors(); };
$('br-brush-size').oninput = () => { $('br-brush-size-label').textContent = (+$('br-brush-size').value).toFixed(2) + ' m'; };
$('br-brush-strength').oninput = () => { $('br-brush-strength-label').textContent = (+$('br-brush-strength').value).toFixed(2); };
$('btn-br-pose-mode').onclick = () => {
  S.poseMode = !S.poseMode;
  $('btn-br-pose-mode').textContent = S.poseMode ? 'Pose Mode: BẬT' : 'Pose Mode: Tắt';
  if (!S.poseMode) resetPose();
  updateButtons();
};
$('br-pose-bone').onchange = () => selectBone($('br-pose-bone').value);
for (const id of ['br-rot-x', 'br-rot-y', 'br-rot-z', 'br-pos-x', 'br-pos-y', 'br-pos-z']) {
  $(id).addEventListener('input', () => { syncRotLabels(); applySlidersToBone(); });
}
$('btn-br-keyframe').onclick = () => insertKeyframe();
window.addEventListener('keydown', (ev) => {
  if ((ev.key === 'i' || ev.key === 'I') && S.poseMode && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || '')) {
    insertKeyframe();
  }
});
$('btn-br-play').onclick = () => {
  if (!S.skinnedMeshes.length && !S.rigged) return;
  S.playing = !S.playing;
  if (S.playing) { S.playStart = performance.now(); $('btn-br-play').textContent = '⏸ Tạm dừng'; }
  else stopPlayback();
};
$('btn-br-fit').onclick = () => frameCamera();
$('btn-br-stop').onclick = () => { S.playTime = 0; stopPlayback(); updateTimelineUI(); };
$('br-timeline').oninput = () => {
  const dur = clipDuration();
  S.playTime = (parseFloat($('br-timeline').value) / 100) * dur;
  applyPoseAt(S.playTime);
  updateTimelineUI();
};
$('btn-br-play-clip').onclick = () => {
  const [packId, clipId] = ($('br-clip').value || '').split(':');
  const clip = getClip(packId, clipId);
  if (!clip) return;
  S.clip = { kind: 'procedural', proc: generateProceduralClip(clip), duration: clip.duration, name: clip.name };
  S.playTime = 0;
  S.playing = true;
  $('btn-br-play').textContent = '⏸ Tạm dừng';
  setResult('br-step5-result', `Đang phát clip <b>${clip.name}</b> (${clip.duration}s, procedural — không phải mocap).`);
};
$('btn-br-bvh').onclick = () => $('br-bvh-file').click();
$('br-bvh-file').onchange = async (ev) => { const f = ev.target.files[0]; if (f) await onBVHFile(f); ev.target.value = ''; };
$('btn-br-smooth-all').onclick = () => {
  for (const chans of Object.values(S.poseTracks)) {
    for (const arr of [chans.pos, chans.rot]) for (const k of arr || []) k.ease = 'smooth';
  }
  renderKeyLists();
  setResult('br-step6-result', 'Đã đặt tất cả keyframe sang smooth (nội suy mềm). Bấm “Xem trước”.');
};
$('btn-br-preview').onclick = () => {
  S.playTime = 0;
  S.playing = true;
  $('btn-br-play').textContent = '⏸ Tạm dừng';
};
$('btn-br-export').onclick = () => onExportGLB();

// ---------------- init ----------------
populateClipSelect();
populateHumanPoses();
renderKeyLists();
updateButtons();
resizeViewport();
setTimeout(resizeViewport, 300);
// Humanoid Nâng cao: slider labels.
const humanSliderLabels = [
  ['br-human-bend', 'br-human-bend-label', (v) => `${v}°`],
  ['br-human-heel', 'br-human-heel-label', (v) => `${v}°`],
  ['br-human-ball', 'br-human-ball-label', (v) => `${v}°`],
  ['br-human-toe', 'br-human-toe-label', (v) => `${v}°`],
  ['br-human-loco-speed', 'br-human-loco-speed-label', (v) => `${(+v).toFixed(1)} m/s`],
  ['br-human-breath-rate', 'br-human-breath-rate-label', (v) => `${v} /phút`],
  ['br-human-finger-x', 'br-human-finger-x-label', (v) => `${(+v).toFixed(2)} m`],
  ['br-human-finger-y', 'br-human-finger-y-label', (v) => `${(+v).toFixed(2)} m`],
  ['br-human-spine-bend', 'br-human-spine-bend-label', (v) => `${v}°`],
  ['br-human-spine-twist', 'br-human-spine-twist-label', (v) => `${v}°`],
];
for (const [id, labelId, fmt] of humanSliderLabels) {
  $(id).addEventListener('input', () => { $(labelId).textContent = fmt($(id).value); });
}

// Debug hook for the CDP harness (headless verification).
// Debug hook for the CDP harness: camera distance / fit numbers + whether
// all 8 bbox corners project inside the frustum (whole-body check).
function viewState() {
  return {
    distance: +camera.position.distanceTo(controls.target).toFixed(3),
    fitDistance: S.fitDistance ? +S.fitDistance.toFixed(3) : null,
    minDistance: +controls.minDistance.toFixed(3),
    maxDistance: +controls.maxDistance.toFixed(3),
    target: controls.target.toArray().map((v) => +v.toFixed(3)),
  };
}
function measureFraming() {
  if (!S.bbox) return null;
  const v = new THREE.Vector3();
  const corners = [];
  for (const x of [S.bbox.min[0], S.bbox.max[0]])
    for (const y of [S.bbox.min[1], S.bbox.max[1]])
      for (const z of [S.bbox.min[2], S.bbox.max[2]]) {
        v.set(x, y, z).project(camera);
        corners.push([+v.x.toFixed(3), +v.y.toFixed(3), +v.z.toFixed(3)]);
      }
  const maxAbsX = Math.max(...corners.map((c) => Math.abs(c[0])));
  const maxAbsY = Math.max(...corners.map((c) => Math.abs(c[1])));
  return {
    inside: corners.every((c) => Math.abs(c[0]) <= 1 && Math.abs(c[1]) <= 1 && c[2] >= -1 && c[2] <= 1),
    maxAbsX: +maxAbsX.toFixed(3),
    maxAbsY: +maxAbsY.toFixed(3),
    distance: +camera.position.distanceTo(controls.target).toFixed(3),
    fitDistance: S.fitDistance ? +S.fitDistance.toFixed(3) : null,
  };
}
window.__basicrig = {
  S, Prog, runAutoGen, onBind, onGenerateRig, runPrepare, runTestRig, exportGLBBytes,
  onImportFile, applyPoseAt, cpuSkinnedSample, charGroup, viewState, measureFraming,
  // Humanoid Nâng cao: pure functions + last measured results (S.human).
  human: {
    measureProportions, suggestPreset, applyPresetToRig, proportionReport,
    humanSkeleton, humanSkeletonCoverage, countSkeleton, filterFingerCount,
    faceBonesForRig, expressionPose, bendVolume, correctiveShapeKey,
    detectAccessoryRegions, addAccessoryChain, previewAccessorySwing,
    solveSpineFabrik, footRollAngles, headLookAt, ikChainReport,
    HUMAN_POSES, getPose, validatePose, poseToTracks, humanLocomotion,
    retargetReport, retargetDeviation, RETARGET_SAMPLE_POSES,
    paintWeightsDeltaMap, blurWeights, mirrorWeights,
    breathingLayer, sampleProcTrack, additiveBlend,
    handPoseAngles, fingerIK, spineBendAngles, renameJoints,
    getState: () => ({
      rig: S.rig ? { profile: S.rig.profile, joints: S.rig.joints.length } : null,
      bones: Object.keys(S.bones).length,
      bound: S.skinnedMeshes.length > 0 || S.rigged,
      breathOn: S.breathOn, clip: S.clip?.name || null,
      human: S.human,
    }),
  },
  // Numeric check for the harness: max skinned-vertex displacement (mm) between
  // rest pose and the middle of the current clip.
  measureClipDisplacement() {
    const mesh = largestMesh();
    if (!mesh?.isSkinnedMesh || !S.clip) return null;
    applyPoseAt(0);
    const a = cpuSkinnedSample(mesh, 200);
    // Sample at 1/4 of the clip: procedural clips are 1-cycle sines, so both
    // t=0 and t=duration/2 sit on zero-crossings and would read 0 mm.
    applyPoseAt(clipDuration() / 4);
    const b = cpuSkinnedSample(mesh, 200);
    let max = 0;
    for (let i = 0; i < a.length; i++) max = Math.max(max, a[i].skinned.distanceTo(b[i].skinned));
    applyPoseAt(S.playTime);
    return { maxMm: +(max * 1000).toFixed(1), samples: a.length };
  },
  version: 'basicrig-1',
};
window.__basicrigReady = true;
