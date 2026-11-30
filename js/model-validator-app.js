// model-validator-app.js — Model Validator (vòng 5, phase 5D).
// Import GLB / glTF / FBX / OBJ / STL -> chạy bộ check (cấu trúc hợp
// lệ, NaN trong position, tam giác suy biến, thiếu normal/UV, đỉnh
// không có skin weight trên mesh rigged, texture tham chiếu bị thiếu,
// clip animation lỗi) -> báo cáo số lỗi/cảnh báo/pass + verdict
// (Đạt / Cần xem lại / Lỗi) + xuất báo cáo JSON.
// Mọi thứ xử lý local trong trình duyệt, không tải lên đâu cả.
//
// LƯU Ý TRUNG THỰC: bộ check này là của BẢN CLONE (tham khảo ý tưởng
// Analyzer), KHÔNG phải bộ check gốc của 3DLabTools — 20 tool gốc đang
// "Sắp ra mắt" nên không có bộ check gốc để đối chiếu; UI và docs ghi rõ.
import { formatBytes, detectFormat, parseGLBHeader, validateFileBytes, summarizeChecks, computeVerdict, FORMAT_LABELS } from './file-validator-app.js';
import { detectSkinnedGLTF } from './skinned.js';

export const VALIDATOR_NOTE = 'Bộ check của bản clone (tham khảo ý tưởng Analyzer) — không phải bộ check gốc của 3DLabTools; 20 tool gốc đang "Sắp ra mắt" nên không có bộ check gốc để đối chiếu.';
export const VALIDATOR_RIGGED_NOTE = 'File đã rig: validator chỉ kiểm tra hình học + skin weight, không sửa skeleton/binding.';

// ---------- check hình học (thuần) ----------
export function checkPositions(positions, indices = null) {
  const pos = positions;
  const vertexCount = Math.floor(pos.length / 3);
  let nanCount = 0, infCount = 0;
  for (let i = 0; i < pos.length; i++) {
    if (Number.isNaN(pos[i])) nanCount++;
    else if (!Number.isFinite(pos[i])) infCount++;
  }
  const triCount = indices ? Math.floor(indices.length / 3) : Math.floor(vertexCount / 3);
  let degenerateTris = 0;
  const idx = (t, k) => (indices ? indices[t * 3 + k] : t * 3 + k);
  for (let t = 0; t < triCount; t++) {
    const a = idx(t, 0), b = idx(t, 1), c = idx(t, 2);
    if (a === b || b === c || c === a || a >= vertexCount || b >= vertexCount || c >= vertexCount) { degenerateTris++; continue; }
    const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
    const bx = pos[b * 3], by = pos[b * 3 + 1], bz = pos[b * 3 + 2];
    const cx = pos[c * 3], cy = pos[c * 3 + 1], cz = pos[c * 3 + 2];
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const crx = uy * vz - uz * vy, cry = uz * vx - ux * vz, crz = ux * vy - uy * vx;
    if (crx === 0 && cry === 0 && crz === 0) degenerateTris++;
  }
  return { vertexCount, triangleCount: triCount, nanCount, infCount, degenerateTris };
}

// ---------- check skin weight (thuần) ----------
// weights: Float32Array-like, 4 giá trị/đỉnh (WEIGHTS_0). joints: 4 chỉ số/đỉnh.
// jointCount: tổng số joint của skin (để kiểm tra chỉ số joint hợp lệ).
export function checkSkinWeights(weights, joints = null, jointCount = null) {
  const vertexCount = Math.floor(weights.length / 4);
  let unweightedVerts = 0, overOneVerts = 0, invalidJoints = 0, maxInfluences = 0;
  for (let v = 0; v < vertexCount; v++) {
    let sum = 0, inf = 0;
    for (let k = 0; k < 4; k++) {
      const w = weights[v * 4 + k];
      sum += w;
      if (w > 0) inf++;
      if (joints && jointCount !== null && w > 0 && (joints[v * 4 + k] < 0 || joints[v * 4 + k] >= jointCount)) invalidJoints++;
    }
    if (sum === 0) unweightedVerts++;
    if (sum > 1.001) overOneVerts++;
    if (inf > maxInfluences) maxInfluences = inf;
  }
  return { vertexCount, unweightedVerts, overOneVerts, invalidJoints, maxInfluences };
}

