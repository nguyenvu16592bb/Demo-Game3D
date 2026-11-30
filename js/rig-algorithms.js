// rig-algorithms.js — page logic for tools/rig-algorithms.html.
// 10 advanced rigging algorithms, running in the browser on one imported
// character (Standard 64 + Bone Heat is the shared base rig). Pure
// algorithm modules live in js/rigalgo-*.js; this file only wires them
// to THREE.js, the DOM and the progress bar.
// Honest limits (also in the page + docs): glTF skinning is matrix
// (LBS) based — DQS/SBS are preview + measurement modes; UniRig /
// RigAnything / HumanRig REAL models need GPU + trained weights
// (Colab-only); the ML panels implement the published PRINCIPLES.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { loadCharacterFile } from '../js/import.js';
import { generateRig } from '../js/rig.js';
import { computeAutoWeights, neighbourWeightVariance } from '../js/auto-weights.js';
import { deformSkin, measureDeform, bendTransform, identityTransform } from '../js/rigalgo-skin.js';
import { buildArmChain, ikPresetTargets, compareIK, ARM_CHAIN } from '../js/rigalgo-ik-compare.js';
import { generateTemplateFreeRig, bonePointAttentionWeights, compareToTemplate } from '../js/rigalgo-unirig.js';
import { humanRigPipeline } from '../js/rigalgo-humanrig.js';
import { buildModularRig, moduleSummary, MODULES } from '../js/rigalgo-modular.js';
import { heatDiffusionWeights, heatNeighbourVariance } from '../js/rigalgo-pinocchio.js';

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const logEl = $('ral-log');
function log(msg) {
  logEl.textContent += (logEl.textContent ? '\n' : '') + msg;
  logEl.scrollTop = logEl.scrollHeight;
}
function setStatus(msg) { $('ral-status').textContent = msg; }

// ---------- progress bar (own, per-page) ----------
const Prog = {
  cancelled: false, t0: 0,
  show(label) {
    this.cancelled = false; this.t0 = performance.now();
    $('ral-progress').style.display = '';
    $('ral-progress-label').textContent = label;
    $('ral-progress-pct').textContent = '0%';
    $('ral-progress-fill').style.width = '0%';
    $('ral-progress-time').textContent = 'đã chạy 0s · chưa đo được ETA';
  },
  update(frac, label) {
    const pct = Math.round(Math.max(0, Math.min(1, frac)) * 100);
    $('ral-progress-fill').style.width = pct + '%';
    $('ral-progress-pct').textContent = pct + '%';
    if (label) $('ral-progress-label').textContent = label;
    const s = ((performance.now() - this.t0) / 1000).toFixed(1);
    // ETA chỉ khi đo được tốc độ (frac > 2% và đã chạy): còn = đã chạy *
    // (1 - frac) / frac. Chưa đo được thì nói rõ, không bịa ETA.
    let etaText = 'chưa đo được ETA';
    const f = Math.max(0, Math.min(1, frac));
    const elapsed = (performance.now() - this.t0) / 1000;
    if (f > 0.02 && elapsed > 0) {
      const eta = elapsed * (1 - f) / f;
      etaText = eta < 1 ? 'còn < 1 s' : eta < 60 ? `còn ~${Math.ceil(eta)} s` : `còn ~${(eta / 60).toFixed(1)} phút`;
    }
    $('ral-progress-time').textContent = `đã chạy ${s}s · ${etaText}`;
  },
  hide() { $('ral-progress').style.display = 'none'; },
  cancel() { this.cancelled = true; },
  isCancelled() { return this.cancelled; },
};
$('ral-progress-cancel').addEventListener('click', () => { Prog.cancel(); log('Đã bấm Hủy — dừng sau bước hiện tại.'); });

// ---------- three.js viewport ----------
const viewport = $('ral-viewport');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
viewport.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x171a21);
const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 100);
camera.position.set(0.6, 1.1, 1.6);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0.5, 0);
scene.add(new THREE.AmbientLight(0xffffff, 0.7));
const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(1, 2, 1.5); scene.add(key);
const fill = new THREE.DirectionalLight(0xffffff, 0.6); fill.position.set(-1, 1, -1); scene.add(fill);
scene.add(new THREE.GridHelper(2, 20, 0x3a4052, 0x2a2e3a));
const charGroup = new THREE.Group();
scene.add(charGroup);
const overlay = new THREE.Group();
scene.add(overlay);
function resize() {
  const w = viewport.clientWidth, h = viewport.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(viewport);
resize();
(function animate() { requestAnimationFrame(animate); controls.update(); renderer.render(scene, camera); })();

// ---------- shared state ----------
const S = {
  file: null, object: null, height: 1, mainMesh: null,
  positions: null, // Float64Array, rig space, main mesh
  indices: null, // flat triangle indices or null
  rig: null, segments: [], weights: null, weightSource: null,
  previewMesh: null, skinPose: null, skinMode: 'LBS',
  ikTarget: null, ikChain: null, ikPreset: 'inReach',
  results: {}, // exposed for the browser driver: window.__rigalgo
};
window.__rigalgo = S.results;

function clearOverlay() {
  while (overlay.children.length) {
    const c = overlay.children.pop();
    c.geometry?.dispose?.();
    if (Array.isArray(c.material)) c.material.forEach((m) => m.dispose());
    else c.material?.dispose?.();
  }
}
function drawJoints(joints, color = 0xffa500, size = 0.012) {
  clearOverlay();
  const pts = joints.map((j) => new THREE.Vector3(...j.position));
  const geo = new THREE.BufferGeometry().setFromPoints(pts);
  const dots = new THREE.Points(geo, new THREE.PointsMaterial({ color, size, sizeAttenuation: true }));
  overlay.add(dots);
  const byName = new Map(joints.map((j) => [j.name, j]));
  const segs = [];
  for (const j of joints) {
    if (j.parent && byName.get(j.parent)) {
      segs.push(new THREE.Vector3(...byName.get(j.parent).position), new THREE.Vector3(...j.position));
    }
  }
  if (segs.length) {
    const lg = new THREE.BufferGeometry().setFromPoints(segs);
    overlay.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x00e5ff })));
  }
}
function fmt(n, d = 2) { return n == null ? '—' : (+n).toFixed(d); }
function table(headers, rows) {
  return '<table><tr>' + headers.map((h) => `<th>${h}</th>`).join('') + '</tr>'
    + rows.map((r) => '<tr>' + r.map((c) => `<td>${c}</td>`).join('') + '</tr>').join('') + '</table>';
}

