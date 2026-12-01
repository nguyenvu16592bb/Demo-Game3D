// autorig-genai.js — Auto Rig Pro Gen AI page (tools/autorig-genai.html).
// ONE button runs the whole pipeline through js/autorig-pipeline.js:
//   import -> measure -> place -> arm-axis fix -> verify loop
//   -> Walk clip (Catmull-Rom + bake + secondary) -> deformation check
//   -> GLB export (auto-download).
// No human step in between. Settings (profile, fps, body form) are picked
// ONCE before pressing the button. The slow pure steps (measure ~4-8 s,
// bind ~5 s, verify ~20-50 s on a real mesh) run in js/autorig-genai-worker.js
// so the progress bar stays alive and Cancel really stops the work (the
// worker is terminated). A step that cannot be fixed by the engine reports
// its real step id + measured numbers and the pipeline STOPS there —
// nothing is faked.
// Imports are read-only: js/import.js (loadCharacterFile), js/export.js,
// js/blend-import.js, js/autogen-progress.js (bar), the four autorig
// modules, js/catmullrom.js, js/clip-bake.js, js/secondary-motion.js,
// js/packs.js (procedural Walk), js/clip-tracks.js (sampleTrackAt).
// All user-visible strings go through t() + js/i18n.js keys (arg*).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { loadCharacterFile } from './import.js';
import { exportCharacterGLB, downloadJson, downloadBlob } from './export.js';
import { analyzeBlend } from './blend-import.js';
import { wireAutoGenBar } from './autogen-progress.js';
import { runAutoPipeline } from './autorig-pipeline.js';
import { armAxesForChain, fixArmRoll, measureArmSwing } from './autorig-armaxis.js';
import { buildPoseCurve, poseCurveMaxDeviation } from './catmullrom.js';
import { bakePoseCurve, bakeDeviation } from './clip-bake.js';
import { applySecondaryMotion } from './secondary-motion.js';
import { generateProceduralClip } from './packs.js';
import { sampleTrackAt } from './clip-tracks.js';
import { t, applyI18n, getLang } from './i18n.js';

const lang = getLang();
const T = (key, vars) => t(lang, key, vars);
const $ = (id) => document.getElementById(id);
const fmt = (v, d = 3) => (Number.isFinite(v) ? v.toFixed(d) : '—');
const fmtMm = (v) => (Number.isFinite(v) ? `${(v * 1000).toFixed(1)} mm` : '—');
const vecStr = (p) => (Array.isArray(p) ? p.map((v) => fmt(v)).join(', ') : '—');

const S = {
  file: null, loaded: null, geo: null,
  landmarks: null, placed: null, skin: null, joints: null, facing: null,
  restQuats: null, verify: null, clip: null, swing: null, bakeDev: null,
  secondary: null, exportBlob: null, exportName: '', jointsJson: null,
  reloaded: null, running: false,
};

// ---------- viewport (minimal: shows the loaded character, then the re-read export) ----------
let renderer, scene, camera, controls, mixer, clock, viewObj = null;
function initViewport() {
  const holder = $('viewport');
  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  holder.appendChild(renderer.domElement);
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x11151c);
  camera = new THREE.PerspectiveCamera(45, 1, 0.01, 100);
  camera.position.set(0.6, 1.1, 2.2);
  controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 0.9, 0);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 1.4));
  const dir = new THREE.DirectionalLight(0xffffff, 1.2);
  dir.position.set(2, 3, 2);
  scene.add(dir);
  const grid = new THREE.GridHelper(4, 20, 0x445566, 0x223344);
  grid.position.y = 0;
  scene.add(grid);
  clock = new THREE.Clock();
  const fit = () => {
    const w = holder.clientWidth || 300, h = holder.clientHeight || 300;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  fit();
  window.addEventListener('resize', fit);
  const loop = () => {
    requestAnimationFrame(loop);
    const dt = clock.getDelta();
    if (mixer) mixer.update(dt);
    controls.update();
    renderer.render(scene, camera);
  };
  loop();
}
function showInViewport(obj) {
  if (viewObj) { scene.remove(viewObj); viewObj = null; }
  if (mixer) { mixer.stopAllAction(); mixer = null; }
  if (!obj) { $('empty-state').style.display = ''; return; }
  $('empty-state').style.display = 'none';
  viewObj = obj;
  scene.add(obj);
  const box = new THREE.Box3().setFromObject(obj);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  if (size.y > 0) {
    controls.target.copy(center);
    camera.position.set(center.x + size.y * 0.7, center.y + size.y * 0.4, center.z + size.y * 1.6);
    camera.lookAt(center);
  }
}

