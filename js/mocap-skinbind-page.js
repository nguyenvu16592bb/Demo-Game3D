// mocap-skinbind-page.js — Motion Capture + Skin Bind Studio.
// Luật đo được trong trình duyệt — không phải AI cloud, không gọi API ngoài.
// Trình duyệt KHÔNG xuất được FBX. Bone Heat chỉ là xấp xỉ, không phải Bone
// Heat thật của Blender.
// Tái dùng qua import (không copy logic): js/import.js, js/mocap-import.js,
// js/mocap-bvh.js, js/mapping.js, js/viewer.js, js/autogen-progress.js,
// js/rigbiendang.js, js/autogen-ai-fix.js, js/testrig-measure.js,
// js/bvh-export.js, js/export.js, js/clip-tracks.js, js/auto-rig.js, js/rig.js.
// Module lõi bind da (js/mocap-skinbind-core.js) ĐÃ CÓ trên repo: trang
// import ĐÚNG CONTRACT của nó bằng dynamic import; chỉ khi import lỗi
// (hoặc 1 hàm ném lỗi vì khác chữ ký), trang dùng bản dự phòng tối giản
// trong trang và GHI RÕ trong UI (#msb-core-note) — không giả vờ là lõi thật.
import * as THREE from 'three';
import { loadCharacterFile } from '../js/import.js';
import { parseBVH, bvhBoneToRole } from '../js/mocap-bvh.js';
import { importMocap, sourceBoneToRole, KEY_TO_ROLE } from '../js/mocap-import.js';
import { autoMap, autoMapQuadruped, autoMapWithFallbacks, ROLES } from '../js/mapping.js';
import { Viewer } from '../js/viewer.js';
import { wireAutoGenBar, runSteps, stepLabel } from '../js/autogen-progress.js';
import { mountRigbiendangButton, detectDeformation, runGates, formatGatesSummary, TEST_RIG_MIN, MAPPING_MIN_PCT } from '../js/rigbiendang.js';
import { diagnoseToPlan, detectForm, HONESTY_NOTE } from '../js/autogen-ai-fix.js';
import { measureTestRig } from '../js/testrig-measure.js';
import { buildBVH, procClipToBVHFrames } from '../js/bvh-export.js';
import { exportCharacterGLB, downloadBlob, downloadJson } from '../js/export.js';
import { combineAxisTracksToQuats } from '../js/clip-tracks.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { BonesOverlay, GROUP_COLORS, GROUP_LABELS } from '../js/mocap-skinbind-bones.js';
import { buildSampleCharacter, SAMPLE_CHARACTER_NAME } from '../js/mocap-skinbind-sample.js';
import { buildPreviewFromBvh, samplePreviewPose, clampPreviewTime, PreviewOverlay, jointAngleDeg, previewRoleMap } from '../js/mocap-skinbind-preview.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const JOINT_LIMITS = { elbow: [-5, 155], knee: [-5, 150], wrist: [0, 75], ankle: [55, 145] };

// Nghịch đảo của canonicalizePositions (js/rig.js): cùng trục, đầu ngược
// (y-min tự nghịch đảo; y-max là đồng nhất). Dùng để đưa đỉnh fix cổ
// (tính trong không gian canon) về không gian gốc của charObj khi gắn mesh.
const DECANON = {
  'y-max': (p) => [p[0], p[1], p[2]],
  'y-min': (p) => [p[0], -p[1], p[2]],
  'z-max': (p) => [p[0], -p[2], p[1]],
  'z-min': (p) => [p[0], p[2], -p[1]],
  'x-max': (p) => [p[1], -p[0], p[2]],
  'x-min': (p) => [-p[1], p[0], p[2]],
};

const state = {
  charFile: null, charObj: null, charStats: null, bones: [], boneNames: [],
  skinnedMeshes: [], mapping: null, form: 'human',
  clips: [], activeClip: null, activeClipId: null,
  mixer: null, mixerAction: null, playing: false, speed: 1, loop: true,
  bindStats: null, bindPose: null, bindDone: false, coreUsed: false, coreMissing: [],
  heatmapBone: null, heatmapOn: false, isolate: false,
  lastGlbBlob: null, lastGlbName: null, gates: null, fixed: false,
  cancelled: false,
  preview: null, isSampleCharacter: false,
};

// ---------- module lõi: dynamic import theo đúng contract ----------
let core = null;
async function loadCore() {
  if (core) return core;
  try {
    core = await import('../js/mocap-skinbind-core.js');
    const names = ['bindNearestBones', 'normalizeWeights', 'smoothWeights', 'boneHeatApprox', 'BONE_HEAT_NOTE', 'findUnweighted', 'fixUnweighted', 'pruneZeroWeights', 'mirrorWeights', 'captureBindPose', 'restoreBindPose', 'boneWeightStats', 'vertexInfluences'];
    state.coreMissing = names.filter((n) => typeof core[n] === 'undefined');
    state.coreUsed = state.coreMissing.length === 0;
    $('msb-core-note').innerHTML = state.coreUsed
      ? `Module lõi <code>js/mocap-skinbind-core.js</code> đã nạp — dùng đúng contract (${esc(core.BONE_HEAT_NOTE || 'Bone Heat là xấp xỉ')}).`
      : `Module lõi <code>js/mocap-skinbind-core.js</code> ${state.coreMissing.length ? `thiếu hàm: ${esc(state.coreMissing.join(', '))}` : 'chưa có trên repo'} — đang dùng <b>bản dự phòng tối giản trong trang</b> (nearest-bone theo khoảng cách tới đoạn xương + làm mượt qua đỉnh kề). Kết quả vẫn đo thật bằng bảng weight + Test Rig bên dưới.`;
  } catch (err) {
    core = null; state.coreUsed = false;
    $('msb-core-note').innerHTML = `Module lõi <code>js/mocap-skinbind-core.js</code> <b>import lỗi</b> (${esc(err.message || err)}) — đang dùng <b>bản dự phòng tối giản trong trang</b> (nearest-bone theo khoảng cách tới đoạn xương + làm mượt qua đỉnh kề). Kết quả vẫn đo thật bằng bảng weight + Test Rig bên dưới.`;
  }
  return core;
}
const barCache = {};
function getBar(id) {
  if (!barCache[id]) barCache[id] = wireAutoGenBar($(id), { onCancel: () => { state.cancelled = true; } });
  return barCache[id];
}
function setInfo(el, msg) { $(el).textContent = msg || ''; }
// BUGFIX 2026-12-01: file này gọi showError() ở 22 chỗ nhưng trước đây
// KHÔNG định nghĩa nó ở đâu (showError duy nhất trong repo nằm ở
// js/live-camera-mocap.js, file khác, không được import) — bấm nhập nhân
// vật là văng unhandled rejection ngay showError('') đầu loadCharacter.
// #msb-error đã có trong HTML, helper $ đã có — 1 định nghĩa sửa cả 22 chỗ.
function showError(msg) { $('msb-error').textContent = msg || ''; }

// ---------- viewport ----------
const viewer = new Viewer($('msb-viewport'));
// Viewport xương (js/mocap-skinbind-bones.js): skeleton đầy đủ + chấm khớp
// tô màu theo nhóm, KHÔNG vẽ tên xương trong viewport 3D — tên chỉ hiện
// trong danh sách xương ở panel bên dưới. Mặc định: skeleton + khớp BẬT.
const bonesOverlay = new BonesOverlay(viewer.scene, THREE);
const playClock = new THREE.Clock();
viewer.onTick = () => {
  const dt = Math.min(playClock.getDelta(), 0.1);
  if (state.mixer && state.playing) {
    state.mixer.update(dt * state.speed);
    const t = state.mixerAction ? state.mixerAction.time : 0;
    const dur = state.activeClip ? state.activeClip.duration : 0;
    if (dur > 0) {
      $('msb-timeline').value = Math.round((t / dur) * 1000);
      $('msb-time-label').textContent = `${t.toFixed(2)} / ${dur.toFixed(2)} s`;
    }
  }
  // Skeleton preview (chưa có nhân vật): phát clip BVH trên stick-figure.
  if (state.preview && state.playing) {
    state.preview.mixer.update(dt * state.speed);
    const t = state.preview.action ? state.preview.action.time : 0;
    const dur = state.preview.duration || 0;
    if (dur > 0) {
      $('msb-timeline').value = Math.round((t / dur) * 1000);
      $('msb-time-label').textContent = `${t.toFixed(2)} / ${dur.toFixed(2)} s`;
    }
    state.preview.overlay.update();
  }
  bonesOverlay.update(); // xương bám theo tư thế xương hiện tại mỗi frame
};

// ---------- panel "Viewport xương" ----------
function refreshBonesInfo() {
  const d = bonesOverlay.getData();
  if (!d || !state.bones.length) {
    $('msb-bones-info').textContent = state.bones.length
      ? 'Chưa vẽ được skeleton.'
      : 'Chưa có nhân vật — nhập nhân vật để hiện xương.';
    return;
  }
  const grp = Object.entries(d.groups).filter(([, g]) => g.joints > 0)
    .map(([k, g]) => `${GROUP_LABELS[k]} ${g.joints}`).join(' · ');
  $('msb-bones-info').textContent = `Đang hiện ${d.stats.joints} khớp · ${d.stats.segments} đoạn xương`
    + (d.stats.axes ? ` · ${d.stats.axes} trục XYZ` : '')
    + (d.ghost ? ` · ghost nghỉ ${d.ghost.joints.length} khớp` : '')
    + (d.heatmap ? ' · màu theo weight' : '')
    + (d.selectedBone ? ` · đang chọn: ${d.selectedBone}` : '')
    + (grp ? ` — ${grp}` : '');
}
function refreshBoneList() {
  const ul = $('msb-bone-list');
  const sel = bonesOverlay.getData() ? bonesOverlay.getData().selectedBone : null;
  if (!state.bones.length) {
    ul.innerHTML = '<li style="color:var(--mut)">Chưa có nhân vật.</li>';
    refreshBonesInfo();
    return;
  }
  const data = bonesOverlay.getData();
  const colorOf = (name) => {
    const j = data && data.joints.find((x) => x.name === name);
    return j ? '#' + j.color.toString(16).padStart(6, '0') : '#888';
  };
  ul.innerHTML = state.bones.map((b) => {
    const g = data && data.joints.find((x) => x.name === b.name);
    const grpLabel = g ? GROUP_LABELS[g.group] : '';
    return `<li><button data-bone="${esc(b.name)}" class="${sel === b.name ? 'sel' : ''}"><span class="chip" style="background:${colorOf(b.name)}"></span>${esc(b.name)} <span style="color:var(--mut); font-size:12px">(${esc(grpLabel)})</span></button></li>`;
  }).join('');
  ul.querySelectorAll('button[data-bone]').forEach((btn) => btn.addEventListener('click', () => {
    bonesOverlay.selectBone(btn.dataset.bone);
    refreshBoneList();
  }));
  refreshBonesInfo();
}
function wireBonesPanel() {
  $('msb-bones-show').addEventListener('change', (e) => {
    bonesOverlay.setVisible(e.target.checked);
    refreshBonesInfo();
  });
  $('msb-bones-joints').addEventListener('change', (e) => {
    bonesOverlay.setOptions({ showJoints: e.target.checked });
    refreshBonesInfo();
  });
  $('msb-bones-axes').addEventListener('change', (e) => {
    bonesOverlay.setOptions({ showAxes: e.target.checked });
    refreshBonesInfo();
  });
  $('msb-bones-ghost').addEventListener('change', (e) => {
    bonesOverlay.setOptions({ showGhost: e.target.checked });
    refreshBonesInfo();
  });
  $('msb-bones-heat').addEventListener('change', (e) => {
    bonesOverlay.setOptions({ heatmap: e.target.checked });
    refreshBonesInfo();
  });
  $('msb-bones-only').addEventListener('change', (e) => {
    bonesOverlay.setOptions({ meshVisible: !e.target.checked });
    refreshBonesInfo();
  });
  document.querySelectorAll('input[data-bone-group]').forEach((cb) => cb.addEventListener('change', () => {
    const groups = {};
    document.querySelectorAll('input[data-bone-group]').forEach((c) => { groups[c.dataset.boneGroup] = c.checked; });
    bonesOverlay.setOptions({ visibleGroups: groups });
    refreshBonesInfo();
  }));
  $('msb-bones-thick').addEventListener('input', (e) => {
    const v = Number(e.target.value) || 1;
    $('msb-bones-thick-val').textContent = `×${v.toFixed(2).replace(/0$/, '')}`;
    bonesOverlay.setOptions({ thickness: v });
    refreshBonesInfo();
  });
}
wireBonesPanel();

