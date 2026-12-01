// blender-library-fallback.js — ĐƯỜNG DỰ PHÒNG chạy được trên điện thoại.
//
// Rig/animation GLB/FBX HOÀN TOÀN TRONG TRÌNH DUYỆT, theo luật Blender
// (thuật ngữ Blender thật: Armature, Bone, Bone Heat, Pose Mode, Action,
// Keyframe), rồi XUẤT GLB dùng được ngay — KHÔNG cần cài Blender trên máy,
// KHÔNG cần script Python chạy trên PC.
//
// Tái dùng bằng import (không viết lại, không sửa):
//   - js/rig.js: PROFILES / generateRig / skinWeights /
//     checkNeckHeadGeometry / parentOf — đặt khớp + skin + kiểm cổ/đầu.
//   - js/mapping.js: autoMapWithFallbacks / ROLES — map 23 vai trò giải phẫu.
//   - js/rigbiendang.js: detectDeformation / runGates / fixDeformation —
//     đo + sửa biến dạng, cổng Test Rig / Mapping / Neck / 14 pose.
//   - js/import.js: loadCharacterFile — CHỈ import động trong loadCharacter()
//     (file này import 'three' nên không được import tĩnh: module này phải
//     chạy được trong Node harness).
//   - GLTFExporter ('three/addons/...'): CHỈ import động trong exportRiggedGlb()
//     (cùng lý do).
//
// GIỚI HẠN TRUNG THỰC (ghi rõ, không giấu):
//   - Chỉ nhận .glb / .fbx (như js/import.js). File .blend KHÔNG đọc được
//     trong trình duyệt; file .bvh KHÔNG nhập trực tiếp — muốn dùng mocap
//     BVH thì dùng pipeline BVH->FBX sẵn có của repo rồi nhập FBX đó.
//   - Skin trong trình duyệt là nearest-bone 2-bone (js/rig.js skinWeights),
//     KHÔNG phải Bone Heat thật của Blender (Bone Heat chỉ có trong
//     Blender). Tên "Bone Heat" trong panel chỉ là chế độ đặt tên theo
//     luật Blender: khi file đã có sẵn skin (SkinnedMesh) thì GIỮ NGUYÊN
//     weight gốc, không tính lại.
//   - Pose Mode ở đây là chế độ xem/chọn của panel (Object Mode / Pose
//     Mode); việc xoay khớp trực quan do trang chủ (tools/blender-library.html)
//     nối qua adapter onPoseModeChange — module này không tự vẽ viewport.
//   - Blender 5.1.2 trên VM chỉ dùng để KIỂM CHỨNG NỘI BỘ (nhập lại GLB đã
//     xuất để đo xương/weight/clip), không phải bước user phải làm.
import {
  PROFILES,
  generateRig,
  skinWeights,
  checkNeckHeadGeometry,
  parentOf,
} from './rig.js';
import { autoMapWithFallbacks, ROLES } from './mapping.js';
import {
  detectDeformation,
  runGates,
  fixDeformation,
  DEFORM_DEG,
  MESH_DEFORM_MM,
  TEST_RIG_MIN,
  MAPPING_MIN_PCT,
  POSE_TOTAL,
} from './rigbiendang.js';

export {
  PROFILES,
  generateRig,
  skinWeights,
  checkNeckHeadGeometry,
  parentOf,
  autoMapWithFallbacks,
  ROLES,
  detectDeformation,
  runGates,
  fixDeformation,
  DEFORM_DEG,
  MESH_DEFORM_MM,
  TEST_RIG_MIN,
  MAPPING_MIN_PCT,
  POSE_TOTAL,
};

// Câu trung thực dùng chung cho panel + i18n (không ghi "Blender thật trên
// điện thoại" ở bất cứ đâu).
export const BLENDER_FALLBACK_NOTE =
  'Làm rig/animation trong trình duyệt theo luật Blender (Armature, Bone Heat, Pose Mode, Action, Keyframe) — xuất GLB dùng ngay, không cần cài Blender trên máy.';