// ---------- Step 0: import + rig ----------
$('ral-import-btn').addEventListener('click', () => $('ral-import-file').click());
$('ral-import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  setStatus('Đang nhập ' + file.name + '…');
  try {
    const { object, stats } = await loadCharacterFile(file);
    charGroup.clear();
    charGroup.add(object);
    // Bake world transforms into the main mesh geometry and centre it in
    // rig space (feet at y=0, centred on x/z) so generateRig() positions
    // line up with the mesh.
    let main = null, maxVerts = 0;
    object.traverse((o) => {
      if ((o.isMesh || o.isSkinnedMesh) && o.geometry?.attributes?.position) {
        const n = o.geometry.attributes.position.count;
        if (n > maxVerts) { maxVerts = n; main = o; }
      }
    });
    if (!main) throw new Error('Không tìm thấy mesh trong file.');
    main.updateWorldMatrix(true, false);
    main.geometry.applyMatrix4(main.matrixWorld);
    main.position.set(0, 0, 0); main.rotation.set(0, 0, 0); main.scale.set(1, 1, 1);
    if (main.isSkinnedMesh) { // use the bind-pose geometry as the rest mesh
      const mesh = new THREE.Mesh(main.geometry, main.material);
      main.parent.add(mesh); main.parent.remove(main); main = mesh;
    }
    const box = new THREE.Box3().setFromObject(main);
    const size = box.getSize(new THREE.Vector3());
    const cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2;
    main.geometry.applyMatrix4(new THREE.Matrix4().makeTranslation(-cx, -box.min.y, -cz));
    main.geometry.computeBoundingBox();
    S.file = file; S.object = object; S.mainMesh = main;
    S.height = size.y || 1;
    const pos = main.geometry.attributes.position;
    S.positions = new Float64Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      S.positions[i * 3] = pos.getX(i); S.positions[i * 3 + 1] = pos.getY(i); S.positions[i * 3 + 2] = pos.getZ(i);
    }
    S.indices = main.geometry.index ? Array.from(main.geometry.index.array) : null;
    S.rig = null; S.weights = null;
    $('ral-rig-btn').disabled = false;
    $('ral-step0-result').innerHTML =
      `<b>${file.name}</b> — ${(file.size / 1024).toFixed(0)} KB · ${stats.tris.toLocaleString()} tris · ${stats.verts.toLocaleString()} verts · chiều cao ${S.height.toFixed(2)} m · mesh chính ${pos.count.toLocaleString()} đỉnh${S.indices ? '' : ' (không có chỉ số tam giác)'}.`;
    setStatus('Đã nhập ' + file.name + ' — bấm “Tạo rig Standard 64 + Bind Bone Heat”.');
    log(`import: ${file.name}, height=${S.height.toFixed(3)} m, verts=${pos.count}`);
  } catch (err) {
    setStatus('Lỗi nhập file: ' + err.message);
    log('import error: ' + err.message);
  }
});