// ---------- trạng thái nút — 1 chỗ duy nhất quyết định nút nào mở/khóa ----------
// (2026-12-01: trước đây mỗi chỗ tự bật vài nút khi có nhân vật, nên khi
// chưa có nhân vật thì Phát/Audit/Đo tay vung/Xuất đều khóa mà không có
// đường nào mở được — trang "bị chặn". Giờ: Phát/Audit/Đo tay vung mở khi
// có clip (qua nhân vật đã map HOẶC qua skeleton preview BVH); Manifest
// chỉ cần clip; Xuất GLB/BVH + cổng kiểm + Rigbiendang cần nhân vật.)
function refreshButtons() {
  const hasChar = !!state.charObj;
  const hasClip = state.clips.length > 0;
  const hasPreview = !!state.preview;
  $('msb-btn-play').disabled = !hasClip || (!hasChar && !hasPreview);
  const canMeasure = (hasChar && !!state.mapping) || hasPreview;
  $('msb-btn-audit').disabled = !hasClip || !canMeasure;
  $('msb-btn-wrist').disabled = !hasClip || !canMeasure;
  $('msb-btn-glb').disabled = !hasClip || !hasChar;
  $('msb-btn-bvh').disabled = !hasClip || !hasChar;
  $('msb-btn-manifest').disabled = !hasClip;
  $('msb-btn-gates').disabled = !hasChar;
  // Nút Rigbiendang do engine mount (không có trong HTML tĩnh): khóa khi
  // chưa có nhân vật thay vì để bấm được rồi im lặng.
  const rb = document.getElementById('btn-rigbiendang');
  if (rb) rb.disabled = !hasChar;
}

// ---------- skeleton preview từ clip BVH (chưa có nhân vật) ----------
function clearPreview() {
  if (state.preview) {
    try { state.preview.overlay.dispose(); } catch (_) { /* overlay đã dọn */ }
    if (state.preview.group.parent) state.preview.group.parent.remove(state.preview.group);
    state.preview = null;
  }
  const el = $('msb-preview-info');
  if (el) el.textContent = '';
}
function buildPreviewForClip(clip) {
  clearPreview();
  if (!clip || state.charObj) return false;
  if (!clip.bvhText) {
    $('msb-preview-info').textContent = 'Clip này không phải BVH nên không vẽ được skeleton preview — nhập nhân vật hoặc dùng nhân vật mẫu để xem clip trên nhân vật.';
    refreshButtons();
    return false;
  }
  try {
    const built = buildPreviewFromBvh(THREE, clip.bvhText, clip.bvhFileName || clip.name);
    viewer.scene.add(built.group);
    const overlay = new PreviewOverlay(viewer.scene, THREE);
    overlay.setSkeleton(built.jointsByName, built.hierarchy);
    const mixer = new THREE.AnimationMixer(built.group);
    const action = mixer.clipAction(built.clip);
    action.setLoop(THREE.LoopRepeat, Infinity);
    action.clampWhenFinished = true;
    state.preview = { ...built, mixer, action, overlay, clipId: clip.id };
    // Role -> khớp preview: ưu tiên mapping nguồn của clip (autoMap trên
    // xương nguồn); fallback bvhBoneToRole theo tên khớp.
    const roleMap = new Map();
    const srcMap = clip.sourceMapping && clip.sourceMapping.map;
    if (srcMap) {
      for (const [role, boneName] of Object.entries(srcMap)) {
        const o = built.jointsByName.get(boneName);
        if (o && !roleMap.has(role)) roleMap.set(role, o);
      }
    }
    if (!roleMap.size) {
      for (const [role, obj] of previewRoleMap(built.jointsByName)) roleMap.set(role, obj);
    }
    state.preview.roleMap = roleMap;
    samplePreviewPose(mixer, action, built.duration, 0);
    overlay.update();
    $('msb-preview-info').innerHTML = `Skeleton preview từ clip BVH <b>${esc(clip.name)}</b> — ${built.jointCount} khớp, dài ${built.duration.toFixed(2)} s (tỉ lệ vẽ ×${built.scale.toFixed(3)} để cao ~1,7 m; <b>đi tại chỗ</b> — chỉ giữ nhịp nhún dọc, để luôn thấy rõ tư thế). <b>Chưa có nhân vật</b> — đây là tư thế của clip, chưa phải nhân vật; nhập nhân vật hoặc dùng nhân vật mẫu để rig/bind.`;
    $('msb-time-label').textContent = `0.00 / ${built.duration.toFixed(2)} s`;
    refreshButtons();
    return true;
  } catch (err) {
    $('msb-preview-info').textContent = 'Không vẽ được skeleton preview: ' + (err.message || err);
    refreshButtons();
    return false;
  }
}
function previewRolePos(role) {
  if (!state.preview) return null;
  const o = state.preview.roleMap.get(role);
  if (!o) return null;
  const v = new THREE.Vector3();
  o.getWorldPosition(v);
  return v;
}
function previewPoseInfo() {
  if (!state.preview) return null;
  const p = (role) => previewRolePos(role);
  const vec = (v) => (v ? [+v.x.toFixed(3), +v.y.toFixed(3), +v.z.toFixed(3)] : null);
  return {
    t: state.preview.action ? +state.preview.action.time.toFixed(2) : 0,
    wristL: vec(p('handL')),
    wristR: vec(p('handR')),
    elbowL: jointAngleDeg(p('upperArmL'), p('foreArmL'), p('handL')),
    elbowR: jointAngleDeg(p('upperArmR'), p('foreArmR'), p('handR')),
    kneeL: jointAngleDeg(p('thighL'), p('calfL'), p('footL')),
    kneeR: jointAngleDeg(p('thighR'), p('calfR'), p('footR')),
  };
}

// ---------- 1. nhân vật ----------
function collectBones() {
  state.bones = [];
  if (state.charObj) state.charObj.traverse((o) => { if (o.isBone) state.bones.push(o); });
  if (!state.bones.length && state.charObj) {
    state.charObj.traverse((o) => { if (o.isSkinnedMesh && o.skeleton) state.bones = o.skeleton.bones.slice(); });
  }
  state.boneNames = state.bones.map((b) => b.name);
  state.skinnedMeshes = [];
  if (state.charObj) state.charObj.traverse((o) => { if (o.isSkinnedMesh) state.skinnedMeshes.push(o); });
}
function refreshMappingUI() {
  const m = state.mapping;
  const tbl = $('msb-map-table');
  if (!m) { tbl.innerHTML = '<tr><th>Vai trò</th><th>Xương đích</th><th>Trạng thái</th></tr><tr><td colspan="3">Chưa có nhân vật.</td></tr>'; return; }
  const pct = Math.round(m.coverage * 100);
  const verdict = pct >= 80 ? ['PASS', 'badge-pass'] : pct >= 50 ? ['REVIEW', 'badge-review'] : ['FAIL', 'badge-fail'];
  $('msb-map-summary').innerHTML = `Map được <b>${m.mapped}/${m.total}</b> vai trò (${pct}%) — <span class="${verdict[1]}">${verdict[0]}</span> (ngưỡng PASS ≥ 80%)${m.shared && Object.keys(m.shared).length ? ` — dùng chung xương: ${esc(Object.entries(m.shared).map(([r, b]) => `${r}→${b}`).join(', '))}` : ''}`;
  tbl.innerHTML = '<tr><th>Vai trò</th><th>Xương đích</th><th>Trạng thái</th></tr>' + ROLES.map((r) => {
    const bone = m.map[r.id];
    const opts = `<option value="">— không map —</option>` + state.boneNames.map((b) => `<option value="${esc(b)}"${b === bone ? ' selected' : ''}>${esc(b)}</option>`).join('');
    const st = bone ? (m.shared && m.shared[r.id] ? '<span class="badge-review">SHARED</span>' : '<span class="badge-pass">OK</span>') : '<span class="badge-fail">THIẾU</span>';
    return `<tr><td>${esc(r.label)} <span style="color:var(--mut)">(${esc(r.id)})</span></td><td><select data-role="${esc(r.id)}">${opts}</select></td><td>${st}</td></tr>`;
  }).join('');
  tbl.querySelectorAll('select[data-role]').forEach((sel) => sel.addEventListener('change', () => {
    const role = sel.dataset.role;
    state.mapping.map[role] = sel.value || null;
    const mapped = ROLES.filter((r) => state.mapping.map[r.id]).length;
    state.mapping.mapped = mapped; state.mapping.coverage = mapped / ROLES.length;
    refreshMappingUI();
  }));
  // bảng weight-paint: danh sách xương
  $('msb-paint-bone').innerHTML = '<option value="">— chọn xương —</option>' + state.boneNames.map((b) => `<option>${esc(b)}</option>`).join('');
}
async function loadCharacter(file) {
  if (!file) return;
  showError('');
  try {
    const { object, stats } = await loadCharacterFile(file);
    state.charFile = file; state.charObj = object; state.charStats = stats; state.isSampleCharacter = false;
    afterCharacterLoaded(file.name);
  } catch (err) { showError('Không đọc được nhân vật: ' + (err.message || err)); }
}
// Đường chung sau khi có nhân vật (file upload hoặc nhân vật mẫu): cập nhật
// UI, mapping, trạng thái nút; ẩn skeleton preview (nhân vật đã rig là
// đối tượng chính) và gắn lại clip đang chọn lên xương mới.
function afterCharacterLoaded(label) {
  collectBones();
  viewer.setObject(state.charObj);
  const rigged = state.charStats.skinnedMeshes > 0 && state.bones.length >= 15;
  $('msb-char-info').textContent = `${label} — ${state.charStats.meshes} mesh (${state.charStats.skinnedMeshes} skinned), ${state.charStats.verts.toLocaleString()} verts, ${state.bones.length} xương, cao ${state.charStats.height.toFixed(2)} m — ${rigged ? 'đã rig' : 'mesh-only (cần Auto-Rig)'}.`;
  bonesOverlay.setBones(state.bones, state.charObj);
  refreshBoneList();
  $('msb-char-kv').innerHTML = [
    [state.charStats.meshes, 'mesh'], [state.charStats.skinnedMeshes, 'skinned mesh'], [state.charStats.verts.toLocaleString(), 'đỉnh'],
    [state.bones.length, 'xương'], [state.charStats.height.toFixed(2) + ' m', 'chiều cao'],
    [rigged ? 'Đã rig' : 'Mesh-only', 'trạng thái rig'],
  ].map(([b, s]) => `<div><b>${b}</b><span>${s}</span></div>`).join('');
  $('msb-btn-autorig').disabled = rigged;
  state.mapping = state.form === 'quadruped' ? autoMapQuadruped(state.boneNames) : autoMapWithFallbacks(state.boneNames);
  refreshMappingUI();
  $('msb-btn-bind').disabled = !rigged;
  $('msb-btn-rebind').disabled = !rigged;
  clearPreview();
  if (state.activeClip) buildPlaybackClip();
  refreshButtons();
}
// Nhân vật mẫu (2026-12-01): mesh humanoid procedural dựng trong trình duyệt
// (js/mocap-skinbind-sample.js) — không tải file, không cần file sẵn.
// Mesh-only nên Auto-Rig mở khóa ngay sau khi bấm.
$('msb-btn-sample').onclick = () => {
  showError('');
  try {
    const { object, stats } = buildSampleCharacter(THREE);
    state.charFile = null; state.charObj = object; state.charStats = stats; state.isSampleCharacter = true;
    afterCharacterLoaded(SAMPLE_CHARACTER_NAME);
    $('msb-char-info').textContent += ' — bấm Auto-Rig để tạo xương rồi Bind.';
  } catch (err) { showError('Không tạo được nhân vật mẫu: ' + (err.message || err)); }
};
$('msb-char-file').addEventListener('change', (e) => loadCharacter(e.target.files[0]));
const charDrop = $('msb-char-drop');
charDrop.addEventListener('dragover', (e) => { e.preventDefault(); charDrop.classList.add('over'); });
charDrop.addEventListener('dragleave', () => charDrop.classList.remove('over'));
charDrop.addEventListener('drop', (e) => { e.preventDefault(); charDrop.classList.remove('over'); loadCharacter(e.dataTransfer.files[0]); });