// ---------- check clip animation (thuần) ----------
// clips: [{ name, duration, tracks: [{ name, times, values }] }]
export function checkAnimationClips(clips = []) {
  const issues = [];
  for (const clip of clips) {
    const name = clip.name || '(không tên)';
    if (!clip.tracks || clip.tracks.length === 0) { issues.push({ clip: name, severity: 'fail', detail: 'Clip không có track nào.' }); continue; }
    if (!(clip.duration > 0) || Number.isNaN(clip.duration)) issues.push({ clip: name, severity: 'fail', detail: 'Duration không hợp lệ (' + clip.duration + ').' });
    for (const tr of clip.tracks) {
      const times = tr.times || [];
      if (times.length < 2) { issues.push({ clip: name, track: tr.name, severity: 'warn', detail: 'Track "' + (tr.name || '') + '" có ít hơn 2 keyframe.' }); continue; }
      for (let i = 1; i < times.length; i++) {
        if (!(times[i] > times[i - 1])) { issues.push({ clip: name, track: tr.name, severity: 'fail', detail: 'Keyframe times không tăng dần ở key ' + i + ' (' + times[i - 1] + ' -> ' + times[i] + ').' }); break; }
      }
      const values = tr.values || [];
      if (values.length > 0 && times.length > 0 && values.length % times.length !== 0)
        issues.push({ clip: name, track: tr.name, severity: 'fail', detail: 'Số values (' + values.length + ') không chia hết cho số keyframes (' + times.length + ').' });
      if (!tr.name) issues.push({ clip: name, severity: 'warn', detail: 'Có track không tên.' });
    }
  }
  return issues;
}

// ---------- check JSON glTF (thuần) ----------
// checks: [{ id, label, status, detail }] — cùng shape với file-validator.
export function validateGLTFJson(json) {
  const checks = [];
  const add = (id, label, status, detail) => checks.push({ id, label, status, detail });
  const meshes = json.meshes || [];
  let missingNormal = 0, missingUV = 0, missingPos = 0, prims = 0;
  for (const m of meshes) for (const p of m.primitives || []) {
    prims++;
    const at = p.attributes || {};
    if (at.POSITION === undefined) missingPos++;
    if (at.NORMAL === undefined) missingNormal++;
    if (at.TEXCOORD_0 === undefined) missingUV++;
  }
  add('v-meshes', 'Có mesh / primitive', prims > 0 ? 'pass' : 'fail', `${meshes.length} mesh(s), ${prims} primitive(s).`);
  add('v-position', 'Mọi primitive đều có POSITION', missingPos === 0 ? 'pass' : 'fail', `${missingPos}/${prims} primitive thiếu POSITION.`);
  add('v-normal', 'Mọi primitive đều có NORMAL', missingNormal === 0 ? 'pass' : 'warn', `${missingNormal}/${prims} primitive thiếu NORMAL — shading có thể sai (loader thường tự tính lại).`);
  add('v-uv', 'Mọi primitive đều có TEXCOORD_0 (UV)', missingUV === 0 ? 'pass' : 'warn', `${missingUV}/${prims} primitive thiếu UV — texture sẽ không map đúng.`);
  let badBV = 0, badAcc = 0;
  const bvs = json.bufferViews || [];
  for (const acc of json.accessors || []) if (acc.bufferView !== undefined && !bvs[acc.bufferView]) badAcc++;
  add('v-accessors', 'accessors trỏ tới bufferView có thật', badAcc === 0 ? 'pass' : 'fail', `${(json.accessors || []).length} accessor(s), ${badAcc} trỏ sai.`);
  let badImg = 0, extImg = 0;
  for (const im of json.images || []) {
    if (im.bufferView !== undefined && !bvs[im.bufferView]) badImg++;
    if (im.uri && !im.uri.startsWith('data:')) extImg++;
  }
  add('v-images', 'Texture tham chiếu bị thiếu', badImg === 0 ? 'pass' : 'fail', `${(json.images || []).length} image(s), ${badImg} bufferView sai.`);
  if (extImg > 0) add('v-extimg', 'Texture ngoài (uri rời)', 'warn', `${extImg} texture trỏ tới file rời — mở riêng file GLB có thể thiếu texture.`);
  let badJoint = 0;
  const nodeCount = (json.nodes || []).length;
  for (const s of json.skins || []) for (const j of s.joints || []) if (j < 0 || j >= nodeCount) badJoint++;
  add('v-skins', 'Joint của skin trỏ tới node có thật', badJoint === 0 ? 'pass' : 'fail', `${(json.skins || []).length} skin(s), ${badJoint} joint trỏ sai (tổng ${nodeCount} nodes).`);
  let badAnim = 0;
  for (const a of json.animations || []) {
    for (const ch of a.channels || []) if (ch.target && ch.target.node !== undefined && (ch.target.node < 0 || ch.target.node >= nodeCount)) badAnim++;
    for (const s of a.samplers || []) {
      if (s.input !== undefined && !json.accessors[s.input]) badAnim++;
      if (s.output !== undefined && !json.accessors[s.output]) badAnim++;
    }
  }
  add('v-anims', 'Animation channel/sampler hợp lệ', badAnim === 0 ? 'pass' : 'fail', `${(json.animations || []).length} clip(s), ${badAnim} tham chiếu sai.`);
  const skin = detectSkinnedGLTF(json);
  add('v-rigged', 'File đã rig (skinned)', skin.isSkinned ? 'warn' : 'pass',
    skin.isSkinned ? `${skin.skinCount} skin(s), ${skin.jointCount} joint(s). ${VALIDATOR_RIGGED_NOTE}` : 'File tĩnh.');
  return checks;
}