// ---------- worker ----------
let workerSeq = 0;
function runWorker(type, payload, onWorkerProgress, isCancelled) {
  return new Promise((resolve, reject) => {
    let worker;
    try {
      worker = new Worker(new URL('./autorig-genai-worker.js', import.meta.url), { type: 'module' });
    } catch (e) {
      reject(new Error(T('argWorkerFail')));
      return;
    }
    const id = ++workerSeq;
    let done = false;
    const finish = (fn, arg) => { if (done) return; done = true; clearInterval(poll); worker.terminate(); fn(arg); };
    const poll = setInterval(() => {
      if (isCancelled && isCancelled()) {
        const err = new Error('cancelled');
        err.name = 'AbortError';
        finish(reject, err);
      }
    }, 200);
    worker.onmessage = (ev) => {
      const m = ev.data || {};
      if (m.id !== id) return;
      if (m.type === 'progress') {
        if (onWorkerProgress) onWorkerProgress(m.progress);
      } else if (m.type === 'result') {
        finish(resolve, m.result);
      } else if (m.type === 'error') {
        finish(reject, new Error(m.message || type));
      }
    };
    worker.onerror = (ev) => finish(reject, new Error(ev && ev.message ? String(ev.message) : T('argWorkerFail')));
    worker.postMessage({ id, type, payload });
  });
}

// ---------- geometry extraction (world-space, merged) ----------
function extractGeometry(obj) {
  obj.updateMatrixWorld(true);
  const positions = [];
  const indices = [];
  const parts = [];
  const v = new THREE.Vector3();
  obj.traverse((o) => {
    if (!o.isMesh && !o.isSkinnedMesh) return;
    const g = o.geometry;
    if (!g || !g.attributes || !g.attributes.position) return;
    const pos = g.attributes.position;
    const offset = positions.length / 3;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      positions.push(v.x, v.y, v.z);
    }
    if (g.index) {
      const ix = g.index;
      for (let i = 0; i < ix.count; i++) indices.push(offset + ix.getX(i));
    } else {
      for (let i = 0; i < pos.count; i += 3) indices.push(offset + i, offset + i + 1, offset + i + 2);
    }
    parts.push({ mesh: o, geometry: g, vertexOffset: offset, vertexCount: pos.count, matrixWorld: o.matrixWorld.clone() });
  });
  return { positions, indices, parts };
}

// ---------- Walk clip: procedural Walk -> control poses -> Catmull-Rom -> bake -> secondary ----------
function buildWalkClip(joints, facingVec, fps, isQuad) {
  const kind = isQuad ? 'quad-walk' : 'walk';
  const proc = generateProceduralClip({ id: isQuad ? 'quad_walk' : 'walk', name: isQuad ? 'quad_walk' : 'walk', duration: 1.2, kind, form: isQuad ? 'quadruped' : 'human' });
  const bones = [...new Set(proc.tracks.map((tr) => tr.bone))];
  const nPoses = 5;
  const poses = [];
  for (let k = 0; k < nPoses; k++) {
    const tt = (proc.duration * k) / (nPoses - 1);
    const js = {};
    for (const b of bones) {
      js[b] = ['x', 'y', 'z'].map((ax) => {
        const tr = proc.tracks.find((x) => x.bone === b && x.axis === ax);
        return tr ? sampleTrackAt(tr, tt) : 0;
      });
    }
    const hy = proc.tracks.find((x) => x.bone === 'hips' && x.axis === 'y');
    poses.push({ time: tt, joints: js, hips: [0, hy ? sampleTrackAt(hy, tt) : 0, 0] });
  }
  const curve = buildPoseCurve(poses);
  const curveDev = poseCurveMaxDeviation(curve);
  const baked = bakePoseCurve(curve, { fps, id: isQuad ? 'quad_walk' : 'walk', name: isQuad ? 'quad_walk' : 'walk', form: isQuad ? 'quadruped' : 'human' });
  const bakeDev = bakeDeviation(baked, curve);
  const sec = applySecondaryMotion(baked, {});
  const swing = isQuad ? null : measureArmSwing(sec.clip, joints, facingVec, { restQuats: S.restQuats });
  return { proc, curve, curveDev, baked, bakeDev, sec, swing };
}