// ---------- Auto-Rig (mesh-only) — đúng cách fbx-auto-gen-ai-app làm ----------
$('msb-btn-autorig').onclick = async () => {
  if (!state.charObj || !state.charStats) { showError('Chưa có nhân vật.'); return; }
  showError('');
  const { bar } = getBar('msb-autorig-progress');
  state.cancelled = false;
  try {
    const { runAutoRigPipeline } = await import('../js/auto-rig.js');
    const { detectUpAxis, canonicalizePositions } = await import('../js/rig.js');
    const triples = (state.charStats.positions || []).map((p) => [p[0], p[1], p[2]]);
    const up = detectUpAxis(triples);
    const canonRes = (up.axis !== 'y' || up.headEnd !== 'max') ? canonicalizePositions(triples, up) : null;
    const canon = canonRes ? canonRes.positions : triples;
    const appliedCanon = canonRes ? canonRes.applied : 'y-max';
    const rigState = {
      character: {
        name: state.charStats.name, verts: state.charStats.verts, height: state.charStats.height || 1.8,
        positions: canon, positionsFull: state.charStats.positionsFull || canon,
        skinnedMeshes: 0, bones: [],
      }, generatedRig: null,
    };
    const api = {
      state: rigState, characterObj: state.charObj,
      viewer: { setSkeletonVisible: (v) => viewer.setSkeletonVisible(v) },
      profileId: 'standard64', fingerCount: 0,
      progress: (s) => { bar.setProgress(0.5, 1, `${s.label} — ${s.status}${s.detail ? ' (' + s.detail + ')' : ''}`); },
      toast: () => {},
      collectTestRigInput: () => collectTestRigInput(),
      // Fix cổ thật (sửa lỗi #1: trước đây là stub rỗng nên pipeline đo lại
      // vẫn fail -> 'neck-still-not-usable'). Làm đúng như
      // applyNeckAutofixToViewer trong js/app.js: gắn mesh fix vào charObj,
      // gộp đỉnh fix vào positions/positionsFull (cả rigState để pipeline
      // đo lại, cả state.charStats để Test Rig/bind sau này thấy).
      // res.vertices sống trong không gian neckPos = positionsFull (gốc) nếu
      // có danh sách full riêng, còn không thì trong không gian canon.
      applyNeckAutofix: (res) => {
        const full = rigState.character.positionsFull;
        const pos = rigState.character.positions;
        const resInCanon = !full || full === pos;
        const deCanon = DECANON[appliedCanon] || DECANON['y-max'];
        const rawVerts = resInCanon ? res.vertices.map(deCanon) : res.vertices;
        const canonVerts = resInCanon ? res.vertices : canonicalizePositions(res.vertices, up).positions;
        // 1. rigState — pipeline đo lại cổ trên positionsFull || positions.
        const mergedPos = [...pos, ...canonVerts];
        rigState.character.positions = mergedPos;
        rigState.character.positionsFull = (full && full !== pos) ? [...full, ...rawVerts] : mergedPos;
        // 2. charStats của trang (collectTestRigInput + bind đọc từ đây).
        // charStats luôn ở không gian gốc của file nên gộp rawVerts.
        if (state.charStats) {
          const csPos = state.charStats.positions || [];
          const csFull = state.charStats.positionsFull;
          const mergedCsPos = [...csPos, ...rawVerts];
          state.charStats.positions = mergedCsPos;
          state.charStats.positionsFull = (csFull && csFull !== csPos) ? [...csFull, ...rawVerts] : mergedCsPos;
          state.charStats.verts = (state.charStats.verts || 0) + (res.addedVerts || 0);
          state.charStats.tris = (state.charStats.tris || 0) + (res.addedTris || 0);
          state.charStats.meshes = (state.charStats.meshes || 0) + 1;
        }
        // 3. Mesh fix trên charObj (rawVerts == không gian local của charObj;
        // nhân nghịch đảo matrixWorld để đúng cả khi viewer đã dời object).
        state.charObj.updateMatrixWorld(true);
        const inv = new THREE.Matrix4().copy(state.charObj.matrixWorld).invert();
        const fpos = new Float32Array(rawVerts.length * 3);
        const v = new THREE.Vector3();
        rawVerts.forEach((p, i) => {
          v.set(p[0], p[1], p[2]).applyMatrix4(inv);
          fpos[i * 3] = v.x; fpos[i * 3 + 1] = v.y; fpos[i * 3 + 2] = v.z;
        });
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(fpos, 3));
        geo.setIndex(res.indices);
        geo.computeVertexNormals();
        let color = 0x666666;
        let srcMat = null;
        state.charObj.traverse((o) => { if (!srcMat && (o.isMesh || o.isSkinnedMesh) && o.material) srcMat = o.material; });
        if (srcMat && srcMat.color) color = srcMat.color.clone().multiplyScalar(0.55).getHex();
        const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 0.95, metalness: 0 }));
        mesh.name = 'NeckAutofix';
        state.charObj.add(mesh);
        state.charObj.updateMatrixWorld(true);
      },
    };
    bar.setProgress(0, 1, 'Auto-Rig: tạo xương + skin…');
    const report = await runAutoRigPipeline(api);
    if (state.cancelled) { bar.fail('Đã hủy Auto-Rig.'); return; }
    if (!report || !report.ok) { bar.fail('Auto-Rig thất bại: ' + (report && report.reason ? report.reason : 'không rõ nguyên nhân')); showError('Auto-Rig thất bại: ' + (report && report.reason ? report.reason : 'không rõ nguyên nhân')); return; }
    collectBones();
    viewer.setObject(state.charObj);
    bonesOverlay.setBones(state.bones, state.charObj);
    refreshBoneList();
    state.mapping = autoMapWithFallbacks(state.boneNames);
    refreshMappingUI();
    $('msb-char-info').textContent += ` — Auto-Rig xong (${state.bones.length} xương, ${state.skinnedMeshes.length} skinned mesh).`;
    $('msb-btn-autorig').disabled = true;
    $('msb-btn-bind').disabled = false; $('msb-btn-rebind').disabled = false;
    bar.complete();
  } catch (err) { bar.fail(err.message || String(err)); showError('Auto-Rig lỗi: ' + (err.message || err)); }
};

// ---------- 2. nhập mocap ----------
async function loadCmuIndex() {
  try {
    const res = await fetch('../data/mocap/cmu-12/index.json');
    const list = await res.json();
    $('msb-cmu-select').innerHTML = '<option value="">— chọn clip —</option>' + list.map((c) => `<option value="${esc(c.file)}">${esc(c.state)} — ${esc(c.file)} (${c.frames} frame, ${c.fps} fps, ${(c.seconds || 0).toFixed(1)} s)</option>`).join('');
    state.cmuList = list;
  } catch (err) { $('msb-cmu-info').textContent = 'Không tải được index CMU: ' + (err.message || err); }
}
loadCmuIndex();
function addClips(importResult, sourceLabel) {
  for (const clip of importResult.clips || []) {
    state.clips.push({ ...clip, sourceLabel });
    if (clip.mappable && !state.activeClip) setActiveClip(clip.id);
  }
  renderClipTable();
  refreshButtons();
}
function renderClipTable() {
  $('msb-clip-table').innerHTML = '<tr><th>Clip</th><th>Nguồn</th><th>Frame</th><th>Thời lượng</th><th>Role map được</th><th></th></tr>'
    + state.clips.map((c) => `<tr><td>${esc(c.name)}${c.id === state.activeClipId ? ' <b class="ok">● đang chọn</b>' : ''}${c.mappable ? '' : ' <span class="bad">(không map được)</span>'}</td><td>${esc(c.sourceLabel || '')}</td><td class="num">${c.frames ?? '—'}</td><td class="num">${c.duration != null ? c.duration.toFixed(2) + ' s' : '—'}</td><td class="num">${(c.mappedRoles || []).length}/23</td><td><button class="ghost" data-clip="${esc(c.id)}">Chọn</button></td></tr>`).join('');
  $('msb-clip-table').querySelectorAll('button[data-clip]').forEach((b) => b.addEventListener('click', () => setActiveClip(b.dataset.clip)));
}
function setActiveClip(id) {
  const clip = state.clips.find((c) => c.id === id);
  if (!clip) return;
  state.activeClip = clip; state.activeClipId = id;
  renderClipTable();
  buildPlaybackClip();
  buildPreviewForClip(clip);
  refreshButtons();
  $('msb-time-label').textContent = `clip ${clip.name} — ${clip.duration != null ? clip.duration.toFixed(2) : '?'} s`;
}
$('msb-btn-cmu').onclick = async () => {
  const file = $('msb-cmu-select').value;
  if (!file) { $('msb-cmu-info').textContent = 'Chọn 1 clip CMU trước.'; return; }
  $('msb-cmu-info').textContent = 'Đang tải ' + file + '…';
  try {
    const res = await fetch('../data/mocap/cmu-12/' + file);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const text = await res.text();
    const parsed = parseBVH(text, file).parsed;
    const imp = importMocap(parsed, { targetMapping: state.mapping ? state.mapping.map : null, existingIds: state.clips.map((c) => c.id), boneToRole: bvhBoneToRole });
    // Giữ text BVH trên từng clip để vẽ skeleton preview khi chưa có nhân vật.
    for (const c of imp.clips || []) { c.bvhText = text; c.bvhFileName = file; }
    addClips(imp, 'CMU-12');
    $('msb-cmu-info').textContent = `Đã nhập ${file}: ${imp.imported}/${imp.totalAnimations} clip map được, ${parsed.sourceBones.length} khớp nguồn.`;
  } catch (err) { $('msb-cmu-info').textContent = 'Lỗi tải clip CMU: ' + (err.message || err); }
};
async function loadMocapFile(file) {
  if (!file) return;
  showError('');
  try {
    if (/\.bvh$/i.test(file.name)) {
      const bvhText = await file.text();
      const parsed = parseBVH(bvhText, file.name).parsed;
      const imp = importMocap(parsed, { targetMapping: state.mapping ? state.mapping.map : null, existingIds: state.clips.map((c) => c.id), boneToRole: bvhBoneToRole });
      // Giữ text BVH trên từng clip để vẽ skeleton preview khi chưa có nhân vật.
      for (const c of imp.clips || []) { c.bvhText = bvhText; c.bvhFileName = file.name; }
      addClips(imp, 'BVH upload');
    } else if (/\.fbx$/i.test(file.name) || /\.glb$/i.test(file.name) || /\.gltf$/i.test(file.name)) {
      const { object, animations } = await loadCharacterFile(file);
      const sourceBones = [];
      object.traverse((o) => { if (o.isBone) sourceBones.push(o.name); });
      const parsed = { fileName: file.name, sourceBones, animations: animations || [], restPose: {} };
      const imp = importMocap(parsed, { targetMapping: state.mapping ? state.mapping.map : null, existingIds: state.clips.map((c) => c.id), boneToRole: sourceBoneToRole });
      addClips(imp, file.name.match(/\.fbx$/i) ? 'FBX upload' : 'GLB upload');
    } else throw new Error('Chỉ nhận .bvh / .fbx / .glb');
  } catch (err) { showError('Không nhập được mocap: ' + (err.message || err)); }
}
$('msb-mocap-file').addEventListener('change', (e) => loadMocapFile(e.target.files[0]));
const mocapDrop = $('msb-mocap-drop');
mocapDrop.addEventListener('dragover', (e) => { e.preventDefault(); mocapDrop.classList.add('over'); });
mocapDrop.addEventListener('dragleave', () => mocapDrop.classList.remove('over'));
mocapDrop.addEventListener('drop', (e) => { e.preventDefault(); mocapDrop.classList.remove('over'); loadMocapFile(e.dataTransfer.files[0]); });

