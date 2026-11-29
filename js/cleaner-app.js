// cleaner-app.js — Mesh Cleaner (browser only).
// Kept approach from v1: removeDegenerate + GLTFExporter for the cleaned
// GLB. Extended with: pure-geometry measurement (js/mesh-geometry.js — no
// three import, same code the Node harness tests), isolated-vertex
// compaction, optional small-component removal, normals recompute, in-memory
// Undo, Original/Cleaned toggle, issue overlays (boundary / non-manifold /
// problem faces, capped at 2,000 per category), per-shell component review,
// and the retopology engine selector.
//
// ROUND 3 — matches the real 3DLabTools Mesh Cleaner (observed 2026-11-29):
// * NO WELD: duplicate positions are INFO (UV/normal seams, valid) and are
//   never merged. The old mergeVertices step is gone.
// * Boundary edges (edge used by exactly 1 triangle on WELDED topology)
//   replace the old raw-index "open edges". Analyzer counts open edges by
//   raw vertex index, so the two numbers differ (nv2: 23,072 vs 0) — normal.
// * A file with ANY skin is ANALYZE-ONLY: 0 safe fixes, Apply + export
//   disabled, "No cleanup needed" / "Analyze only (UNSUPPORTED)".
// * Apply is disabled whenever safe fixes = 0, even for a static file
//   (the original nv2 file has 0 safe fixes).
// Safe fixes = degenerate + zero-area faces + isolated verts (+ small
// component tris only when "Xóa mảnh nhỏ" is on). See countSafeFixes().
//
// Rules: GLB only, max 100 MB. Skinned meshes are MEASURED but never
// modified (cleaning must not break skin/animations). Multi-group
// (multi-material) meshes are measured only — their material groups are
// left untouched. Materials, textures and animations are preserved:
// cleaning touches geometry only; export re-exports the whole scene.
// The original file is never overwritten; Undo keeps original geometries
// in memory. Retopology (QuadriFlow / OpenVDB) does NOT run in the browser:
// the engine selector only records a choice in the clean plan.
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { loadCharacterFile } from './import.js';
import { Viewer } from './viewer.js';
import {
  analyzeGeometry, buildCleanPlan, componentOfFace, countSafeFixes,
  findProblemEdges, MAX_OVERLAY_PRIMITIVES,
} from './mesh-geometry.js';

const $ = (id) => document.getElementById(id);
const MAX_BYTES = 100 * 1024 * 1024; // 100 MB, as observed on the real tool

let viewer = null;
let model = null;
let fileName = '';
let animations = [];
let records = []; // per mesh: { mesh, name, skinned, multiGroup, originalGeo, cleanedGeo, before, after, skippedReason }
let view = 'original'; // 'original' | 'cleaned'
let cleanedApplied = false;
let overlayBudget = { open: 0, nonman: 0, prob: 0 };

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 4000);
}
const fmt = (n) => (n ?? 0).toLocaleString('en-US');

// --- geometry helpers (kept from v1, extended) -------------------------------
function removeDegenerate(geo) {
  if (!geo.index) return 0;
  const idx = geo.index.array;
  const pos = geo.attributes.position;
  const keep = [];
  let removed = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i], b = idx[i + 1], c = idx[i + 2];
    if (a === b || b === c || a === c) { removed++; continue; }
    const ax = pos.getX(a), ay = pos.getY(a), az = pos.getZ(a);
    const bx = pos.getX(b), by = pos.getY(b), bz = pos.getZ(b);
    const cx = pos.getX(c), cy = pos.getY(c), cz = pos.getZ(c);
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const crx = uy * vz - uz * vy, cry = uz * vx - ux * vz, crz = ux * vy - uy * vx;
    if (Math.hypot(crx, cry, crz) < 1e-12) { removed++; continue; }
    keep.push(a, b, c);
  }
  geo.setIndex(keep);
  return removed;
}