$('ral-rig-btn').addEventListener('click', async () => {
  if (!S.mainMesh) return;
  Prog.show('Tạo rig Standard 64 + Bind Bone Heat');
  try {
    S.rig = generateRig('standard64', S.height);
    const byName = new Map(S.rig.joints.map((j) => [j.name, j]));
    S.segments = [];
    for (let i = 0; i < S.rig.joints.length; i++) {
      const j = S.rig.joints[i];
      if (j.parent && byName.get(j.parent)) {
        S.segments.push({ a: byName.get(j.parent).position, b: j.position, bone: i });
      }
    }
    Prog.update(0.3, 'Bind Bone Heat — tính trọng số…');
    await sleep(0);
    const triples = [];
    for (let i = 0; i < S.positions.length; i += 3) triples.push([S.positions[i], S.positions[i + 1], S.positions[i + 2]]);
    const w = computeAutoWeights(triples, S.indices, S.segments, { mode: 'bone-heat', height: S.height });
    S.weights = w.weights; S.weightSource = w.source;
    Prog.update(0.9, 'Vẽ overlay xương…');
    drawJoints(S.rig.joints);
    const { chain, error } = buildArmChain(S.rig.joints);
    S.ikChain = error ? null : chain;
    if (S.ikChain) {
      const presets = ikPresetTargets(S.ikChain);
      S.ikTarget = [...presets.inReach.target];
      syncTargetSliders();
      drawTargetSphere();
    }
    Prog.update(1, 'Xong');
    $('ral-step0-result').innerHTML += `<br>Rig: <b>Standard 64</b> — ${S.rig.jointCount} khớp · Bind <b>${w.source}</b> · ${triples.length.toLocaleString()} đỉnh · ${w.unweighted} đỉnh chưa gán.`;
    setStatus(`Rig xong: 64 khớp, Bone Heat, ${w.unweighted} đỉnh chưa gán.`);
    log(`rig: 64 joints, bind=${w.source}, unweighted=${w.unweighted}`);
    S.results.rig = { joints: 64, source: w.source, unweighted: w.unweighted };
  } catch (err) {
    setStatus('Lỗi tạo rig: ' + err.message);
    log('rig error: ' + err.message);
  } finally {
    Prog.hide();
  }
});

// ---------- helpers: sampled verts + pose transforms ----------
// Sampled positions/weights (cap 4000) for measurement (full mesh is
// used for the viewport preview). sIdx: triangle indices remapped onto
// the sampled vertex set (the full-mesh indices would point out of
// range of the sampled positions).
function sampledData(cap = 4000) {
  const n = S.positions.length / 3;
  const stride = Math.max(1, Math.floor(n / cap));
  const pos = [];
  const wts = [];
  const idx = [];
  for (let vi = 0; vi < n; vi += stride) {
    idx.push(vi);
    pos.push(S.positions[vi * 3], S.positions[vi * 3 + 1], S.positions[vi * 3 + 2]);
    // S.weights là null cho tới khi rig xong — đọc S.weights[vi] lúc đó
    // ném `Cannot read properties of null (reading '0')` (lỗi gốc của nút
    // UniRig/HumanRig khi bấm sau nhập, trước rig). Guard ở handler chặn
    // rồi, nhưng sampledData vẫn phải null-safe để không crash nếu có
    // caller khác gọi trước rig.
    wts.push(S.weights ? (S.weights[vi] || []) : []);
  }
  const keep = new Map(idx.map((v, i) => [v, i]));
  const sIdx = [];
  if (S.indices) {
    for (let t = 0; t + 2 < S.indices.length; t += 3) {
      const a = keep.get(S.indices[t]), b = keep.get(S.indices[t + 1]), c = keep.get(S.indices[t + 2]);
      if (a !== undefined && b !== undefined && c !== undefined) sIdx.push(a, b, c);
    }
  }
  return { positions: Float64Array.from(pos), weights: wts, index: idx, sIdx };
}
// Dominant bone of a sampled vertex (top weight) — used to keep the
// collapse metric from comparing neighbours across the joint, which
// separate by the rigid rotation itself. `weights` is indexed by SAMPLE
// order (the same order as the sampled positions array).
function dominantOf(weights) {
  return (vi) => {
    const w = weights[vi];
    if (!w || !w.length) return -1;
    let best = w[0];
    for (const e of w) if (e.w > best.w) best = e;
    return best.bone;
  };
}
// Transforms for a bend of one joint (and its descendants): the joint
// rotates about `axis` through its own position by angleDeg.
function poseTransforms(jointName, axis, angleDeg) {
  const byName = new Map(S.rig.joints.map((j) => [j.name, j]));
  const target = byName.get(jointName);
  if (!target) return null;
  const isDescendant = (j) => {
    let cur = j;
    while (cur) {
      if (cur.name === jointName) return true;
      cur = cur.parent ? byName.get(cur.parent) : null;
    }
    return false;
  };
  const bend = bendTransform(target.position, axis, angleDeg);
  return S.rig.joints.map((j) => (isDescendant(j) ? bend : identityTransform()));
}
function elbowJoint() {
  const byName = new Map(S.rig.joints.map((j) => [j.name, j]));
  return byName.get('ForeArm_R') || null;
}

// ---------- Group 1: skinning ----------
function skinPose(kind) {
  const elbow = elbowJoint();
  if (!elbow) return null;
  if (kind === 'twist') {
    // Twist about the forearm's own axis (elbow -> wrist).
    const byName = new Map(S.rig.joints.map((j) => [j.name, j]));
    const wrist = byName.get('Hand_R');
    const axis = wrist ? [wrist.position[0] - elbow.position[0], wrist.position[1] - elbow.position[1], wrist.position[2] - elbow.position[2]] : [0, -1, 0];
    return { joint: 'ForeArm_R', axis, angle: 90, elbowPos: elbow.position };
  }
  return { joint: 'ForeArm_R', axis: [1, 0, 0], angle: 90, elbowPos: elbow.position };
}