// ---------- 3. retarget ----------
$('msb-form').addEventListener('change', () => { state.form = $('msb-form').value; doRemap(); });
$('msb-btn-remap').onclick = () => doRemap();
async function doRemap() {
  if (!state.charObj) {
    const msg = 'Chưa có nhân vật — nhập nhân vật hoặc dùng nhân vật mẫu trước (mapping cần xương đích).';
    $('msb-map-summary').innerHTML = `<b class="bad">${esc(msg)}</b>`;
    showError(msg);
    return;
  }
  const { bar, signal } = getBar('msb-retarget-progress');
  state.cancelled = false;
  const steps = [
    { label: 'Auto-map xương đích', run: async () => {
      state.mapping = state.form === 'quadruped' ? autoMapQuadruped(state.boneNames) : autoMapWithFallbacks(state.boneNames);
      return state.mapping.summary;
    } },
    { label: 'Vẽ lại bảng mapping', run: async () => { refreshMappingUI(); return 'ok'; } },
    { label: 'Gắn lại clip đang chọn lên xương mới', run: async () => { if (state.activeClip) buildPlaybackClip(); return state.activeClip ? 'ok' : 'chưa có clip'; } },
  ];
  const out = await runSteps(steps, { bar, signal });
  if (out.cancelled || state.cancelled) { bar.fail('Đã hủy retarget.'); return; }
  if (out.error) { bar.fail(out.error.message || String(out.error)); return; }
  bar.complete();
}

// ---------- playback: proc clip (key tracks) -> THREE clip trên xương thật ----------
function buildPlaybackClip() {
  if (!state.activeClip || !state.charObj || !state.mapping) return null;
  const named = [];
  for (const tr of state.activeClip.tracks || []) {
    const role = KEY_TO_ROLE[tr.bone];
    const boneName = role ? state.mapping.map[role] : null;
    if (!boneName || tr.unit === 'm') continue;
    named.push({ bone: boneName, axis: tr.axis, unit: tr.unit, times: tr.times, values: tr.values });
  }
  const tracks = [];
  for (const c of combineAxisTracksToQuats(named)) {
    const node = state.charObj.getObjectByName(c.bone);
    if (!node) continue;
    tracks.push(new THREE.QuaternionKeyframeTrack(`${c.bone}.quaternion`, c.times, c.quats));
  }
  // Hips bob (unit 'm', trục y) -> position track tương đối.
  const hipsBone = state.mapping.map.hips ? state.charObj.getObjectByName(state.mapping.map.hips) : null;
  const metre = (state.activeClip.tracks || []).find((t) => t.bone === 'hips' && t.unit === 'm');
  if (hipsBone && metre) {
    const base = hipsBone.position.clone();
    const vals = [];
    for (let i = 0; i < metre.times.length; i++) vals.push(base.x, base.y + (metre.values[i] || 0), base.z);
    tracks.push(new THREE.VectorKeyframeTrack(`${hipsBone.name}.position`, metre.times, vals));
  }
  if (!tracks.length) return null;
  const clip = new THREE.AnimationClip(state.activeClip.name, state.activeClip.duration, tracks);
  state.mixer = new THREE.AnimationMixer(state.charObj);
  state.mixerAction = state.mixer.clipAction(clip);
  state.mixerAction.setLoop(state.loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
  state.mixerAction.clampWhenFinished = true;
  state.playing = false;
  $('msb-btn-play').textContent = '▶ Phát';
  return clip;
}
$('msb-btn-play').onclick = () => {
  // Chưa có nhân vật nhưng có skeleton preview: phát clip BVH trên preview.
  if (state.preview && !state.charObj) {
    state.playing = !state.playing;
    if (state.playing) { state.preview.action.play(); state.preview.action.paused = false; $('msb-btn-play').textContent = '⏸ Tạm dừng'; }
    else { state.preview.action.paused = true; $('msb-btn-play').textContent = '▶ Phát'; }
    $('msb-btn-stop').disabled = false;
    return;
  }
  if (!state.mixerAction) { if (!buildPlaybackClip()) { showError('Chưa map được track nào lên xương (kiểm tra bảng mapping).'); return; } }
  state.playing = !state.playing;
  if (state.playing) { state.mixerAction.play(); $('msb-btn-play').textContent = '⏸ Tạm dừng'; }
  else { state.mixerAction.paused = true; $('msb-btn-play').textContent = '▶ Phát'; }
  $('msb-btn-stop').disabled = false;
};
$('msb-btn-stop').onclick = () => {
  if (state.preview && !state.charObj) {
    if (state.preview.action) state.preview.action.stop();
    state.playing = false; $('msb-btn-play').textContent = '▶ Phát';
    $('msb-timeline').value = 0; $('msb-time-label').textContent = '0.00 s';
    state.preview.overlay.update();
    return;
  }
  if (state.mixerAction) state.mixerAction.stop();
  state.playing = false; $('msb-btn-play').textContent = '▶ Phát';
  $('msb-timeline').value = 0; $('msb-time-label').textContent = '0.00 s';
};
$('msb-speed').addEventListener('input', (e) => { state.speed = Number(e.target.value) || 1; });
$('msb-loop').addEventListener('change', (e) => { state.loop = e.target.checked; if (state.mixerAction) state.mixerAction.setLoop(state.loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity); });
// Kẹp thời gian sample ngay trước cuối clip: LoopRepeat (mặc định của
// trang, buildPlaybackClip theo state.loop) wrap t=duration về frame 0
// (three r160: _updateTime lấy time % duration khi LoopRepeat — kể cả
// khi clampWhenFinished=true), nên mẫu audit cuối (t=dur) và scrub kéo
// hết cỡ vẫn đọc tư thế frame 0. 1/60 s = 1 khung hình render — nhỏ hơn
// nhiều so với khoảng keyframe (≥1/30 s) nên tư thế cuối sai ≤ ~1,5°.
// Kẹp ở đây cũng tránh chạm đúng cuối clip khi LoopOnce+clamp (three tự
// đặt paused=true ở cuối, làm nút Phát kẹt — bug riêng, chưa sửa).
function clampSampleTime(t) {
  const clip = state.mixerAction ? state.mixerAction.getClip() : null;
  const dur = (clip && clip.duration) || (state.activeClip && state.activeClip.duration) || 0;
  if (!dur || dur <= 0) return Math.max(0, t);
  return Math.min(Math.max(0, t), Math.max(0, dur - 1 / 60));
}
$('msb-timeline').addEventListener('input', (e) => {
  if (state.preview && !state.charObj) {
    state.playing = false; $('msb-btn-play').textContent = '▶ Phát';
    const t = clampPreviewTime((Number(e.target.value) / 1000) * state.preview.duration, state.preview.duration);
    samplePreviewPose(state.preview.mixer, state.preview.action, state.preview.duration, t);
    state.preview.overlay.update();
    $('msb-time-label').textContent = `${t.toFixed(2)} / ${state.preview.duration.toFixed(2)} s`;
    return;
  }
  if (!state.mixerAction || !state.activeClip) return;
  state.playing = false; $('msb-btn-play').textContent = '▶ Phát';
  const t = clampSampleTime((Number(e.target.value) / 1000) * state.activeClip.duration);
  // KHÔNG pause khi scrub: action paused làm timeScale = 0 nên
  // mixer.setTime(t) luôn đánh giá ở t=0 (three r160: _updateTimeScale
  // trả 0 khi paused). play() + setTime trên action KHÔNG pause mới ra
  // đúng tư thế tại t — cùng cách js/ik-studio-app.js đã làm.
  // state.playing = false ở trên nên vòng render không gọi mixer.update,
  // tư thế giữ đúng mà không cần pause lại.
  state.mixerAction.play(); state.mixerAction.paused = false; state.mixer.setTime(t);
  $('msb-time-label').textContent = `${t.toFixed(2)} / ${state.activeClip.duration.toFixed(2)} s`;
});

// ---------- 6b. audit từng frame + đo tay vung ----------
function boneWorld(name) {
  const b = state.charObj && state.charObj.getObjectByName(name);
  if (!b) return null;
  const v = new THREE.Vector3(); b.getWorldPosition(v); return v;
}
function angleAt(a, b, c) {
  if (!a || !b || !c) return null;
  const v1 = a.clone().sub(b).normalize(), v2 = c.clone().sub(b).normalize();
  const d = Math.max(-1, Math.min(1, v1.dot(v2)));
  return Math.acos(d) * 180 / Math.PI;
}
function samplePoseAt(t) {
  // Chưa có nhân vật nhưng có skeleton preview: sample trên preview.
  if (state.preview && !state.charObj) {
    state.playing = false; $('msb-btn-play').textContent = '▶ Phát';
    samplePreviewPose(state.preview.mixer, state.preview.action, state.preview.duration, t);
    state.preview.overlay.update();
    return true;
  }
  if (!state.mixerAction) return false;
  // Dừng phát lại để tư thế đứng yên: vòng render chỉ gọi mixer.update
  // khi state.playing (viewer.onTick) nên KHÔNG cần pause lại sau setTime.
  state.playing = false; $('msb-btn-play').textContent = '▶ Phát';
  // KHÔNG pause khi sample — xem chú thích ở handler scrub timeline:
  // action paused làm mixer.setTime(t) luôn đánh giá ở t=0 (three r160).
  // clampSampleTime: kẹp ngay trước cuối clip để LoopRepeat không wrap
  // t=duration về frame 0 (xem chú thích ở clampSampleTime).
  state.mixerAction.play(); state.mixerAction.paused = false; state.mixer.setTime(clampSampleTime(t));
  state.charObj.updateMatrixWorld(true);
  return true;
}
function auditClip() {
  // Đo trên nhân vật (đường cũ) hoặc trên skeleton preview khi chưa có
  // nhân vật (đo trên skeleton clip — ghi rõ trong UI, không giả là đo
  // trên nhân vật).
  const usePreview = !state.charObj && !!state.preview;
  if (!state.activeClip) return null;
  if (!usePreview && (!state.charObj || !state.mapping)) return null;
  if (!usePreview && !buildPlaybackClip()) return null;
  const m = usePreview ? null : state.mapping.map;
  const pos = usePreview ? previewRolePos : (role) => boneWorld(m[role]);
  const dur = state.activeClip.duration || 0;
  const N = Math.min(120, Math.max(10, Math.floor(dur * 30)));
  const rows = [];
  let flags = 0;
  for (let i = 0; i < N; i++) {
    const t = (i / (N - 1)) * dur;
    samplePoseAt(t);
    const elbL = angleAt(pos('upperArmL'), pos('foreArmL'), pos('handL'));
    const elbR = angleAt(pos('upperArmR'), pos('foreArmR'), pos('handR'));
    const kneeL = angleAt(pos('thighL'), pos('calfL'), pos('footL'));
    const kneeR = angleAt(pos('thighR'), pos('calfR'), pos('footR'));
    const vals = { elbowL: elbL, elbowR: elbR, kneeL, kneeR };
    const bad = [];
    if (elbL != null && (elbL < -5 || elbL > 155)) bad.push('elbowL');
    if (elbR != null && (elbR < -5 || elbR > 155)) bad.push('elbowR');
    if (kneeL != null && (kneeL < -5 || kneeL > 150)) bad.push('kneeL');
    if (kneeR != null && (kneeR < -5 || kneeR > 150)) bad.push('kneeR');
    if (bad.length) flags++;
    rows.push({ t: +t.toFixed(2), ...Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, v == null ? null : +v.toFixed(1)])), bad: bad.join(',') });
  }
  return { rows, flags, frames: N, preview: usePreview };
}
$('msb-btn-audit').onclick = () => {
  const r = auditClip();
  if (!r) { $('msb-audit-info').textContent = 'Không audit được — cần clip + nhân vật đã map (hoặc clip BVH để audit trên skeleton preview).'; return; }
  $('msb-audit-info').innerHTML = `Đã audit <b>${r.frames}</b> mẫu trên clip <b>${esc(state.activeClip.name)}</b>${r.preview ? ' <b>(đo trên skeleton clip — chưa có nhân vật)</b>' : ''} — <b class="${r.flags ? 'bad' : 'ok'}">${r.flags} mẫu có cờ</b> (khuỷu −5–155°, gối −5–150°). Bấm 1 dòng để nhảy tới thời điểm đó.`;
  $('msb-audit-table').innerHTML = '<tr><th>t (s)</th><th>Khuỷu L</th><th>Khuỷu R</th><th>Gối L</th><th>Gối R</th><th>Cờ</th></tr>'
    + r.rows.filter((x) => x.bad).slice(0, 100).map((x) => `<tr><td><a href="#" data-t="${x.t}" style="color:var(--acc)">${x.t}</a></td><td class="num">${x.elbowL ?? '—'}</td><td class="num">${x.elbowR ?? '—'}</td><td class="num">${x.kneeL ?? '—'}</td><td class="num">${x.kneeR ?? '—'}</td><td class="bad">${esc(x.bad)}</td></tr>`).join('')
    || '<tr><td colspan="6">Không có cờ — khớp sạch trên toàn bộ mẫu.</td></tr>';
  $('msb-audit-table').querySelectorAll('a[data-t]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault(); samplePoseAt(Number(a.dataset.t));
    $('msb-timeline').value = Math.round((Number(a.dataset.t) / state.activeClip.duration) * 1000);
  }));
};
$('msb-btn-wrist').onclick = () => {
  const usePreview = !state.charObj && !!state.preview;
  if (!state.activeClip) { $('msb-audit-info').textContent = 'Chưa có clip.'; return; }
  if (!usePreview && (!state.charObj || !state.mapping)) { $('msb-audit-info').textContent = 'Cần clip + nhân vật đã map.'; return; }
  if (!usePreview && !buildPlaybackClip()) { $('msb-audit-info').textContent = 'Không map được track nào.'; return; }
  const m = usePreview ? null : state.mapping.map;
  const pos = usePreview ? previewRolePos : (role) => boneWorld(m[role]);
  const dur = state.activeClip.duration || 0;
  const N = Math.min(240, Math.max(20, Math.floor(dur * 30)));
  let minL = null, maxL = null, minR = null, maxR = null, travelL = 0, travelR = 0, prevL = null, prevR = null;
  for (let i = 0; i < N; i++) {
    samplePoseAt((i / (N - 1)) * dur);
    for (const [side, role] of [['L', 'handL'], ['R', 'handR']]) {
      const p = pos(role); if (!p) continue;
      if (side === 'L') {
        if (!minL) { minL = p.clone(); maxL = p.clone(); } else { minL.min(p); maxL.max(p); }
        if (prevL) travelL += p.distanceTo(prevL);
        prevL = p.clone();
      } else {
        if (!minR) { minR = p.clone(); maxR = p.clone(); } else { minR.min(p); maxR.max(p); }
        if (prevR) travelR += p.distanceTo(prevR);
        prevR = p.clone();
      }
    }
  }
  const span = (a, b) => (a && b ? +a.distanceTo(b).toFixed(3) : null);
  $('msb-audit-info').innerHTML = `Đo tay vung trên clip <b>${esc(state.activeClip.name)}</b>${usePreview ? ' <b>(đo trên skeleton clip — chưa có nhân vật)</b>' : ''} (${N} mẫu): cổ tay trái di chuyển <b>${travelL.toFixed(2)} m</b> (biên độ ${span(minL, maxL)} m), cổ tay phải <b>${travelR.toFixed(2)} m</b> (biên độ ${span(minR, maxR)} m). Tay vung ≈ 0 m trên clip Walk = clip đông cứng hoặc tay không map — kiểm lại mapping tay.`;
};