// ---------- Armature profiles (tên theo quy ước Blender) ----------
// basic35/standard64/advanced133 là 3 profile của js/rig.js; tên Armature
// đặt theo kiểu Blender (Armature_<Profile>) để file xuất ra đọc được ngay
// trong Blender khi user mở sau này (không bắt buộc phải có Blender).
export const ARMATURE_PROFILES = Object.fromEntries(
  Object.values(PROFILES).map((p) => [
    p.id,
    {
      id: p.id,
      label: p.label,
      boneCount: p.bones.length,
      armatureName: `Armature_${p.label.replace(/\s+/g, '')}`,
      blenderTerms: ['Armature', 'Bone', 'Bone Heat', 'Pose Mode', 'Action', 'Keyframe'],
    },
  ]),
);
export const POSE_MODES = [
  { id: 'object', label: 'Object Mode' },
  { id: 'pose', label: 'Pose Mode' },
];

// ---------- tên xương an toàn kiểu Blender ----------
// Blender chấp nhận gần như mọi ký tự, nhưng tên Mixamo 'mixamorig:Hips'
// (kèm tiền tố 'Model' do FBXLoader thêm: 'ModelmixamorigHips') gây lỗi
// map + trùng tên khi xuất GLB. Chuẩn hoá: lột tiền tố, khoảng trắng và ký
// tự lạ thành '_' (giữ chữ, số, '_', '.', '-').
export function sanitizeBoneName(name) {
  const s = String(name ?? '')
    .replace(/^Model(?=mixamorig:?)/, '')
    .replace(/^mixamorig:?/, '')
    .trim()
    .replace(/[^A-Za-z0-9_.\-]/g, '_');
  return s || 'Bone';
}
export function blenderBoneName(name) {
  return sanitizeBoneName(name);
}

// ---------- chọn profile / Armature ----------
// Thứ tự: profile chỉ định tường minh > giữ rig sẵn có (>= 15 xương) >
// chibi thấp (< 1,2 m, mesh-only) dùng Basic 35 > mặc định Standard 64.
// Advanced 133 CHỈ khi user chọn tường minh (nặng, không tự chọn).
// form 'quadruped' thì throw rõ ràng: profile người không rig được thú
// 4 chân (giống generateRig trong js/rig.js).
export function chooseProfile({ boneNames = null, height = 1.0, form = null, profile = null } = {}) {
  if (form === 'quadruped') {
    throw new Error(
      'Dạng thú 4 chân — không tạo được rig người (Basic/Standard/Advanced). Dùng module thú 4 chân của repo.',
    );
  }
  const bones = Array.isArray(boneNames) ? boneNames : [];
  if (profile === 'keep-existing') {
    if (bones.length >= 15) {
      return { profile: 'keep-existing', keepExisting: true, boneCount: bones.length, reason: 'explicit-keep-existing' };
    }
    return {
      profile: 'standard64', keepExisting: false, boneCount: 0,
      reason: 'keep-existing-unavailable-fallback-standard64',
      warning: 'File chưa có rig (>= 15 xương) nên không giữ được rig cũ — dùng Standard 64.',
    };
  }
  if (profile && PROFILES[profile]) {
    return { profile, keepExisting: false, boneCount: PROFILES[profile].bones.length, reason: 'explicit' };
  }
  if (profile && !PROFILES[profile]) {
    throw new Error(`Unknown rig profile: ${profile}`);
  }
  if (bones.length >= 15) {
    return { profile: 'keep-existing', keepExisting: true, boneCount: bones.length, reason: 'existing-rig' };
  }
  if (height > 0 && height < 1.2) {
    return { profile: 'basic35', keepExisting: false, boneCount: 35, reason: 'chibi-short' };
  }
  return { profile: 'standard64', keepExisting: false, boneCount: 64, reason: 'default-humanoid' };
}