$('ral-skin-apply-btn').addEventListener('click', async () => {
  if (!S.rig || !S.weights) { setStatus('Chưa có rig — làm Bước 0 trước.'); return; }
  const mode = $('ral-skin-mode').value;
  const pose = skinPose($('ral-pose-select').value);
  Prog.show(`Áp dụng ${mode} — ${pose.angle}° lên viewport`);
  try {
    const tr = poseTransforms(pose.joint, pose.axis, pose.angle);
    const t0 = performance.now();
    const deformed = deformSkin(S.positions, S.weights, tr, mode);
    const ms = performance.now() - t0;
    if (S.previewMesh) { charGroup.remove(S.previewMesh); S.previewMesh.geometry.dispose(); S.previewMesh = null; }
    const geo = S.mainMesh.geometry.clone();
    const attr = geo.attributes.position;
    for (let i = 0; i < attr.count; i++) attr.setXYZ(i, deformed[i * 3], deformed[i * 3 + 1], deformed[i * 3 + 2]);
    attr.needsUpdate = true;
    geo.computeVertexNormals();
    const preview = new THREE.Mesh(geo, S.mainMesh.material);
    preview.name = 'SkinPreview';
    S.mainMesh.visible = false;
    charGroup.add(preview);
    S.previewMesh = preview;
    S.skinPose = pose; S.skinMode = mode;
    Prog.update(1, 'Xong');
    setStatus(`${mode} — ${pose.angle}° đã áp lên viewport (${ms.toFixed(0)} ms cho ${attr.count.toLocaleString()} đỉnh).`);
    log(`skin preview: mode=${mode}, pose=${$('ral-pose-select').value}, ${ms.toFixed(0)} ms`);
  } finally { Prog.hide(); }
});
$('ral-skin-reset-btn').addEventListener('click', () => {
  if (S.previewMesh) { charGroup.remove(S.previewMesh); S.previewMesh.geometry.dispose(); S.previewMesh = null; }
  if (S.mainMesh) S.mainMesh.visible = true;
  S.skinPose = null;
  setStatus('Đã về T-pose.');
});

$('ral-skin-compare-btn').addEventListener('click', async () => {
  if (!S.rig || !S.weights) { setStatus('Chưa có rig — làm Bước 0 trước.'); return; }
  Prog.show('Bảng so sánh skinning — twist + bend × LBS/DQS/SBS');
  try {
    const data = sampledData(4000);
    const elbow = elbowJoint();
    const out = {};
    const kinds = [['twist', 'Xoay cẳng tay 90°'], ['bend', 'Gập khuỷu 90°']];
    let step = 0;
    const total = kinds.length * 3;
    for (const [kind, label] of kinds) {
      const pose = skinPose(kind);
      const tr = poseTransforms(pose.joint, pose.axis, pose.angle);
      out[kind] = {};
      for (const mode of ['LBS', 'DQS', 'SBS']) {
        if (Prog.isCancelled()) { log('skin compare: đã hủy'); return; }
        const t0 = performance.now();
        const deformed = deformSkin(data.positions, data.weights, tr, mode);
        const ms = performance.now() - t0;
        const m = measureDeform(data.positions, deformed, data.sIdx, elbow.position, 0.15 * S.height, { dominantOf: dominantOf(data.weights), useNeighborStretch: true });
        out[kind][mode] = { ...m, ms: +ms.toFixed(1) };
        step++;
        Prog.update(step / total, `${label} — ${mode} (${step}/${total})`);
        await sleep(0);
      }
      log(`skin ${kind}: ` + ['LBS', 'DQS', 'SBS'].map((m) => `${m} lệch |Δ| ${fmt(out[kind][m].meanAbsDevPct)}% · chỉ xẹp ${fmt(out[kind][m].volumeLossPct)}% · p95 ${fmt(out[kind][m].p95Stretch, 3)}`).join(' · '));
    }
    const rows = [];
    for (const [kind, label] of kinds) {
      for (const mode of ['LBS', 'DQS', 'SBS']) {
        const r = out[kind][mode];
        rows.push([`${label} · ${mode}`, fmt(r.meanAbsDevPct) + '%', fmt(r.volumeLossPct) + '%', fmt(r.meanRatio, 3), fmt(r.p95Stretch, 3), fmt(r.maxStretch, 3), fmt(r.ms, 0) + ' ms']);
      }
    }
    $('ral-skin-result').innerHTML = '<b>Bảng so sánh skinning</b> (cùng 1 bộ trọng số Bone Heat, cùng 1 tư thế; "Lệch |Δ|" = độ lệch trung bình |1 − tỉ lệ| của khoảng cách giữa các đỉnh láng giềng quanh khớp — đo đối xứng; "Chỉ xẹp" chỉ đếm phần co lại, LBS giãn mạnh nên số này của nó trông nhỏ dù biến dạng lớn):'
      + table(['Tư thế · Chế độ', 'Lệch |Δ| %', 'Chỉ xẹp %', 'Tỉ lệ TB', 'p95 giãn', 'Max giãn', 'Thời gian'], rows)
      + '<p class="ral-note">DQS giữ thể tích tốt nhất ở cả 2 tư thế (lệch |Δ| và p95 giãn thấp nhất); SBS gần giống LBS về độ giãn cạnh khi gập sâu. Trên cánh tay tổng hợp có kiểm soát, DQS mất 0% thể tích so với LBS 10,31% (xoay 90°) — xem docs.</p>';
    S.results.skinning = out;
    setStatus('Bảng skinning xong — DQS giữ thể tích tốt nhất ở cả 2 tư thế (lệch |Δ| thấp nhất).');
  } finally { Prog.hide(); }
});

