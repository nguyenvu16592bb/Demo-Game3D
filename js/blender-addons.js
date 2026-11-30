// blender-addons.js — Trang Blender Addons: Auto-Rig Pro (Full $50 mô phỏng
// viết lại) / Rigify / CloudRig. Chạy local trong trình duyệt.
// TRUNG THỰC: đây là mô phỏng viết lại từ đầu theo danh sách tính năng
// công khai của ARP — KHÔNG phải code gốc của ARP (code đóng, trả phí).
// ARP thật chạy trong Blender, mua chính thức trên Superhive.
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { Viewer } from '../js/viewer.js';
import { loadCharacterFile } from '../js/import.js';
import { generateRig, checkNeckHeadGeometry } from '../js/rig.js';
import { computeNeckAutofix } from '../js/neck-autofix.js';
import { normalizeMeshTransforms, characterWorldBBox, collectCharacterMeshes, computeSkinForCharacter, bindRealBones } from '../js/auto-rig.js';
import { autoMap } from '../js/mapping.js';
import { generateProceduralClip, PACKS } from '../js/packs.js';
import { ArpProgress, sleep } from '../js/arp-progress.js';
import { autoPlaceMarkers, guessMarkers, buildArpRig, moveMarker, measureSmartRig } from '../js/arp-smart.js';
import { ARP_MODULES, ARP_PRESETS, buildCreatureRig, buildQuadrupedRig } from '../js/arp-modular.js';
import { HAND_POSES, fingerAngles, handCurlScore, footRoll, ikFkBlend, threeBoneIkQuadruped, stretchyLimb, squashStretch } from '../js/arp-ikfk.js';
import { FACIAL_BONES, applyExpression, lookAt, measureFacialRig } from '../js/arp-facial.js';
import { REMAP_SOURCES, sourceJoints, buildRemapTable, remapClip, remapOffset, quickRigConvert } from '../js/arp-remap.js';
import { ENGINE_PRESETS, buildBlenderExportScript, measureExport } from '../js/arp-export.js';
import { measureSkinning } from '../js/arp-skin.js';
import { SECONDARY_MODES, applySecondary, autoAPose, squashStretchMeasure } from '../js/arp-secondary.js';
import { buildCustomRigDefinition, setBoneShape, childOfSwitch, multiCharacterScene, uiTheme } from '../js/arp-custom.js';
import { generateRigifyRig, compareArpVsRigify } from '../js/arp-rigify.js';
import { ARP_PRICES, LITE_VS_FULL, TOOL_COMPARE, recommend, INTEGRATION_PATHS, editionSummary } from '../js/arp-compare.js';
import { FREE_PIPELINE_STEPS, simulatePipelineStep, pipelineSummary } from '../js/arp-pipeline.js';
import { PUPPET_INFO, buildPuppetRig, puppetRigTimeCheck, changeLimbType, silhouetteCue, autoSkin, addLimbAfterSkin, generatePuppetClip, motionPath, pinMotionPath, onionSkin, monitorDeformation, scaleVisualization, quickRigCheck, rigifyConvert, mergeSkeletons, stickTo, PUPPET_COMPARE, PUPPET_WHEN } from '../js/puppet-studio.js';
import { rmLibraryStats, rmSearchClips, rmPreviewClip, rmApplyClip, rmFavAdd, rmFavRemove, rmFavList } from '../js/realmotion-library.js';
import { rmTweakClip, rmBlendClips, rmReverseClip, rmSmoothClip } from '../js/realmotion-viewport.js';
import { rmApplyFootLock } from '../js/realmotion-footlock.js';
import { rmIkFkSnap, rmBakeIkFk } from '../js/realmotion-ikfk.js';
import { rmStripTimer } from '../js/realmotion-striptimer.js';
import { rmRetargetFrom, rmRetargetCascadeur, rmDetectSourceRig } from '../js/realmotion-retarget.js';
import { rmDummyCharacters, rmApplyClipToDummy } from '../js/realmotion-dummy.js';
import { REALMOTION_INFO, REALMOTION_COMPARE, rmPipelineSteps } from '../js/realmotion-compare.js';
import { ADDON_CATALOG, defaultAddonState, filterAddons, countLockedPanels, addonById, buildManifest, parseManifest } from '../js/addonmgr-catalog.js';
import { readAddonFile } from '../js/addonmgr-blinfo.js';
import { buildBlenderInstallScript } from '../js/addonmgr-script.js';

const $ = (id) => document.getElementById(id);
const viewer = new Viewer($('ba-viewport'));
const Prog = new ArpProgress($('ba-progress-host'));
const MGR_KEY = 'blender-addons-manager-v1';
const S = {
  file: null, object: null, stats: null, height: 1,
  rig: null, arpRig: null, markers: null, rigPos: [], segments: [],
  edition: 'full', clip: null, boneMap: null, playing: false,
  puppetRig: null, puppetSkin: null, puppetPath: null,
  rmClip: null, rmFav: [], rmDummy: null,
  mgrState: loadMgrState(), customAddons: [],
};
function loadMgrState() {
  try {
    const raw = localStorage.getItem(MGR_KEY);
    if (!raw) return defaultAddonState();
    const data = JSON.parse(raw);
    const st = defaultAddonState();
    for (const a of ADDON_CATALOG) if (data[a.id]) st[a.id] = { enabled: data[a.id].enabled !== false, installed: data[a.id].installed === true };
    return st;
  } catch { return defaultAddonState(); }
}
function saveMgrState() {
  try { localStorage.setItem(MGR_KEY, JSON.stringify(S.mgrState)); } catch { /* localStorage không có — trạng thái chỉ trong phiên */ }
}
const fmt = (n, d = 2) => (typeof n === 'number' ? n.toFixed(d) : String(n));
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
function setStatus(t) { $('ba-status').textContent = t; }
function setResult(id, html) { $(id).innerHTML = html; }
function table(rows) {
  return '<table><tr><th>' + rows[0].join('</th><th>') + '</th></tr>' + rows.slice(1).map((r) => '<tr><td>' + r.join('</td><td>') + '</td></tr>').join('') + '</table>';
}
function downloadText(text, filename, mime = 'text/plain') {
  const blob = new Blob([text], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------- import + rig ----------
async function importAndRig(file) {
  const t0 = performance.now();
  Prog.start('Nhập nhân vật', { cancellable: true });
  const cancelled = () => Prog.cancelled;
  try {
    Prog.step('Đọc file GLB/FBX…', 0.05);
    const { object, stats } = await loadCharacterFile(file);
    S.file = file; S.object = object; S.stats = stats;
    S.height = stats.height || 1;
    viewer.setObject(object);
    setStatus(`${stats.name} — ${stats.tris.toLocaleString()} tris · ${stats.verts.toLocaleString()} verts · cao ${fmt(S.height)} m`);
    await sleep(0);
    if (cancelled()) { Prog.finish('Đã hủy.'); return false; }
    const box = new THREE.Box3().setFromObject(object);
    const cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2, feetY = box.min.y;
    const toRig = (p) => [p[0] - cx, p[1] - feetY, p[2] - cz];
    const rigPos = (stats.positions || []).map(toRig);
    Prog.step('Kiểm tra cổ/đầu…', 0.15);
    let neck = checkNeckHeadGeometry(rigPos, S.height);
    if (!neck.usable) {
      Prog.step('Cổ thiếu hình học — tự sửa cổ…', 0.2);
      const fix = computeNeckAutofix(rigPos, S.height);
      if (!fix.ok) { Prog.finish('Cổ không sửa được: ' + fix.reason); return false; }
      // Thêm hình học cổ (mirror addNeckFixMesh của advanced-animation).
      const geo = new THREE.BufferGeometry();
      const pos = new Float32Array(fix.vertices.length * 3);
      fix.vertices.forEach((p, i) => {
        pos[i * 3] = p[0] + cx; pos[i * 3 + 1] = p[1] + feetY; pos[i * 3 + 2] = p[2] + cz;
      });
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setIndex(fix.indices);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x888888 }));
      mesh.name = 'NeckAutofix';
      object.add(mesh);
      object.updateMatrixWorld(true);
      neck = checkNeckHeadGeometry(rigPos.concat(fix.vertices), S.height);
      if (!neck.usable) { Prog.finish('Đã sửa cổ nhưng vẫn chưa đủ đỉnh.'); return false; }
      Prog.step(`Đã tự sửa cổ (+${fix.addedVerts} đỉnh)`, 0.25);
    }
    await sleep(0);
    if (cancelled()) { Prog.finish('Đã hủy.'); return false; }
    Prog.step('Bake transform + tạo xương Standard 64…', 0.35);
    normalizeMeshTransforms(object);
    const rig0 = generateRig('standard64', S.height);
    const bbox = characterWorldBBox(object);
    const rigOffset = [bbox.center[0], bbox.min[1], bbox.center[2]];
    S.rig = { ...rig0, joints: rig0.joints.map((j) => ({ ...j, position: [j.position[0] + rigOffset[0], j.position[1] + rigOffset[1], j.position[2] + rigOffset[2]] })) };
    S.rigPos = rigPos;
    // ARP rig từ Smart (mặc định) + bind xương THREE thật để phát clip.
    S.markers = autoPlaceMarkers(S.height);
    S.arpRig = buildArpRig(S.markers, S.height);
    const worldJoints = S.arpRig.joints.filter((j) => j.kind === 'deform').map((j) => ({ name: j.name, parent: j.parent, position: [j.position[0] + rigOffset[0], j.position[1] + rigOffset[1], j.position[2] + rigOffset[2]] }));
    viewer.setRigOverlay(worldJoints, S.height);
    viewer.setRigOverlayVisible(true);
    const byName = new Map(S.arpRig.joints.map((j) => [j.name, j]));
    S.segments = S.arpRig.joints.filter((j) => j.kind === 'deform' && j.parent && byName.has(j.parent)).map((j) => ({ a: byName.get(j.parent).position, b: j.position }));
    await sleep(0);
    if (cancelled()) { Prog.finish('Đã hủy.'); return false; }
    Prog.step('Tính trọng số da (Bone Heat)…', 0.45);
    const meshes = collectCharacterMeshes(object);
    const perMeshSkin = await computeSkinForCharacter(meshes, worldJoints, { smoothPasses: 2 }, (done, total, name) => {
      Prog.step(`Bone Heat — ${name}…`, 0.45 + 0.35 * (done / Math.max(total, 1)));
    });
    const totalUnweighted = perMeshSkin.reduce((a, s) => a + s.unweighted, 0);
    await sleep(0);
    if (cancelled()) { Prog.finish('Đã hủy.'); return false; }
    Prog.step('Bind da vào xương…', 0.85);
    const bindRes = bindRealBones(object, worldJoints, perMeshSkin);
    S.skeleton = bindRes.skeleton;
    S.boneByName = {};
    for (const b of bindRes.bones) S.boneByName[b.name] = b;
    viewer.setSkeletonVisible(true);
    const mapRes = autoMap(worldJoints.map((j) => j.name));
    S.mapping = mapRes.map;
    const CLIP_KEY_TO_ROLE = { hips: 'hips', spine: 'spine', head: 'head', armL: 'upperArmL', armR: 'upperArmR', legL: 'thighL', legR: 'thighR' };
    S.playBoneMap = {};
    for (const [key, role] of Object.entries(CLIP_KEY_TO_ROLE)) {
      const name = mapRes.map[role];
      if (name && S.boneByName[name]) S.playBoneMap[key] = S.boneByName[name];
    }
    Prog.step(`Đã bind ${bindRes.bones.length} xương · ${bindRes.skinnedMeshes} SkinnedMesh · ${totalUnweighted} đỉnh chưa gán`, 0.9);
    Prog.finish(`Nhập xong trong ${((performance.now() - t0) / 1000).toFixed(1)} s — rig ARP ${S.arpRig.jointCount} khớp · mapping ${mapRes.mapped}/23 · ${totalUnweighted} đỉnh chưa gán`);
    enableAfterImport();
    return true;
  } catch (e) {
    Prog.finish('Lỗi nhập: ' + e.message);
    setStatus('Lỗi nhập: ' + e.message);
    return false;
  }
}
function enableAfterImport() {
  for (const id of ['btn-ba-smart', 'btn-ba-smart-place', 'btn-ba-smart-guess', 'btn-ba-smart-build', 'btn-ba-marker-move', 'btn-ba-modular', 'btn-ba-quad', 'btn-ba-expr', 'btn-ba-look', 'btn-ba-skin', 'btn-ba-hand', 'btn-ba-footroll', 'btn-ba-ikfk', 'btn-ba-ik3', 'btn-ba-spline', 'btn-ba-sec', 'btn-ba-apose', 'btn-ba-squash', 'btn-ba-custom', 'btn-ba-shape', 'btn-ba-childof', 'btn-ba-multi', 'btn-ba-theme', 'btn-ba-remap', 'btn-ba-remap-offset', 'btn-ba-quickrig', 'btn-ba-export2', 'btn-ba-export-py', 'btn-ba-export-manifest', 'btn-ba-rigify', 'btn-ba-rigify-cmp', 'btn-ba-pipe-1', 'btn-ba-pipe-2', 'btn-ba-pipe-3', 'btn-ba-pipe-4', 'btn-ba-puppet-rig', 'btn-ba-puppet-limb', 'btn-ba-puppet-sil', 'btn-ba-puppet-skin', 'btn-ba-puppet-addlimb', 'btn-ba-puppet-gen', 'btn-ba-puppet-play', 'btn-ba-puppet-path', 'btn-ba-puppet-pin', 'btn-ba-puppet-onion', 'btn-ba-puppet-monitor', 'btn-ba-puppet-scale-btn', 'btn-ba-puppet-check', 'btn-ba-puppet-convert', 'btn-ba-puppet-merge', 'btn-ba-puppet-stick-btn', 'btn-ba-rm-apply', 'btn-ba-rm-dummy-arp64', 'btn-ba-rm-dummy-rigify', 'btn-ba-rm-dummy-mixamo21', 'btn-ba-rm-tweak', 'btn-ba-rm-blend', 'btn-ba-rm-reverse', 'btn-ba-rm-smooth', 'btn-ba-rm-footlock', 'btn-ba-rm-strip', 'btn-ba-rm-retarget', 'btn-ba-rm-cascadeur']) {
    const el = $(id);
    if (el) el.disabled = false;
  }
  applyEditionLock();
renderMgrList();
applyAddonLocks();
  applyAddonLocks();
}