// ---------- export scene: new skeleton from measured joints + re-skinned meshes ----------
function buildExportScene() {
  const joints = S.joints;
  const byName = new Map(joints.map((j) => [j.name, j]));
  const bones = new Map();
  for (const j of joints) {
    const b = new THREE.Bone();
    b.name = j.name;
    bones.set(j.name, b);
  }
  let root = null;
  for (const j of joints) {
    const b = bones.get(j.name);
    if (j.parent && byName.has(j.parent)) {
      const p = byName.get(j.parent);
      b.position.set(j.position[0] - p.position[0], j.position[1] - p.position[1], j.position[2] - p.position[2]);
      bones.get(j.parent).add(b);
    } else {
      b.position.set(j.position[0], j.position[1], j.position[2]);
      root = b;
    }
  }
  const skeleton = new THREE.Skeleton([...bones.values()]);
  const group = new THREE.Group();
  group.add(root);
  const skinIdx = S.skin.index;
  const skinWgt = S.skin.weight;
  for (const part of S.geo.parts) {
    const geo = part.geometry.clone();
    geo.applyMatrix4(part.matrixWorld);
    geo.deleteAttribute('skinIndex');
    geo.deleteAttribute('skinWeight');
    const n = part.vertexCount;
    const idxArr = new Uint16Array(n * 4);
    const wgtArr = new Float32Array(n * 4);
    for (let v = 0; v < n; v++) {
      for (let k = 0; k < 4; k++) {
        idxArr[v * 4 + k] = skinIdx[(part.vertexOffset + v) * 4 + k];
        wgtArr[v * 4 + k] = skinWgt[(part.vertexOffset + v) * 4 + k];
      }
    }
    geo.setAttribute('skinIndex', new THREE.BufferAttribute(idxArr, 4));
    geo.setAttribute('skinWeight', new THREE.BufferAttribute(wgtArr, 4));
    const sk = new THREE.SkinnedMesh(geo, part.mesh.material);
    sk.normalizeSkinWeights();
    group.add(sk);
    sk.add(root);
    sk.bind(skeleton);
  }
  group.updateMatrixWorld(true);
  return { group, skeleton };
}

