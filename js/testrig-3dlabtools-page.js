// testrig-3dlabtools-page.js — glue for the standalone 3DLabTools-style
// Test Rig page (tools/testrig-3dlabtools.html). NEW FILE, Round 6.
// It only READS/IMPORTS old code (js/import.js loader, js/rig.js generator,
// js/mapping.js, js/testrig-3dlabtools.js) — it never edits it.
// All processing runs locally in the browser (FileReader + CDN three r160
// loaders); nothing is uploaded anywhere.
//
// Flow: import GLB/FBX → if the file has a skeleton, use it; if not, try
// to generate Standard 64 (js/rig.js) — if the neck check fails, show the
// real site's exact Neck error instead of a fake skeleton → run the
// 3DLabTools-style Test Rig → render score / 5 categories / 14 poses /
// confidence / diagnostics. "Vẫn chấp nhận bộ xương" only flips the usage
// status to AVAILABLE; the score never changes.
import * as THREE from 'three';
import { loadCharacterFile } from '../js/import.js';
import { generateRig, checkNeckHeadGeometry } from '../js/rig.js';
import { autoMap } from '../js/mapping.js';
import {
  runTestRig3DLabTools, acceptSkeleton3DLabTools,
} from '../js/testrig-3dlabtools.js';

// ---------- own i18n dict (this page only; js/i18n.js is NOT touched) ----------
const I18N = {
  vi: {
    title: 'Test Rig kiểu 3DLabTools',
    importBtn: 'Import Model',
    noFile: 'Chưa tải mô hình',
    fileLoaded: 'Đã tải',
    runBtn: 'Chạy Test Rig kiểu 3DLabTools',
    acceptBtn: 'Vẫn chấp nhận bộ xương',
    importFirst: 'Import một file GLB/FBX trước.',
    running: 'Đang chạy Test Rig…',
    done: 'Xong.',
    loadFailed: 'Không đọc được file. Chỉ nhận .glb / .fbx.',
    separateNote: 'Nút riêng — không thay nút Test Rig cũ trong trang Hoạt ảnh. Mọi xử lý chạy local trong trình duyệt, không tải lên máy chủ.',
    rigSourceImported: 'Bộ xương: từ file import',
    rigSourceGenerated: 'Bộ xương: Standard 64 tạo từ mesh',
    rigSourceNone: 'Bộ xương: không có',
    verdictPass: 'Đạt',
    verdictReview: 'Cần xem lại',
    verdictNotUsable: 'Không tạo được bộ xương',
    verdictNotRun: 'Chưa chạy',
    statusAvailable: 'AVAILABLE — đã chấp nhận',
    statusPass: 'Sẵn sàng dùng',
    statusReview: 'FAIL — cần xem lại',
    statusNotUsable: 'Không dùng được',
    scoreLabel: 'Điểm Test Rig',
    categories: 'Điểm theo 5 hạng mục (công thức trang thật)',
    poses: 'Kiểm tra 14 tư thế (trang thật)',
    confidence: 'Độ tin cậy giải phẫu theo vùng',
    diagnostics: 'Chẩn đoán kỹ thuật',
    mapping: 'Mapping 23 vai trò',
    poseStatusPass: 'Đạt',
    poseStatusReview: 'Xem lại',
    poseStatusFail: 'Không đạt',
    notMeasured: 'Chưa đo được',
    noMovement: 'Không cử động',
    noSkin: 'Không có skin',
    noSkeleton: 'Không có bộ xương',
    acceptedToast: 'Đã chấp nhận bộ xương. Điểm giữ nguyên.',
    divergence: 'Lưu ý trung thực: nút này đo skin CỦA CLONE với công thức/pose của trang thật. Trên file NeckFix, trang thật chấm FAIL 68/100, 2/14 pose (skin tự động của họ rách tới 110×); clone đo skin nearest-bone của mình mượt hơn nên điểm cao hơn. Số đo là thật, không ép xuống 68.',
    transferNote: 'Transfer counts chỉ có ở pipeline proxy-transfer của trang thật; clone dùng nearest-bone/skin thật nên không có bước này.',
  },
  en: {
    title: '3DLabTools-style Test Rig',
    importBtn: 'Import Model',
    noFile: 'No model loaded',
    fileLoaded: 'Loaded',
    runBtn: 'Run 3DLabTools-style Test Rig',
    acceptBtn: 'Accept skeleton anyway',
    importFirst: 'Import a GLB/FBX file first.',
    running: 'Running Test Rig…',
    done: 'Done.',
    loadFailed: 'Could not read the file. Only .glb / .fbx are accepted.',
    separateNote: 'Standalone button — it does not replace the old Test Rig button in the Animation page. Everything runs locally in your browser; nothing is uploaded.',
    rigSourceImported: 'Skeleton: from the imported file',
    rigSourceGenerated: 'Skeleton: Standard 64 generated from the mesh',
    rigSourceNone: 'Skeleton: none',
    verdictPass: 'Pass',
    verdictReview: 'Needs review',
    verdictNotUsable: 'Skeleton not usable',
    verdictNotRun: 'Not run yet',
    statusAvailable: 'AVAILABLE — accepted',
    statusPass: 'Ready to use',
    statusReview: 'FAIL — needs review',
    statusNotUsable: 'Not usable',
    scoreLabel: 'Test Rig score',
    categories: 'Score by 5 categories (the real formula)',
    poses: '14 pose checks (the real site)',
    confidence: 'Anatomical confidence by region',
    diagnostics: 'Technical diagnostics',
    mapping: '23-role mapping',
    poseStatusPass: 'Pass',
    poseStatusReview: 'Review',
    poseStatusFail: 'Fail',
    notMeasured: 'Not measured',
    noMovement: 'No movement',
    noSkin: 'No skin',
    noSkeleton: 'No skeleton',
    acceptedToast: 'Skeleton accepted. The score stays the same.',
    divergence: 'Honest note: this button measures the CLONE\'s own skinning under the real site\'s formula/poses. On the NeckFix file the real site scored FAIL 68/100, 2/14 poses (their auto-skin tore up to 110x); the clone\'s nearest-bone skin is smoother, so it scores higher. The numbers are real measurements, not forced down to 68.',
    transferNote: 'Transfer counts only exist in the real site\'s proxy-transfer pipeline; the clone uses nearest-bone/real skin, which has no transfer step.',
  },
};
const $ = (id) => document.getElementById(id);
const lang = () => localStorage.getItem('demo3d-lang') || 'vi';
const t = (key) => (I18N[lang()] && I18N[lang()][key]) || I18N.vi[key] || key;
const fmt = (x, digits = 2) => (x == null ? '—' : Number(x).toFixed(digits));
const pct = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`);

let characterObj = null;
let characterStats = null;
let measureInput = null;
let rigSource = null; // 'imported' | 'generated' | null
let lastResult = null;

function toast(msg) {
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 2500);
}

// ---------- assemble the plain-data measure input from the THREE object ----------
// Same shape js/testrig-measure.js takes (see js/app.js collectTestRigInput).
function collectInput(obj, generatedRig) {
  const positions = [];
  const indices = [];
  const skinJoints = [];
  const skinWeights = [];
  let hasSkin = false;
  let vertBase = 0;
  let skelNames = [];
  const skelPositions = {};
  obj.updateMatrixWorld(true);
  obj.traverse((o) => {
    if ((o.isMesh || o.isSkinnedMesh) && o.geometry) {
      const g = o.geometry;
      const pos = g.attributes.position;
      if (!pos) return;
      const e = o.matrixWorld.elements;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        positions.push(
          e[0] * x + e[4] * y + e[8] * z + e[12],
          e[1] * x + e[5] * y + e[9] * z + e[13],
          e[2] * x + e[6] * y + e[10] * z + e[14]);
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
      if (o.isSkinnedMesh && o.skeleton && !skelNames.length) {
        skelNames = o.skeleton.bones.map((b) => b.name);
        for (const b of o.skeleton.bones) {
          const me = b.matrixWorld.elements;
          skelPositions[b.name] = [me[12], me[13], me[14]];
        }
      }
    }
  });
  if (generatedRig) {
    const posByName = {};
    generatedRig.joints.forEach((j) => { posByName[j.name] = j.position; });
    const segments = generatedRig.joints.filter((j) => j.parent && posByName[j.parent])
      .map((j) => ({ a: posByName[j.parent], b: j.position, joint: j.name }));
    return {
      positions, indices: indices.length ? indices : null,
      skinJoints: null, skinWeights: null,
      jointNames: generatedRig.joints.map((j) => j.name), jointPositions: posByName,
      segments, height: characterStats.height, feetMinY: characterStats.feetMinY,
      mapping: autoMap(generatedRig.joints.map((j) => j.name)).map,
    };
  }
  return {
    positions, indices: indices.length ? indices : null,
    skinJoints: hasSkin ? skinJoints : null, skinWeights: hasSkin ? skinWeights : null,
    jointNames: skelNames, jointPositions: skelPositions, segments: null,
    height: characterStats.height, feetMinY: characterStats.feetMinY,
    mapping: skelNames.length ? autoMap(skelNames).map : null,
  };
}

// ---------- import ----------
async function onImportFile(file) {
  if (!file) return;
  try {
    const { object, stats } = await loadCharacterFile(file);
    characterObj = object;
    characterStats = stats;
    lastResult = null;
    // No skeleton in the file? Try Standard 64 generation (like the real
    // site does after import). The neck check decides honestly: no neck
    // geometry → the exact Neck error, no fake skeleton.
    const triples = [];
    object.updateMatrixWorld(true);
    const v = new THREE.Vector3();
    object.traverse((o) => {
      if ((o.isMesh || o.isSkinnedMesh) && o.geometry && o.geometry.attributes.position) {
        const pos = o.geometry.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
          triples.push([v.x, v.y, v.z]);
        }
      }
    });
    let generatedRig = null;
    if (!stats.bones || stats.bones.length === 0) {
      const neck = checkNeckHeadGeometry(triples, stats.height);
      if (neck.usable) {
        generatedRig = generateRig('standard64', stats.height);
        rigSource = 'generated';
      } else {
        rigSource = null;
        measureInput = { positions: [], indices: null, jointNames: [], jointPositions: {},
          height: stats.height, feetMinY: stats.feetMinY,
          neckVertsNear: neck.neck.max, headVertsNear: neck.head.max };
      }
    } else {
      rigSource = 'imported';
    }
    if (generatedRig || rigSource === 'imported') measureInput = collectInput(object, generatedRig);
    $('char-status').textContent = `${t('fileLoaded')}: ${file.name}`;
    $('char-status').className = 'status ok';
    renderFileInfo();
    $('btn-run-testrig').disabled = false;
    $('results').hidden = true;
    $('btn-accept-rig3d').hidden = true;
  } catch (err) {
    console.error(err);
    toast(t('loadFailed'));
  }
}

function renderFileInfo() {
  const c = characterStats;
  if (!c) { $('file-info').innerHTML = ''; return; }
  const rigLine = rigSource === 'imported' ? t('rigSourceImported')
    : rigSource === 'generated' ? t('rigSourceGenerated') : t('rigSourceNone');
  $('file-info').innerHTML = `
    <div>${c.name} · ${(c.size / 1024).toFixed(0)} KB</div>
    <div class="muted">${c.meshes} mesh · ${c.tris.toLocaleString()} tris · ${c.verts.toLocaleString()} verts · ${c.height.toFixed(2)} m · ${c.jointCount} bones</div>
    <div class="muted">${rigLine}</div>`;
}

// ---------- run + accept ----------
function onRun() {
  if (!measureInput) { toast(t('importFirst')); return; }
  $('btn-run-testrig').disabled = true;
  $('btn-run-testrig').textContent = t('running');
  setTimeout(() => {
    try {
      lastResult = runTestRig3DLabTools(measureInput);
      renderResult();
      toast(t('done'));
    } catch (err) {
      console.error(err);
      toast(t('loadFailed'));
    }
    $('btn-run-testrig').disabled = false;
    $('btn-run-testrig').textContent = t('runBtn');
  }, 30);
}

function onAccept() {
  if (!lastResult) return;
  const next = acceptSkeleton3DLabTools(lastResult);
  if (next !== lastResult) {
    lastResult = next;
    toast(t('acceptedToast'));
    renderResult();
  }
}

// ---------- render ----------
function poseBadge(status) {
  if (status === 'pass') return `<span class="badge ok">${t('poseStatusPass')}</span>`;
  if (status === 'review') return `<span class="badge warn">${t('poseStatusReview')}</span>`;
  return `<span class="badge bad">${t('poseStatusFail')}</span>`;
}

function renderResult() {
  const r = lastResult;
  if (!r) return;
  $('results').hidden = false;
  const scoreEl = $('score-big');
  if (r.score == null) {
    scoreEl.textContent = '—';
    $('verdict-badge').textContent = t('verdictNotUsable');
    $('verdict-badge').className = 'badge bad';
    $('skeleton-status').textContent = `${t('statusNotUsable')}: ${r.skeletonError || ''}`;
  } else {
    scoreEl.textContent = `${r.score} / 100`;
    const v = $('verdict-badge');
    if (r.status === 'PASS') { v.textContent = t('verdictPass'); v.className = 'badge ok'; }
    else if (r.status === 'AVAILABLE') { v.textContent = t('statusAvailable'); v.className = 'badge ok'; }
    else { v.textContent = t('verdictReview'); v.className = 'badge warn'; }
    $('skeleton-status').textContent = r.status === 'PASS' ? t('statusPass')
      : r.status === 'AVAILABLE' ? t('statusAvailable') : t('statusReview');
  }
  // Accept button: only when the score exists, fails, and is not accepted.
  const showAccept = !!(r.score != null && !r.passed && !r.accepted);
  $('btn-accept-rig3d').hidden = !showAccept;
  $('btn-accept-rig3d').disabled = !showAccept;

  // Categories
  const catEl = $('cat-list');
  if (!r.categories) {
    catEl.innerHTML = `<div class="muted">${t('notMeasured')}</div>`;
  } else {
    catEl.innerHTML = r.categories.map((c) => `
      <div class="cat-row">
        <div class="cat-head"><span>${c.label}</span><b>${c.unmeasured ? t('notMeasured') : `${c.points} / ${c.max}`}</b></div>
        <div class="bar"><div class="bar-fill" style="width:${c.unmeasured ? 0 : Math.min(100, (c.points / c.max) * 100)}%"></div></div>
      </div>`).join('');
  }
  // Poses
  $('pose-table').innerHTML = r.poses.results.map((p) => `
    <tr><td>${p.label}</td><td>${poseBadge(p.status)}</td>
    <td>${p.p95 == null ? '—' : fmt(p.p95)}</td><td>${p.max == null ? '—' : fmt(p.max)}</td>
    <td class="muted">${p.reason || ''}</td></tr>`).join('');
  $('pose-summary').textContent = `${r.poses.passed} / ${r.poses.total}`;
  // Confidence
  const confEl = $('conf-grid');
  if (!r.confidence) {
    confEl.innerHTML = `<div class="muted">${t('notMeasured')}</div>`;
  } else {
    confEl.innerHTML = Object.entries(r.confidence.regions).map(([name, c]) => `
      <div class="conf-cell"><b>${Math.round(c.confidence * 100)}%</b><span>${name}</span></div>`).join('');
  }
  // Diagnostics
  const d = r.diagnostics;
  if (!d) {
    $('diag-list').innerHTML = `<div class="muted">${t('notMeasured')}</div>`;
  } else {
    const rows = [];
    rows.push(['Max displacement', d.maxDisplacement ? `${fmt(d.maxDisplacement.heightUnits, 3)} h (${fmt(d.maxDisplacement.meters, 3)} m)` : t('notMeasured')]);
    rows.push(['Extreme triangles (>5×)', d.extremeTriangles.unmeasured ? t('notMeasured')
      : `${d.extremeTriangles.count} — worst: ${d.extremeTriangles.worst.slice(0, 3).map((w) => `#${w.tri} ${w.ratio}×`).join(', ') || '—'}`]);
    rows.push(['Transfer counts', t('transferNote')]);
    rows.push(['Rest bind error (avg / p95 / max)', d.restBindError.unmeasured ? t('notMeasured')
      : `${d.restBindError.avg?.toExponential(1)} / ${d.restBindError.p95?.toExponential(1)} / ${d.restBindError.max?.toExponential(1)}`]);
    rows.push(['Unresolved verts', d.unresolved.unmeasured ? t('notMeasured')
      : `${d.unresolved.count}/${d.unresolved.total} (${pct(d.unresolved.frac)})`]);
    rows.push(['Low-confidence verts', d.lowConfidenceVerts.unmeasured ? t('notMeasured')
      : `${d.lowConfidenceVerts.count}/${d.lowConfidenceVerts.total} (${pct(d.lowConfidenceVerts.frac)})`]);
    $('diag-list').innerHTML = rows.map(([k, v]) => `<div><b>${k}:</b> ${v}</div>`).join('');
  }
  // Mapping
  $('mapping-line').textContent = r.mapping
    ? `${t('mapping')}: ${r.mapping.summary} · ${r.jointCount} joints · skin: ${r.skinSource || '—'}`
    : (r.skeletonUsable ? '' : t('noSkeleton'));
}

// ---------- static labels + language ----------
function renderStatic() {
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    el.textContent = t(key);
  });
  document.title = `${t('title')} — Demo-Game3D`;
  if (lastResult) renderResult();
  if (characterStats) renderFileInfo();
}

function init() {
  $('btn-import').onclick = () => $('file-input').click();
  $('file-input').onchange = (e) => onImportFile(e.target.files[0]);
  $('btn-run-testrig').onclick = onRun;
  $('btn-accept-rig3d').onclick = onAccept;
  $('btn-lang').onclick = () => {
    localStorage.setItem('demo3d-lang', lang() === 'vi' ? 'en' : 'vi');
    $('btn-lang').textContent = lang() === 'vi' ? 'EN' : 'VI';
    renderStatic();
  };
  $('btn-lang').textContent = lang() === 'vi' ? 'EN' : 'VI';
  renderStatic();
}
init();