// ---------- Trình quản lý Add-ons: khóa/mở panel thật ----------
// Mỗi khối [data-addon="id"] bị khóa khi add-on đó tắt: mờ + ghi chú +
// disable mọi nút bên trong. Mở lại thì khôi phục (trừ nút Full-only thì
// do applyEditionLock quyết định — khóa manager luôn thắng khóa bản Lite).
function applyAddonLocks() {
  let locked = 0, open = 0;
  for (const el of document.querySelectorAll('[data-addon]')) {
    const id = el.dataset.addon;
    const on = S.mgrState[id]?.enabled !== false;
    const btns = el.tagName === 'BUTTON' ? [el] : [...el.querySelectorAll('button')];
    if (on) {
      el.classList.remove('mgr-locked');
      for (const b of btns) {
        if (FULL_ONLY_BUTTONS.includes(b.id)) continue;
        b.disabled = !S.object;
      }
      open++;
    } else {
      el.classList.add('mgr-locked');
      for (const b of btns) b.disabled = true;
      locked++;
    }
  }
  return { locked, open };
}
function refreshLocks() {
  applyEditionLock();
  const r = applyAddonLocks();
  const c = countLockedPanels(S.mgrState);
  setResult('ba-mgr-result', `Trạng thái Trình quản lý: <b>${c.openPanels}/${c.totalPanels} panel mở</b>, <b>${c.lockedPanels} panel khóa</b> (${r.locked} khối [data-addon] đang khóa). ${c.lockedPanels ? 'Các panel khóa hiện ghi chú “Đã tắt trong Trình quản lý Add-ons” — bật lại ở danh sách trên để mở.' : 'Tất cả add-on đang bật.'}`);
  return r;
}

// ---------- edition lock ----------
const FULL_ONLY_BUTTONS = ['btn-ba-smart', 'btn-ba-smart-place', 'btn-ba-smart-guess', 'btn-ba-smart-build', 'btn-ba-marker-move', 'btn-ba-remap', 'btn-ba-remap-offset', 'btn-ba-quickrig', 'btn-ba-export2', 'btn-ba-export-py', 'btn-ba-export-manifest'];
const FULL_ONLY_HEADINGS = ['ba-h-smart', 'ba-h-remap', 'ba-h-export'];
function applyEditionLock() {
  const isFull = S.edition === 'full';
  for (const id of FULL_ONLY_BUTTONS) { const el = $(id); if (el) el.disabled = !isFull || !S.object; }
  for (const id of FULL_ONLY_HEADINGS) { const el = $(id); if (el) el.classList.toggle('locked', !isFull); }
  $('btn-ba-lite').setAttribute('aria-pressed', String(!isFull));
  $('btn-ba-full').setAttribute('aria-pressed', String(isFull));
  const sum = editionSummary(S.edition);
  setResult('ba-edition-result', isFull
    ? `Đang chọn bản <b>Full $50</b> — mở hết mọi panel (${LITE_VS_FULL.length} tính năng).`
    : `Đang chọn bản <b>Lite $25</b> — khóa ${sum.lockedCount} panel chỉ có ở Full: <b>${[...new Set(sum.lockedPanels)].join(', ')}</b>. Muốn mở thì chọn Full $50 (hoặc mua chính thức trên Superhive).`);
}
$('btn-ba-lite').addEventListener('click', () => { S.edition = 'lite'; applyEditionLock(); });
$('btn-ba-full').addEventListener('click', () => { S.edition = 'full'; applyEditionLock(); });

// ---------- import wiring ----------
$('btn-ba-import').addEventListener('click', () => $('ba-file').click());
$('ba-file').addEventListener('change', async (e) => { const f = e.target.files[0]; if (f) await importAndRig(f); });
$('btn-ba-smart').addEventListener('click', async () => { if (S.object) await runSmart(); });