// ---------- UI tables ----------
function el(tag, text, cls) {
  const n = document.createElement(tag);
  if (text !== undefined && text !== null) n.textContent = text;
  if (cls) n.className = cls;
  return n;
}
function renderLandmarks(lm) {
  const body = $('lm-body');
  body.innerHTML = '';
  const order = ['headTop', 'headCenter', 'neck', 'shoulderL', 'shoulderR', 'elbowL', 'elbowR', 'wristL', 'wristR', 'chestCenter', 'pelvisCenter', 'hipL', 'hipR', 'kneeL', 'kneeR', 'ankleL', 'ankleR'];
  const keys = [...order.filter((k) => lm.landmarks[k]), ...Object.keys(lm.landmarks).filter((k) => !order.includes(k) && k !== 'spine')];
  for (const k of keys) {
    const m = lm.landmarks[k];
    if (!m || !m.pos) continue;
    const tr = document.createElement('tr');
    tr.appendChild(el('td', k));
    tr.appendChild(el('td', vecStr(m.pos)));
    tr.appendChild(el('td', fmt(m.confidence, 2)));
    const method = m.method === 'measured' ? T('argMeasured') : `${T('argGuessed')} (${m.method || ''})`;
    tr.appendChild(el('td', method, m.method === 'measured' ? 'ok' : 'warn'));
    body.appendChild(tr);
  }
  if (Array.isArray(lm.landmarks.spine)) {
    lm.landmarks.spine.forEach((m, i) => {
      if (!m || !m.pos) return;
      const tr = document.createElement('tr');
      tr.appendChild(el('td', `spine[${i}]`));
      tr.appendChild(el('td', vecStr(m.pos)));
      tr.appendChild(el('td', fmt(m.confidence, 2)));
      tr.appendChild(el('td', m.method === 'measured' ? T('argMeasured') : T('argGuessed'), m.method === 'measured' ? 'ok' : 'warn'));
      body.appendChild(tr);
    });
  }
  $('lm-meta').textContent = `${T('argForm')}: ${(lm.form && (lm.form.label || lm.form.id)) || '—'} · H=${fmt(lm.height)} m · facing=${vecStr(lm.facing && lm.facing.vec)} (${lm.facing ? fmt(lm.facing.confidence, 2) : '—'}) · ${T('argGuessed')}: ${(lm.unmeasured || []).join(', ') || T('argNone')}`;
}
function renderGates(v) {
  const body = $('gate-body');
  body.innerHTML = '';
  const rows = [
    [T('argTestRig'), `${v.testRig.score} / 100`, v.gates.testRig],
    [T('argMapping'), `${v.mapping.mapped}/${v.mapping.total} (${fmt(v.mapping.percent, 0)}%)`, v.gates.mapping],
    [T('argNeck'), v.neck.pass ? T('argPass') : ((v.neck.detail && v.neck.detail.error) || T('argFail')), v.gates.neck],
    [T('argPoses'), `${v.testRig.poses.passed}/${v.testRig.poses.total}`, v.gates.poses],
    [T('argRounds'), String(v.rounds), true],
  ];
  for (const [name, val, ok] of rows) {
    const tr = document.createElement('tr');
    tr.appendChild(el('td', name));
    tr.appendChild(el('td', val));
    tr.appendChild(el('td', ok ? T('argPass') : T('argFail'), ok ? 'ok' : 'bad'));
    body.appendChild(tr);
  }
  if (!v.gates.neck) $('neck-note').textContent = T('argNeckFailNote');
  if (v.unfixed && v.unfixed.length) {
    $('verify-note').textContent = `${T('argFail')}: ${v.unfixed.length} — ${v.unfixed.slice(0, 6).map((u) => `${u.joint || u.role || '?'} (${u.reason})`).join(', ')}${v.unfixed.length > 6 ? ' …' : ''}`;
  }
}
function renderSwing(swing, isQuad) {
  const box = $('swing-box');
  box.innerHTML = '';
  if (isQuad) { box.appendChild(el('p', T('argSwingNaQuad'), 'muted')); return; }
  if (!swing) return;
  const rows = [
    [T('argSwingLen'), fmtMm(swing.swingLenM)],
    [T('argSwingDir'), swing.swingDirCorrect ? T('argYes') : T('argNo')],
    [T('argSwingPhase'), swing.phaseOppositeLegs === null ? '—' : (swing.phaseOppositeLegs ? `${T('argYes')} (${fmt(swing.phaseCorrelation, 2)})` : `${T('argNo')} (${fmt(swing.phaseCorrelation, 2)})`)],
    [T('argSwingElbow'), `${fmt(swing.maxElbowBendDeg, 1)}°${swing.elbowBackward ? ' — elbow-backward' : ''}`],
    [T('argSwingJitter'), `${fmt(swing.jitterDeg, 1)}°`],
    [T('argSwingIssues'), swing.issues.length ? swing.issues.map((i) => i.code).join(', ') : T('argNone')],
  ];
  for (const [k, v] of rows) {
    const p = document.createElement('p');
    p.appendChild(el('b', `${k}: `));
    p.appendChild(document.createTextNode(v));
    box.appendChild(p);
  }
  if (swing.swingLenM < 0.02) $('stiff-warn').textContent = T('argStiffWarn');
}
function renderClipInfo() {
  const box = $('clip-box');
  box.innerHTML = '';
  const c = S.clip;
  const rows = [
    [T('argBakeDev'), `${fmt(c.bakeDev.maxRotDeg, 2)}° / ${fmt(c.bakeDev.maxPosMm, 3)} mm`],
    [T('argFootSlide'), `${fmt(c.sec.report.footSlideBeforeMm.leftMm, 1)} / ${fmt(c.sec.report.footSlideAfterMm.leftMm, 1)} mm (L) · ${fmt(c.sec.report.footSlideBeforeMm.rightMm, 1)} / ${fmt(c.sec.report.footSlideAfterMm.rightMm, 1)} mm (R)`],
    [T('argSettle'), c.sec.report.settleTimeS === null ? '—' : `${fmt(c.sec.report.settleTimeS, 2)} s`],
  ];
  for (const [k, v] of rows) {
    const p = document.createElement('p');
    p.appendChild(el('b', `${k}: `));
    p.appendChild(document.createTextNode(v));
    box.appendChild(p);
  }
}
function showFail(stepId, message) {
  const box = $('fail-box');
  box.style.display = '';
  $('fail-step').textContent = `${T('argFailStep')}: ${stepId}`;
  $('fail-msg').textContent = message || '';
}
function hideFail() { $('fail-box').style.display = 'none'; $('fail-msg').textContent = ''; }