// ---------- 4. bind da ----------

// ---------- adapter sang module lõi (pure, mảng số) ----------
// Lõi làm việc trong KHÔNG GIAN LOCAL của mesh: positions = mảng
// position của geometry, bones = [{name, pos}] với pos là vị trí xương
// đổi về local space của mesh đó.
function meshCoreData(mesh) {
  const posAttr = mesh.geometry.attributes.position;
  const positions = posAttr.array instanceof Float32Array ? posAttr.array : new Float32Array(posAttr.array);
  const nVerts = posAttr.count;
  mesh.updateWorldMatrix(true, false);
  const inv = mesh.matrixWorld.clone().invert();
  const bones = state.bones.map((b) => {
    const wp = new THREE.Vector3(); b.getWorldPosition(wp);
    const lp = wp.applyMatrix4(inv);
    return { name: b.name, pos: [lp.x, lp.y, lp.z] };
  });
  // adjacency: danh sách đỉnh kề từ index buffer (cho smooth/bone-heat).
  const adjacency = Array.from({ length: nVerts }, () => []);
  const idx = mesh.geometry.index;
  if (idx) {
    const arr = idx.array;
    const seen = Array.from({ length: nVerts }, () => new Set());
    for (let i = 0; i + 2 < arr.length; i += 3) {
      const [a, b, c] = [arr[i], arr[i + 1], arr[i + 2]];
      seen[a].add(b); seen[a].add(c); seen[b].add(a); seen[b].add(c); seen[c].add(a); seen[c].add(b);
    }
    for (let v = 0; v < nVerts; v++) adjacency[v] = [...seen[v]];
  }
  return { positions, nVerts, bones, adjacency };
}
function writeSkinToMesh(mesh, weights, indices) {
  mesh.geometry.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(indices), 4));
  mesh.geometry.setAttribute('skinWeight', new THREE.BufferAttribute(new Float32Array(weights), 4));
  mesh.bind(new THREE.Skeleton(state.bones), mesh.matrixWorld);
}
function readSkinFromMesh(mesh) {
  const si = mesh.geometry.attributes.skinIndex, sw = mesh.geometry.attributes.skinWeight;
  if (!si || !sw) return null;
  return { weights: sw.array, indices: si.array, nVerts: si.count };
}
function mirrorBonePairs() {
  // Cặp xương trái/phải theo TÊN (lõi nhận tên + boneNames làm tham số thứ 5).
  const pairs = [];
  const names = state.boneNames;
  const has = (n) => names.includes(n);
  for (const n of names) {
    let m = null;
    if (/Left/i.test(n)) m = n.replace(/Left/i, (x) => (x === x.toUpperCase() ? 'Right' : 'right'));
    else if (/Right/i.test(n)) m = n.replace(/Right/i, (x) => (x === x.toUpperCase() ? 'Left' : 'left'));
    else if (/_L$/.test(n)) m = n.replace(/_L$/, '_R');
    else if (/_R$/.test(n)) m = n.replace(/_R$/, '_L');
    else if (/\.L$/.test(n)) m = n.replace(/\.L$/, '.R');
    else if (/\.R$/.test(n)) m = n.replace(/\.R$/, '.L');
    if (m && has(m) && n < m) pairs.push([n, m]);
  }
  return pairs;
}
function capturePosePlain() {
  const t = {};
  for (const b of state.bones) t[b.name] = { pos: b.position.toArray(), quat: b.quaternion.toArray() };
  return t;
}
function applyPosePlain(plain) {
  for (const [name, t] of Object.entries(plain)) {
    const b = state.bones.find((x) => x.name === name);
    if (b && t) { b.position.fromArray(t.pos || [0, 0, 0]); b.quaternion.fromArray(t.quat || [0, 0, 0, 1]); }
  }
  if (state.charObj) state.charObj.updateMatrixWorld(true);
}