// ---------- playback ----------
function fillClipSelect() {
  const sel = $('ba-clip');
  sel.innerHTML = '';
  for (const p of PACKS) for (const c of p.clips) {
    const o = document.createElement('option');
    o.value = p.id + '/' + c.id; o.textContent = `${p.id}: ${c.id}`;
    sel.appendChild(o);
  }
}
fillClipSelect();
$('btn-ba-play-clip').addEventListener('click', () => {
  const [packId, clipId] = $('ba-clip').value.split('/');
  const def = PACKS.find((p) => p.id === packId)?.clips.find((c) => c.id === clipId);
  if (!def) return;
  const clip = generateProceduralClip(def);
  S.clip = clip;
  viewer.play(clip, S.playBoneMap || {}, { loop: true, speed: 1 });
  $('ba-time-label').textContent = `0.00 / ${clip.duration.toFixed(2)} s`;
});
$('btn-ba-play').addEventListener('click', () => $('btn-ba-play-clip').click());
$('btn-ba-stop').addEventListener('click', () => { viewer.stop(); });
$('btn-ba-export').addEventListener('click', () => {
  if (!S.object) { setStatus('Chưa có mô hình để xuất.'); return; }
  const exp = new GLTFExporter();
  exp.parse(S.object, (gltf) => {
    const blob = new Blob([gltf], { type: 'model/gltf-binary' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'blender-addons-export.glb'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }, (e) => setStatus('Lỗi xuất GLB: ' + e.message), { binary: true });
});

// ---------- 1.1 Smart ----------
async function runSmart() {
  const m = measureSmartRig(S.height);
  const guessed = guessMarkers(S.height, { chibi: true });
  setResult('ba-smart-result', `Smart Rigging (Full) trên file cao ${fmt(S.height)} m: <b>${m.markerCount} marker</b> tự đặt; Guess Markers AI: tin cậy trung bình <b>${m.guessConfidenceAvg}</b>, thấp nhất <b>${m.guessConfidenceMin}</b> (cằm chibi kém chắc — đúng như cảnh báo); rig <b>${m.deformCount} deform + ${m.controlCount} control = ${m.jointCount} khớp</b>, ${m.ikChains} IK chain, mapping <b>${m.mappingMapped}/23</b>; build <b>${m.buildMs} ms</b>; dời marker non-destructive: chỉ ${m.nondestructiveAffected} xương đổi, rebuild ${m.nondestructiveMs} ms. Tổng ${m.totalMs} ms.`);
  return m;
}
$('btn-ba-smart-place').addEventListener('click', () => {
  S.markers = autoPlaceMarkers(S.height);
  setResult('ba-smart-result', `Đã đặt <b>${S.markers.length} marker</b> Smart: ${S.markers.map((m) => `${m.label} (${fmt(m.position[0])}, ${fmt(m.position[1])}, ${fmt(m.position[2])})`).join(' · ')}. Bấm “Tạo rig (Smart)” để build.`);
});
$('btn-ba-smart-guess').addEventListener('click', () => {
  const g = guessMarkers(S.height, { chibi: true });
  setResult('ba-smart-result', `Guess Markers (AI đoán, mô phỏng theo luật — model AI thật chạy trong Blender): ${g.map((m) => `${m.label} ${Math.round(m.confidence * 100)}%`).join(' · ')}. Chibi (đầu to, cổ ngắn) làm cằm kém chắc nhất.`);
});
$('btn-ba-smart-build').addEventListener('click', async () => { await runSmart(); });
$('ba-marker-x').addEventListener('input', (e) => { $('ba-marker-x-label').textContent = (+e.target.value).toFixed(2); });
$('btn-ba-marker-move').addEventListener('click', () => {
  const id = $('ba-marker-sel').value;
  const m = S.markers.find((x) => x.id === id);
  const dx = +$('ba-marker-x').value;
  const moved = moveMarker(S.markers, id, [m.position[0] + dx, m.position[1], m.position[2]], S.height);
  S.markers = moved.updated;
  setResult('ba-smart-result', `Dời marker <b>${m.label}</b> +${dx.toFixed(2)} m theo X (non-destructive): chỉ <b>${moved.affectedCount} xương</b> đổi (${moved.affectedBones.join(', ')}), rebuild <b>${fmt(moved.rebuildMs)} ms</b>, tổng khớp vẫn ${moved.jointCount} — không cần làm lại từ đầu.`);
});

// ---------- 1.2 Modular ----------
function runModular() {
  const presetId = $('ba-preset').value;
  const extra = {};
  if ($('ba-mod-kilt').checked) extra.kilt = 1;
  if ($('ba-mod-spline').checked) extra.spline = 1;
  if ($('ba-mod-wing').checked) extra.wing = 2;
  const r = buildCreatureRig(presetId, { height: S.height, extraModules: extra });
  setResult('ba-modular-result', `Preset <b>${r.label}</b> + module thêm (${Object.keys(extra).join(', ') || 'không'}): <b>${r.jointCount} khớp</b> (ngón tay ${r.fingerCount}, ngón chân ${r.toeCount}, ${r.limbCount} chi), build ${r.buildMs} ms. Module: ${Object.entries(r.modules).filter(([, v]) => v).map(([k, v]) => `${k}×${v}`).join(', ')}.`);
  return r;
}
$('btn-ba-modular').addEventListener('click', runModular);
$('btn-ba-quad').addEventListener('click', () => {
  const q = buildQuadrupedRig(S.height);
  setResult('ba-modular-result', `Quadruped 26 khớp (kiểu soidown — sói 4 chân): <b>${q.jointCount} khớp</b> (root + spine 3 + neck + head + tail 2 + 4 chân × 4 + 2 tai), 3-bone IK: ${q.ik3 ? 'có' : 'không'}. <b>Smart KHÔNG dùng được cho quadruped</b> (biped-only) — phải đặt xương tay, đúng tài liệu ARP.`);
  return q;
});

// ---------- 1.3 Facial ----------
function runFacial() {
  const exprId = $('ba-expr').value;
  const k = +$('ba-expr-k').value;
  const r = applyExpression(exprId, k);
  const f = measureFacialRig();
  setResult('ba-facial-result', `Biểu cảm <b>${r.label}</b> (cường độ ${k}): ${r.activeBones} xương mặt hoạt động, lệch đối xứng trái/phải <b>${r.asymmetryDeg}°</b>. Facial rig: <b>${f.boneCount} xương</b> (mày/mí/mắt/má/môi/hàm/lưỡi), ${f.expressions} biểu cảm. ${f.shapeKeysNote}`);
  return r;
}
$('btn-ba-expr').addEventListener('click', runFacial);
$('ba-expr-k').addEventListener('input', (e) => { $('ba-expr-k-label').textContent = (+e.target.value).toFixed(1); });
$('btn-ba-look').addEventListener('click', () => {
  const yaw = +$('ba-look-yaw').value, pitch = +$('ba-look-pitch').value;
  const r = lookAt(yaw, pitch);
  setResult('ba-facial-result', `Eye target: nhìn yaw ${r.eye_l.yaw}°, pitch ${r.eye_l.pitch}° — 2 mắt cùng hướng (target chung).`);
});
$('ba-look-yaw').addEventListener('input', (e) => { $('ba-look-yaw-label').textContent = e.target.value + '°'; });
$('ba-look-pitch').addEventListener('input', (e) => { $('ba-look-pitch-label').textContent = e.target.value + '°'; });

// ---------- 1.4 Skinning ----------
$('btn-ba-skin').addEventListener('click', () => {
  const mode = $('ba-skin-mode').value;
  const sample = S.rigPos.filter((_, i) => i % Math.max(1, Math.floor(S.rigPos.length / 2000)) === 0).slice(0, 2000);
  const parts = [
    { id: 'head', label: 'Đầu', center: [0, 0.88 * S.height, 0], radius: 0.1 * S.height },
    { id: 'body', label: 'Thân', center: [0, 0.6 * S.height, 0], radius: 0.15 * S.height },
    { id: 'armL', label: 'Tay trái', center: [0.2 * S.height, 0.6 * S.height, 0], radius: 0.1 * S.height },
    { id: 'legL', label: 'Chân trái', center: [0.1 * S.height, 0.25 * S.height, 0], radius: 0.1 * S.height },
  ];
  const r = measureSkinning(sample, S.segments, parts);
  const modeName = mode === 'auto' ? 'Automatic Weights' : mode === 'voxelize' ? 'Voxelize' : 'Split Parts';
  const m = mode === 'auto' ? r.auto : mode === 'voxelize' ? r.voxelize : r.splitParts;
  setResult('ba-skin-result', `Skinning <b>${modeName}</b> trên ${r.verts} đỉnh mẫu: chưa gán <b>${m.unweighted}</b> đỉnh${mode === 'auto' ? `, maxDev ${r.auto.maxDev}` : mode === 'voxelize' ? `, đổi xương so với nearest-bone: ${r.voxelize.changed} đỉnh` : `, mỗi part: ${r.splitParts.perPart.map((p) => `${p.label} ${p.verts}`).join(', ')}`}. ${r.note}`);
  return r;
});

// ---------- 1.5 IK/FK + Foot Roll ----------
$('btn-ba-hand').addEventListener('click', () => {
  const pose = $('ba-hand-pose').value;
  const n = +$('ba-fingers').value;
  const angles = fingerAngles(pose, n);
  const score = handCurlScore(pose, n);
  setResult('ba-ikfk-result', `Tư thế tay <b>${HAND_POSES[pose].label}</b> (${n} ngón): độ cong trung bình <b>${score}%</b> (0% = mở, 100% = nắm chặt); ngón trỏ [${angles.index.join('°, ')}°], ngón cái [${angles.thumb.join('°, ')}°].`);
  return { pose, score };
});
$('ba-footroll').addEventListener('input', (e) => { $('ba-footroll-label').textContent = Math.round(+e.target.value * 100) + '%'; });
$('btn-ba-footroll').addEventListener('click', () => {
  const r = footRoll(+$('ba-footroll').value, 0.5 * S.height);
  setResult('ba-ikfk-result', `Foot Roll <b>${Math.round(r.roll * 100)}%</b>: gót <b>${r.heelDeg}°</b> (nâng ${r.heelLiftM} m), ball <b>${r.ballDeg}°</b>, ngón <b>${r.toeDeg}°</b>, mũi chân chạm đất <b>${Math.round(r.toeContact * 100)}%</b>.`);
  return r;
});
$('ba-ikfk').addEventListener('input', (e) => { $('ba-ikfk-label').textContent = (+e.target.value).toFixed(1); });
$('btn-ba-ikfk').addEventListener('click', () => {
  const w = +$('ba-ikfk').value;
  const r = ikFkBlend(['upperarm_l', 'forearm_l', 'hand_l'], [10, 20, 5], [40, 60, 30], w);
  setResult('ba-ikfk-result', `IK/FK blend tay trái (weight ${w}): góc sau blend [${r.blended.join('°, ')}°], sai số tới target IK <b>${r.targetErrorDeg}°</b> (weight 1.0 → sai số 0°).`);
  return r;
});
$('btn-ba-ik3').addEventListener('click', () => {
  const r = threeBoneIkQuadruped(0.3 * S.height, 0.28 * S.height, 0.1 * S.height, [0.2 * S.height, -0.4 * S.height]);
  setResult('ba-ikfk-result', `3-bone IK chân sói (đùi ${fmt(0.3 * S.height)} m, cẳng ${fmt(0.28 * S.height)} m): đùi <b>${r.thighDeg}°</b>, gối <b>${r.kneeDeg}°</b>, bàn chân giữ 0° với đất, sai số với tới <b>${r.reachErrM} m</b>, ${r.reachable ? 'trong tầm với' : 'NGOÀI TẦM VỚI'}.`);
  return r;
});

// ---------- 1.6 Spline IK / Kilt ----------
$('ba-spline-n').addEventListener('input', (e) => { $('ba-spline-n-label').textContent = e.target.value; });
$('ba-kilt-n').addEventListener('input', (e) => { $('ba-kilt-n-label').textContent = e.target.value; });
$('btn-ba-spline').addEventListener('click', () => {
  const sn = +$('ba-spline-n').value, kn = +$('ba-kilt-n').value;
  const r = buildCreatureRig('human', { height: S.height, extraModules: { spline: 1, kilt: 1 } });
  setResult('ba-spline-result', `Spline IK <b>${sn} đốt</b> (dây/xúc tu/cột sống IK) + Kilt <b>${kn} đốt</b> (váy/áo choàng): rig tổng <b>${r.jointCount} khớp</b> (preset Human + 2 module). Spline IK dùng đường cong điều khiển chuỗi xương — uốn mượt hơn IK thường.`);
  return r;
});

// ---------- 1.7 Secondary ----------
$('ba-sec-bend').addEventListener('input', (e) => { $('ba-sec-bend-label').textContent = e.target.value + '°'; });
$('ba-sec-stretch').addEventListener('input', (e) => { $('ba-sec-stretch-label').textContent = (+e.target.value).toFixed(1) + '×'; });
$('ba-sec-cartoon').addEventListener('input', (e) => { $('ba-sec-cartoon-label').textContent = (+e.target.value).toFixed(1) + '×'; });
$('btn-ba-sec').addEventListener('click', () => {
  const mode = $('ba-sec-mode').value;
  const r = applySecondary([0.3 * S.height, 0.28 * S.height], { bendDeg: +$('ba-sec-bend').value, stretch: +$('ba-sec-stretch').value, cartoon: +$('ba-sec-cartoon').value, mode });
  setResult('ba-sec-result', `Secondary Controller <b>${SECONDARY_MODES[mode].label}</b> (${r.exportable}): uốn ${r.bendDeg}° (mỗi xương ${r.bendPerBone}°), dài ${r.totalBefore} → <b>${r.totalAfter} m</b>. ${r.volumeNote}`);
  return r;
});
$('btn-ba-apose').addEventListener('click', () => {
  const r = autoAPose(90);
  setResult('ba-sec-result', `Automatic A-Pose: tay từ T-pose ${r.fromDeg}° → A-pose <b>${r.toDeg}°</b> (xoay ${r.deltaDeg}°). ${r.note}`);
  return r;
});
$('btn-ba-squash').addEventListener('click', () => {
  const r = squashStretchMeasure(0.8);
  setResult('ba-sec-result', `Squash &amp; Stretch: scale dọc ${r.scaleY}×, scale ngang ${r.scaleXZ}×, thể tích giữ <b>${r.volumeKept}</b> (≈1.0 = giữ nguyên).`);
  return r;
});

// ---------- 1.8 Custom ----------
$('btn-ba-custom').addEventListener('click', () => {
  const id = $('ba-custom-id').value.trim() || 'custom';
  const n = +$('ba-custom-n').value;
  const ik = $('ba-custom-ik').value;
  const r = buildCustomRigDefinition({ chains: [{ id, label: id, segments: n, ik, side: 'center' }] });
  setResult('ba-custom-result', `Chuỗi tùy chỉnh <b>${id}</b>: ${n} đốt, IK ${ik} → <b>${r.jointCount} khớp</b> (gồm root). Definition JSON <b>${r.jsonBytes} byte</b> — lưu/tải lại được: <code>${esc(r.json)}</code>`);
  return r;
});
$('btn-ba-shape').addEventListener('click', () => {
  const r = setBoneShape('c_hand_ik_l', $('ba-shape').value, { mirror: true });
  setResult('ba-custom-result', `Bone shape: <b>${r.bone}</b> → hình <b>${r.shape}</b>, mirror tự động sang <b>${r.mirroredTo}</b>.`);
  return r;
});
$('btn-ba-childof').addEventListener('click', () => {
  const r = childOfSwitch('c_root', 'c_hand_ik_r', { snap: true });
  setResult('ba-custom-result', `ChildOf Switcher: tay chuyển từ <b>${r.from}</b> sang <b>${r.to}</b>, snap giữ vị trí → lệch <b>${r.offsetDeg}°</b>. ${r.note}`);
  return r;
});
$('btn-ba-multi').addEventListener('click', () => {
  const r = multiCharacterScene([{ id: 'nv2', label: 'nhanvat2', rigJointCount: S.arpRig ? S.arpRig.jointCount : 82 }, { id: 'soidown', label: 'soidown', rigJointCount: 26 }]);
  setResult('ba-custom-result', `Multi-character: <b>${r.characters} nhân vật</b> trong 1 scene, tổng <b>${r.totalJoints} khớp</b>, chia sẻ clip qua Remap: ${r.sharedClips ? 'có' : 'không'}. ${r.note}`);
  return r;
});
$('btn-ba-theme').addEventListener('click', () => {
  const t = uiTheme($('ba-theme').value);
  document.documentElement.style.setProperty('--accent', t.accent);
  setResult('ba-custom-result', `Theme giao diện ARP: <b>${t.label}</b> (accent ${t.accent}, nền ${t.bg}). ARP thật cho sửa layout, vị trí nút, màu, ảnh nền — đây là mô phỏng theme.`);
  return t;
});

// ---------- 1.9 Remap ----------
function runRemap() {
  const [packId, clipId] = $('ba-remap-clip').value.split('/');
  const src = $('ba-remap-src').value;
  const tableRes = buildRemapTable(src, S.height);
  const clip = remapClip(packId, clipId, src, S.height);
  setResult('ba-remap-result', `Remap <b>${REMAP_SOURCES[src].label}</b> → ARP (${clipId}): Build Bones List map <b>${tableRes.mapped}/${tableRes.targetCount} (${tableRes.coverage}%)</b> trong ${tableRes.timeMs} ms; khớp chưa map: ${tableRes.unmapped.slice(0, 6).join(', ') || 'không có'}${tableRes.unmapped.length > 6 ? ` (+${tableRes.unmapped.length - 6})` : ''}; clip remap trong ${clip.retargetMs} ms, vai trò map: ${clip.mappedRoles.join(', ')}, lệch góc tối đa <b>${clip.maxAngleErrorDeg}°</b>. ${REMAP_SOURCES[src].note}`);
  S.clip = clip.clip;
  viewer.play(clip.clip, S.playBoneMap || {}, { loop: true, speed: 1 });
  return { table: tableRes, clip };
}
$('btn-ba-remap').addEventListener('click', runRemap);
$('btn-ba-remap-offset').addEventListener('click', () => {
  const r = remapOffset(+$('ba-remap-h-src').value, +$('ba-remap-h-tgt').value);
  setResult('ba-remap-result', `Offset tool: nguồn ${r.sourceHeight} m → đích ${r.targetHeight} m: hệ số scale <b>${r.scale}</b>, chân lệch sau khớp tỉ lệ <b>${r.footLiftM} m</b>. ${r.note}`);
  return r;
});
$('btn-ba-quickrig').addEventListener('click', () => {
  const r = quickRigConvert('mixamo21', S.height);
  setResult('ba-remap-result', `Quick Rig: Mixamo 21 xương → ARP control rig: deform <b>${r.arpDeform}</b> + control <b>${r.arpControls}</b>, map <b>${r.mapped}</b> (${r.coverage}%), ${r.timeMs} ms. ${r.note}`);
  return r;
});

// ---------- 1.10 Export ----------
function runExport() {
  const engine = $('ba-exp-engine').value;
  const type = $('ba-exp-type').value || null;
  const twist = $('ba-exp-twist').value === '' ? null : +$('ba-exp-twist').value;
  const names = S.arpRig ? S.arpRig.joints.filter((j) => j.kind === 'deform').map((j) => j.name) : [];
  const m = measureExport(engine, names, { twistBones: twist });
  const preset = ENGINE_PRESETS[engine];
  setResult('ba-export-result', `Export <b>${m.label}</b> (${m.format}, kiểu ${type || m.exportType}): scale <b>${m.scale}</b> (${m.unit}), trục up ${m.upAxis}, đổi tên <b>${m.renamedCount}/${m.boneCount}</b> xương (coverage ${m.renameCoveragePct}%), twist bones ${m.twistBones} → mất thể tích ${m.volumeLossPct}% khi xoắn 90°, shape keys: ${m.shapeKeys ? 'có' : 'không'}, multi-action: ${m.multipleActions ? 'có' : 'không'}. Root motion: ${m.rootMotion}. Script Python ${m.scriptBytes} byte / ${m.scriptLines} dòng (tải ở dưới, chạy trong Blender thật).`);
  return m;
}
$('btn-ba-export2').addEventListener('click', runExport);
$('btn-ba-export-py').addEventListener('click', () => {
  const engine = $('ba-exp-engine').value;
  const type = $('ba-exp-type').value || null;
  const twist = $('ba-exp-twist').value === '' ? null : +$('ba-exp-twist').value;
  const s = buildBlenderExportScript(engine, { type, twistBones: twist, actions: ['basic_walk', 'basic_idle', 'basic_run'] });
  downloadText(s.script, `arp-export-${engine}.py`, 'text/x-python');
  setResult('ba-export-result', `Đã tải script Python <b>arp-export-${engine}.py</b> (${s.bytes} byte, ${s.lines} dòng, ${ENGINE_PRESETS[engine].format}). Chạy trong Blender thật: mở Text Editor → Open → Run Script. Script chỉ đổi tên + scale + xuất — không chứa code ARP.`);
  return s;
});
$('btn-ba-export-manifest').addEventListener('click', () => {
  const engine = $('ba-exp-engine').value;
  const names = S.arpRig ? S.arpRig.joints.filter((j) => j.kind === 'deform').map((j) => j.name) : [];
  const m = measureExport(engine, names, {});
  downloadText(JSON.stringify({ tool: 'blender-addons', preset: m, priceChecked: ARP_PRICES.checkedDate, source: ARP_PRICES.source, simulation: true }, null, 2), `arp-export-${engine}-manifest.json`, 'application/json');
});

// ---------- 2.1 Lite vs Full ----------
$('btn-ba-litefull').addEventListener('click', () => {
  const rows = [['Tính năng', 'Lite $25', 'Full $50', 'Panel']];
  for (const r of LITE_VS_FULL) rows.push([esc(r.feature) + (r.note ? ` (${esc(r.note)})` : ''), r.lite ? '✓' : '—', r.full ? '✓' : '—', r.panel]);
  setResult('ba-litefull-result', table(rows) + `<p class="muted">Nguồn giá: ${esc(ARP_PRICES.source)} — kiểm tra ${ARP_PRICES.checkedDate}. ${esc(ARP_PRICES.saleNote)}</p>`);
  return LITE_VS_FULL.length;
});

// ---------- 2.2 Compare ----------
function runCompare() {
  const rows = [['Tiêu chí', 'ARP Full', 'AccuRIG', 'Meshy.ai', 'Rigify', 'CloudRig']];
  const crit = [['Môi trường', 'env'], ['Chi phí', 'cost'], ['Tự động hóa', 'automation'], ['Kiểm soát', 'control'], ['Creature/Quadruped', 'creature'], ['Retargeting', 'retarget'], ['Facial Rig', 'facial']];
  for (const [label, key] of crit) {
    rows.push([label, ...TOOL_COMPARE.map((t) => esc(t[key]))]);
  }
  const html = table(rows);
  setResult('ba-compare-result', html);
  setResult('ba-compare-quick-result', html);
  return TOOL_COMPARE.length;
}
$('btn-ba-compare').addEventListener('click', runCompare);

// ---------- 2.3 Paths ----------
$('btn-ba-paths').addEventListener('click', () => {
  const html = INTEGRATION_PATHS.map((p) => `<p><b>${esc(p.label)}</b><br>Bước: ${p.steps.map(esc).join(' → ')}<br>Thời gian: ${esc(p.time)} · Chi phí: ${esc(p.cost)}${p.best ? ' · <b>Khuyên dùng</b>' : ''}</p>`).join('');
  setResult('ba-paths-result', html);
  return INTEGRATION_PATHS.length;
});

// ---------- 2.4 Rigify ----------
function runRigify() {
  const id = $('ba-metarig').value;
  const r = generateRigifyRig(id, S.height, { fingers: $('ba-rigify-fingers').checked, face: $('ba-rigify-face').checked });
  setResult('ba-rigify-result', `Rigify <b>${r.label}</b>: metarig <b>${r.metaBones}</b> xương${r.fingerBones ? ` + ${r.fingerBones} ngón tay` : ''}${r.faceBones ? ` + ${r.faceBones} mặt` : ''} → deform <b>${r.deformCount}</b> + control <b>${r.controlCount}</b> (widget ${r.widgetCount}), ${r.ikChains} IK chain, Generate ${r.generateMs} ms (mô phỏng). <b>${r.skinningNote}</b> ${r.manualNote}`);
  return r;
}
$('btn-ba-rigify').addEventListener('click', runRigify);
$('btn-ba-rigify-cmp').addEventListener('click', () => {
  const r = generateRigifyRig($('ba-metarig').value, S.height, { fingers: $('ba-rigify-fingers').checked, face: $('ba-rigify-face').checked });
  const arp = S.arpRig ? { buildMs: Math.round(S.arpRig.buildMs * 100) / 100, deformCount: S.arpRig.deformCount, controlCount: S.arpRig.controlCount, ikChains: S.arpRig.ikChains, mapping: S.arpRig.mapping } : { buildMs: 0, deformCount: 64, controlCount: 18, ikChains: 4, mapping: { mapped: 23 } };
  const cmp = compareArpVsRigify(arp, r);
  const rows = [['Tiêu chí', 'ARP Smart', 'Rigify', 'Thắng']];
  for (const row of cmp.rows) rows.push([esc(row.criterion), esc(String(row.arp)), esc(String(row.rigify)), esc(row.winner)]);
  setResult('ba-rigify-result', table(rows) + `<p class="muted">${esc(cmp.verdict)}</p>`);
  return cmp;
});

// ---------- 2.6 Pipeline ----------
const PIPE_BTN = { 'btn-ba-pipe-1': 'step1', 'btn-ba-pipe-2': 'step2', 'btn-ba-pipe-3': 'step3', 'btn-ba-pipe-4': 'step4' };
for (const [btnId, stepId] of Object.entries(PIPE_BTN)) {
  $(btnId).addEventListener('click', () => {
    const r = simulatePipelineStep(stepId);
    const step = FREE_PIPELINE_STEPS.find((s) => s.id === stepId);
    setResult('ba-pipe-result', `<b>Bước ${r.n} — ${esc(r.title)}</b> ${r.needsBlender ? '(CẦN Blender thật — bước này chỉ mô phỏng số đo)' : '(chạy được trên cloud/trình duyệt)'}<br>Checklist (${r.checklistDone} mục): ${step.checklist.map(esc).join(' · ')}<br>Số đo mô phỏng: <code>${esc(JSON.stringify(r.measured))}</code><br>Link: ${step.links.map((l) => `<a href="${l.url}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join(' · ')}`);
    return r;
  });
}

// ---------- 2.7 Advisor ----------
for (const goal of ['fastest', 'control', 'free', 'creature', 'game', 'film']) {
  $(`btn-ba-goal-${goal}`).addEventListener('click', () => {
    const r = recommend(goal);
    document.querySelectorAll('[id^="btn-ba-goal-"]').forEach((b) => b.classList.remove('goal-pick'));
    $(`btn-ba-goal-${goal}`).classList.add('goal-pick');
    setResult('ba-goal-result', `<b>${esc(r.label)}</b> → dùng: ${r.pick.map((t) => `<b>${esc(t.label)}</b> (${esc(t.cost)})`).join(', ')}.<br>Lý do: ${esc(r.reason)}`);
    return r;
  });
}

// ---------- 3. Puppet Studio ----------
function puppetRigOrWarn() {
  if (!S.puppetRig) S.puppetRig = buildPuppetRig(S.height, { legType: $('ba-puppet-leg').value, tailSegments: +$('ba-puppet-tail').value || 0 });
  return S.puppetRig;
}
function runPuppetRig() {
  const r = buildPuppetRig(S.height, { legType: $('ba-puppet-leg').value, tailSegments: +$('ba-puppet-tail').value || 0 });
  S.puppetRig = r;
  const t = puppetRigTimeCheck(r.buildMs);
  setResult('ba-puppet-rig-result', `Puppet Rig (Beta) trên file cao ${fmt(S.height)} m: <b>${r.jointCount} khớp</b> (${r.limbCount} chi: cột sống 3 + cổ/đầu + 2 tay × 19 + 2 chân × 9${r.limbs.some((l) => l.id === 'tail') ? ` + đuôi ${r.limbs.find((l) => l.id === 'tail').segments} đốt` : ''}), build <b>${r.buildMs} ms</b>. Đối chiếu claim “rig chưa đầy ${PUPPET_INFO.claimRigMinutes} phút”: ${t.verdict}`);
  return r;
}
$('btn-ba-puppet-rig').addEventListener('click', runPuppetRig);
$('btn-ba-puppet-limb').addEventListener('click', () => {
  const rig = puppetRigOrWarn();
  const limbId = $('ba-puppet-limb').value;
  const n = +$('ba-puppet-limb-n').value;
  if (limbId === 'tail' && !rig.limbs.some((l) => l.id === 'tail')) {
    S.puppetRig = buildPuppetRig(S.height, { legType: $('ba-puppet-leg').value, tailSegments: n });
    setResult('ba-puppet-rig-result', `Rig chưa có đuôi — đã thêm đuôi <b>${n} đốt</b> (non-destructive: các khớp đã căn giữ nguyên). Tổng khớp: <b>${S.puppetRig.jointCount}</b>.`);
    return S.puppetRig;
  }
  const change = limbId === 'tail' ? { segments: n } : { fingers: n };
  const r = changeLimbType(rig, limbId, change);
  if (!r.ok) { setResult('ba-puppet-rig-result', 'Lỗi: ' + r.reason); return r; }
  S.puppetRig.jointCount = r.afterCount;
  setResult('ba-puppet-rig-result', `Non-destructive Limb Editing — ${r.change}: khớp ${r.beforeCount} → <b>${r.afterCount}</b>, vị trí khớp đã căn lệch tối đa <b>${r.maxDeviationM} m</b> (= 0,00 — không mất vị trí đã căn). ${r.note}`);
  return r;
});
$('ba-puppet-sil-y').addEventListener('input', (e) => { $('ba-puppet-sil-y-label').textContent = (+e.target.value).toFixed(2); });
$('btn-ba-puppet-sil').addEventListener('click', () => {
  const type = $('ba-puppet-sil-limb').value;
  const y = +$('ba-puppet-sil-y').value * S.height;
  const c = silhouetteCue(type, y, S.height);
  setResult('ba-puppet-rig-result', `Silhouette Cue — locator ở ${fmt(y)} m (${Math.round(c.heightRatio * 100)}% chiều cao): bóng mờ hiện hình <b>${c.part}</b> (${c.shape}, rộng ${c.widthM} m). ${c.note}`);
  return c;
});
$('btn-ba-puppet-skin').addEventListener('click', () => {
  const rig = puppetRigOrWarn();
  const sample = S.rigPos.filter((_, i) => i % Math.max(1, Math.floor(S.rigPos.length / 2000)) === 0).slice(0, 2000);
  const r = autoSkin(rig, sample.length ? sample : rig.joints.map((j) => j.pos));
  S.puppetSkin = r;
  setResult('ba-puppet-skin-result', `Auto Skin (1 click) trên ${r.verts} đỉnh mẫu: chưa gán <b>${r.unweighted}</b> đỉnh, khoảng cách tới xương xa nhất ${r.maxDevM} m, ${r.timeMs} ms. ${r.note}`);
  return r;
});
$('btn-ba-puppet-addlimb').addEventListener('click', () => {
  const rig = puppetRigOrWarn();
  const skin = S.puppetSkin || { unweighted: 0 };
  const kind = $('ba-puppet-addlimb').value;
  const def = kind === 'wing' ? { id: 'wingL', type: 'wing', side: 'L', feathers: 2 } : kind === 'tail' ? { id: 'tail2', type: 'tail', side: 'center', segments: 3 } : { id: 'earL', type: 'ear', side: 'L' };
  const r = addLimbAfterSkin(rig, skin, def);
  S.puppetRig.jointCount = r.afterCount;
  setResult('ba-puppet-skin-result', `Thêm chi sau khi skin — ${kind === 'wing' ? 'cánh (+2 lông vũ)' : kind === 'tail' ? 'đuôi 3 đốt' : 'tai'}: +<b>${r.addedJoints} khớp</b> (${r.beforeCount} → ${r.afterCount}), weight cũ giữ nguyên: chưa gán ${r.unweightedBefore} → ${r.unweightedAfter} đỉnh. ${r.note}`);
  return r;
});
$('ba-puppet-shake').addEventListener('input', (e) => { $('ba-puppet-shake-label').textContent = (+e.target.value).toFixed(3) + ' m'; });
$('ba-puppet-stop').addEventListener('input', (e) => { $('ba-puppet-stop-label').textContent = +e.target.value === 0 ? 'mượt' : e.target.value + ' fps'; });
function runPuppetGen() {
  const kind = $('ba-puppet-clip').value;
  const r = generatePuppetClip(kind, { shake: +$('ba-puppet-shake').value, stopMotionFps: +$('ba-puppet-stop').value, strideM: 0.3 * S.height });
  setResult('ba-puppet-anim-result', `Procedural Animation — <b>${r.label}</b>: sinh trong <b>${r.genMs} ms</b>, ${r.frames} frame / ${r.duration} s, chân nâng cao nhất ${r.maxFootHeightM} m, <b>foot slide ${r.footSlideM} m</b>${r.shakeM ? ` (Shake ${r.shakeM} m)` : ''}${r.stopMotionFps ? `, Stop-Motion ${r.stopMotionFps} fps` : ''}. ${r.note} Clip procedural 1 click, may đo theo cấu trúc chi của nhân vật.`);
  return r;
}
$('btn-ba-puppet-gen').addEventListener('click', runPuppetGen);
$('btn-ba-puppet-play').addEventListener('click', () => {
  const kind = $('ba-puppet-clip').value;
  const def = { id: 'puppet_' + kind, name: 'Puppet ' + kind, duration: kind === 'dance' ? 2.4 : kind === 'jump' ? 1.6 : 2, kind: kind === 'dance' ? 'dance' : kind };
  const clip = generateProceduralClip(def);
  S.clip = clip;
  viewer.play(clip, S.playBoneMap || {}, { loop: true, speed: 1 });
  $('ba-time-label').textContent = `0.00 / ${clip.duration.toFixed(2)} s`;
  return clip;
});
$('btn-ba-puppet-path').addEventListener('click', () => {
  const kind = $('ba-puppet-clip').value;
  const bone = $('ba-puppet-path-bone').value;
  const p = motionPath(kind, bone, { duration: 2 });
  S.puppetPath = p;
  setResult('ba-puppet-tools-result', `Motion Path — xương <b>${p.bone}</b> (clip ${kind}): <b>${p.points} điểm</b>, dài ${p.lengthM} m, cập nhật realtime. ${p.note}`);
  return p;
});
$('btn-ba-puppet-pin').addEventListener('click', () => {
  const p = S.puppetPath || motionPath($('ba-puppet-clip').value, $('ba-puppet-path-bone').value, { duration: 2 });
  const pinned = pinMotionPath(p, 'puppet-' + p.bone);
  S.puppetPath = pinned;
  setResult('ba-puppet-tools-result', `Đã ghim đường dẫn <b>${pinned.pinId}</b> (${pinned.points} điểm, dài ${pinned.lengthM} m) — giữ lại để so sánh khi sửa animation.`);
  return pinned;
});
$('btn-ba-puppet-onion').addEventListener('click', () => {
  const o = onionSkin(3, $('ba-puppet-path-bone').value);
  setResult('ba-puppet-tools-result', `Onion Skin — xương ${o.bone}: ${o.ghostFrames} frame ma ảo. ${o.note}`);
  return o;
});
$('ba-puppet-err').addEventListener('input', (e) => { $('ba-puppet-err-label').textContent = (+e.target.value).toFixed(1) + '×'; });
$('btn-ba-puppet-monitor').addEventListener('click', () => {
  const rig = puppetRigOrWarn();
  const r = monitorDeformation(rig, { bone: 'spine2', scale: +$('ba-puppet-err').value });
  setResult('ba-puppet-monitor-result', `Monitor realtime — ${r.issue}. Độ giãn: trước <b>${r.beforeStretch}×</b> → sau tự sửa <b>${r.afterStretch}×</b> (ngưỡng ${r.threshold}×). ${r.note}`);
  return r;
});
$('btn-ba-puppet-scale-btn').addEventListener('click', () => {
  const r = scaleVisualization(+$('ba-puppet-scale').value, 1);
  setResult('ba-puppet-monitor-result', `Scale Visualization — model cao ${r.modelHeightM} m (chuẩn Blender 1 unit = 1 m): lệch <b>${r.deviationPct}%</b> → ${r.level}. ${r.note}`);
  return r;
});
$('btn-ba-puppet-check').addEventListener('click', () => {
  const rig = puppetRigOrWarn();
  const r = quickRigCheck(rig, S.puppetSkin || { unweighted: 0 });
  setResult('ba-puppet-monitor-result', `Quick Check rig/weight — ${r.joints} khớp, ${r.unweighted} đỉnh chưa gán: <b>${r.pass ? 'PASS — không có lỗi' : 'CÓ LỖI: ' + r.issues.join('; ')}</b>. ${r.note}`);
  return r;
});
$('btn-ba-puppet-convert').addEventListener('click', () => {
  const r = generateRigifyRig($('ba-metarig').value, S.height, { fingers: $('ba-rigify-fingers').checked, face: $('ba-rigify-face').checked });
  const c = rigifyConvert(r);
  setResult('ba-puppet-integ-result', `Rigify Converter — Rigify ${r.label} (metarig ${c.metaBones} → deform ${c.deformCount} + control ${c.controlCount}) → Puppet Studio quản lý: giữ đủ <b>${c.preservedJoints} khớp (${c.preservedPct}%)</b>, hỗ trợ cánh/lông vũ: ${c.wingsFeathers ? 'có' : 'không'}. ${c.note}`);
  return c;
});
$('btn-ba-puppet-merge').addEventListener('click', () => {
  const rig = puppetRigOrWarn();
  const r = mergeSkeletons(rig, rig);
  setResult('ba-puppet-integ-result', `Merge Skeletons — ${r.aJoints} + ${r.bJoints} khớp → <b>${r.mergedJoints} khớp</b> trong 1 skeleton. ${r.note}`);
  return r;
});
$('btn-ba-puppet-stick-btn').addEventListener('click', () => {
  const r = stickTo($('ba-puppet-stick').value);
  setResult('ba-puppet-integ-result', `"Stick to" — tay dính vào <b>${r.label}</b>: khoảng cách giữ <b>${r.distanceM} m</b> trong suốt tư thế. ${r.note}`);
  return r;
});
$('btn-ba-puppet-cmp').addEventListener('click', () => {
  const rows = [['Tiêu chí', 'Puppet Studio', 'Rigify', 'ARP Full', 'Meshy/AccuRIG']];
  for (const c of PUPPET_COMPARE) rows.push([esc(c.criterion), esc(c.puppet), esc(c.rigify), esc(c.arp), esc(c.cloud)]);
  setResult('ba-puppet-cmp-result', table(rows) + `<p class="muted">Nguồn: ${esc(PUPPET_INFO.source)} — kiểm tra ${PUPPET_INFO.checkedDate}. Puppet Studio đang Beta, miễn phí trên Discord / $${PUPPET_INFO.priceSuperhive} Superhive.</p>`);
  return PUPPET_COMPARE.length;
});
for (const w of PUPPET_WHEN) {
  $(`btn-ba-puppet-when-${w.goal}`).addEventListener('click', () => {
    document.querySelectorAll('[id^="btn-ba-puppet-when-"]').forEach((b) => b.classList.remove('goal-pick'));
    $(`btn-ba-puppet-when-${w.goal}`).classList.add('goal-pick');
    setResult('ba-puppet-cmp-result', `<b>${esc(w.label)}</b> → dùng: <b>${esc(w.pick)}</b>.<br>Lý do: ${esc(w.reason)}`);
    return w;
  });
}

// ---------- 5. RealMotion Pro ----------
const RM_FAV_KEY = 'blender-addons-rm-favs-v1';
function loadRmFav() {
  try { const raw = localStorage.getItem(RM_FAV_KEY); return raw ? JSON.parse(raw) : []; } catch { return []; }
}
function saveRmFav() {
  try { localStorage.setItem(RM_FAV_KEY, JSON.stringify(S.rmFav)); } catch { /* localStorage không có — Favourites chỉ trong phiên */ }
}
S.rmFav = loadRmFav();

function rmSelectedClip() {
  const v = $('ba-rm-clip').value;
  if (!v) return null;
  const [packId, clipId] = v.split('/');
  return { packId, clipId };
}
function fillRmClipSelect() {
  const sel = $('ba-rm-clip');
  const list = rmSearchClips($('ba-rm-q').value, $('ba-rm-cat').value);
  const cur = sel.value;
  sel.innerHTML = '';
  for (const c of list) {
    const o = document.createElement('option');
    o.value = c.packId + '/' + c.clipId;
    o.textContent = `${c.packId}: ${c.clipId} (${c.duration}s · ${c.kind})`;
    sel.appendChild(o);
  }
  if (cur && [...sel.options].some((o) => o.value === cur)) sel.value = cur;
  else if ([...sel.options].some((o) => o.value === 'basic-states-12/basic_walk')) sel.value = 'basic-states-12/basic_walk';
}
function fillRmBlendSelect() {
  const sel = $('ba-rm-blend-b');
  for (const p of PACKS) for (const c of p.clips) {
    const o = document.createElement('option');
    o.value = p.id + '/' + c.id;
    o.textContent = `${p.id}: ${c.id}`;
    sel.appendChild(o);
  }
  sel.value = 'basic-states-12/basic_run';
}
function renderRmFavList() {
  const host = $('ba-rm-fav-list');
  const list = rmFavList(S.rmFav);
  host.innerHTML = '';
  if (!list.length) {
    host.innerHTML = '<span class="muted">Chưa có Favourites — bấm “★ Thêm vào Favourites” để lưu clip hay dùng, truy cập 1 click.</span>';
    return;
  }
  for (const f of list) {
    if (f.missing) continue;
    const b = document.createElement('button');
    b.textContent = `★ ${f.name} (${f.duration}s)`;
    b.title = `${f.packId}/${f.clipId} — bấm để áp clip này`;
    b.addEventListener('click', () => { $('ba-rm-cat').value = 'all'; $('ba-rm-q').value = ''; fillRmClipSelect(); $('ba-rm-clip').value = f.key; applyRmClip(); });
    host.appendChild(b);
    const x = document.createElement('button');
    x.textContent = '✕';
    x.title = 'Xóa khỏi Favourites';
    x.addEventListener('click', () => { S.rmFav = rmFavRemove(S.rmFav, f.packId, f.clipId).favs; saveRmFav(); renderRmFavList(); });
    host.appendChild(x);
  }
}
$('ba-rm-cat').addEventListener('change', fillRmClipSelect);
$('ba-rm-q').addEventListener('input', fillRmClipSelect);

function playRmClip(clip) {
  S.rmClip = clip;
  if (S.object) viewer.play(clip, S.playBoneMap || {}, { loop: true, speed: 1 });
}
function rmClipOrWarn(resultId, what = 'clip') {
  if (!S.rmClip) { setResult(resultId, `Chưa có ${what} đang áp — áp 1 clip ở mục 5.1 trước.`); return null; }
  return S.rmClip;
}

$('btn-ba-rm-preview').addEventListener('click', () => {
  const sel = rmSelectedClip();
  if (!sel) { setResult('ba-rm-lib-result', 'Chưa chọn clip.'); return null; }
  const r = rmPreviewClip(sel.packId, sel.clipId);
  if (!r.ok) { setResult('ba-rm-lib-result', 'Lỗi: ' + esc(r.reason)); return null; }
  setResult('ba-rm-lib-result', `XEM TRƯỚC — <b>${esc(r.name)}</b> (${r.kind} · thể loại ${esc(r.category)}): ${r.duration} s · ${r.frames} frame · ${r.tracks} track · procedural của clone: <b>${r.procedural ? 'có' : 'không'}</b>.<br><span class="muted">${esc(r.note)}</span>`);
  return r;
});
async function applyRmClip() {
  const sel = rmSelectedClip();
  if (!sel) { setResult('ba-rm-lib-result', 'Chưa chọn clip.'); return null; }
  Prog.start('Áp clip RealMotion…');
  Prog.step('Đọc clip procedural từ packs…', 0.3);
  await sleep(0);
  const r = rmApplyClip(sel.packId, sel.clipId, S.height);
  if (!r.ok) { Prog.finish('Lỗi: ' + r.reason); setResult('ba-rm-lib-result', 'Lỗi: ' + esc(r.reason)); return null; }
  Prog.step('Phát clip lên viewport…', 0.7);
  playRmClip(r.clip);
  Prog.finish(`Đã áp clip "${r.name}" trong ${r.applyMs} ms`);
  setResult('ba-rm-lib-result', `Đã áp clip <b>${esc(r.name)}</b> (${r.kind} · thể loại ${esc(r.category)} · ${r.duration} s · ${r.frames} frame · ${r.tracks} track) trong <b>${r.applyMs} ms</b>, seam error ${r.seamError}.<br><span class="muted">${esc(r.note)}</span>`);
  return r;
}
$('btn-ba-rm-apply').addEventListener('click', applyRmClip);
$('btn-ba-rm-fav').addEventListener('click', () => {
  const sel = rmSelectedClip();
  if (!sel) return null;
  const r = rmFavAdd(S.rmFav, sel.packId, sel.clipId);
  S.rmFav = r.favs;
  saveRmFav();
  renderRmFavList();
  setResult('ba-rm-lib-result', r.ok ? `Đã thêm <b>${esc(sel.clipId)}</b> vào Favourites (${S.rmFav.length} clip) — lưu localStorage (chỉ trang này), truy cập 1 click ở hàng dưới.` : esc(r.reason));
  return r;
});
$('btn-ba-rm-fav-clear').addEventListener('click', () => {
  S.rmFav = [];
  saveRmFav();
  renderRmFavList();
  setResult('ba-rm-lib-result', 'Đã xóa hết Favourites.');
});

$('btn-ba-rm-dummy-list').addEventListener('click', () => {
  const ds = rmDummyCharacters(S.height);
  setResult('ba-rm-dummy-result', ds.map((d) => `<b>${esc(d.label)}</b>: ${d.joints} khớp (${esc(JSON.stringify(d.detail))}) — ${esc(d.note)}`).join('<br>'));
  return ds;
});
async function applyRmDummy(dummyId) {
  const sel = rmSelectedClip();
  if (!sel) { setResult('ba-rm-dummy-result', 'Chưa chọn clip ở mục 5.1.'); return null; }
  Prog.start('Áp clip lên Dummy…');
  Prog.step('Retarget clip sang rig dummy…', 0.5);
  await sleep(0);
  const r = rmApplyClipToDummy(dummyId, sel.packId, sel.clipId, S.height);
  if (!r.ok) { Prog.finish('Lỗi: ' + r.reason); setResult('ba-rm-dummy-result', 'Lỗi: ' + esc(r.reason)); return null; }
  Prog.finish(`Đã áp lên ${r.dummyLabel} trong ${r.applyMs} ms`);
  setResult('ba-rm-dummy-result', `Dummy <b>${esc(r.dummyLabel)}</b> — áp clip <b>${esc(r.clipName)}</b> (${r.duration} s · ${r.frames} frame) trong <b>${r.applyMs} ms</b>: map <b>${r.mapped}/${r.targetCount}</b> khớp (coverage ${r.coverage}%), lệch góc tối đa <b>${r.maxAngleErrorDeg}°</b>.<br><span class="muted">${esc(r.note)}</span>`);
  return r;
}
$('btn-ba-rm-dummy-arp64').addEventListener('click', () => applyRmDummy('arp64'));
$('btn-ba-rm-dummy-rigify').addEventListener('click', () => applyRmDummy('rigify'));
$('btn-ba-rm-dummy-mixamo21').addEventListener('click', () => applyRmDummy('mixamo21'));

$('btn-ba-rm-tweak').addEventListener('click', () => {
  const clip = rmClipOrWarn('ba-rm-vp-result');
  if (!clip) return null;
  const r = rmTweakClip(clip, $('ba-rm-tweak-bone').value, 'x', +$('ba-rm-tweak-deg').value);
  if (!r.ok) { setResult('ba-rm-vp-result', 'Lỗi: ' + esc(r.reason)); return null; }
  playRmClip(r.clip);
  setResult('ba-rm-vp-result', `Tweak — track <b>${esc(r.bone)}/x</b> cộng <b>${r.offsetDeg}°</b>: khoảng góc ${r.rangeBefore[0]}°…${r.rangeBefore[1]}° → <b>${r.rangeAfter[0]}°…${r.rangeAfter[1]}°</b> (thay đổi tối đa ${r.maxChangeDeg}°), ${r.tweakMs} ms.<br><span class="muted">${esc(r.note)}</span>`);
  return r;
});
$('btn-ba-rm-blend').addEventListener('click', () => {
  const clip = rmClipOrWarn('ba-rm-vp-result');
  if (!clip) return null;
  const [packId, clipId] = $('ba-rm-blend-b').value.split('/');
  const b = rmApplyClip(packId, clipId, S.height);
  if (!b.ok) { setResult('ba-rm-vp-result', 'Lỗi: ' + esc(b.reason)); return null; }
  const r = rmBlendClips(clip, b.clip, +$('ba-rm-blend-w').value);
  if (!r.ok) { setResult('ba-rm-vp-result', 'Lỗi blend.'); return null; }
  playRmClip(r.clip);
  setResult('ba-rm-vp-result', `Blend — "${esc(clip.name)}" + "${esc(b.name)}" (w=${r.weight}): trộn <b>${r.blendedTracks}/${r.totalTracksA}</b> track chung; lệch góc tối đa so với clip A <b>${r.maxDevFromADeg}°</b>, so với clip B <b>${r.maxDevFromBDeg}°</b>, ${r.blendMs} ms.<br><span class="muted">${esc(r.note)}</span>`);
  return r;
});
$('btn-ba-rm-reverse').addEventListener('click', () => {
  const clip = rmClipOrWarn('ba-rm-vp-result');
  if (!clip) return null;
  const r = rmReverseClip(clip);
  playRmClip(r.clip);
  setResult('ba-rm-vp-result', `Reverse — clip đảo ngược: frame đầu ${r.firstValueBefore}° → <b>${r.firstValueAfter}°</b> (frame cuối cũ), thay đổi tối đa ${r.maxChangeDeg}°, ${r.reverseMs} ms.<br><span class="muted">${esc(r.note)}</span>`);
  return r;
});
$('btn-ba-rm-smooth').addEventListener('click', () => {
  const clip = rmClipOrWarn('ba-rm-vp-result');
  if (!clip) return null;
  const r = rmSmoothClip(clip, +$('ba-rm-smooth-w').value);
  playRmClip(r.clip);
  setResult('ba-rm-vp-result', `Smooth — cửa sổ ${r.window} frame (vòng tròn, giữ seam): jerk ước lượng <b>${r.jerkBefore} → ${r.jerkAfter}</b> (giảm <b>${r.reductionPct}%</b>), ${r.smoothMs} ms.<br><span class="muted">${esc(r.note)}</span>`);
  return r;
});

$('btn-ba-rm-footlock').addEventListener('click', () => {
  const clip = rmClipOrWarn('ba-rm-foot-result');
  if (!clip) return null;
  const r = rmApplyFootLock(clip, S.height, $('ba-rm-foot-leg').value);
  if (!r.ok) { setResult('ba-rm-foot-result', 'Lỗi: ' + esc(r.reason) + ' — thử clip đi/chạy (basic_walk / basic_run).'); return null; }
  setResult('ba-rm-foot-result', `Foot Lock — chân <b>${r.leg === 'legL' ? 'trái' : 'phải'}</b>, clip <b>${esc(r.clipId)}</b>: slide <b>${r.slideBeforeMm} mm → ${r.slideAfterMm} mm</b> (giảm ${r.reductionPct}%) trong ${r.lockedFrames}/${r.totalFrames} frame stance (heel strike frame ${r.heelStrikeFrame} → toe-off frame ${r.toeOffFrame}), khóa tại (${r.lockXM} m, ${r.lockYM} m). Gối bù tối đa <b>${r.maxKneeFlexDeg}°</b>${r.unreachableFrames ? `; ${r.unreachableFrames} frame không với tới (hông nhún lên, thiếu tối đa ${r.maxShortfallMm} mm).` : '; mọi frame stance đều với tới.'}<br><span class="muted">${esc(r.note)}</span>`);
  return r;
});

function rmArmChain() { return { l1: 0.15 * S.height, l2: 0.14 * S.height, fkAngles: [10, 20] }; }
$('btn-ba-rm-ikfk-snap').addEventListener('click', () => {
  const mode = $('ba-rm-ikfk-mode').value;
  const target = mode === 'ik-to-fk' ? { x: +$('ba-rm-ikfk-x').value, y: +$('ba-rm-ikfk-y').value } : null;
  const r = rmIkFkSnap(rmArmChain(), target, mode);
  setResult('ba-rm-ikfk-result', `Snap ${mode === 'ik-to-fk' ? 'IK→FK' : 'FK→IK'} — target (${r.target.x} m, ${r.target.y} m): góc FK sau snap <b>[${r.snappedAngles[0]}°, ${r.snappedAngles[1]}°]</b>, sai số đầu mút <b>${r.errorMm} mm</b> (${r.reachable ? 'trong tầm với' : 'NGOÀI TẦM VỚI — đã kẹp về tầm xa nhất'}).<br><span class="muted">${esc(r.note)}</span>`);
  return r;
});
$('btn-ba-rm-ikfk-bake').addEventListener('click', () => {
  const frames = Math.max(2, +$('ba-rm-bake-frames').value || 24);
  const r = rmBakeIkFk(rmArmChain(), { x: 0.05, y: -0.25 * S.height }, { x: 0.15, y: -0.2 * S.height }, frames);
  setResult('ba-rm-ikfk-result', `Bake IK→FK — <b>${r.keyframes} keyframe</b> trong ${r.bakeMs} ms: lệch đầu mút lớn nhất so với đường IK lý tưởng <b>${r.maxDevMm} mm</b>${r.unreachableFrames ? `; ${r.unreachableFrames} frame ngoài tầm với.` : ' (trong tầm với).'}<br><span class="muted">${esc(r.note)}</span>`);
  return r;
});

$('btn-ba-rm-strip').addEventListener('click', () => {
  const clip = rmClipOrWarn('ba-rm-strip-result');
  if (!clip) return null;
  const r = rmStripTimer(clip, +$('ba-rm-strip-start').value, +$('ba-rm-strip-end').value, +$('ba-rm-strip-factor').value);
  if (!r.ok) { setResult('ba-rm-strip-result', 'Lỗi: ' + esc(r.reason)); return null; }
  playRmClip(r.clip);
  setResult('ba-rm-strip-result', `Strip Timer <b>${r.factor}×</b> (frame ${r.startFrame}–${r.endFrame}): thời lượng <b>${r.durationBefore} s → ${r.durationAfter} s</b>, hệ số đo được <b>${r.measuredFactor}</b> (${r.factorMatch ? 'khớp đúng hệ số yêu cầu' : 'LỆCH — kiểm tra lại'}), ${r.affectedKeyframes} keyframe bị ảnh hưởng, ${r.stripMs} ms.<br><span class="muted">${esc(r.note)}</span>`);
  return r;
});

async function runRmRetarget(sourceId) {
  const sel = rmSelectedClip();
  if (!sel) { setResult('ba-rm-retarget-result', 'Chưa chọn clip ở mục 5.1.'); return null; }
  Prog.start('Retarget RealMotion…');
  Prog.step('Build bảng map theo topology…', 0.5);
  await sleep(0);
  const r = rmRetargetFrom(sourceId, sel.packId, sel.clipId, S.height);
  Prog.finish(`Retarget xong trong ${r.totalMs} ms`);
  setResult('ba-rm-retarget-result', `Retarget <b>${esc(r.sourceLabel)}</b> → ARP — clip <b>${esc(sel.clipId)}</b>: map <b>${r.mapped}/${r.targetCount}</b> khớp (coverage ${r.coverage}%), lệch góc tối đa <b>${r.maxAngleErrorDeg}°</b>, ${r.retargetMs} ms.<br><span class="muted">Mapping theo topology (vị trí xương), không theo tên.</span>`);
  return r;
}
async function runRmCascadeur() {
  const sel = rmSelectedClip();
  if (!sel) { setResult('ba-rm-retarget-result', 'Chưa chọn clip ở mục 5.1.'); return null; }
  Prog.start('Retarget từ Cascadeur…');
  Prog.step('Bước 1: phát hiện rig nguồn…', 0.3);
  await sleep(0);
  const r = rmRetargetCascadeur(sel.packId, sel.clipId, S.height);
  Prog.finish(`Retarget Cascadeur xong trong ${r.totalMs} ms`);
  setResult('ba-rm-retarget-result', `Retarget từ <b>Cascadeur</b> (3 bước): 1) phát hiện rig nguồn <b>${esc(r.steps[0].label)}</b> (độ tin cậy ${r.detectConfidence}%, ${r.steps[0].matched}/${r.steps[0].total} pattern); 2) build bảng map: <b>${r.mapped}/${r.targetCount}</b> khớp (coverage ${r.coverage}%); 3) retarget + bake: lệch góc tối đa <b>${r.maxAngleErrorDeg}°</b>, tổng ${r.totalMs} ms.<br><span class="muted">${esc(r.note)}</span>`);
  return r;
}
$('btn-ba-rm-retarget').addEventListener('click', () => runRmRetarget($('ba-rm-src').value));
$('btn-ba-rm-cascadeur').addEventListener('click', runRmCascadeur);

$('btn-ba-rm-cmp').addEventListener('click', () => {
  const rows = [['Tiêu chí', 'RealMotion Pro', 'Puppet Studio']];
  for (const c of REALMOTION_COMPARE) rows.push([esc(c.criterion), esc(c.realmotion), esc(c.puppet)]);
  setResult('ba-rm-cmp-result', table(rows) + `<p class="muted">Kết luận: <b>Puppet Studio làm rig, RealMotion Pro cho rig chuyển động</b> — bổ trợ nhau (xem Pipeline mục 5.10). Nguồn: ${esc(REALMOTION_INFO.source)} — kiểm tra ${REALMOTION_INFO.checkedDate}. Puppet Studio: Beta, miễn phí Discord / $21 Superhive.</p>`);
  return REALMOTION_COMPARE.length;
});
$('btn-ba-rm-price').addEventListener('click', () => {
  const i = REALMOTION_INFO;
  setResult('ba-rm-price-result', `<b>RealMotion Pro</b> — tác giả <b>${esc(i.author)}</b> · phiên bản <b>${esc(i.version)}</b> (v1.57.8.1 cho Blender 3.6–4.5; v1.60.1 cho Blender 5.0x) · Blender ${esc(i.blender)}.<br>Giá đã kiểm chứng (Superhive, ${i.checkedDate}): <b>$${i.priceNow}</b> (${esc(i.priceSaleNote)}; giá gốc <b>$${i.priceBase}</b>). Dải giá trong kết quả tìm kiếm: ${esc(i.priceRangeNote)}<br>Đánh giá đã kiểm chứng: <b>${i.verifiedRating} sao từ ${i.verifiedReviews} đánh giá</b> (95% 5 sao) — ${esc(i.verifiedRatingNote)}<br><b>Chưa kiểm chứng:</b> ${esc(i.priceUnverifiedNote)}<br>Nguồn: <a href="${esc(i.buyUrl)}" target="_blank" rel="noopener">${esc(i.source)}</a> (trang Ratings + Product, crawl 2026-11-30).`);
  return { priceNow: i.priceNow, priceBase: i.priceBase, verifiedReviews: i.verifiedReviews, salesVerified: i.salesVerified };
});
$('btn-ba-rm-pipe').addEventListener('click', () => {
  const steps = rmPipelineSteps();
  setResult('ba-rm-pipe-result', steps.map((s) => `<b>Chặng ${s.n} — ${esc(s.tool)}</b>: ${esc(s.does)}<br>→ Đầu ra: <b>${esc(s.output)}</b>`).join('<br><br>') + `<br><span class="muted">Pipeline hoàn chỉnh: Puppet Studio (làm rig) → RealMotion Pro (khoác animation) → Meshy.ai/AccuRIG/Rigify (tạo model/rig thô hoặc thay thế). Trình duyệt KHÔNG xuất được FBX — chặng 4 cần Blender thật.</span>`);
  return steps.length;
});
fillRmClipSelect();
fillRmBlendSelect();
renderRmFavList();

// ---------- 4. Trình quản lý Add-ons ----------
const MgrProg = new ArpProgress($('ba-mgr-progress-host'));
let mgrReader = null;

function renderMgrList() {
  const q = $('ba-mgr-q').value, cat = $('ba-mgr-cat').value, price = $('ba-mgr-price').value;
  const list = filterAddons(ADDON_CATALOG, { q, category: cat, price });
  $('ba-mgr-count').textContent = `Hiện ${list.length}/${ADDON_CATALOG.length} add-on`;
  $('ba-mgr-list').innerHTML = list.map((a) => {
    const st = S.mgrState[a.id] || { enabled: true, installed: !!a.builtin };
    return `<div class="addon-card${st.enabled ? '' : ' off'}" data-id="${a.id}">
      <h4>${esc(a.name)} ${a.beta ? '<span class="badge-puppet">BETA</span>' : ''}</h4>
      <div class="meta">${esc(a.author)} · v${esc(a.version)} · Blender ${esc(a.blender)} · ${esc(a.priceLabel)} · ${esc(a.license)}</div>
      <p>${esc(a.description)}</p>
      <div class="meta">Danh mục: ${a.categories.join(', ')} · Module Blender: <code>${esc(a.module)}</code>${a.zipHint ? ` · File .zip: <code>${esc(a.zipHint)}</code>` : ''}</div>
      <div class="row">
        <label class="check"><input type="checkbox" class="mgr-toggle" data-id="${a.id}" ${st.enabled ? 'checked' : ''}> Bật</label>
        <label class="check"><input type="checkbox" class="mgr-installed" data-id="${a.id}" ${st.installed ? 'checked' : ''}> Đã cài trong Blender</label>
        <button class="mgr-guide" data-id="${a.id}">Cài đặt</button>
        <a href="${a.url}" target="_blank" rel="noopener">Trang chính thức</a>
      </div>
    </div>`;
  }).join('') || '<p class="muted">Không có add-on nào khớp bộ lọc — thử đổi từ khóa/danh mục/giá.</p>';
  $('ba-mgr-custom').innerHTML = S.customAddons.length ? '<h3>Add-on của bạn (chỉ trong phiên này — không lưu lên đâu)</h3>' + S.customAddons.map((c, i) => `<div class="addon-card"><h4>${esc(c.name)}</h4><div class="meta">${esc(c.author)} · v${esc(c.version)} · Blender ${esc(c.blender)} · ${esc(c.location)} · từ ${esc(c.source)} · đọc trong ${c.readMs} ms</div><p>${esc(c.description)}</p><div class="row"><label class="check"><input type="checkbox" class="mgr-custom-toggle" data-i="${i}" ${c.enabled !== false ? 'checked' : ''}> Bật (chỉ ghi nhớ trong phiên)</label></div></div>`).join('') : '';
}
$('ba-mgr-q').addEventListener('input', renderMgrList);
$('ba-mgr-cat').addEventListener('change', renderMgrList);
$('ba-mgr-price').addEventListener('change', renderMgrList);
$('ba-mgr-list').addEventListener('change', (e) => {
  const t = e.target;
  const id = t.dataset.id;
  if (!id || !S.mgrState[id]) return;
  if (t.classList.contains('mgr-toggle')) {
    S.mgrState[id].enabled = t.checked;
    saveMgrState();
    renderMgrList();
    refreshLocks();
  } else if (t.classList.contains('mgr-installed')) {
    S.mgrState[id].installed = t.checked;
    saveMgrState();
    setResult('ba-mgr-result', `${addonById(id).name}: đã đánh dấu <b>${t.checked ? 'đã cài trong Blender' : 'chưa cài'}</b>. (Trang không tự kiểm tra được Blender thật của bạn — trạng thái này do bạn tự đánh dấu.)`);
  }
});
$('ba-mgr-custom').addEventListener('change', (e) => {
  const t = e.target;
  if (t.classList.contains('mgr-custom-toggle')) {
    const c = S.customAddons[+t.dataset.i];
    if (c) c.enabled = t.checked;
  }
});
$('ba-mgr-list').addEventListener('click', (e) => {
  const btn = e.target.closest('.mgr-guide');
  if (!btn) return;
  const a = addonById(btn.dataset.id);
  if (!a) return;
  const steps = [];
  if (a.id === 'arp') steps.push('MUA CHÍNH THỨC TRƯỚC: Auto-Rig Pro là add-on trả phí ($25 Lite / $50 Full) — không có bản miễn phí, không dùng bản lậu.');
  if (a.id === 'puppet') steps.push('Đang Beta: miễn phí trên Discord của tác giả, hoặc mua/ủng hộ $21 trên Superhive (giảm từ $30).');
  if (a.builtin) {
    steps.push('Mở Blender → Edit > Preferences > Add-ons.', 'Tìm "Rigify" trong ô tìm kiếm.', 'Tích checkbox để bật. Không cần tải file — Rigify tích hợp sẵn trong Blender.');
  } else {
    steps.push(`Tải file .zip CHÍNH THỨC tại: ${a.url}${a.zipHint ? ` (file gợi ý: ${a.zipHint})` : ''}.`, 'Mở Blender → Edit > Preferences > Add-ons → Install…', 'Chọn file .zip vừa tải → Install Add-on.', 'Tích checkbox để bật add-on.', 'Hoặc dùng nút “Tải script cài đặt Blender (.py)” ở dưới — script cài + bật hàng loạt từ thư mục .zip của bạn.');
  }
  setResult('ba-mgr-guide-result', `<b>Cài đặt ${esc(a.name)}</b><ol>${steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol><p class="muted">Link chính thức: <a href="${a.url}" target="_blank" rel="noopener">${esc(a.url)}</a></p>`);
});
$('btn-ba-mgr-script').addEventListener('click', () => {
  const selected = ADDON_CATALOG.filter((a) => S.mgrState[a.id]?.enabled !== false);
  const g = buildBlenderInstallScript(selected, { date: '2026-11-30' });
  downloadText(g.script, 'blender-addon-install.py', 'text/x-python');
  setResult('ba-mgr-result', `Đã tải script <b>blender-addon-install.py</b> (${g.bytes} byte, ${g.lines} dòng) cho <b>${g.count} add-on đang bật</b>: ${selected.map((a) => esc(a.name)).join(', ')}. Chạy trong Blender: Scripting workspace → Open → Run Script, sau khi sửa đúng 1 chỗ ZIP_DIR thành thư mục chứa file .zip chính thức bạn đã tải. Script KHÔNG tải add-on hộ bạn (đặc biệt ARP trả phí) và không chứa code của add-on nào.`);
  return g;
});
$('btn-ba-mgr-manifest').addEventListener('click', () => {
  const m = buildManifest(S.mgrState, S.customAddons);
  downloadText(JSON.stringify(m, null, 2), 'blender-addons-manifest.json', 'application/json');
  setResult('ba-mgr-result', `Đã xuất manifest JSON (${ADDON_CATALOG.length} add-on + ${S.customAddons.length} add-on của bạn). Nhập lại bằng nút “Nhập manifest JSON” để khôi phục đúng trạng thái bật/tắt.`);
  return m;
});
$('btn-ba-mgr-import').addEventListener('click', () => $('ba-mgr-manifest-file').click());
$('ba-mgr-manifest-file').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  const text = await f.text();
  const p = parseManifest(text);
  if (!p.ok) { setResult('ba-mgr-result', `Nhập manifest thất bại: <b>${esc(p.reason)}</b>`); return; }
  S.mgrState = p.state;
  saveMgrState();
  renderMgrList();
  refreshLocks();
  setResult('ba-mgr-result', `Đã nhập manifest: khôi phục trạng thái bật/tắt của ${ADDON_CATALOG.length} add-on${p.custom.length ? ` + ${p.custom.length} add-on tùy chỉnh (chỉ ghi tên, không khôi phục file)` : ''}.`);
});
async function browserInflateRaw(comp) {
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([comp]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
$('btn-ba-mgr-add').addEventListener('click', () => $('ba-mgr-file').click());
$('ba-mgr-file').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  const t0 = performance.now();
  MgrProg.start(`Đọc ${f.name}`, { cancellable: true });
  $('btn-ba-mgr-cancel').disabled = false;
  try {
    const buf = await new Promise((resolve, reject) => {
      const r = new FileReader();
      mgrReader = r;
      MgrProg.onCancel = () => { try { r.abort(); } catch { /* đã dừng */ } };
      r.onprogress = (ev) => {
        if (ev.lengthComputable && ev.total > 0) {
          const pct = ev.loaded / ev.total;
          MgrProg.step(`Đang đọc ${f.name}…`, pct);
          const elapsed = (performance.now() - t0) / 1000;
          if (pct > 0.05) MgrProg.setEta(`ETA ~${Math.max(0, elapsed * (1 - pct) / pct).toFixed(1)} s`);
        }
      };
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(new Error('Không đọc được file'));
      r.onabort = () => reject(new Error('Đã hủy đọc file'));
      r.readAsArrayBuffer(f);
    });
    MgrProg.step('Đang phân tích bl_info…', 0.95);
    const res = await readAddonFile(f.name, new Uint8Array(buf), browserInflateRaw);
    if (!res.ok) {
      MgrProg.finish('Lỗi: ' + res.reason);
      setResult('ba-mgr-result', `Thêm add-on thất bại: <b>${esc(res.reason)}</b> (file ${esc(f.name)}).`);
      return;
    }
    S.customAddons.push({ ...res.info, source: res.source, readMs: res.readMs, enabled: true });
    MgrProg.finish(`Đã thêm ${res.info.name} trong ${res.readMs} ms`);
    renderMgrList();
    setResult('ba-mgr-result', `Đã thêm add-on <b>${esc(res.info.name)}</b> v${esc(res.info.version)} — ${esc(res.info.author)} (Blender ${esc(res.info.blender)}). Chỉ trong phiên này, không lưu lên đâu. Đọc file trong ${res.readMs} ms.`);
  } catch (err) {
    MgrProg.finish('Đã hủy/lỗi: ' + err.message);
    setResult('ba-mgr-result', `Đọc file dừng: ${esc(err.message)}.`);
  } finally {
    $('btn-ba-mgr-cancel').disabled = true;
    mgrReader = null;
  }
});
$('btn-ba-mgr-cancel').addEventListener('click', () => { if (mgrReader) mgrReader.abort(); });

// ---------- driver API cho kiểm thử trình duyệt thật ----------
window.__blenderaddons = {
  get state() {
    return { height: S.height, hasModel: !!S.object, hasArpRig: !!S.arpRig, edition: S.edition, arpJoints: S.arpRig ? S.arpRig.jointCount : 0 };
  },
  async importFile(url) {
    const res = await fetch(url);
    const blob = await res.blob();
    const file = new File([blob], url.split('/').pop(), { type: 'model/gltf-binary' });
    return importAndRig(file);
  },
  async runSmart() { return runSmart(); },
  async runModular() { return runModular(); },
  async runFacial() { return runFacial(); },
  async runRemap() { return runRemap(); },
  async runExport() { return runExport(); },
  async runRigify() { return runRigify(); },
  async runPuppet() {
    const out = {};
    out.rig = runPuppetRig();
    out.limb = changeLimbType(S.puppetRig, 'armL', { fingers: 3 });
    S.puppetRig.jointCount = out.limb.afterCount;
    out.silhouette = silhouetteCue('legHuman', 0.5 * S.height, S.height);
    const sample = S.rigPos.filter((_, i) => i % Math.max(1, Math.floor(S.rigPos.length / 2000)) === 0).slice(0, 2000);
    out.skin = autoSkin(S.puppetRig, sample.length ? sample : S.puppetRig.joints.map((j) => j.pos));
    S.puppetSkin = out.skin;
    out.addLimb = addLimbAfterSkin(S.puppetRig, out.skin, { id: 'wingL', type: 'wing', side: 'L', feathers: 2 });
    out.clips = {};
    for (const k of ['walk', 'run', 'idle', 'jump', 'dance']) out.clips[k] = generatePuppetClip(k, { strideM: 0.3 * S.height });
    out.shake = generatePuppetClip('walk', { shake: 0.005 });
    out.path = motionPath('walk', 'foot_L', { duration: 2 });
    out.pinned = pinMotionPath(out.path, 'puppet-foot_L');
    out.monitor = monitorDeformation(S.puppetRig, { bone: 'spine2', scale: 3 });
    out.scaleOk = scaleVisualization(1.0);
    out.scaleBad = scaleVisualization(0.5);
    out.convert = rigifyConvert(generateRigifyRig('human', S.height, { fingers: true, face: false }));
    out.merge = mergeSkeletons(S.puppetRig, S.puppetRig);
    out.stick = stickTo('head');
    out.compare = PUPPET_COMPARE.length;
    out.when = PUPPET_WHEN.length;
    return out;
  },
  async runRealMotion() {
    const out = {};
    $('ba-rm-cat').value = 'all';
    $('ba-rm-q').value = '';
    fillRmClipSelect();
    $('ba-rm-clip').value = 'basic-states-12/basic_walk';
    out.stats = rmLibraryStats();
    out.searchWalk = rmSearchClips('walk', 'all').length;
    out.preview = rmPreviewClip('basic-states-12', 'basic_walk');
    const ap = await applyRmClip();
    out.apply = ap ? { name: ap.name, duration: ap.duration, frames: ap.frames, applyMs: ap.applyMs, seamError: ap.seamError } : null;
    out.dummies = rmDummyCharacters(S.height).map((d) => ({ id: d.id, joints: d.joints }));
    out.dummyApply = await applyRmDummy('rigify');
    out.tweak = (() => { const r = rmTweakClip(S.rmClip, 'legL', 'x', 10); if (r.ok) playRmClip(r.clip); return r.ok ? { maxChangeDeg: r.maxChangeDeg, rangeAfter: r.rangeAfter } : r; })();
    out.blend = (() => { const b = rmApplyClip('basic-states-12', 'basic_run', S.height); const r = rmBlendClips(S.rmClip, b.clip, 0.5); if (r.ok) playRmClip(r.clip); return r.ok ? { blendedTracks: r.blendedTracks, maxDevFromADeg: r.maxDevFromADeg, maxDevFromBDeg: r.maxDevFromBDeg } : r; })();
    out.reverse = (() => { const r = rmReverseClip(S.rmClip); if (r.ok) playRmClip(r.clip); return r.ok ? { maxChangeDeg: r.maxChangeDeg } : r; })();
    out.smooth = (() => { const r = rmSmoothClip(S.rmClip, 5); if (r.ok) playRmClip(r.clip); return r.ok ? { jerkBefore: r.jerkBefore, jerkAfter: r.jerkAfter, reductionPct: r.reductionPct } : r; })();
    const walkClip = rmApplyClip('basic-states-12', 'basic_walk', S.height).clip;
    out.footLockL = rmApplyFootLock(walkClip, S.height, 'legL');
    out.footLockR = rmApplyFootLock(walkClip, S.height, 'legR');
    const runClip = rmApplyClip('basic-states-12', 'basic_run', S.height).clip;
    out.footLockRun = rmApplyFootLock(runClip, S.height, 'legL');
    out.ikfkSnap = rmIkFkSnap({ l1: 0.15 * S.height, l2: 0.14 * S.height, fkAngles: [10, 20] }, { x: 0.1, y: -0.2 * S.height }, 'ik-to-fk');
    out.ikfkBake = rmBakeIkFk({ l1: 0.15 * S.height, l2: 0.14 * S.height }, { x: 0.05, y: -0.25 * S.height }, { x: 0.15, y: -0.2 * S.height }, 24);
    out.strip = (() => { const r = rmStripTimer(walkClip, 0, 24, 2); return r.ok ? { durationBefore: r.durationBefore, durationAfter: r.durationAfter, measuredFactor: r.measuredFactor, affectedKeyframes: r.affectedKeyframes } : r; })();
    out.retarget = await runRmRetarget('mixamo21');
    out.cascadeur = await runRmCascadeur();
    out.retargetDaz = rmRetargetFrom('daz', 'basic-states-12', 'basic_walk', S.height);
    out.detect = rmDetectSourceRig(['Hips', 'Spine', 'LeftArm', 'LeftUpLeg']);
    out.compare = REALMOTION_COMPARE.length;
    out.pipeline = rmPipelineSteps().length;
    out.price = { now: REALMOTION_INFO.priceNow, base: REALMOTION_INFO.priceBase, reviews: REALMOTION_INFO.verifiedReviews, salesVerified: REALMOTION_INFO.salesVerified };
    out.favCount = S.rmFav.length;
    return out;
  },
  mgrState() { return JSON.parse(JSON.stringify(S.mgrState)); },
  mgrToggle(id, on) {
    if (!S.mgrState[id]) return { ok: false, reason: 'không có add-on ' + id };
    S.mgrState[id].enabled = !!on;
    saveMgrState();
    renderMgrList();
    const locks = refreshLocks();
    const counts = countLockedPanels(S.mgrState);
    return { ok: true, id, enabled: !!on, locks, counts };
  },
  mgrCounts() { return countLockedPanels(S.mgrState); },
  mgrGenerateScript() {
    const selected = ADDON_CATALOG.filter((a) => S.mgrState[a.id]?.enabled !== false);
    const g = buildBlenderInstallScript(selected, { date: '2026-11-30' });
    return { bytes: g.bytes, lines: g.lines, count: g.count, names: selected.map((a) => a.name), hasZipDir: g.script.includes('ZIP_DIR = r"'), hasUrls: selected.every((a) => g.script.includes(a.url)) };
  },
  async mgrParseAddonBytes(b64, fileName) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return readAddonFile(fileName, bytes, browserInflateRaw);
  },
  mgrRender() { renderMgrList(); return document.querySelectorAll('#ba-mgr-list .addon-card').length; },
  async runAll() {
    const out = {};
    out.smart = await runSmart();
    out.modular = runModular();
    out.quadruped = buildQuadrupedRig(S.height);
    out.facial = runFacial();
    out.footRoll = footRoll(0.5, 0.5 * S.height);
    out.remap = runRemap();
    out.export = runExport();
    out.rigify = runRigify();
    out.litefull = LITE_VS_FULL.length;
    out.compare = runCompare();
    out.pipeline = pipelineSummary();
    return out;
  },
  overlapCheck() {
    const els = [...document.querySelectorAll('button')].filter((b) => {
      const r = b.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(b).visibility !== 'hidden' && !b.disabled;
    });
    const bad = [];
    for (let i = 0; i < els.length; i++) {
      for (let j = i + 1; j < els.length; j++) {
        const a = els[i].getBoundingClientRect(), b = els[j].getBoundingClientRect();
        const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ox > 2 && oy > 2) bad.push([els[i].id || els[i].textContent.slice(0, 20), els[j].id || els[j].textContent.slice(0, 20), Math.round(ox) + 'x' + Math.round(oy)]);
      }
    }
    return { checked: els.length, overlaps: bad };
  },
};
applyEditionLock();
renderMgrList();
applyAddonLocks();