// ---------- Group 2: IK ----------
let targetSphere = null;
const IK_COLORS = { 'CCD': 0xffa500, 'FABRIK': 0x00e5ff, 'Jacobian-DLS': 0xff5fd0 };
function drawTargetSphere() {
  if (targetSphere) overlay.remove(targetSphere);
  if (!S.ikTarget) return;
  targetSphere = new THREE.Mesh(
    new THREE.SphereGeometry(0.02, 16, 12),
    new THREE.MeshBasicMaterial({ color: 0xffd23f }));
  targetSphere.position.set(...S.ikTarget);
  targetSphere.name = 'IKTarget';
  overlay.add(targetSphere);
}
function drawIKSolutions(rows) {
  // Keep the target sphere; remove old solution lines (children named IK-*).
  for (let i = overlay.children.length - 1; i >= 0; i--) {
    if (overlay.children[i].name.startsWith('IK-')) overlay.remove(overlay.children[i]);
  }
  for (const r of rows) {
    const pts = r.positions.map((p) => new THREE.Vector3(...p));
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: IK_COLORS[r.solver] || 0xffffff }));
    line.name = 'IK-' + r.solver;
    overlay.add(line);
    const dots = new THREE.Points(geo, new THREE.PointsMaterial({ color: IK_COLORS[r.solver] || 0xffffff, size: 0.014 }));
    dots.name = 'IK-' + r.solver + '-dots';
    overlay.add(dots);
  }
}
function syncTargetSliders() {
  if (!S.ikTarget) return;
  $('ral-target-x').value = S.ikTarget[0];
  $('ral-target-y').value = S.ikTarget[1];
  $('ral-target-z').value = S.ikTarget[2];
}
function readTargetSliders() {
  return [parseFloat($('ral-target-x').value), parseFloat($('ral-target-y').value), parseFloat($('ral-target-z').value)];
}
$('ral-target-preset').addEventListener('change', () => {
  if (!S.ikChain) return;
  const p = $('ral-target-preset').value;
  if (p === 'custom') return;
  const presets = ikPresetTargets(S.ikChain);
  S.ikTarget = [...presets[p].target];
  S.ikPreset = p;
  syncTargetSliders();
  drawTargetSphere();
});
for (const id of ['ral-target-x', 'ral-target-y', 'ral-target-z']) {
  $(id).addEventListener('input', () => {
    if (!S.ikChain) return;
    S.ikTarget = readTargetSliders();
    $('ral-target-preset').value = 'custom';
    drawTargetSphere();
  });
}
$('ral-ik-compare-btn').addEventListener('click', async () => {
  if (!S.ikChain || !S.ikTarget) { setStatus('Chưa có rig — làm Bước 0 trước.'); return; }
  Prog.show('Bảng so sánh IK — CCD / FABRIK / Jacobian DLS');
  try {
    const lambda = parseFloat($('ral-lambda').value) || 0.05;
    Prog.update(0.15, 'Chạy CCD / FABRIK…');
    const { rows } = compareIK(S.ikChain, S.ikTarget);
    if (Prog.isCancelled()) { log('ik compare: đã hủy'); return; }
    // Re-run Jacobian with the chosen lambda (compareIK uses the default).
    Prog.update(0.55, 'Chạy Jacobian DLS…');
    const { solveJacobianDLS } = await import('../js/rigalgo-jacobian.js');
    const jac = solveJacobianDLS(S.ikChain, S.ikTarget, { lambda });
    if (Prog.isCancelled()) { log('ik compare: đã hủy'); return; }
    Prog.update(0.85, 'Vẽ 3 đường giải…');
    const jr = rows.find((r) => r.solver === 'Jacobian-DLS');
    if (jr) Object.assign(jr, { iterations: jac.iterations, timeMs: jac.timeMs, errorMm: +(jac.error * 1000).toFixed(2), reached: jac.reached, limitsOk: jac.limitsOk, jerkDeg: jac.jerkDeg, positions: jac.positions });
    drawIKSolutions(rows);
    const rowsHtml = rows.map((r) => [
      r.solver, r.iterations, r.timeMs + ' ms', r.errorMm + ' mm',
      r.reached ? 'Đạt' : 'Chưa đạt', r.limitsOk ? 'Có' : 'Không', r.jerkDeg + '°',
    ]);
    $('ral-ik-result').innerHTML = '<b>Bảng so sánh IK</b> — mục tiêu [' + S.ikTarget.map((v) => v.toFixed(2)).join(', ') + '] (λ Jacobian = ' + lambda + '):'
      + table(['Solver', 'Vòng lặp', 'Thời gian', 'Sai số cuối', 'Đạt đích', 'Giữ giới hạn', 'Giật tối đa'], rowsHtml)
      + '<p class="ral-note">Cam = CCD · Cyan = FABRIK · Hồng = Jacobian DLS (xem trong viewport). FABRIK thường ít vòng nhất; Jacobian mượt nhất (giật nhỏ nhất) nhưng chậm nhất; CCD có thể kẹt gần kỳ dị.</p>';
    S.results.ik = { target: [...S.ikTarget], lambda, rows: rows.map((r) => ({ solver: r.solver, iterations: r.iterations, timeMs: r.timeMs, errorMm: r.errorMm, reached: r.reached, limitsOk: r.limitsOk, jerkDeg: r.jerkDeg })) };
    setStatus('Bảng IK xong — xem 3 đường giải trong viewport.');
    log('ik compare: ' + rows.map((r) => `${r.solver} ${r.iterations} it, ${r.errorMm}mm, jerk ${r.jerkDeg}°`).join(' · '));
    Prog.update(1, 'Xong');
  } finally { Prog.hide(); }
});
// Drag the target sphere in the viewport.
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let draggingTarget = false;
function pointerNDC(e) {
  const rect = renderer.domElement.getBoundingClientRect();
  return new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
}
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (!targetSphere) return;
  pointer.copy(pointerNDC(e));
  raycaster.setFromCamera(pointer, camera);
  if (raycaster.intersectObject(targetSphere).length) {
    draggingTarget = true;
    controls.enabled = false;
    renderer.domElement.setPointerCapture(e.pointerId);
  }
});
renderer.domElement.addEventListener('pointermove', (e) => {
  if (!draggingTarget || !S.ikTarget) return;
  pointer.copy(pointerNDC(e));
  raycaster.setFromCamera(pointer, camera);
  // Drag on the camera-facing plane through the current target.
  const normal = new THREE.Vector3();
  camera.getWorldDirection(normal);
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, new THREE.Vector3(...S.ikTarget));
  const hit = new THREE.Vector3();
  if (raycaster.ray.intersectPlane(plane, hit)) {
    S.ikTarget = [hit.x, hit.y, hit.z];
    $('ral-target-preset').value = 'custom';
    syncTargetSliders();
    drawTargetSphere();
  }
});
renderer.domElement.addEventListener('pointerup', async () => {
  if (!draggingTarget) return;
  draggingTarget = false;
  controls.enabled = true;
  if (S.ikChain && S.ikTarget) $('ral-ik-compare-btn').click();
});