// Drop vertices no face references, remapping EVERY attribute so skin
// weights, UVs, colors and normals survive the compaction.
function compactGeometry(geo) {
  if (!geo.index) return 0;
  const idx = geo.index.array;
  const n = geo.attributes.position.count;
  const used = new Uint8Array(n);
  for (let i = 0; i < idx.length; i++) used[idx[i]] = 1;
  const remap = new Int32Array(n).fill(-1);
  let kept = 0;
  for (let i = 0; i < n; i++) if (used[i]) remap[i] = kept++;
  const removed = n - kept;
  if (!removed) return 0;
  const newIndex = new Uint32Array(idx.length);
  for (let i = 0; i < idx.length; i++) newIndex[i] = remap[idx[i]];
  geo.setIndex(new THREE.BufferAttribute(newIndex, 1));
  for (const name of Object.keys(geo.attributes)) {
    const attr = geo.attributes[name];
    const out = new attr.array.constructor(kept * attr.itemSize);
    for (let i = 0; i < n; i++) {
      if (remap[i] < 0) continue;
      for (let k = 0; k < attr.itemSize; k++) out[remap[i] * attr.itemSize + k] = attr.array[i * attr.itemSize + k];
    }
    geo.setAttribute(name, new THREE.BufferAttribute(out, attr.itemSize));
  }
  // Morph targets index vertices by position — a weld changes the count, so
  // they cannot survive cleaning. Drop them rather than export corrupt data.
  if (geo.morphAttributes && Object.keys(geo.morphAttributes).length) {
    geo.morphAttributes = {};
    geo.morphTargetsRelative = false;
  }
  return removed;
}

// Drop faces belonging to components with < minTris triangles.
function removeSmallComponents(geo, minTris = 4) {
  if (!geo.index) return { faces: 0, components: 0 };
  const pos = geo.attributes.position.array;
  const idx = geo.index.array;
  const { faceComponent, sizes } = componentOfFace(pos, idx);
  const small = new Set();
  sizes.forEach((s, id) => { if (s < minTris) small.add(id); });
  if (!small.size) return { faces: 0, components: 0 };
  const keep = [];
  let faces = 0;
  for (let t = 0; t < idx.length / 3; t++) {
    if (small.has(faceComponent[t])) { faces++; continue; }
    keep.push(idx[t * 3], idx[t * 3 + 1], idx[t * 3 + 2]);
  }
  geo.setIndex(keep);
  return { faces, components: small.size };
}

function analyzeMeshGeometry(geo) {
  const pos = geo.attributes.position.array;
  const idx = geo.index ? geo.index.array : null;
  const uv = geo.attributes.uv ? geo.attributes.uv.array : undefined;
  return analyzeGeometry(pos, idx, uv ? { uv } : {});
}

function countStats(obj) {
  let tris = 0, verts = 0;
  obj.traverse((o) => {
    if (o.isMesh && o.geometry) {
      const g = o.geometry;
      verts += g.attributes.position ? g.attributes.position.count : 0;
      tris += (g.index ? g.index.count : (g.attributes.position?.count || 0)) / 3;
    }
  });
  return { tris: Math.round(tris), verts };
}

function aggregate(recs, key) {
  const sum = { verts: 0, tris: 0, duplicateVerts: 0, degenerateFaces: 0, zeroAreaFaces: 0,
    nonManifoldEdges: 0, openEdges: 0, boundaryEdges: 0, isolatedVerts: 0, isolatedFaces: 0,
    components: 0, smallComponents: 0, smallComponentTris: 0, uvSeams: 0, uvSeamVerts: 0 };
  let uvKnown = false;
  for (const r of recs) {
    const a = r[key];
    if (!a) continue;
    for (const k of Object.keys(sum)) sum[k] += a[k] || 0;
    if (a.uvSeams !== null && a.uvSeams !== undefined) uvKnown = true;
  }
  if (!uvKnown) sum.uvSeams = null;
  return sum;
}

// Round 3 gates (same rules as the real tool):
// * analyze-only: the file contains ANY skinned mesh -> measure only, never
//   clean. 0 safe fixes, Apply + export disabled.
// * otherwise Apply is enabled only when safe fixes > 0 (degenerate /
//   zero-area faces + isolated verts, + small-component tris when the
//   "Xóa mảnh nhỏ" checkbox is on). Duplicate positions are INFO and never
//   count; boundary edges are never auto-fixed.
function isAnalyzeOnly() {
  return records.some((r) => r.skinned);
}
function currentSafeFixes(before) {
  if (isAnalyzeOnly()) return 0;
  return countSafeFixes(before, { removeSmallComponents: $('opt-small').checked });
}
function refreshCleanGate() {
  const before = aggregate(records, 'before');
  const safe = currentSafeFixes(before);
  $('btn-clean').disabled = !model || safe === 0;
  if (!cleanedApplied) $('btn-export-cleaned').disabled = true;
  return safe;
}