// ---------- gộp kết quả thành báo cáo ----------
export function buildValidatorReport(fileInfo, checks, extra = {}) {
  const summary = summarizeChecks(checks);
  return {
    tool: 'Model Validator (bản clone — vòng 5, phase 5D)',
    generatedAt: new Date().toISOString(),
    note: VALIDATOR_NOTE,
    file: fileInfo,
    summary,
    checks,
    ...extra,
  };
}
export { computeVerdict };

// ---------- app trình duyệt ----------
const $ = (id) => document.getElementById(id);
function toast(msg) {
  const t = $('toast'); if (!t) return;
  t.textContent = msg; t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 4000);
}
function hideEmptyState() {
  // css/main.css đặt #empty-state { display:flex } nên thuộc tính hidden
  // (UA rule display:none) bị đè — phải ẩn bằng style.display mới mất thật.
  const el = $('empty-state'); if (el) el.style.display = 'none';
}
function setStep(n) {
  document.querySelectorAll('#steps .step').forEach((el, i) => {
    el.classList.toggle('done', i < n);
    el.classList.toggle('active', i === n);
  });
  const next = $('next-label');
  if (next) next.textContent = [
    'Tiếp theo: nhập một mô hình (GLB / glTF / FBX / OBJ / STL).',
    'Tiếp theo: bấm “Chạy kiểm tra” để chạy bộ check.',
    'Tiếp theo: xem verdict, rồi xuất báo cáo JSON.',
    'Xong — báo cáo JSON sẵn sàng để tải xuống.',
  ][n] || '';
}
function statusBadge(v) {
  return v === 'pass' ? '<span class="status ok">Đạt</span>' : v === 'warn' ? '<span class="status" style="background:#3a2f10;color:#ffd43b">Cảnh báo</span>' : '<span class="status bad">Lỗi</span>';
}
let lastReport = null, lastFile = null, lastObject = null, lastAnimations = [], lastGLBJson = null, viewer = null, fileBuf = null;

async function handleFile(file) {
  if (!file) return;
  $('char-status').textContent = 'Đang tải…';
  $('char-status').className = 'status';
  fileBuf = await file.arrayBuffer();
  const bytes = new Uint8Array(fileBuf);
  lastFile = file; lastGLBJson = null; lastAnimations = []; lastObject = null;
  // Bước 1: kiểm tra cấu trúc file (dùng chung validateFileBytes).
  const fileCheck = validateFileBytes(bytes, file.name);
  lastReport = buildValidatorReport(
    { name: file.name, size: file.size, sizeHuman: formatBytes(file.size), format: fileCheck.format, formatLabel: fileCheck.formatLabel },
    fileCheck.checks, { stage: 'file-structure' });
  renderReport('Đã kiểm tra cấu trúc file — bấm “Chạy kiểm tra” để kiểm tra hình học, skin weight và clip.');
  // Viewport + load model để kiểm tra hình học.
  try {
    if (!viewer) {
      const { Viewer } = await import('./viewer.js');
      viewer = new Viewer($('viewport'));
    }
    const { loadCharacterFile } = await import('./import.js');
    if (/\.(glb|gltf|fbx)$/i.test(file.name)) {
      const res = await loadCharacterFile(file);
      lastObject = res.object; lastAnimations = res.animations || [];
      if (/\.glb$/i.test(file.name)) lastGLBJson = parseGLBHeader(bytes).json;
      viewer.setObject(lastObject);
      hideEmptyState();
    } else if (/\.obj$/i.test(file.name)) {
      const THREE = await import('three');
      const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
      lastObject = new OBJLoader().parse(new TextDecoder().decode(bytes));
      viewer.setObject(lastObject);
      hideEmptyState();
    } else if (/\.stl$/i.test(file.name)) {
      const THREE = await import('three');
      const { STLLoader } = await import('three/addons/loaders/STLLoader.js');
      const geo = new STLLoader().parse(fileBuf);
      const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x8fb8ff }));
      lastObject = mesh;
      viewer.setObject(mesh);
      hideEmptyState();
    }
    $('btn-run').disabled = false;
    $('char-status').textContent = file.name + ' — đã tải, sẵn sàng kiểm tra';
    $('char-status').className = 'status ok';
    setStep(1);
  } catch (e) {
    $('char-status').textContent = 'Không tải được mô hình để kiểm tra hình học: ' + e.message;
    $('char-status').className = 'status bad';
    toast('Chỉ có kết quả kiểm tra cấu trúc file — hình học cần file load được.');
  }
}