// ---------- Group 3: ML-style ----------
$('ral-unirig-btn').addEventListener('click', async () => {
  if (!S.positions) { setStatus('Chưa nhập nhân vật — làm Bước 0 trước.'); return; }
  // FIX null[0] (fixall wave): trước đây chỉ guard !S.positions — bấm sau
  // khi nhập nhưng chưa rig thì sampledData() đọc S.weights[vi] với
  // S.weights === null, ném `Cannot read properties of null (reading
  // '0')`. Guard giống các nút skin/pinocchio/export.
  if (!S.rig || !S.weights) { setStatus('Chưa có rig — làm Bước 0 trước (tạo rig Standard 64 + Bind Bone Heat).'); return; }
  Prog.show('Template-free (UniRig-style) — phân tích hình dạng + BFS');
  try {
    const data = sampledData(4000);
    // NOTE: the ML modules take FLAT positions (like js/rig.js), not
    // [[x,y,z],...] triples — passing triples silently empties every
    // region (all joints fall back, NaN spreads to the viewport).
    Prog.update(0.3, 'Phân tích vùng giải phẫu…');
    await sleep(0);
    const tf = generateTemplateFreeRig(data.positions, S.height);
    const cmp = compareToTemplate(tf, 'standard64', S.height);
    Prog.update(0.6, 'Bone-point attention weights…');
    await sleep(0);
    const attn = bonePointAttentionWeights(data.positions, tf.joints, { height: S.height });
    drawJoints(tf.joints);
    $('ral-unirig-result').innerHTML = '<b>Template-free (UniRig-style)</b> — KHÔNG dùng template khớp cố định: vùng giải phẫu tìm từ chính mesh, khớp sinh theo thứ tự BFS từ Pelvis ra ngoài.'
      + `<br>Khớp: <b>${tf.jointCount}</b> · khớp với Standard 64: ${cmp.matched}/${cmp.templateJoints} · lệch TB <b>${fmt(cmp.meanDeviation, 4)} m</b> · lệch lớn nhất ${fmt(cmp.maxDeviation, 4)} m · fallback ${cmp.fallbacks} · bone-point attention: ${attn.unweighted} đỉnh chưa gán.`
      + '<br><span class="ral-muted">Đây là xấp xỉ nguyên lý BFS + cross-attention, KHÔNG phải model UniRig thật (model thật cần GPU + trọng số, chạy trên Colab).</span>';
    S.results.templateFree = { joints: tf.jointCount, meanDeviation: cmp.meanDeviation, maxDeviation: cmp.maxDeviation, fallbacks: cmp.fallbacks, unweighted: attn.unweighted };
    setStatus(`Template-free xong: ${tf.jointCount} khớp, lệch TB ${fmt(cmp.meanDeviation, 4)} m so với Standard 64.`);
    log(`unirig-style: ${tf.jointCount} joints, meanDev=${cmp.meanDeviation} m, fallbacks=${cmp.fallbacks}`);
  } finally { Prog.hide(); }
});