// Bản dự phòng tối giản (chạy khi module lõi chưa có): nearest-bone theo
// khoảng cách điểm–đoạn xương, falloff hàm mũ, tối đa 4 influences, chuẩn
// hoá tổng = 1, làm mượt qua đỉnh kề từ index buffer.
function boneSegments() {
  const segs = [];
  for (const b of state.bones) {
    const head = new THREE.Vector3(); b.getWorldPosition(head);
    const kids = state.bones.filter((x) => x.parent === b);
    if (kids.length) {
      for (const k of kids) { const tail = new THREE.Vector3(); k.getWorldPosition(tail); segs.push({ bone: b, a: head, b: tail }); }
    } else {
      const dir = new THREE.Vector3(0, -1, 0).applyQuaternion(b.getWorldQuaternion(new THREE.Quaternion()));
      segs.push({ bone: b, a: head, b: head.clone().addScaledVector(dir, 0.08) });
    }
  }
  return segs;
}
function distPointSegment(p, a, b) {
  const ab = b.clone().sub(a); const t = Math.max(0, Math.min(1, p.clone().sub(a).dot(ab) / Math.max(1e-9, ab.lengthSq())));
  return p.distanceTo(a.clone().addScaledVector(ab, t));
}
function meshLocalBoneSegments(mesh) {
  mesh.updateWorldMatrix(true, false);
  const inv = mesh.matrixWorld.clone().invert();
  return boneSegments().map((s) => ({ bone: s.bone, a: s.a.clone().applyMatrix4(inv), b: s.b.clone().applyMatrix4(inv) }));
}
function fallbackBind(mesh, { method, falloff, maxInf, smoothPasses }, onProgress) {
  const pos = mesh.geometry.attributes.position;
  const n = pos.count;
  const segs = meshLocalBoneSegments(mesh);
  const boneIndex = new Map(state.bones.map((b, i) => [b.name, i]));
  const skinIndex = new Uint16Array(n * 4);
  const skinWeight = new Float32Array(n * 4);
  const v = new THREE.Vector3();
  for (let vi = 0; vi < n; vi++) {
    v.fromBufferAttribute(pos, vi);
    const scored = [];
    for (const s of segs) {
      const d = distPointSegment(v, s.a, s.b);
      const w = Math.exp(-(d * d) / Math.max(1e-6, falloff * falloff));
      if (w > 1e-4) scored.push({ bone: s.bone.name, w });
    }
    scored.sort((a, b2) => b2.w - a.w);
    const top = scored.slice(0, maxInf);
    let sum = top.reduce((s2, x) => s2 + x.w, 0);
    if (sum <= 0) { top.push({ bone: state.bones[0] ? state.bones[0].name : '', w: 1 }); sum = 1; }
    for (let k = 0; k < 4; k++) {
      const inf = top[k];
      skinIndex[vi * 4 + k] = inf ? (boneIndex.get(inf.bone) ?? 0) : 0;
      skinWeight[vi * 4 + k] = inf ? inf.w / sum : 0;
    }
    if (onProgress && vi % 2000 === 0) onProgress(vi / n);
  }
  // làm mượt: trung bình weight với đỉnh kề (qua index buffer), N pass.
  if (smoothPasses > 0 && mesh.geometry.index) {
    const idx = mesh.geometry.index.array;
    const adj = Array.from({ length: n }, () => new Set());
    for (let i = 0; i + 2 < idx.length; i += 3) {
      const [a, b, c] = [idx[i], idx[i + 1], idx[i + 2]];
      adj[a].add(b); adj[a].add(c); adj[b].add(a); adj[b].add(c); adj[c].add(a); adj[c].add(b);
    }
    for (let pass = 0; pass < smoothPasses; pass++) {
      const next = new Float32Array(skinWeight);
      for (let vi = 0; vi < n; vi++) {
        const nb = [...adj[vi]]; if (!nb.length) continue;
        for (let k = 0; k < 4; k++) {
          let s2 = skinWeight[vi * 4 + k];
          for (const u of nb) s2 += skinWeight[u * 4 + k];
          next[vi * 4 + k] = s2 / (nb.length + 1);
        }
      }
      // chuẩn hoá lại tổng = 1 sau mỗi pass
      for (let vi = 0; vi < n; vi++) {
        let s2 = 0; for (let k = 0; k < 4; k++) s2 += next[vi * 4 + k];
        if (s2 > 0) for (let k = 0; k < 4; k++) next[vi * 4 + k] /= s2;
      }
      skinWeight.set(next);
      if (onProgress) onProgress(0.7 + 0.3 * ((pass + 1) / smoothPasses));
    }
  }
  return { skinIndex, skinWeight };
}
function applySkinToMesh(mesh, skin) {
  const n = mesh.geometry.attributes.position.count;
  mesh.geometry.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(skin.skinIndex), 4));
  mesh.geometry.setAttribute('skinWeight', new THREE.BufferAttribute(new Float32Array(skin.skinWeight), 4));
  const skeleton = new THREE.Skeleton(state.bones);
  // Xương phải nằm trong cây scene của mesh để bind đúng.
  const root = state.bones.find((b) => !b.parent || !b.parent.isBone);
  if (root && root.parent !== mesh && !mesh.children.includes(root)) {
    // xương đã có trong charObj — bind dùng skeleton trực tiếp, không di chuyển.
  }
  mesh.bind(skeleton, mesh.matrixWorld);
  return { verts: n };
}
function computeBindStats() {
  let verts = 0, unweighted = 0;
  const perBone = new Map();
  for (const mesh of state.skinnedMeshes) {
    const si = mesh.geometry.attributes.skinIndex, sw = mesh.geometry.attributes.skinWeight;
    if (!si || !sw) continue;
    for (let vi = 0; vi < si.count; vi++) {
      verts++;
      let mx = 0, sum = 0;
      for (let k = 0; k < 4; k++) { const w = sw.array[vi * 4 + k]; sum += w; if (w > mx) mx = w; }
      if (mx === 0) unweighted++;
      for (let k = 0; k < 4; k++) {
        const w = sw.array[vi * 4 + k]; if (w <= 0) continue;
        const bi = si.array[vi * 4 + k];
        const name = state.bones[bi] ? state.bones[bi].name : `#${bi}`;
        const e = perBone.get(name) || { verts: 0, sum: 0, max: 0 };
        e.verts++; e.sum += w; if (w > e.max) e.max = w;
        perBone.set(name, e);
      }
    }
  }
  const rows = [...perBone.entries()].map(([bone, e]) => ({ bone, verts: e.verts, avg: +(e.sum / e.verts).toFixed(3), max: +e.max.toFixed(3) })).sort((a, b) => b.verts - a.verts);
  const totalW = rows.reduce((s, r) => s + r.avg * r.verts, 0);
  return { verts, unweighted, perBone: rows, avgWeight: verts ? +(totalW / verts).toFixed(3) : 0 };
}
function renderBindStats() {
  const s = state.bindStats;
  if (!s) return;
  $('msb-bind-kv').innerHTML = [
    [s.verts.toLocaleString(), 'đỉnh đã bind'], [s.unweighted.toLocaleString(), 'đỉnh chưa gán (weight 0)'],
    [s.avgWeight, 'weight trung bình / đỉnh'], [s.perBone.length, 'xương có influence'],
    [state.coreUsed ? 'Module lõi' : 'Bản dự phòng trong trang', 'nguồn bind'],
  ].map(([b, t]) => `<div><b>${b}</b><span>${t}</span></div>`).join('');
  $('msb-weight-table').innerHTML = '<tr><th>Xương</th><th>Số đỉnh</th><th>Weight trung bình</th><th>Weight lớn nhất</th></tr>'
    + s.perBone.map((r) => `<tr><td>${esc(r.bone)}</td><td class="num">${r.verts.toLocaleString()}</td><td class="num">${r.avg}</td><td class="num">${r.max}</td></tr>`).join('');
}
async function doBind(isRebind) {
  if (!state.charObj || !state.bones.length) { showError('Chưa có nhân vật đã rig — bind cần xương.'); return; }
  if (!state.skinnedMeshes.length) { showError('Nhân vật không có skinned mesh — bấm Auto-Rig trước (mesh-only) hoặc nhập file đã rig.'); return; }
  showError('');
  await loadCore();
  const method = $('msb-bind-method').value;
  const falloff = Number($('msb-bind-falloff').value) || 0.15;
  const maxInf = Math.max(1, Math.min(4, Number($('msb-bind-maxinf').value) || 4));
  const smoothPasses = Math.max(0, Math.min(8, Number($('msb-bind-smooth').value) || 0));
  const { bar, signal } = getBar('msb-bind-progress');
  state.cancelled = false;
  const steps = [
    { label: 'Tính weight từng đỉnh', run: async ({ progress }) => {
      let done = 0;
      for (const mesh of state.skinnedMeshes) {
        const { positions, nVerts, bones, adjacency } = meshCoreData(mesh);
        const radius = falloff; // UI "bán kính ảnh hưởng (m)" -> lõi: xương xa hơn radius bị loại
        let res = null;
        if (core && state.coreUsed) {
          try {
            if (method === 'heat') {
              res = core.boneHeatApprox(positions, bones, adjacency, { passes: Math.max(1, smoothPasses), maxInfluences: maxInf, falloff: 2, radius });
            } else {
              res = core.bindNearestBones(positions, bones, { maxInfluences: maxInf, falloff: 2, radius });
              if (smoothPasses > 0) core.smoothWeights(res.weights, res.indices, adjacency, smoothPasses);
              core.normalizeWeights(res.weights, nVerts);
            }
          } catch (err) {
            $('msb-bind-info').textContent = `Module lõi lỗi (${err.message || err}) — dùng bản dự phòng cho mesh này.`;
            res = null;
          }
        }
        if (!res) {
          const fb = fallbackBind(mesh, { method, falloff, maxInf, smoothPasses }, (f) => progress && progress(f));
          writeSkinToMesh(mesh, fb.skinWeight, fb.skinIndex);
        } else {
          writeSkinToMesh(mesh, res.weights, res.indices);
        }
        done++;
        if (progress) progress(done / state.skinnedMeshes.length);
      }
      return `${state.skinnedMeshes.length} mesh`;
    } },
    { label: 'Thống kê bind', run: async () => {
      if (core && state.coreUsed && core.boneWeightStats) {
        // Gộp thống kê từng mesh (lõi tính theo mesh): cộng dồn verts/sum/max.
        const merged = new Map();
        let verts = 0, unweighted = 0;
        for (const mesh of state.skinnedMeshes) {
          const d = meshCoreData(mesh);
          const skin = readSkinFromMesh(mesh);
          if (!skin) continue;
          verts += d.nVerts;
          unweighted += core.findUnweighted(skin.weights, d.nVerts).length;
          for (const r of core.boneWeightStats(skin.weights, skin.indices, d.nVerts, state.boneNames)) {
            if (!r.verts) continue;
            const e = merged.get(r.bone) || { bone: r.bone, verts: 0, sum: 0, max: 0 };
            e.verts += r.verts; e.sum += r.mean * r.verts; if (r.max > e.max) e.max = r.max;
            merged.set(r.bone, e);
          }
        }
        const perBone = [...merged.values()].map((e) => ({ bone: e.bone, verts: e.verts, avg: +(e.sum / e.verts).toFixed(3), max: +e.max.toFixed(3) })).sort((a, b) => b.verts - a.verts);
        const totalW = perBone.reduce((t, r) => t + r.avg * r.verts, 0);
        state.bindStats = { verts, unweighted, perBone, avgWeight: verts ? +(totalW / verts).toFixed(3) : 0 };
      } else state.bindStats = computeBindStats();
      renderBindStats();
      state.bindDone = true;
      // Viewport xương: có thống kê bind thì bật được lớp màu theo weight.
      bonesOverlay.setWeightStats(state.bindStats.perBone.map((r) => ({ bone: r.bone, mean: r.avg, max: r.max })));
      $('msb-bones-heat').disabled = false;
      refreshBonesInfo();
      $('msb-btn-capture').disabled = false; $('msb-btn-restore').disabled = false;
      $('msb-btn-fix-unweighted').disabled = false; $('msb-btn-prune').disabled = false; $('msb-btn-mirror').disabled = false;
      $('msb-btn-heatmap').disabled = false; $('msb-btn-heatmap-off').disabled = false;
      return `${state.bindStats.verts} đỉnh, ${state.bindStats.unweighted} chưa gán`;
    } },
  ];
  const out = await runSteps(steps, { bar, signal });
  if (out.cancelled || state.cancelled) { bar.fail('Đã hủy Bind.'); return; }
  if (out.error) { bar.fail(out.error.message || String(out.error)); showError('Bind lỗi: ' + (out.error.message || out.error)); return; }
  bar.complete();
  $('msb-bind-info').textContent = `${isRebind ? 'Bind lại xong' : 'Bind xong'} — phương pháp ${method === 'heat' ? 'Bone Heat xấp xỉ' : 'Nearest-bone'}, bán kính ${falloff} m, tối đa ${maxInf} influences, ${smoothPasses} pass làm mượt. ${state.coreUsed ? 'Dùng module lõi.' : 'Dùng bản dự phòng trong trang (lõi chưa có).'}`;
}
$('msb-btn-bind').onclick = () => doBind(false);
$('msb-btn-rebind').onclick = () => doBind(true);
$('msb-btn-capture').onclick = async () => {
  await loadCore();
  try {
    state.bindPose = core && core.captureBindPose ? core.captureBindPose(capturePosePlain()) : capturePosePlain();
    $('msb-bind-info').textContent = 'Đã chụp bind pose (tư thế xương hiện tại).';
  } catch (err) { state.bindPose = capturePosePlain(); $('msb-bind-info').textContent = 'Chụp bind pose bằng bản dự phòng (lõi lỗi: ' + (err.message || err) + ').'; }
};
function capturePoseLocal() {
  return state.bones.map((b) => ({ name: b.name, position: b.position.toArray(), quaternion: b.quaternion.toArray() }));
}
$('msb-btn-restore').onclick = async () => {
  await loadCore();
  try {
    if (core && core.restoreBindPose && state.bindPose) applyPosePlain(core.restoreBindPose(state.bindPose));
    else if (state.bindPose) applyPosePlain(state.bindPose);
    $('msb-bind-info').textContent = 'Đã khôi phục về bind pose đã chụp (rest pose).';
  } catch (err) { showError('Khôi phục bind pose lỗi: ' + (err.message || err)); }
};
$('msb-btn-fix-unweighted').onclick = async () => {
  await loadCore();
  let fixed = 0;
  let usedCore = false;
  if (core && core.findUnweighted && core.fixUnweighted) {
    try {
      for (const mesh of state.skinnedMeshes) {
        const d = meshCoreData(mesh);
        const skin = readSkinFromMesh(mesh);
        if (!skin) continue;
        const bad = core.findUnweighted(skin.weights, d.nVerts);
        if (bad.length) {
          core.fixUnweighted(skin.weights, skin.indices, d.positions, d.bones);
          mesh.geometry.attributes.skinWeight.needsUpdate = true;
          mesh.geometry.attributes.skinIndex.needsUpdate = true;
          fixed += bad.length;
        }
      }
      usedCore = true;
    } catch (err) { $('msb-bind-info').textContent = `Lõi lỗi (${err.message || err}) — dùng bản dự phòng.`; }
  }
  if (!usedCore) {
    // Dự phòng: gán đỉnh chưa gán cho xương gần nhất (weight 1).
    for (const mesh of state.skinnedMeshes) {
      const si = mesh.geometry.attributes.skinIndex, sw = mesh.geometry.attributes.skinWeight;
      if (!si || !sw) continue;
      const segs = meshLocalBoneSegments(mesh);
      const pos = mesh.geometry.attributes.position;
      const v = new THREE.Vector3();
      for (let vi = 0; vi < si.count; vi++) {
        let mx = 0; for (let k = 0; k < 4; k++) mx = Math.max(mx, sw.array[vi * 4 + k]);
        if (mx > 0) continue;
        v.fromBufferAttribute(pos, vi);
        let best = null, bd = Infinity;
        for (const sg of segs) { const dd = distPointSegment(v, sg.a, sg.b); if (dd < bd) { bd = dd; best = sg.bone; } }
        if (best) {
          const bi = state.bones.indexOf(best);
          si.array[vi * 4] = bi; sw.array[vi * 4] = 1;
          for (let k = 1; k < 4; k++) { si.array[vi * 4 + k] = 0; sw.array[vi * 4 + k] = 0; }
          fixed++;
        }
      }
      si.needsUpdate = true; sw.needsUpdate = true;
    }
  }
  state.bindStats = computeBindStats(); renderBindStats();
  $('msb-bind-info').textContent = `Đã sửa ${fixed} đỉnh chưa gán (gán xương gần nhất, weight 1). Còn ${state.bindStats.unweighted} đỉnh chưa gán.`;
};
$('msb-btn-prune').onclick = async () => {
  await loadCore();
  let pruned = 0;
  let usedCore = false;
  if (core && core.pruneZeroWeights) {
    try {
      for (const mesh of state.skinnedMeshes) {
        const d = meshCoreData(mesh);
        const skin = readSkinFromMesh(mesh);
        if (!skin) continue;
        pruned += (core.pruneZeroWeights(skin.weights, skin.indices, d.nVerts) || {}).removed || 0;
        mesh.geometry.attributes.skinWeight.needsUpdate = true;
        mesh.geometry.attributes.skinIndex.needsUpdate = true;
      }
      usedCore = true;
    } catch (err) { $('msb-bind-info').textContent = `Lõi lỗi (${err.message || err}) — dùng bản dự phòng.`; }
  }
  if (!usedCore) {
    for (const mesh of state.skinnedMeshes) {
      const si = mesh.geometry.attributes.skinIndex, sw = mesh.geometry.attributes.skinWeight;
      if (!si || !sw) continue;
      for (let vi = 0; vi < si.count; vi++) {
        for (let k = 0; k < 4; k++) {
          if (sw.array[vi * 4 + k] === 0 && si.array[vi * 4 + k] !== 0) { si.array[vi * 4 + k] = 0; pruned++; }
        }
        let sum = 0; for (let k = 0; k < 4; k++) sum += sw.array[vi * 4 + k];
        if (sum > 0) for (let k = 0; k < 4; k++) sw.array[vi * 4 + k] /= sum;
      }
      si.needsUpdate = true; sw.needsUpdate = true;
    }
  }
  state.bindStats = computeBindStats(); renderBindStats();
  $('msb-bind-info').textContent = `Đã dọn ${pruned} influence weight 0 (đặt lại skinIndex 0 + chuẩn hoá tổng = 1).`;
};
$('msb-btn-mirror').onclick = async () => {
  await loadCore();
  let mirrored = 0, pairs = 0;
  let usedCore = false;
  const bonePairs = mirrorBonePairs();
  if (core && core.mirrorWeights && bonePairs.length) {
    try {
      for (const mesh of state.skinnedMeshes) {
        const d = meshCoreData(mesh);
        const skin = readSkinFromMesh(mesh);
        if (!skin) continue;
        // Lõi: trung bình đối xứng hai chiều, kết quả luôn đối xứng.
        // bonePairs dùng TÊN xương -> truyền thêm boneNames làm tham số thứ 5.
        const r = core.mirrorWeights(skin.weights, skin.indices, d.positions, bonePairs, state.boneNames) || {};
        mirrored += r.mirrored || 0; pairs = r.pairs || pairs;
        mesh.geometry.attributes.skinWeight.needsUpdate = true;
        mesh.geometry.attributes.skinIndex.needsUpdate = true;
      }
      usedCore = true;
    } catch (err) { $('msb-bind-info').textContent = `Lõi lỗi (${err.message || err}) — dùng bản dự phòng.`; }
  }
  if (!usedCore) {
    // Dự phòng: mirror qua mặt phẳng X=0 (local), chép weight sang xương đối xứng.
    for (const mesh of state.skinnedMeshes) {
      const si = mesh.geometry.attributes.skinIndex, sw = mesh.geometry.attributes.skinWeight;
      const pos = mesh.geometry.attributes.position;
      if (!si || !sw) continue;
      const mirrorName = (name) => {
        for (const [a, b] of bonePairs) { if (a === name) return b; if (b === name) return a; }
        return null;
      };
      const boneByName = new Map(state.bones.map((b, i) => [b.name, i]));
      const byPos = new Map();
      for (let vi = 0; vi < pos.count; vi++) byPos.set(`${(-pos.getX(vi)).toFixed(3)},${pos.getY(vi).toFixed(3)},${pos.getZ(vi).toFixed(3)}`, vi);
      for (let vi = 0; vi < pos.count; vi++) {
        if (pos.getX(vi) <= 0) continue;
        const src = byPos.get(`${pos.getX(vi).toFixed(3)},${pos.getY(vi).toFixed(3)},${pos.getZ(vi).toFixed(3)}`);
        if (src == null || src === vi) continue;
        for (let k = 0; k < 4; k++) {
          const sb = state.bones[si.array[src * 4 + k]];
          if (!sb) continue;
          const mb = mirrorName(sb.name);
          if (mb && boneByName.has(mb)) { si.array[vi * 4 + k] = boneByName.get(mb); sw.array[vi * 4 + k] = sw.array[src * 4 + k]; mirrored++; }
        }
      }
      si.needsUpdate = true; sw.needsUpdate = true;
    }
    pairs = bonePairs.length;
  }
  state.bindStats = computeBindStats(); renderBindStats();
  $('msb-bind-info').textContent = bonePairs.length
    ? `Mirror trái/phải xong: ${mirrored} đỉnh đã đối xứng qua ${pairs} cặp xương (trung bình hai chiều — kết quả luôn đối xứng). Kiểm lại bằng heatmap 2 bên.`
    : 'Không tìm được cặp xương trái/phải theo tên (Left/Right, _L/_R, .L/.R) — mirror không làm gì.';
};