// ---------- pipeline ----------
async function runPipeline() {
  if (S.running || !S.file) return;
  S.running = true;
  hideFail();
  $('stiff-warn').textContent = '';
  $('neck-note').textContent = '';
  $('verify-note').textContent = '';
  $('btn-run').disabled = true;
  const profileId = $('profile-sel').value;
  const fps = parseInt($('fps-sel').value, 10) || 30;
  const formSel = $('form-sel').value;
  const formOverride = formSel === 'auto' ? null : formSel;
  $('bar-slot').innerHTML = '';
  const wired = wireAutoGenBar($('bar-slot'), {});
  const bar = wired.bar;
  const isCancelled = () => bar.signal.aborted;
  bar.start(8, T('argRunning'));
  const steps = [
    { id: 'import', label: T('argStepImport'), run: async ({ progress }) => {
      progress(0.3);
      if (/\.blend$/i.test(S.file.name)) {
        const buf = new Uint8Array(await S.file.arrayBuffer());
        const rep = await analyzeBlend(buf);
        const boxEl = $('blend-box');
        boxEl.style.display = '';
        $('blend-report').textContent = JSON.stringify({ ok: rep.ok, header: rep.header, totalBlocks: rep.totalBlocks, counts: rep.counts, readable: rep.readable, unreadable: rep.unreadable, warnings: rep.warnings, error: rep.error || null }, null, 2);
        throw new Error(`${T('argBlendTitle')}: ${rep.error || T('argBlendNote')}`);
      }
      const loaded = await loadCharacterFile(S.file);
      S.loaded = loaded;
      S.geo = extractGeometry(loaded.object);
      if (!S.geo.positions.length) throw new Error('import: no mesh positions');
      showInViewport(loaded.object);
      $('char-status').textContent = `${S.file.name} — ${S.geo.positions.length / 3} verts`;
      $('char-status').className = 'status ok';
      progress(1);
      return { name: S.file.name, size: S.file.size, meshes: S.geo.parts.length, verts: S.geo.positions.length / 3, tris: S.geo.indices.length / 3, height: loaded.stats.height, bones: loaded.stats.bones.length };
    } },
    { id: 'measure', label: T('argStepMeasure'), run: async () => {
      const lm = await runWorker('measure', { positions: S.geo.positions, indices: S.geo.indices, ...(formOverride ? { form: formOverride } : {}) }, null, isCancelled);
      S.landmarks = lm;
      S.facing = lm.facing && lm.facing.vec ? lm.facing.vec : [0, 0, 1];
      renderLandmarks(lm);
      return { form: lm.form, height: lm.height, unmeasured: lm.unmeasured, facing: lm.facing };
    } },
    { id: 'place', label: T('argStepPlace'), run: async () => {
      const res = await runWorker('place', { landmarks: S.landmarks, profileId, positions: S.geo.positions }, null, isCancelled);
      S.placed = res.placed;
      S.skin = res.skin;
      S.joints = res.placed.joints;
      return { profile: res.placed.profile, joints: res.placed.joints.length, measured: res.placed.report.measuredCount, fallback: res.placed.report.fallbackCount, unweighted: res.skin.unweighted, maxDev: res.skin.maxDev };
    } },
    { id: 'armfix', label: T('argStepArmfix'), run: async () => {
      const axes = armAxesForChain(S.joints, S.facing);
      const fixed = fixArmRoll(S.joints, S.facing);
      S.restQuats = fixed.restQuats;
      return { arms: axes.arms.map((a) => ({ side: a.side, forwardSwingAxis: a.forwardSwingAxis })), corrections: fixed.corrections, unchanged: fixed.unchanged };
    } },
    { id: 'verify', label: T('argStepVerify'), run: async ({ progress }) => {
      const isQuad = S.placed.profile === 'quadruped26';
      const v = await runWorker('verify', { positions: S.geo.positions, indices: S.geo.indices, joints: S.joints, height: S.landmarks.height, landmarks: S.landmarks, form: (S.landmarks.form && S.landmarks.form.id) || null, maxRounds: 3 },
        (p) => {
          const frac = p.maxRounds ? Math.min(1, ((p.round - 1) + (p.phase === 'done' ? 1 : 0.5)) / p.maxRounds) : 0;
          progress(frac, `${T('argStepVerify')} — round ${p.round}/${p.maxRounds} (${p.phase})`);
        }, isCancelled);
      S.verify = v;
      S.joints = v.joints;
      renderGates(v);
      const failed = Object.entries(v.gates).filter(([, ok]) => !ok).map(([k]) => k);
      if (failed.length) {
        throw new Error(`verify gates failed: ${failed.join(', ')} (Test Rig ${v.testRig.score}, mapping ${v.mapping.mapped}/${v.mapping.total}, rounds ${v.rounds}, unfixed ${v.unfixed.length})`);
      }
      void isQuad;
      progress(1);
      return { rounds: v.rounds, gates: v.gates, score: v.testRig.score, mapping: v.mapping, fixed: v.fixed.length, unfixed: v.unfixed.length };
    } },
    { id: 'clip', label: T('argStepClip'), run: async () => {
      const isQuad = S.placed.profile === 'quadruped26';
      const c = buildWalkClip(S.joints, S.facing, fps, isQuad);
      S.clip = c;
      S.swing = c.swing;
      S.bakeDev = c.bakeDev;
      S.secondary = c.sec.report;
      renderSwing(c.swing, isQuad);
      renderClipInfo();
      return { kind: isQuad ? 'quad-walk' : 'walk', fps, bakeDev: c.bakeDev, curveDev: c.curveDev, swing: c.swing ? { swingLenM: c.swing.swingLenM, forwardFrac: c.swing.forwardFrac, phaseOppositeLegs: c.swing.phaseOppositeLegs, maxElbowBendDeg: c.swing.maxElbowBendDeg, issues: c.swing.issues.map((i) => i.code) } : null };
    } },
    { id: 'deform', label: T('argStepDeform'), run: async () => {
      const d = S.bakeDev;
      if (d.maxRotDeg > 5 || d.maxPosMm > 5) {
        throw new Error(`bake deviation too large: ${fmt(d.maxRotDeg, 2)} deg / ${fmt(d.maxPosMm, 3)} mm (limit 5 deg / 5 mm)`);
      }
      return { bakeDev: d, footSlideBeforeMm: S.secondary.footSlideBeforeMm, footSlideAfterMm: S.secondary.footSlideAfterMm, settleTimeS: S.secondary.settleTimeS };
    } },
    { id: 'export', label: T('argStepExport'), run: async ({ progress }) => {
      progress(0.3);
      const isQuad = S.placed.profile === 'quadruped26';
      const { group } = buildExportScene();
      const roleBoneMap = (S.verify && S.verify.mapping && S.verify.mapping.map) || {};
      const clips = isQuad ? [] : [S.clip.sec.clip];
      const blob = await exportCharacterGLB(group, clips, roleBoneMap);
      S.exportBlob = blob;
      const base = S.file.name.replace(/\.(glb|gltf|fbx)$/i, '');
      S.exportName = `${base}-autorig-genai.glb`;
      downloadBlob(blob, S.exportName);
      progress(0.7);
      // Independent re-read of the exported GLB.
      const buf = await blob.arrayBuffer();
      const re = await new GLTFLoader().parseAsync(buf, '');
      const skins = (re.scene && re.scene.children ? 0 : 0);
      void skins;
      let skinCount = 0, nodeCount = 0;
      re.scene.traverse((o) => { nodeCount++; if (o.isSkinnedMesh) skinCount++; });
      S.reloaded = re;
      showInViewport(re.scene);
      if (re.animations && re.animations.length) {
        mixer = new THREE.AnimationMixer(re.scene);
        mixer.clipAction(re.animations[0]).play();
      }
      $('export-info').textContent = `${T('argExportDone')} ${S.exportName} — ${(blob.size / 1024).toFixed(0)} KB · ${T('argReloaded')}: ${nodeCount} nodes, ${skinCount} skinned, ${re.animations.length} clip(s)${re.animations.length ? ` (${re.animations.map((a) => a.name).join(', ')})` : ` — ${T('argNoClip')}`}${isQuad ? ' · quad clip not exported (see docs)' : ''}`;
      S.jointsJson = {
        tool: 'Auto Rig Pro Gen AI (Demo-Game3D)', sourceFile: S.file.name, profile: S.placed.profile,
        height: S.landmarks.height, form: S.landmarks.form, facing: S.landmarks.facing,
        joints: S.joints, landmarks: S.landmarks.landmarks, unmeasured: S.landmarks.unmeasured,
        verify: { rounds: S.verify.rounds, gates: S.verify.gates, score: S.verify.testRig.score, mapping: S.verify.mapping },
        clip: { kind: isQuad ? 'quad-walk' : 'walk', fps, bakeDev: S.bakeDev, secondary: S.secondary },
        armSwing: S.swing,
      };
      $('btn-dl-glb').disabled = false;
      $('btn-dl-json').disabled = false;
      progress(1);
      return { file: S.exportName, bytes: blob.size, nodes: nodeCount, skinned: skinCount, animations: re.animations.map((a) => a.name) };
    } },
  ];

  const res = await runAutoPipeline({
    steps,
    isCancelled,
    onProgress: (p) => {
      bar.setProgress(p.stepIndex + p.frac, p.totalSteps, `${T('argStepOf', { i: p.stepIndex + 1, n: p.totalSteps })}: ${p.label}`);
    },
  });
  S.running = false;
  $('btn-run').disabled = false;
  if (res.cancelled) {
    $('status-line').textContent = T('argCancelled');
  } else if (!res.completed) {
    bar.fail(`${res.failedStep || ''}`);
    showFail(res.failedStep || '?', res.error ? res.error.message : '');
    $('status-line').textContent = `${T('argFailTitle')}: ${res.failedStep}`;
  } else {
    bar.complete(T('argDone'));
    $('status-line').textContent = `${T('argDone')} — ${S.exportName}`;
  }
}