// --- rendering ---------------------------------------------------------------
function renderAssetInfo(stats) {
  const mb = (stats.size / (1024 * 1024)).toFixed(2);
  $('asset-info').innerHTML =
    `<span class="kv">Tên<b>${stats.name}</b></span><br>` +
    `<span class="kv">Kích thước<b>${mb} MB</b></span><br>` +
    `<span class="kv">Mesh<b>${stats.meshes} (${stats.skinnedMeshes} skinned)</b></span><br>` +
    `<span class="kv">Tam giác<b>${fmt(stats.tris)}</b></span><br>` +
    `<span class="kv">Đỉnh<b>${fmt(stats.verts)}</b></span><br>` +
    `<span class="kv">Cao<b>${stats.height.toFixed(2)} m</b></span>`;
}

function issueRows(a) {
  const row = (label, before, after) => {
    const cls = after === 0 ? 'good' : (after < before ? '' : 'bad');
    return `<tr><td>${label}</td><td>${fmt(before)}</td><td class="${cls}">${fmt(after)}</td></tr>`;
  };
  return `<table class="clean-table"><tr><th>Vấn đề</th><th>Trước</th><th>Sau</th></tr>` +
    row('Đỉnh trùng vị trí (INFO — UV/normal seams, hợp lệ)', a.before.duplicateVerts, a.after.duplicateVerts) +
    row('Tam giác suy biến', a.before.degenerateFaces, a.after.degenerateFaces) +
    row('Mặt diện tích 0', a.before.zeroAreaFaces, a.after.zeroAreaFaces) +
    row('Boundary edges', a.before.boundaryEdges, a.after.boundaryEdges) +
    row('Cạnh non-manifold', a.before.nonManifoldEdges, a.after.nonManifoldEdges) +
    row('Đỉnh cô lập', a.before.isolatedVerts, a.after.isolatedVerts) +
    row('Mảnh nhỏ (< 4 tris)', a.before.smallComponents, a.after.smallComponents) +
    (a.before.uvSeams === null ? '' : row('Đường nối UV', a.before.uvSeams, a.after.uvSeams)) +
    `<tr><td>Thành phần (components)</td><td>${fmt(a.before.components)}</td><td>${fmt(a.after.components)}</td></tr>` +
    `<tr><td>Đỉnh / Tam giác</td><td>${fmt(a.before.verts)} / ${fmt(a.before.tris)}</td><td>${fmt(a.after.verts)} / ${fmt(a.after.tris)}</td></tr>` +
    `</table>` +
    `<p class="muted">Boundary edges đếm theo topology (đã gộp đỉnh trùng vị trí). Analyzer đếm "open edges" theo chỉ số đỉnh nên số đó khác số này là bình thường — ví dụ nv2: Analyzer 23,072 vs Cleaner boundary 0. Đỉnh trùng vị trí là thông tin (seam), không phải lỗi cần sửa.</p>`;
}

function renderResults() {
  const before = aggregate(records, 'before');
  const after = cleanedApplied ? aggregate(records, 'after') : null;
  const analyzeOnly = isAnalyzeOnly();
  const safe = currentSafeFixes(before);
  if (!after) {
    const status = analyzeOnly
      ? `<p class="warn">Analyze only (UNSUPPORTED) — file có skin: chỉ đo, không sửa. No cleanup needed.</p>`
      : safe === 0
        ? `<p class="muted">No cleanup needed — 0 sửa an toàn (đỉnh trùng vị trí là thông tin, boundary edges không tự sửa).</p>`
        : `<p class="muted">Hãy nhập một GLB để xem những gì có thể sửa an toàn.</p>`;
    $('clean-results').innerHTML = status +
      issueRows({ before, after: before }).replaceAll('Sau', 'Sau (chưa làm sạch)') +
      `<p class="muted">Sửa an toàn: <b>${fmt(safe)}</b> (mặt suy biến/diện tích 0 + đỉnh cô lập` +
      ($('opt-small').checked ? ' + mảnh nhỏ' : '') + `).</p>`;
    return;
  }
  const skipped = records.filter((r) => r.skippedReason).map((r) => r.name).join(', ');
  $('clean-results').innerHTML = issueRows({ before, after }) +
    `<p class="muted">Đã gỡ ` +
    `${fmt(before.degenerateFaces + before.zeroAreaFaces - after.degenerateFaces - after.zeroAreaFaces)} mặt suy biến/diện tích 0, ` +
    `${fmt(before.isolatedVerts - after.isolatedVerts)} đỉnh cô lập. ` +
    `Đỉnh trùng vị trí được giữ nguyên (thông tin seam, không hàn).</p>` +
    (skipped ? `<p class="warn">Không đụng tới: ${skipped} — ${records.find((r) => r.skippedReason)?.skippedReason || ''}</p>` : '') +
    `<p class="muted">Vật liệu, texture và hoạt ảnh được giữ nguyên. Có thể Undo.</p>`;
}