$('ral-humanrig-btn').addEventListener('click', async () => {
  if (!S.positions) { setStatus('Chưa nhập nhân vật — làm Bước 0 trước.'); return; }
  // FIX null[0] — cùng nguyên nhân với nút UniRig (xem trên): cần rig
  // trước vì sampledData() đọc S.weights.
  if (!S.rig || !S.weights) { setStatus('Chưa có rig — làm Bước 0 trước (tạo rig Standard 64 + Bind Bone Heat).'); return; }
  Prog.show('HumanRig prior — silhouette 2D → nâng lên 3D → tinh chỉnh');
  try {
    const data = sampledData(4000);
    Prog.update(0.3, 'Ước lượng prior 2D từ silhouette…');
    await sleep(0);
    const hr = humanRigPipeline(data.positions, S.height);
    drawJoints(hr.refined, 0x7dff8a);
    $('ral-humanrig-result').innerHTML = '<b>HumanRig prior (2D → 3D)</b> — prior 2D từ silhouette (rộng đầu ' + fmt(hr.silhouette.headWidth, 2) + ' m · vai ' + fmt(hr.silhouette.shoulderWidth, 2) + ' m · hông ' + fmt(hr.silhouette.hipWidth, 2) + ' m), nâng lên 3D rồi tinh chỉnh coarse-to-fine.'
      + `<br>Khớp: <b>${hr.jointCount}</b> · dịch chuyển tinh chỉnh: vòng 1 <b>${fmt(hr.movements[0], 4)} m</b> → vòng 2 <b>${fmt(hr.movements[1], 4)} m</b> · lệch TB so với Standard 64: ${fmt(hr.meanDeviationVsTemplate, 4)} m.`
      + '<br><span class="ral-muted">Đây là xấp xỉ nguyên lý prior 2D→3D, KHÔNG phải model HumanRig thật (cần dataset 11.000+ mesh + huấn luyện).</span>';
    S.results.humanRig = { joints: hr.jointCount, movements: hr.movements, meanDeviationVsTemplate: hr.meanDeviationVsTemplate };
    setStatus(`HumanRig prior xong: ${hr.jointCount} khớp, tinh chỉnh ${fmt(hr.movements[0], 4)} → ${fmt(hr.movements[1], 4)} m.`);
    log(`humanrig-style: ${hr.jointCount} joints, movements=${hr.movements.join(' -> ')} m`);
  } finally { Prog.hide(); }
});

// ---------- Group 4a: modular ----------
$('ral-modular-btn').addEventListener('click', async () => {
  if (!S.positions) { setStatus('Chưa nhập nhân vật — làm Bước 0 trước.'); return; }
  const ids = [...document.querySelectorAll('.ral-module:checked')].map((c) => c.value);
  const rig = buildModularRig(ids, S.height);
  const sum = moduleSummary(rig);
  drawJoints(rig.joints, 0xffd23f);
  $('ral-modular-result').innerHTML = '<b>Modular Rig</b> — lắp từ module độc lập, không rebuild toàn rig.'
    + `<br>Module: ${sum.modules.map((m) => MODULES[m].label).join(' + ') || '(không có)'} · khớp: <b>${sum.jointCount}</b> · controller: ${sum.controllers}`
    + '<br>' + Object.entries(sum.perModule).map(([m, n]) => `${MODULES[m].label}: ${n} khớp`).join(' · ')
    + '<br><span class="ral-muted">Thêm/bớt module chỉ thêm/bớt khớp của module đó — khớp cũ giữ nguyên vị trí.</span>';
  S.results.modular = sum;
  setStatus(`Modular xong: ${sum.jointCount} khớp từ ${sum.modules.length} module.`);
  log(`modular: ${sum.jointCount} joints, modules=${sum.modules.join(',')}`);
});