// ---------- dựng Armature spec (thuần dữ liệu, Y-up, mét) ----------
// positions (triples world, tùy chọn): generateRig tự đo dạng cơ thể rồi
// đặt khớp theo tỉ lệ đo được; không có positions thì dùng tỉ lệ chuẩn.
export function buildArmatureSpec({ profileId, height = 1.0, positions = null, armatureName = null } = {}) {
  if (!PROFILES[profileId]) throw new Error(`Unknown rig profile: ${profileId}`);
  if (!(height > 0) || !Number.isFinite(height)) throw new Error(`Invalid height: ${height}`);
  const opts = positions && positions.length >= 60 ? { positions } : {};
  const rig = generateRig(profileId, height, null, opts);
  const joints = rig.joints.map((j) => ({
    name: sanitizeBoneName(j.name),
    parent: j.parent ? sanitizeBoneName(j.parent) : null,
    position: [...j.position],
  }));
  // Cha phải tồn tại trong tập khớp (sau sanitize): nếu mất cha thì null.
  const names = new Set(joints.map((j) => j.name));
  for (const j of joints) if (j.parent && !names.has(j.parent)) j.parent = null;
  return {
    armatureName: armatureName || ARMATURE_PROFILES[profileId].armatureName,
    profile: profileId,
    label: rig.label,
    boneCount: joints.length,
    height,
    joints,
  };
}

// ---------- skin (nearest-bone 2-bone, js/rig.js) ----------
// Segment của mỗi khớp (trừ gốc): từ vị trí cha -> vị trí khớp. Gốc có
// segment suy biến (điểm) — distPointSegment vẫn đo được.
export function buildBoneSegments(joints) {
  const byName = new Map(joints.map((j) => [j.name, j]));
  const segments = [];
  const segmentBone = [];
  for (const j of joints) {
    const parent = j.parent ? byName.get(j.parent) : null;
    segments.push({ a: parent ? [...parent.position] : [...j.position], b: [...j.position] });
    segmentBone.push(j.name);
  }
  return { segments, segmentBone };
}

export function computeSkinWeights(positions, joints) {
  if (!Array.isArray(positions) || !positions.length) throw new Error('computeSkinWeights: cần positions (triples).');
  if (!Array.isArray(joints) || !joints.length) throw new Error('computeSkinWeights: cần joints.');
  const { segments, segmentBone } = buildBoneSegments(joints);
  const { weights, unweighted, maxDev } = skinWeights(positions, segments);
  const boundByBone = {};
  let boundVerts = 0;
  weights.forEach((ws) => {
    if (!ws.length) return;
    boundVerts++;
    for (const { bone, w } of ws) {
      if (w <= 0) continue;
      const name = segmentBone[bone];
      boundByBone[name] = (boundByBone[name] || 0) + 1;
    }
  });
  return {
    weights, unweighted, maxDev, boundVerts,
    totalVerts: positions.length, segmentBone, boundByBone,
    // Ghi rõ phương pháp: nearest-bone trong trình duyệt, KHÔNG phải Bone Heat.
    method: 'nearest-bone-2-bone (trình duyệt — không phải Bone Heat của Blender)',
  };
}

// ---------- đo biến dạng + cổng kiểm (tái dùng rigbiendang) ----------
// measureDeformation: current/rest là pose {boneName: eulerDeg|[x,y,z]|quat}.
// measureGates: dữ liệu thô — boneNames (map), positions+height (neck),
// testRigInput (đo Test Rig + 14 pose). Trả Promise (runGates async).
export function measureDeformation({ current, rest, meshMm = null } = {}) {
  return detectDeformation({ current, rest, meshMm });
}
export function measureGates({ boneNames = null, positions = null, height = 0, testRigInput = null } = {}) {
  const ctx = {};
  if (Array.isArray(boneNames) && boneNames.length) ctx.boneNames = boneNames;
  if (Array.isArray(positions) && positions.length && height > 0) {
    ctx.positions = positions;
    ctx.height = height;
  }
  if (testRigInput) ctx.testRigInput = testRigInput;
  return runGates(ctx);
}

// ---------- Action / clip ----------
// animations: THREE AnimationClip[] (browser) hoặc [{name, duration}].
export function listActions(animations) {
  return (animations || []).map((a) => ({
    name: a.name || '(unnamed)',
    duration: typeof a.duration === 'number' ? Math.round(a.duration * 1000) / 1000 : null,
  }));
}
export function selectActions(actions, selectedNames) {
  const list = Array.isArray(actions) ? actions : [];
  const wanted = Array.isArray(selectedNames) ? selectedNames : list.map((a) => a.name);
  const wantedSet = new Set(wanted);
  const selected = list.filter((a) => wantedSet.has(a.name));
  const missing = wanted.filter((n) => !list.some((a) => a.name === n));
  return { selected, missing, selectedNames: selected.map((a) => a.name) };
}