// ---------- wiring ----------
function init() {
  applyI18n(lang);
  initViewport();
  const input = $('file-input');
  $('btn-import').addEventListener('click', () => input.click());
  $('btn-import2').addEventListener('click', () => input.click());
  const onFile = (f) => {
    if (!f) return;
    S.file = f;
    $('char-status').textContent = `${f.name} — ${(f.size / 1024).toFixed(0)} KB`;
    $('char-status').className = 'status ok';
    $('btn-run').disabled = false;
    $('status-line').textContent = '';
  };
  input.addEventListener('change', () => onFile(input.files[0]));
  const dz = $('dropzone');
  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('drag'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('drag'));
  dz.addEventListener('drop', (e) => { e.preventDefault(); dz.classList.remove('drag'); onFile(e.dataTransfer.files[0]); });
  $('viewport').addEventListener('dragover', (e) => { e.preventDefault(); });
  $('viewport').addEventListener('drop', (e) => { e.preventDefault(); onFile(e.dataTransfer.files[0]); });
  $('btn-run').addEventListener('click', runPipeline);
  $('btn-what').addEventListener('click', () => {
    const b = $('what-box');
    b.style.display = b.style.display === 'none' ? '' : 'none';
  });
  $('btn-dl-glb').addEventListener('click', () => { if (S.exportBlob) downloadBlob(S.exportBlob, S.exportName); });
  $('btn-dl-json').addEventListener('click', () => { if (S.jointsJson) downloadJson(S.jointsJson, S.exportName.replace(/\.glb$/i, '') + '-joints.json'); });
  $('btn-play').addEventListener('click', () => {
    if (S.reloaded && S.reloaded.animations.length) {
      if (!mixer) mixer = new THREE.AnimationMixer(S.reloaded.scene);
      mixer.stopAllAction();
      mixer.clipAction(S.reloaded.animations[0]).play();
    }
  });
  $('btn-stop').addEventListener('click', () => { if (mixer) mixer.stopAllAction(); });
  $('btn-fit').addEventListener('click', () => { if (viewObj) showInViewport(viewObj); });
}
init();