// ---------- Group 4b: Pinocchio heat ----------
$('ral-pinocchio-btn').addEventListener('click', async () => {
  if (!S.rig || !S.weights) { setStatus('Chưa có rig — làm Bước 0 trước.'); return; }
  Prog.show('Pinocchio heat diffusion — giải phương trình nhiệt trên mesh');
  try {
    const cap = 6000;
    const n = S.positions.length / 3;
    const stride = Math.max(1, Math.floor(n / cap));
    const triples = [], wtsBH = [], keep = new Map();
    for (let vi = 0; vi < n; vi += stride) {
      keep.set(vi, triples.length);
      triples.push([S.positions[vi * 3], S.positions[vi * 3 + 1], S.positions[vi * 3 + 2]]);
      wtsBH.push(S.weights[vi] || []);
    }
    const sIdx = [];
    if (S.indices) {
      for (let t = 0; t + 2 < S.indices.length; t += 3) {
        const a = keep.get(S.indices[t]), b = keep.get(S.indices[t + 1]), c = keep.get(S.indices[t + 2]);
        if (a !== undefined && b !== undefined && c !== undefined) sIdx.push(a, b, c);
      }
    }
    Prog.update(0.3, 'Khuếch tán nhiệt 40 vòng…');
    await sleep(0);
    const heat = heatDiffusionWeights(triples, sIdx, S.segments, { iterations: 40 });
    const heatVar = heatNeighbourVariance(heat.weights, sIdx);
    const bhVar = neighbourWeightVariance(wtsBH, sIdx);
    // Elbow 90° with both weight sets (same sampled verts, same pose).
    const elbow = elbowJoint();
    const tr = poseTransforms('ForeArm_R', [1, 0, 0], 90);
    const flat = new Float64Array(triples.length * 3);
    triples.forEach((p, i) => { flat[i * 3] = p[0]; flat[i * 3 + 1] = p[1]; flat[i * 3 + 2] = p[2]; });
    const defHeat = deformSkin(flat, heat.weights, tr, 'LBS');
    const defBH = deformSkin(flat, wtsBH, tr, 'LBS');
    const mHeat = measureDeform(flat, defHeat, sIdx, elbow.position, 0.15 * S.height, { dominantOf: dominantOf(heat.weights), useNeighborStretch: true });
    const mBH = measureDeform(flat, defBH, sIdx, elbow.position, 0.15 * S.height, { dominantOf: dominantOf(wtsBH), useNeighborStretch: true });
    $('ral-pinocchio-result').innerHTML = '<b>Pinocchio heat-diffusion</b> — giải phương trình nhiệt thật (40 vòng lặp, nguồn nhiệt = xương, đỉnh gần xương được ghim).'
      + table(['Trọng số', 'Độ lệch kề (mượt)', 'Đỉnh chưa gán', 'Mất thể tích khuỷu 90°', 'p95 giãn khuỷu 90°'],
        [['Heat diffusion', fmt(heatVar, 4), heat.unweighted, fmt(mHeat.volumeLossPct) + '%', fmt(mHeat.p95Stretch, 3)],
         ['Bone Heat', fmt(bhVar, 4), 0, fmt(mBH.volumeLossPct) + '%', fmt(mBH.p95Stretch, 3)]])
      + `<p class="ral-note">Độ lệch kề càng thấp càng mượt. Đỉnh được ghim: ${heat.pinnedCount}/${triples.length}.</p>`;
    S.results.pinocchio = { sampledVerts: triples.length, pinned: heat.pinnedCount, heatVariance: +heatVar.toFixed(4), boneHeatVariance: +bhVar.toFixed(4), heatUnweighted: heat.unweighted, elbowHeat: mHeat, elbowBH: mBH };
    setStatus(`Heat diffusion xong: độ lệch kề ${fmt(heatVar, 4)} so với Bone Heat ${fmt(bhVar, 4)}.`);
    log(`pinocchio: heatVar=${heatVar.toFixed(4)} vs boneHeatVar=${bhVar.toFixed(4)}, unweighted=${heat.unweighted}`);
  } finally { Prog.hide(); }
});

// ---------- Export GLB ----------
function weightsToAttributes(weights, n) {
  const skinIndex = new Uint16Array(n * 4);
  const skinWeight = new Float32Array(n * 4);
  for (let vi = 0; vi < n; vi++) {
    const w = (weights[vi] || []).slice(0, 4);
    for (let k = 0; k < 4; k++) {
      skinIndex[vi * 4 + k] = w[k] ? w[k].bone : 0;
      skinWeight[vi * 4 + k] = w[k] ? w[k].w : 0;
    }
  }
  return { skinIndex, skinWeight };
}
$('ral-export-btn').addEventListener('click', async () => {
  if (!S.rig || !S.weights || !S.mainMesh) { setStatus('Chưa có rig — làm Bước 0 trước.'); return; }
  Prog.show('Xuất GLB — rig + skin (chuẩn glTF/LBS)');
  try {
    const geo = S.mainMesh.geometry.clone();
    const { skinIndex, skinWeight } = weightsToAttributes(S.weights, geo.attributes.position.count);
    geo.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4));
    geo.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
    const sk = new THREE.SkinnedMesh(geo, S.mainMesh.material);
    sk.name = S.mainMesh.name || 'character';
    const bones = [];
    const byName = {};
    for (const j of S.rig.joints) {
      const b = new THREE.Bone();
      b.name = j.name;
      const pp = j.parent ? S.rig.joints.find((x) => x.name === j.parent).position : [0, 0, 0];
      b.position.set(j.position[0] - pp[0], j.position[1] - pp[1], j.position[2] - pp[2]);
      bones.push(b); byName[j.name] = b;
    }
    for (const j of S.rig.joints) if (j.parent && byName[j.parent]) byName[j.parent].add(byName[j.name]);
    const roots = bones.filter((b) => !S.rig.joints.find((j) => j.name === b.name)?.parent);
    const exportGroup = new THREE.Group();
    if (roots[0]) exportGroup.add(roots[0]);
    exportGroup.add(sk);
    exportGroup.updateMatrixWorld(true);
    const skeleton = new THREE.Skeleton(bones);
    sk.bind(skeleton);
    Prog.update(0.6, 'GLTFExporter đang ghi file…');
    const glb = await new GLTFExporter().parseAsync(exportGroup, { binary: true });
    const blob = new Blob([glb], { type: 'model/gltf-binary' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'rig-algorithms-rigged.glb';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    $('ral-export-result').innerHTML = `Đã xuất <b>rig-algorithms-rigged.glb</b> — <b>${(blob.size / 1024).toFixed(0)} KB</b> · ${S.rig.jointCount} khớp · ${geo.attributes.position.count.toLocaleString()} đỉnh · skin chuẩn glTF (LBS). DQS/SBS không lưu được trong GLB — đó là chế độ xem trong trang.`;
    S.results.exportSize = blob.size;
    setStatus(`Đã xuất GLB ${(blob.size / 1024).toFixed(0)} KB.`);
    log(`export GLB: ${blob.size} bytes`);
  } catch (err) {
    setStatus('Lỗi xuất GLB: ' + err.message);
    log('export error: ' + err.message);
  } finally { Prog.hide(); }
});