function renderPlan() {
  const before = aggregate(records, 'before');
  const rows = buildCleanPlan(before);
  const engine = $('sel-engine').selectedOptions[0]?.textContent || '';
  const analyzeOnly = isAnalyzeOnly();
  const safe = currentSafeFixes(before);
  $('clean-plan').innerHTML =
    (analyzeOnly
      ? `<p class="warn">Analyze only (UNSUPPORTED) — file có skin: chỉ đo, không sửa. Sửa an toàn: 0.</p>`
      : `<p class="muted">Sửa an toàn: <b>${fmt(safe)}</b> — đỉnh trùng vị trí là thông tin (không tính), boundary edges không tự sửa.</p>`) +
    rows.map((r) =>
    `<div class="plan-row"><span>${r.label}${r.count === null ? '' : ` — <b>${fmt(r.count)}</b>`}</span>` +
    `<span class="${r.fixable ? '' : 'fix-no'}">${r.fixable ? 'Tự sửa' : 'Xem tay'}</span></div>` +
    `<div class="plan-row" style="border:0;padding-top:0"><span class="muted">${r.action}</span></div>`).join('') +
    `<p class="muted" style="margin-top:8px">Engine retopology đã chọn: ${engine}. ` +
    `Đây chỉ là lựa chọn trong giao diện — trình duyệt không chạy QuadriFlow / OpenVDB thật, ` +
    `nên không có file retopology nào được tạo ở đây.</p>`;
}

function setStep(n, state) {
  const el = $(`step-${n}`);
  if (el) el.className = `step ${state}`; // done | active | (none)
}

// --- overlays (ĐÁNH DẤU) ------------------------------------------------------
function clearMarkers() {
  for (const r of records) {
    const m = r.mesh.userData.markers;
    if (!m) continue;
    for (const o of Object.values(m)) if (o) { r.mesh.remove(o); o.geometry?.dispose?.(); }
    r.mesh.userData.markers = null;
  }
  overlayBudget = { open: 0, nonman: 0, prob: 0 };
}

function lineSegments(pairs, positions, color) {
  const arr = new Float32Array(pairs.length * 6);
  pairs.forEach(([a, b], i) => {
    arr[i * 6] = positions[a * 3]; arr[i * 6 + 1] = positions[a * 3 + 1]; arr[i * 6 + 2] = positions[a * 3 + 2];
    arr[i * 6 + 3] = positions[b * 3]; arr[i * 6 + 4] = positions[b * 3 + 1]; arr[i * 6 + 5] = positions[b * 3 + 2];
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
  return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color }));
}