// ---------- kế hoạch xuất GLB (thuần dữ liệu, để test + panel dùng chung) ----------
export function buildExportPlan({ sourceName = 'character', armatureSpec = null, actions = [], selectedNames = null, skinSummary = null, deformation = null } = {}) {
  const { selected, missing } = selectActions(actions, selectedNames);
  const warnings = [];
  if (missing.length) warnings.push(`Action không có trong file: ${missing.join(', ')}.`);
  if (!selected.length) warnings.push('File chưa có action — GLB xuất ra chỉ có rig (pose nghỉ).');
  if (skinSummary && skinSummary.unweighted > 0) {
    warnings.push(`${skinSummary.unweighted}/${skinSummary.totalVerts} đỉnh chưa có weight.`);
  }
  if (deformation && deformation.deformed) {
    warnings.push(`Còn biến dạng (khớp lệch lớn nhất ${deformation.maxDeg}°) — bấm Rigbiendang trước khi xuất.`);
  }
  const boneCount = armatureSpec ? armatureSpec.boneCount : 0;
  if (boneCount > 0 && boneCount < 15) warnings.push(`Chỉ có ${boneCount} xương (< 15) — rig có thể thiếu tay/chân.`);
  const base = String(sourceName).replace(/\.(glb|gltf|fbx)$/i, '').replace(/[^A-Za-z0-9_.\-]+/g, '_') || 'character';
  return {
    fileName: `${base}-blender-library.glb`,
    sourceName,
    armatureName: armatureSpec ? armatureSpec.armatureName : null,
    profile: armatureSpec ? armatureSpec.profile : null,
    boneCount,
    actions: selected.map((a) => a.name),
    actionCount: selected.length,
    skin: skinSummary ? { boundVerts: skinSummary.boundVerts, unweighted: skinSummary.unweighted, maxDev: skinSummary.maxDev, method: skinSummary.method } : null,
    deformation: deformation ? { deformed: deformation.deformed, maxDeg: deformation.maxDeg } : null,
    missing,
    warnings,
    ready: boneCount >= 15 || boneCount === 0,
    note: BLENDER_FALLBACK_NOTE,
  };
}

// ---------- nhập file (import động — không kéo 'three' vào Node) ----------
export async function loadCharacter({ file, loaderFn = null } = {}) {
  if (!file) throw new Error('loadCharacter: chưa chọn file.');
  const load = loaderFn || (async (f) => {
    const mod = await import('./import.js');
    return mod.loadCharacterFile(f);
  });
  return load(file);
}

// ---------- xuất GLB (import động GLTFExporter) ----------
// opts: {object (THREE Object3D/scene), animations (THREE clips),
// selectedNames, onProgress(0..100), signal (AbortSignal),
// exporterFactory: async () => exporter (để test chích fake + để Node
// verification chích GLTFExporter r128 thật). Trả Blob GLB binary.
// Tiến độ là THEO BƯỚC (10 bắt đầu / 90 nhận đủ bytes / 100 xong) —
// GLTFExporter không báo tiến độ byte, không bịa % theo byte.
export async function exportRiggedGlb({ object, animations = [], selectedNames = null, onProgress = null, signal = null, exporterFactory = null } = {}) {
  if (!object) throw new Error('exportRiggedGlb: chưa có object/scene để xuất.');
  if (signal && signal.aborted) throw new Error('Export cancelled');
  const report = (p) => { if (typeof onProgress === 'function') onProgress(p); };
  report(10);
  const { selected } = selectActions(
    (animations || []).map((a) => ({ name: a.name || '(unnamed)', clip: a })),
    selectedNames,
  );
  const clips = selected.map((s) => s.clip);
  const makeExporter = exporterFactory || (async () => {
    const mod = await import('three/addons/exporters/GLTFExporter.js');
    return new mod.GLTFExporter();
  });
  const exporter = await makeExporter();
  if (signal && signal.aborted) throw new Error('Export cancelled');
  const options = { binary: true, animations: clips };
  let result;
  if (typeof exporter.parseAsync === 'function') {
    result = await exporter.parseAsync(object, options);
  } else {
    // three r128: parse(scene, onDone, options) kiểu callback.
    result = await new Promise((resolve, reject) => {
      try {
        exporter.parse(object, resolve, options);
      } catch (e) {
        reject(e);
      }
    });
  }
  if (signal && signal.aborted) throw new Error('Export cancelled');
  report(90);
  const bytes = result instanceof ArrayBuffer
    ? result
    : (result && result.buffer instanceof ArrayBuffer ? result.buffer : result);
  const blob = new Blob([bytes], { type: 'model/gltf-binary' });
  report(100);
  return { blob, bytes: blob.size, actionCount: clips.length, actions: clips.map((c) => c.name || '(unnamed)') };
}