function runChecks() {
  if (!lastObject && !lastGLBJson) { toast('Chưa có mô hình để kiểm tra.'); return; }
  const checks = [...(lastReport ? lastReport.checks : [])];
  // Check hình học từng mesh trong scene đã load.
  let meshes = 0, totalTris = 0, totalNan = 0, totalDegen = 0, missingNormal = 0, missingUV = 0;
  let skinnedMeshes = 0, unweightedTotal = 0, overOneTotal = 0, invalidJointTotal = 0;
  if (lastObject) {
    lastObject.traverse((o) => {
      if (!o.isMesh && !o.isSkinnedMesh) return;
      meshes++;
      const g = o.geometry;
      if (!g || !g.attributes.position) return;
      const pos = g.attributes.position.array;
      const idx = g.index ? g.index.array : null;
      const r = checkPositions(pos, idx);
      totalTris += r.triangleCount; totalNan += r.nanCount + r.infCount; totalDegen += r.degenerateTris;
      if (!g.attributes.normal) missingNormal++;
      if (!g.attributes.uv) missingUV++;
      if (o.isSkinnedMesh) {
        skinnedMeshes++;
        const w = g.attributes.skinWeight, j = g.attributes.skinIndex;
        if (w) {
          const joints = (lastGLBJson && lastGLBJson.skins && lastGLBJson.skins[0]) ? lastGLBJson.skins[0].joints.length : null;
          const sw = checkSkinWeights(w.array, j ? j.array : null, joints);
          unweightedTotal += sw.unweightedVerts; overOneTotal += sw.overOneVerts; invalidJointTotal += sw.invalidJoints;
        } else {
          unweightedTotal += g.attributes.position.count; // skinned mesh mà không có skinWeight
        }
      }
    });
  }
  const add = (id, label, status, detail) => checks.push({ id, label, status, detail });
  add('g-meshes', 'Mesh kiểm tra được', meshes > 0 ? 'pass' : 'fail', `${meshes} mesh(s), ${totalTris.toLocaleString('vi-VN')} tam giác.`);
  add('g-nan', 'Không có NaN / Infinity trong position', totalNan === 0 ? 'pass' : 'fail', `${totalNan} giá trị position không hợp lệ.`);
  add('g-degen', 'Không có tam giác suy biến', totalDegen === 0 ? 'pass' : 'warn', `${totalDegen} tam giác suy biến (đỉnh trùng / diện tích 0) trên ${totalTris.toLocaleString('vi-VN')} tam giác.`);
  add('g-normal', 'Mọi mesh đều có NORMAL', missingNormal === 0 ? 'pass' : 'warn', `${missingNormal}/${meshes} mesh thiếu NORMAL.`);
  add('g-uv', 'Mọi mesh đều có UV', missingUV === 0 ? 'pass' : 'warn', `${missingUV}/${meshes} mesh thiếu UV.`);
  if (skinnedMeshes > 0) {
    add('g-skin-unweighted', 'Mọi đỉnh rigged đều có skin weight', unweightedTotal === 0 ? 'pass' : 'fail', `${unweightedTotal} đỉnh có tổng weight = 0 trên ${skinnedMeshes} skinned mesh(es).`);
    add('g-skin-sum', 'Tổng weight mỗi đỉnh ≤ 1', overOneTotal === 0 ? 'pass' : 'warn', `${overOneTotal} đỉnh có tổng weight > 1.`);
    add('g-skin-joints', 'Chỉ số joint hợp lệ', invalidJointTotal === 0 ? 'pass' : 'fail', `${invalidJointTotal} weight trỏ tới joint không tồn tại.`);
  } else {
    add('g-skin', 'Mesh rigged', 'pass', 'Không có skinned mesh — không cần kiểm tra skin weight.');
  }
  // Check JSON glTF (nếu là GLB) + clip animation.
  if (lastGLBJson) for (const c of validateGLTFJson(lastGLBJson)) if (!checks.some((x) => x.id === c.id)) checks.push(c);
  const clipIssues = checkAnimationClips(lastAnimations);
  const clipFails = clipIssues.filter((i) => i.severity === 'fail').length;
  const clipWarns = clipIssues.filter((i) => i.severity === 'warn').length;
  add('g-clips', 'Clip animation không lỗi', clipFails === 0 && clipWarns === 0 ? 'pass' : clipFails > 0 ? 'fail' : 'warn',
    lastAnimations.length === 0 ? 'Không có clip nào trong file.' :
    `${lastAnimations.length} clip(s), ${clipFails} lỗi / ${clipWarns} cảnh báo.` + (clipIssues.length ? ' — ' + clipIssues.slice(0, 3).map((i) => i.clip + ': ' + i.detail).join(' | ') : ''));
  lastReport = buildValidatorReport(lastReport.file, checks, {
    stage: 'full',
    geometry: { meshes, skinnedMeshes, triangles: totalTris, nanValues: totalNan, degenerateTris: totalDegen, missingNormal, missingUV, unweightedVerts: unweightedTotal },
    clips: lastAnimations.map((a) => ({ name: a.name, duration: a.duration })),
  });
  renderReport('Đã chạy xong bộ check đầy đủ.');
  setStep(2);
  toast('Kết quả: ' + lastReport.summary.verdict);
}
function renderReport(note) {
  const r = lastReport;
  if (!r) return;
  const s = r.summary;
  const st = $('char-status');
  st.textContent = (lastFile ? lastFile.name + ' — ' : '') + s.verdict;
  st.className = 'status ' + (s.verdict === 'Đạt' ? 'ok' : s.verdict === 'Lỗi' ? 'bad' : '');
  const rows = r.checks.map((c) => `<tr><td>${c.label}</td><td>${statusBadge(c.status)}</td><td class="muted">${c.detail}</td></tr>`).join('');
  $('val-results').innerHTML = `
    <p class="muted">${note || ''}</p>
    <p>Kết quả: <b>${s.passes} đạt</b> · <b class="warn">${s.warnings} cảnh báo</b> · <b style="color:var(--bad)">${s.errors} lỗi</b></p>
    <p>Verdict: <b class="verdict-${s.verdict === 'Đạt' ? 'ok' : s.verdict === 'Lỗi' ? 'bad' : 'warn'}">${s.verdict}</b></p>
    <table class="check-table"><thead><tr><th>Kiểm tra</th><th>Kết quả</th><th>Chi tiết</th></tr></thead><tbody>${rows}</tbody></table>
    <p class="muted">${VALIDATOR_NOTE}</p>`;
  $('btn-export').disabled = false;
}
function downloadReport() {
  if (!lastReport || !lastFile) return;
  const blob = new Blob([JSON.stringify(lastReport, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = lastFile.name.replace(/\.[^.]+$/, '') + '-validation-report.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  setStep(3);
}
function init() {
  $('btn-what').addEventListener('click', () => $('what-box').classList.toggle('open'));
  $('btn-help').addEventListener('click', () => $('what-box').classList.toggle('open'));
  $('btn-import').addEventListener('click', () => $('file-input').click());
  $('btn-import2').addEventListener('click', () => $('file-input').click());
  $('file-input').addEventListener('change', (e) => handleFile(e.target.files[0]));
  $('btn-run').addEventListener('click', runChecks);
  $('btn-export').addEventListener('click', downloadReport);
  const rb = $('btn-reset-view');
  if (rb) rb.addEventListener('click', () => { if (viewer) viewer.resetCamera(); });
  const vp = $('viewport');
  if (vp) {
    ['dragenter', 'dragover'].forEach((ev) => vp.addEventListener(ev, (e) => { e.preventDefault(); }));
    vp.addEventListener('drop', (e) => { e.preventDefault(); handleFile(e.dataTransfer.files[0]); });
  }
  setStep(0);
}
if (typeof document !== 'undefined') init();