function rebuildMarkers() {
  clearMarkers();
  for (const r of records) {
    const geo = r.mesh.geometry;
    if (!geo?.attributes?.position) continue;
    const pos = geo.attributes.position.array;
    const idx = geo.index ? geo.index.array : null;
    const { boundaryEdges, nonManifoldEdges, problemFaces } = findProblemEdges(pos, idx);
    const markers = {};
    const take = (list, budgetKey) => {
      const room = MAX_OVERLAY_PRIMITIVES - overlayBudget[budgetKey];
      const slice = list.slice(0, Math.max(0, room));
      overlayBudget[budgetKey] += slice.length;
      return slice;
    };
    const open = take(boundaryEdges, 'open');
    if (open.length) markers.open = lineSegments(open, pos, 0xf08c00);
    const nonman = take(nonManifoldEdges, 'nonman');
    if (nonman.length) markers.nonman = lineSegments(nonman, pos, 0xe03131);
    const prob = take(problemFaces, 'prob');
    if (prob.length) {
      const pg = new THREE.BufferGeometry();
      pg.setAttribute('position', new THREE.BufferAttribute(pos.slice(), 3));
      const pidx = new Uint32Array(prob.length * 3);
      prob.forEach((t, i) => {
        pidx[i * 3] = idx ? idx[t * 3] : t * 3;
        pidx[i * 3 + 1] = idx ? idx[t * 3 + 1] : t * 3 + 1;
        pidx[i * 3 + 2] = idx ? idx[t * 3 + 2] : t * 3 + 2;
      });
      pg.setIndex(new THREE.BufferAttribute(pidx, 1));
      markers.prob = new THREE.Mesh(pg, new THREE.MeshBasicMaterial({ color: 0xe03131, wireframe: true, transparent: true, opacity: 0.9 }));
    }
    for (const o of Object.values(markers)) { o.raycast = () => {}; r.mesh.add(o); }
    r.mesh.userData.markers = markers;
  }
  applyMarkerVisibility();
}

function applyMarkerVisibility() {
  for (const r of records) {
    const m = r.mesh.userData.markers;
    if (!m) continue;
    if (m.open) m.open.visible = $('mk-open').checked;
    if (m.nonman) m.nonman.visible = $('mk-nonman').checked;
    if (m.prob) m.prob.visible = $('mk-prob').checked;
  }
}

function applyGeomView() {
  const mode = $('sel-geomview').value;
  for (const r of records) {
    const a = view === 'cleaned' && r.after ? r.after : r.before;
    const hasIssues = a && !a.clean;
    r.mesh.visible = mode === 'all' ? true : mode === 'issues' ? hasIssues : !hasIssues;
  }
}

// --- import / clean / export ---------------------------------------------------
async function onImport(file) {
  if (!/\.glb$/i.test(file.name)) { toast('Mesh Cleaner chỉ nhận file .glb'); return; }
  if (file.size > MAX_BYTES) { toast('File vượt quá 100 MB'); return; }
  try {
    const { object, stats, animations: anims } = await loadCharacterFile(file);
    model = object;
    animations = anims || [];
    model.animations = animations; // keep clips on the scene so export preserves them
    fileName = file.name.replace(/\.glb$/i, '');
    records = [];
    model.traverse((o) => {
      if (!o.isMesh || !o.geometry) return;
      const skinned = !!o.isSkinnedMesh;
      const multiGroup = (o.geometry.groups?.length || 0) > 1;
      const before = analyzeMeshGeometry(o.geometry);
      records.push({
        mesh: o, name: o.name || '(mesh)', skinned, multiGroup,
        originalGeo: o.geometry.clone(), cleanedGeo: null, before, after: null,
        skippedReason: skinned ? 'skinned mesh — chỉ đo, không sửa để giữ skin/hoạt ảnh'
          : multiGroup ? 'đa vật liệu (nhiều group) — chỉ đo, giữ nguyên group vật liệu' : null,
      });
    });
    cleanedApplied = false;
    view = 'original';
    viewer.setObject(model);
    $('empty-state').style.display = 'none';
    $('char-status').textContent = `${file.name} · ${fmt(stats.tris)} tris`;
    $('char-status').className = 'status ok';
    renderAssetInfo(stats);
    renderResults();
    renderPlan();
    rebuildMarkers();
    applyGeomView();
    $('btn-review').disabled = false;
    $('sel-engine').disabled = false;
    $('btn-export-retopo').disabled = isAnalyzeOnly();
    $('tb-cleaned').disabled = true;
    $('btn-undo').disabled = true;
    // Round 3 gate: Apply (+ cleaned export) stay disabled in analyze-only
    // mode and whenever safe fixes = 0 — even for a static file with 0
    // errors. Export is only enabled after a successful Apply.
    $('btn-export-cleaned').disabled = true;
    refreshCleanGate();
    $('tb-original').classList.add('on');
    $('tb-cleaned').classList.remove('on');
    setStep(1, 'done'); setStep(2, 'active'); setStep(3, ''); setStep(4, '');
    toast(isAnalyzeOnly()
      ? `Đã nhập ${file.name} — file có skin: Analyze only (UNSUPPORTED), chỉ đo, không sửa. No cleanup needed.`
      : `Đã nhập ${file.name} — ${fmt(stats.tris)} tris, ${records.length} mesh. Xem kết quả đo ở cột phải.`);
  } catch (err) {
    toast(`Không mở được file: ${err.message}`);
  }
}