// ---------- mount panel (DOM mỏng, stub-tolerant cho Node harness) ----------
function stubElement(tag) {
  const el = {
    tagName: String(tag).toUpperCase(),
    children: [],
    style: {},
    textContent: '',
    className: '',
    id: '',
    type: '',
    value: '',
    checked: false,
    disabled: false,
    files: null,
    _handlers: {},
    appendChild(c) { this.children.push(c); return c; },
    setAttribute(k, v) { this[k] = v; },
    getAttribute(k) { return this[k]; },
    addEventListener(t, f) { (this._handlers[t] = this._handlers[t] || []).push(f); },
    removeEventListener(t, f) {
      if (!this._handlers[t]) return;
      this._handlers[t] = this._handlers[t].filter((h) => h !== f);
    },
    dispatch(type, event = {}) {
      const hs = this._handlers[type] || [];
      return Promise.all(hs.map((f) => f({ type, target: this, ...event })));
    },
    click() { return this.dispatch('click'); },
  };
  return el;
}

// adapters: {loadFile(file)->{object,stats,animations}, exportGlb({object,animations,selectedNames,onProgress,signal})->{blob,bytes,actions},
// download({name, blob}), onStatus(text), onPoseModeChange(mode), onProgress(pct)}.
// Mặc định: loadFile/exportGlb nội bộ (import động), download bằng <a>.
export function mountBlenderLibraryFallback(container, adapters = {}) {
  if (!container || typeof container.appendChild !== 'function') {
    throw new Error('mountBlenderLibraryFallback: container cần có appendChild (phần tử DOM hoặc stub).');
  }
  const doc = container.ownerDocument
    || (typeof document !== 'undefined' ? document : null);
  const create = (tag) => (doc && typeof doc.createElement === 'function'
    ? doc.createElement(tag) : stubElement(tag));
  // Tái dùng control đã có trong container (snippet panel-snippet.html đã
  // render sẵn các control với đúng id) thay vì tạo trùng id. Container
  // trống / stub thì tạo mới như cũ.
  const query = (sel) => (container.querySelector ? container.querySelector(sel) : null);
  const usedStatic = !!query('#bl-fb-file');
  function findOrCreate(id, tag, cls) {
    const existing = id ? query(`#${id}`) : null;
    if (existing) return existing;
    const el = create(tag);
    if (id) el.id = id;
    if (cls) el.className = cls;
    return el;
  }
  function populateSelect(sel, options) {
    const count = sel.options ? sel.options.length : (sel.children ? sel.children.length : 0);
    if (count > 0) return; // snippet đã có option sẵn — không thêm trùng
    for (const o of options) {
      const opt = create('option');
      opt.value = o.value;
      opt.textContent = o.label;
      sel.appendChild(opt);
    }
  }

  const root = create('div');
  root.className = 'bl-fallback';
  if (root.setAttribute) root.setAttribute('data-bl-fallback', '1');
  const parent = usedStatic ? container : root;

  const note = query('.bl-fb-note') || (() => {
    const el = create('div');
    el.className = 'bl-fb-note';
    el.textContent = BLENDER_FALLBACK_NOTE;
    return el;
  })();

  const fileInput = findOrCreate('bl-fb-file', 'input');
  fileInput.type = 'file';
  if (fileInput.setAttribute) fileInput.setAttribute('accept', '.glb,.gltf,.fbx');

  const profileSelect = findOrCreate('bl-fb-profile', 'select');
  populateSelect(profileSelect, [
    { value: 'auto', label: 'Tự chọn theo file' },
    { value: 'keep-existing', label: 'Giữ rig sẵn có' },
    ...Object.values(ARMATURE_PROFILES).map((p) => ({ value: p.id, label: `${p.label} (${p.boneCount} xương)` })),
  ]);
  profileSelect.value = 'auto';

  const poseModeSelect = findOrCreate('bl-fb-posemode', 'select');
  populateSelect(poseModeSelect, POSE_MODES);
  poseModeSelect.value = 'object';

  const actionsBox = findOrCreate('bl-fb-actions', 'div', 'bl-fb-actions');
  if (!actionsBox.textContent) actionsBox.textContent = 'Chưa có action — nhập file trước.';

  const exportButton = findOrCreate('bl-fb-export', 'button');
  exportButton.type = 'button';
  exportButton.textContent = 'Xuất GLB';
  exportButton.disabled = true;

  const cancelButton = findOrCreate('bl-fb-cancel', 'button');
  cancelButton.type = 'button';
  cancelButton.textContent = 'Hủy';
  cancelButton.disabled = true;

  const progressWrap = findOrCreate('bl-fb-progress', 'div', 'bl-fb-progress');
  const progressFill = findOrCreate('bl-fb-progress-fill', 'div', 'bl-fb-progress-fill');
  progressFill.style.width = '0%';
  if (![...progressWrap.children].includes(progressFill)) progressWrap.appendChild(progressFill);
  const progressText = findOrCreate('bl-fb-progress-text', 'span', 'bl-fb-progress-text');
  progressText.textContent = '0%';

  const status = findOrCreate('bl-fb-status', 'div', 'bl-fb-status');
  status.textContent = 'Chưa nhập file — chọn GLB/FBX.';

  if (!usedStatic) {
    parent.appendChild(note);
    parent.appendChild(fileInput);
    parent.appendChild(profileSelect);
    parent.appendChild(poseModeSelect);
    parent.appendChild(actionsBox);
    parent.appendChild(exportButton);
    parent.appendChild(cancelButton);
    parent.appendChild(progressWrap);
    parent.appendChild(progressText);
    parent.appendChild(status);
    container.appendChild(root);
  }

  const state = {
    status: 'idle', // idle | loading | rigged | exporting | done | error | cancelled
    fileName: null,
    profile: null,
    armatureSpec: null,
    skinSummary: null,
    boundRig: null, // kết quả bind xương thật lên object THREE (null = chưa bind / stub)
    deformation: null,
    gates: null,
    actions: [],
    selectedNames: null,
    poseMode: 'object',
    plan: null,
    character: null,
  };
  let aborter = null;
  const setStatus = (t) => {
    status.textContent = t;
    if (typeof adapters.onStatus === 'function') adapters.onStatus(t);
  };
  const setProgress = (p) => {
    const pct = Math.max(0, Math.min(100, Math.round(p)));
    progressFill.style.width = `${pct}%`;
    progressText.textContent = `${pct}%`;
    if (typeof adapters.onProgress === 'function') adapters.onProgress(pct);
  };
  const setBusy = (busy) => {
    cancelButton.disabled = !busy;
    exportButton.disabled = busy || !state.character;
  };

  function renderActions() {
    actionsBox.textContent = '';
    // KHÔNG gán actionsBox.children.length = 0: children của phần tử DOM thật
    // là HTMLCollection (length chỉ có getter) — gán ném TypeError, làm load
    // file kẹt ở 80% (probe 2026-12-01). textContent = '' ở trên đã xóa hết
    // con rồi, không cần dòng đó.
    if (!state.actions.length) {
      actionsBox.textContent = 'File chưa có action — GLB xuất ra chỉ có rig (pose nghỉ).';
      return;
    }
    for (const a of state.actions) {
      const label = create('label');
      label.className = 'bl-fb-action';
      const cb = create('input');
      cb.type = 'checkbox';
      cb.checked = state.selectedNames ? state.selectedNames.includes(a.name) : true;
      cb.value = a.name;
      cb.addEventListener('change', () => {
        const checked = [...actionsBox.children]
          .map((l) => l.children && l.children[0])
          .filter((c) => c && c.checked)
          .map((c) => c.value);
        state.selectedNames = checked;
      });
      const span = create('span');
      span.textContent = `${a.name}${a.duration != null ? ` (${a.duration}s)` : ''}`;
      label.appendChild(cb);
      label.appendChild(span);
      actionsBox.appendChild(label);
    }
  }

  async function loadFile(file) {
    if (!file) return { status: 'no-file' };
    if (aborter) aborter.abort();
    aborter = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const signal = aborter ? aborter.signal : null;
    state.status = 'loading';
    setBusy(true);
    setProgress(5);
    setStatus(`Đang nhập ${file.name || 'file'}…`);
    try {
      const load = adapters.loadFile || ((f) => loadCharacter({ file: f }));
      const character = await load(file);
      if (signal && signal.aborted) throw new Error('Export cancelled');
      setProgress(30);
      const stats = character.stats || {};
      const boneNames = stats.bones || [];
      const height = stats.height || 1.0;
      const picked = profileSelect.value && profileSelect.value !== 'auto'
        ? profileSelect.value : null;
      const choice = chooseProfile({ boneNames, height, profile: picked });
      state.profile = choice.profile;
      state.fileName = file.name || stats.name || 'character';
      if (choice.keepExisting) {
        state.armatureSpec = {
          armatureName: 'Armature',
          profile: 'keep-existing',
          label: 'Giữ rig sẵn có',
          boneCount: boneNames.length,
          height,
          joints: boneNames.map((n) => ({ name: sanitizeBoneName(n), parent: null, position: [0, 0, 0] })),
        };
        state.skinSummary = null; // giữ weight gốc, không tính lại
      } else {
        setProgress(50);
        const spec = buildArmatureSpec({
          profileId: choice.profile, height,
          positions: stats.positionsFull || stats.positions || null,
        });
        state.armatureSpec = spec;
        if (stats.positions && stats.positions.length && !stats.skinnedMeshes) {
          setProgress(65);
          state.skinSummary = computeSkinWeights(stats.positions, spec.joints);
          // Vật chất hóa rig thật trên object THREE (xương + SkinnedMesh +
          // bind): KHÔNG có bước này thì GLB xuất ra chỉ có mesh trần
          // (0 skin / 0 khớp) dù trạng thái báo "Đã rig xong" — probe
          // 2026-12-01 đo được file xuất 2.233.368 B nhưng 0 skin, 0 khớp.
          // Tái dùng bindRealBones + computeSkinForCharacter của
          // js/auto-rig.js (cùng luồng trang Animation dùng). Import động
          // như loadCharacter/exportRiggedGlb để module vẫn chạy được trên
          // Node (test stub). Chỉ chạy khi object là THREE thật (có
          // traverse); stub Node thì bỏ qua, giữ spec/skin thuần dữ liệu.
          // Lỗi ở đây được ném lên catch chung -> trạng thái 'error' (không
          // giả vờ rig xong khi chưa bind được).
          if (character.object && typeof character.object.traverse === 'function'
            && typeof character.object.updateMatrixWorld === 'function') {
            setProgress(70);
            const autoRig = await import('./auto-rig.js');
            const meshes = autoRig.collectCharacterMeshes(character.object);
            const perMeshSkin = await autoRig.computeSkinForCharacter(meshes, spec.joints, { smoothPasses: 2 });
            const bound = autoRig.bindRealBones(character.object, spec.joints, perMeshSkin);
            state.boundRig = {
              bones: bound.bones.length,
              skinnedMeshes: bound.skinnedMeshes,
              unweighted: perMeshSkin.reduce((a, s) => a + (s.unweighted || 0), 0),
              maxDev: Math.max(0, ...perMeshSkin.map((s) => s.maxDev || 0)),
            };
          } else {
            state.boundRig = null;
          }
        } else {
          state.skinSummary = null; // file đã rig: giữ weight gốc
          state.boundRig = null; // đã có skeleton sẵn — không bind lại
        }
      }
      setProgress(80);
      const actions = listActions(character.animations || []);
      state.actions = actions;
      state.selectedNames = actions.map((a) => a.name);
      renderActions();
      state.character = character;
      // Đo biến dạng + cổng kiểm trên dữ liệu thô (không cần viewer).
      try {
        state.gates = await measureGates({ boneNames, positions: stats.positions || null, height });
      } catch (e) {
        state.gates = null;
      }
      state.plan = buildExportPlan({
        sourceName: state.fileName,
        armatureSpec: state.armatureSpec,
        actions,
        selectedNames: state.selectedNames,
        skinSummary: state.skinSummary,
      });
      state.status = 'rigged';
      setProgress(100);
      const boundNote = state.boundRig
        ? `, đã bind ${state.boundRig.skinnedMeshes} mesh / ${state.boundRig.bones} xương`
        : '';
      setStatus(
        `Đã rig xong: ${state.armatureSpec.boneCount} xương (${state.armatureSpec.armatureName})${boundNote}, `
        + `${actions.length} action${state.plan.warnings.length ? ' — ' + state.plan.warnings.join(' ') : ''} Bấm Xuất GLB.`,
      );
      return { status: 'rigged', plan: state.plan, gates: state.gates };
    } catch (e) {
      if (e && /cancelled/i.test(e.message || '')) {
        state.status = 'cancelled';
        setStatus('Đã hủy.');
        return { status: 'cancelled' };
      }
      state.status = 'error';
      setStatus(`Lỗi: ${e && e.message ? e.message : e}`);
      return { status: 'error', error: e };
    } finally {
      setBusy(false);
      if (state.status === 'rigged') exportButton.disabled = false;
    }
  }

  async function exportGlb() {
    if (!state.character) {
      setStatus('Chưa nhập file — nhập GLB/FBX trước.');
      return { status: 'no-file' };
    }
    if (aborter) aborter.abort();
    aborter = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const signal = aborter ? aborter.signal : null;
    state.status = 'exporting';
    setBusy(true);
    setProgress(0);
    setStatus('Đang xuất GLB…');
    try {
      const plan = buildExportPlan({
        sourceName: state.fileName,
        armatureSpec: state.armatureSpec,
        actions: state.actions,
        selectedNames: state.selectedNames,
        skinSummary: state.skinSummary,
        deformation: state.deformation,
      });
      state.plan = plan;
      const doExport = adapters.exportGlb || (async (args) => exportRiggedGlb(args));
      const res = await doExport({
        object: state.character.object,
        animations: state.character.animations || [],
        selectedNames: state.selectedNames,
        onProgress: setProgress,
        signal,
      });
      if (signal && signal.aborted) throw new Error('Export cancelled');
      const name = plan.fileName;
      if (typeof adapters.download === 'function') {
        await adapters.download({ name, blob: res.blob });
      } else if (typeof document !== 'undefined' && typeof URL !== 'undefined' && URL.createObjectURL) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(res.blob);
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      }
      state.status = 'done';
      setProgress(100);
      setStatus(`Đã xuất GLB ${name} (${res.bytes} byte, ${res.actionCount} action) — dùng ngay, không cần Blender.`);
      return { status: 'done', name, bytes: res.bytes, actions: res.actions, plan };
    } catch (e) {
      if (e && /cancelled/i.test(e.message || '')) {
        state.status = 'cancelled';
        setStatus('Đã hủy.');
        return { status: 'cancelled' };
      }
      state.status = 'error';
      setStatus(`Xuất GLB lỗi: ${e && e.message ? e.message : e}`);
      return { status: 'error', error: e };
    } finally {
      setBusy(false);
    }
  }

  function cancel() {
    if (aborter) aborter.abort();
    setStatus('Đã hủy.');
    state.status = 'cancelled';
    setBusy(false);
  }

  fileInput.addEventListener('change', () => {
    const f = fileInput.files && fileInput.files[0];
    if (f) void loadFile(f);
  });
  exportButton.addEventListener('click', () => { void exportGlb(); });
  cancelButton.addEventListener('click', () => { cancel(); });
  poseModeSelect.addEventListener('change', () => {
    state.poseMode = poseModeSelect.value || 'object';
    if (typeof adapters.onPoseModeChange === 'function') adapters.onPoseModeChange(state.poseMode);
  });

  return {
    root, fileInput, profileSelect, poseModeSelect, actionsBox,
    exportButton, cancelButton, progressFill, progressText, status,
    loadFile, exportGlb, cancel,
    getState: () => ({ ...state, actions: [...state.actions] }),
  };
}