// ---------- 5. weight paint ----------
function weightColor(w) {
  // 0 = xanh dương -> xanh lá -> vàng -> đỏ (weight cao)
  const stops = [[0x22, 0x33, 0xff], [0x00, 0xcc, 0x66], [0xff, 0xcc, 0x00], [0xff, 0x33, 0x00]];
  const t = Math.max(0, Math.min(1, w)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(t)), f = t - i;
  const c = stops[i].map((v, j) => Math.round(v + (stops[i + 1][j] - v) * f));
  return new THREE.Color(`rgb(${c[0]},${c[1]},${c[2]})`);
}
function applyHeatmap() {
  const boneName = $('msb-paint-bone').value;
  if (!boneName || !state.bones.length) return;
  state.heatmapBone = boneName; state.heatmapOn = true;
  const bi = state.bones.findIndex((b) => b.name === boneName);
  for (const mesh of state.skinnedMeshes) {
    const si = mesh.geometry.attributes.skinIndex, sw = mesh.geometry.attributes.skinWeight;
    const pos = mesh.geometry.attributes.position;
    if (!si || !sw) continue;
    const colors = new Float32Array(pos.count * 3);
    const iso = $('msb-isolate').checked;
    for (let vi = 0; vi < pos.count; vi++) {
      let w = 0;
      for (let k = 0; k < 4; k++) if (si.array[vi * 4 + k] === bi) w = Math.max(w, sw.array[vi * 4 + k]);
      const c = iso && w === 0 ? new THREE.Color(0x222222) : weightColor(w);
      colors[vi * 3] = c.r; colors[vi * 3 + 1] = c.g; colors[vi * 3 + 2] = c.b;
    }
    mesh.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    mesh.material = mesh.material.clone();
    mesh.material.vertexColors = true;
    mesh.material.needsUpdate = true;
  }
  $('msb-btn-heatmap-off').disabled = false;
}
$('msb-btn-heatmap').onclick = applyHeatmap;
$('msb-isolate').addEventListener('change', (e) => { state.isolate = e.target.checked; if (state.heatmapOn) applyHeatmap(); });
$('msb-btn-heatmap-off').onclick = () => {
  state.heatmapOn = false;
  for (const mesh of state.skinnedMeshes) {
    if (mesh.geometry.attributes.color) mesh.geometry.deleteAttribute('color');
    mesh.material = mesh.material.clone(); mesh.material.vertexColors = false; mesh.material.needsUpdate = true;
  }
};
// Bấm vào đỉnh: raycast trên viewport.
$('msb-viewport').addEventListener('click', (e) => {
  if (!state.skinnedMeshes.length) return;
  const rect = viewer.renderer.domElement.getBoundingClientRect();
  const mouse = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
  const ray = new THREE.Raycaster(); ray.setFromCamera(mouse, viewer.camera);
  const hits = ray.intersectObjects(state.skinnedMeshes, false);
  if (!hits.length) { $('msb-vertex-info').textContent = 'Không trúng đỉnh nào.'; return; }
  const h = hits[0];
  const vi = h.face ? h.face.a : 0;
  const mesh = h.object;
  const si = mesh.geometry.attributes.skinIndex, sw = mesh.geometry.attributes.skinWeight;
  if (!si || !sw) { $('msb-vertex-info').textContent = 'Mesh này chưa có skin weight.'; return; }
  let infs = [];
  if (core && core.vertexInfluences) {
    try {
      infs = core.vertexInfluences(sw.array, si.array, vi).map((x) => ({
        bone: state.bones[x.bone] ? state.bones[x.bone].name : `#${x.bone}`, weight: +x.weight.toFixed(3),
      }));
    } catch (_) { infs = []; }
  }
  if (!infs.length) {
    for (let k = 0; k < 4; k++) {
      const w = sw.array[vi * 4 + k];
      if (w > 0) infs.push({ bone: state.bones[si.array[vi * 4 + k]] ? state.bones[si.array[vi * 4 + k]].name : `#${si.array[vi * 4 + k]}`, weight: +w.toFixed(3) });
    }
  }
  $('msb-vertex-info').innerHTML = `Đỉnh #${vi} (${mesh.name || 'mesh'}): ${infs.length ? infs.map((x) => `<b>${esc(x.bone)}</b> = ${x.weight}`).join(' · ') : '<b class="bad">chưa gán xương nào (weight 0)</b>'}`;
});