function applyClean() {
  if (!model) return;
  // Round 3 gates (defense in depth — the button is already disabled):
  // analyze-only files are never cleaned, and there is nothing to apply
  // when safe fixes = 0.
  if (isAnalyzeOnly()) { toast('Analyze only (UNSUPPORTED) — file có skin, chỉ đo, không sửa.'); return; }
  const safe = currentSafeFixes(aggregate(records, 'before'));
  if (safe === 0) { toast('No cleanup needed — 0 sửa an toàn, không có gì để áp dụng.'); return; }
  const doNormals = $('opt-normals').checked;
  const doIsolated = $('opt-isolated').checked;
  const doSmall = $('opt-small').checked;
  let degen = 0, isoRemoved = 0, smallFaces = 0, smallComps = 0, skipped = 0;
  for (const r of records) {
    if (r.skippedReason) { skipped++; r.after = r.before; continue; }
    // NO WELD (Round 3): duplicate positions are INFO (UV/normal seams)
    // and are preserved — the old mergeVertices step is gone. Only
    // degenerate/zero-area faces, isolated verts and (optionally) small
    // components are removed.
    const geo = r.originalGeo.clone();
    degen += removeDegenerate(geo);
    if (doSmall) {
      const s = removeSmallComponents(geo, 4);
      smallFaces += s.faces; smallComps += s.components;
    }
    if (doIsolated) isoRemoved += compactGeometry(geo);
    if (doNormals) geo.computeVertexNormals();
    r.cleanedGeo = geo;
    r.mesh.geometry = geo;
    r.after = analyzeMeshGeometry(geo);
  }
  cleanedApplied = true;
  view = 'cleaned';
  $('tb-cleaned').disabled = false;
  $('btn-undo').disabled = false;
  $('btn-export-cleaned').disabled = false;
  $('tb-cleaned').classList.add('on');
  $('tb-original').classList.remove('on');
  renderResults();
  renderPlan();
  rebuildMarkers();
  applyGeomView();
  setStep(2, 'done'); setStep(3, 'done'); setStep(4, 'active');
  toast(`Đã làm sạch: gỡ ${fmt(degen)} mặt suy biến, ${fmt(isoRemoved)} đỉnh cô lập` +
    (doSmall ? `, ${fmt(smallFaces)} mặt thuộc ${fmt(smallComps)} mảnh nhỏ` : '') +
    `. Đỉnh trùng vị trí được giữ nguyên (thông tin seam).` +
    (skipped ? ` — ${skipped} mesh skinned/đa vật liệu không đụng tới.` : ''));
}

function undoClean() {
  if (!cleanedApplied) return;
  for (const r of records) {
    r.mesh.geometry = r.originalGeo;
    r.after = null;
  }
  cleanedApplied = false;
  view = 'original';
  $('tb-original').classList.add('on');
  $('tb-cleaned').classList.remove('on');
  $('tb-cleaned').disabled = true;
  $('btn-undo').disabled = true;
  $('btn-export-cleaned').disabled = true; // nothing cleaned to export anymore
  renderResults();
  renderPlan();
  rebuildMarkers();
  applyGeomView();
  setStep(3, ''); setStep(4, '');
  toast('Đã hoàn tác — đang xem bản gốc.');
}

function setView(v) {
  if (!model) return;
  if (v === 'cleaned' && !cleanedApplied) { toast('Hãy bấm “Áp dụng làm sạch” trước.'); return; }
  view = v;
  for (const r of records) r.mesh.geometry = v === 'cleaned' && r.cleanedGeo ? r.cleanedGeo : r.originalGeo;
  $('tb-original').classList.toggle('on', v === 'original');
  $('tb-cleaned').classList.toggle('on', v === 'cleaned');
  rebuildMarkers();
  applyGeomView();
}