// ---------- 7. kiểm biến dạng ----------
function collectTestRigInput() {
  const jointPositions = {};
  for (const b of state.bones) {
    const v = new THREE.Vector3(); b.getWorldPosition(v);
    jointPositions[b.name] = [v.x, v.y, v.z];
  }
  const positions = [];
  for (const mesh of state.skinnedMeshes.length ? state.skinnedMeshes : []) {
    const pos = mesh.geometry.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld); positions.push(v.x, v.y, v.z); }
  }
  const src = state.charStats ? (state.charStats.positionsFull || state.charStats.positions || []) : [];
  const flat = positions.length ? positions : src.flat();
  return {
    positions: flat, jointPositions, jointNames: state.boneNames,
    mapping: state.mapping ? state.mapping.map : null,
    height: state.charStats ? state.charStats.height : 1,
    feetMinY: state.charStats ? state.charStats.feetMinY : null,
    skinJoints: null, skinWeights: null,
  };
}
function readPoseDeg() {
  const p = {};
  for (const b of state.bones) {
    const e = new THREE.Euler().setFromQuaternion(b.quaternion, 'XYZ');
    p[b.name] = [e.x * 180 / Math.PI, e.y * 180 / Math.PI, e.z * 180 / Math.PI];
  }
  return p;
}
function readRestDeg() {
  const p = {};
  for (const b of state.bones) {
    const rest = viewer.restPose && viewer.restPose.get(b);
    if (rest && rest.quaternion) {
      const e = new THREE.Euler().setFromQuaternion(rest.quaternion, 'XYZ');
      p[b.name] = [e.x * 180 / Math.PI, e.y * 180 / Math.PI, e.z * 180 / Math.PI];
    } else p[b.name] = [0, 0, 0];
  }
  return p;
}
let rigbiendangMounted = false;
function ensureRigbiendang() {
  if (rigbiendangMounted) return;
  mountRigbiendangButton($('msb-rigbiendang-mount'), {
    getPose: () => readPoseDeg(),
    getRestPose: () => readRestDeg(),
    getMeshDeviationMm: async () => null,
    boneNames: state.boneNames,
    testRigInput: collectTestRigInput(),
  });
  rigbiendangMounted = true;
}
ensureRigbiendang();
refreshButtons(); // khóa ngay từ đầu (chưa có nhân vật): Phát/Audit/Đo/Xuất/Gates + Rigbiendang đều xám
$('msb-btn-gates').onclick = async () => {
  if (!state.charObj) { $('msb-gates-info').textContent = 'Chưa có nhân vật.'; return; }
  showError('');
  // Đo ở tư thế nghỉ: dừng clip + reset xương về rest rồi mới đo.
  if (state.mixerAction) state.mixerAction.stop();
  state.playing = false; $('msb-btn-play').textContent = '▶ Phát';
  const rest = readRestDeg();
  for (const b of state.bones) {
    const r = viewer.restPose && viewer.restPose.get(b);
    if (r && r.quaternion) b.quaternion.copy(r.quaternion);
  }
  state.charObj.updateMatrixWorld(true);
  const detection = detectDeformation({ current: readPoseDeg(), rest });
  const gates = await runGates({ boneNames: state.boneNames, testRigInput: collectTestRigInput() });
  state.gates = gates;
  const testRigOk = gates.testRig && gates.testRig.pass;
  const mappingOk = gates.mapping && gates.mapping.pass;
  state.fixed = !detection.deformed && testRigOk && mappingOk;
  $('msb-gates-info').innerHTML = `${formatGatesSummary(gates)}<br>Biến dạng ở rest: <b class="${detection.deformed ? 'bad' : 'ok'}">${detection.deformed ? `CÓ — khớp lệch lớn nhất ${detection.maxDeg.toFixed(1)}°` : `không — lệch lớn nhất ${detection.maxDeg.toFixed(1)}° (ngưỡng 15°)`}</b><br><b class="${state.fixed ? 'ok' : 'bad'}">fixed = ${state.fixed}</b> (chỉ true khi Test Rig ≥ ${TEST_RIG_MIN} VÀ mapping ≥ ${MAPPING_MIN_PCT}% VÀ không biến dạng ở rest). ${gates.unmeasured && gates.unmeasured.length ? `Không đo được: ${esc(gates.unmeasured.join(', '))} — không tính vào PASS/FAIL.` : ''}`;
  const form = detectForm({ boneNames: state.boneNames });
  const plan = diagnoseToPlan({ joints: detection.joints || [], gates, meshMm: detection.meshMm ?? null }, form, null);
  $('msb-plan-info').innerHTML = `<h3>Kế hoạch sửa (diagnoseToPlan)</h3><p style="color:var(--mut)">${esc(plan && plan.summary ? plan.summary : JSON.stringify(plan || {}).slice(0, 500))}</p><p style="color:var(--mut)">${esc(HONESTY_NOTE)}</p>`;
};

// ---------- 8. xuất ----------
$('msb-btn-glb').onclick = async () => {
  if (!state.activeClip || !state.charObj) { showError('Cần cả clip và nhân vật.'); return; }
  showError('');
  const { bar } = getBar('msb-export-progress');
  state.cancelled = false;
  try {
    bar.setProgress(0, 1, 'Xuất GLB: nhân vật + skeleton + clip…');
    // Chỉ xuất object nhân vật, KHÔNG xuất toàn bộ viewer.scene (sửa lỗi #3:
    // scene chứa nhóm overlay xương MocapSkinbindBones với InstancedMesh
    // chưa có dữ liệu instance -> GLTFExporter ghi attributes null ->
    // GLTFLoader đọc lại lỗi 'bufferView').
    const blob = await exportCharacterGLB(state.charObj, [state.activeClip], state.mapping ? state.mapping.map : {});
    if (state.cancelled) { bar.fail('Đã hủy xuất GLB.'); return; }
    state.lastGlbBlob = blob; state.lastGlbName = `${state.activeClip.name}.glb`;
    downloadBlob(blob, state.lastGlbName);
    $('msb-btn-reimport').disabled = false;
    $('msb-export-info').textContent = `GLB đã tải: ${state.lastGlbName} (${(blob.size / 1024).toFixed(1)} KB) — mesh đã skin + skeleton + clip ${state.activeClip.name}.`;
    bar.complete();
  } catch (err) { bar.fail(err.message || String(err)); showError('Xuất GLB lỗi: ' + (err.message || err)); }
};
$('msb-btn-bvh').onclick = () => {
  if (!state.activeClip || !state.charObj || !state.mapping) { showError('Cần clip + nhân vật đã map.'); return; }
  const joints = state.bones.map((b) => {
    const p = new THREE.Vector3(); b.getWorldPosition(p);
    return { name: b.name, parent: b.parent && b.parent.isBone ? b.parent.name : null, position: [p.x, p.y, p.z] };
  });
  const frames = procClipToBVHFrames(state.activeClip, state.mapping.map, joints);
  const bvh = buildBVH(joints, frames);
  downloadBlob(new Blob([bvh.text], { type: 'text/plain' }), `${state.activeClip.name}-character.bvh`);
  $('msb-export-info').textContent = `BVH nhân vật: ${bvh.frames} frame, ${bvh.joints} khớp (root ${bvh.root}).`;
};
$('msb-btn-manifest').onclick = () => {
  if (!state.activeClip) { showError('Chưa có clip.'); return; }
  const manifest = {
    tool: 'mocap-skinbind', generatedAt: new Date().toISOString(),
    character: state.charFile ? { name: state.charFile.name, verts: state.charStats ? state.charStats.verts : null, bones: state.boneNames.length, heightM: state.charStats ? +state.charStats.height.toFixed(3) : null } : null,
    mapping: state.mapping ? { mapped: state.mapping.mapped, total: state.mapping.total, coveragePct: Math.round(state.mapping.coverage * 100), map: state.mapping.map, shared: state.mapping.shared || {} } : null,
    bind: state.bindStats ? { verts: state.bindStats.verts, unweighted: state.bindStats.unweighted, avgWeight: state.bindStats.avgWeight, method: $('msb-bind-method').value, falloff: Number($('msb-bind-falloff').value), maxInfluences: Number($('msb-bind-maxinf').value), smoothPasses: Number($('msb-bind-smooth').value), coreUsed: state.coreUsed, perBone: state.bindStats.perBone } : null,
    clips: state.clips.map((c) => ({ id: c.id, name: c.name, source: c.sourceLabel, duration: c.duration, frames: c.frames, mappedRoles: c.mappedRoles })),
    activeClip: state.activeClip ? state.activeClip.id : null,
    gates: state.gates ? { pass: state.gates.pass, testRig: state.gates.testRig, mapping: state.gates.mapping, neck: state.gates.neck, poses: state.gates.poses, unmeasured: state.gates.unmeasured } : null,
    fixed: state.fixed,
    honesty: HONESTY_NOTE,
    notes: ['Trình duyệt không xuất được FBX.', 'Bone Heat là xấp xỉ, không phải Bone Heat thật của Blender.'],
  };
  downloadJson(manifest, `${state.activeClip.name}-manifest.json`);
  $('msb-export-info').textContent = 'Manifest JSON đã tải (mapping + thống kê bind + danh sách clip + kết quả cổng kiểm).';
};
$('msb-btn-reimport').onclick = async () => {
  if (!state.lastGlbBlob) { showError('Chưa có GLB vừa xuất.'); return; }
  try {
    const buf = await state.lastGlbBlob.arrayBuffer();
    const gltf = await new GLTFLoader().parseAsync(buf, '');
    const anims = gltf.animations || [];
    let bones = 0, skinned = 0;
    gltf.scene.traverse((o) => { if (o.isBone) bones++; if (o.isSkinnedMesh) skinned++; });
    $('msb-export-info').innerHTML = `Kiểm lại GLB vừa xuất <b>${esc(state.lastGlbName)}</b> bằng cách import lại: <b class="ok">đọc được</b> — ${anims.length} animation (${anims.map((a) => `${esc(a.name)}: ${a.tracks.length} track, ${a.duration.toFixed(2)} s`).join('; ') || 'không có'}), ${bones} xương, ${skinned} skinned mesh.`;
  } catch (err) { showError('Import lại GLB vừa xuất THẤT BẠI: ' + (err.message || err)); }
};

// ---------- test hook ----------
window.__mocapSkinbind = {
  getState() {
    return {
      hasCharacter: !!state.charObj, isSampleCharacter: state.isSampleCharacter,
      bones: state.boneNames.length,
      mappedRoles: state.mapping ? state.mapping.mapped : 0,
      mappingPct: state.mapping ? Math.round(state.mapping.coverage * 100) : null,
      clips: state.clips.length, activeClip: state.activeClip ? state.activeClip.name : null,
      preview: state.preview ? { active: true, joints: state.preview.jointCount, duration: +state.preview.duration.toFixed(3), t: state.preview.action ? +state.preview.action.time.toFixed(2) : 0, scale: +state.preview.scale.toFixed(4), ...previewPoseInfo() } : { active: false },
      bindDone: state.bindDone, bindStats: state.bindStats,
      coreUsed: state.coreUsed, coreMissing: state.coreMissing,
      bones: (() => {
        const d = bonesOverlay.getData();
        return d ? {
          joints: d.stats.joints, segments: d.stats.segments, axes: d.stats.axes,
          ghostJoints: d.stats.ghostJoints, selectedBone: d.selectedBone,
          meshVisible: d.meshVisible, heatmap: d.heatmap,
        } : null;
      })(),
      gates: state.gates, fixed: state.fixed,
      error: $('msb-error').textContent || null,
    };
  },
};