async function exportCleaned() {
  if (!model) return;
  if (!cleanedApplied) { toast('Hãy bấm “Áp dụng làm sạch” trước — file hiện tại chưa được làm sạch.'); return; }
  try {
    const out = await new GLTFExporter().parseAsync(model, { binary: true });
    const blob = new Blob([out], { type: 'model/gltf-binary' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${fileName}-cleaned.glb`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    setStep(4, 'done');
    toast('Đã xuất GLB đã làm sạch. Nguồn không bị ghi đè.');
  } catch (err) {
    toast(`Không xuất được: ${err.message}`);
  }
}

function reviewComponents() {
  if (!records.length) return;
  const lines = records.map((r) => {
    const geo = r.mesh.geometry;
    const pos = geo.attributes.position.array;
    const idx = geo.index ? geo.index.array : null;
    const { sizes, count } = componentOfFace(pos, idx);
    const small = sizes.filter((s) => s < 4).length;
    const top = sizes.slice(0, 5).map(fmt).join(', ');
    return `<div class="plan-row"><span><b>${r.name}</b> — ${fmt(count)} shell, lớn nhất ${fmt(sizes[0] || 0)} tris, ${fmt(small)} mảnh nhỏ</span></div>` +
      `<div class="plan-row" style="border:0;padding-top:0"><span class="muted">Top shell: ${top}${r.skippedReason ? ` · ${r.skippedReason}` : ''}</span></div>`;
  }).join('');
  $('review-result').innerHTML = lines +
    `<p class="muted">Mỗi shell được xử lý riêng; shell bị loại giữ nguyên, vấn đề có sẵn của chúng không được sửa. ` +
    `Ứng viên retopology tốt nhất theo số đo: QuadriFlow — cần con người xem xét trước khi chấp nhận.</p>`;
  toast('Đã xem xét các thành phần — kết quả ở cột phải.');
}

// --- init ----------------------------------------------------------------------
function init() {
  viewer = new Viewer($('viewport'));
  const openFile = () => $('file-input').click();
  $('btn-import').onclick = openFile;
  $('btn-import2').onclick = openFile;
  $('btn-upload').onclick = openFile;
  $('file-input').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) onImport(f); e.target.value = ''; });
  $('btn-what').onclick = () => $('what-box').classList.toggle('open');
  $('btn-help').onclick = () => $('what-box').classList.toggle('open');
  $('btn-lang').onclick = () => toast('Bản clone demo — giao diện tiếng Việt.');
  $('btn-clean').onclick = applyClean;
  $('btn-undo').onclick = undoClean;
  $('btn-review').onclick = reviewComponents;
  $('btn-export-cleaned').onclick = exportCleaned;
  $('btn-export-retopo').onclick = () => {
    const engine = $('sel-engine').selectedOptions[0]?.textContent || '';
    renderPlan();
    toast(`Retopology chưa chạy được trong trình duyệt: “${engine}” chỉ ghi vào kế hoạch. ` +
      `Xuất GLB retopology cần chạy engine thật (QuadriFlow / OpenVDB) ngoài trình duyệt.`);
  };
  $('sel-engine').addEventListener('change', renderPlan);
  // "Xóa mảnh nhỏ" changes the safe-fix count, so the Apply gate and the
  // plan must refresh when it is toggled.
  $('opt-small').addEventListener('change', () => { refreshCleanGate(); renderResults(); renderPlan(); });
  $('tb-original').onclick = () => setView('original');
  $('tb-cleaned').onclick = () => setView('cleaned');
  $('tb-fit').onclick = () => viewer.fitModel();
  $('tb-grid').onclick = (e) => { const on = !e.currentTarget.classList.contains('on'); e.currentTarget.classList.toggle('on', on); viewer.setGrid(on); };
  $('tb-axes').onclick = (e) => { const on = !e.currentTarget.classList.contains('on'); e.currentTarget.classList.toggle('on', on); viewer.setAxes(on); };
  $('sel-display').addEventListener('change', (e) => viewer.setDisplayMode(e.target.value));
  $('sel-geomview').addEventListener('change', applyGeomView);
  for (const id of ['mk-open', 'mk-nonman', 'mk-prob']) $(id).addEventListener('change', applyMarkerVisibility);
}
document.addEventListener('DOMContentLoaded', init);
