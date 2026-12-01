// test-blender-library-fallback.js — tests for js/blender-library-fallback.js
// (đường dự phòng chạy được trên điện thoại: rig/animation trong trình duyệt
// theo luật Blender + xuất GLB dùng ngay, KHÔNG cần Blender trên máy).
// Node, không cần DOM/trình duyệt thật (mount dùng stub) và không cần THREE
// (load/export thật chích qua adapter; export GLB thật được kiểm chứng bằng
// Blender headless trên VM trong verify_e2e.mjs — xem
// ~/workspace/blender-library-test/fallback/VERIFY.md).
// Run: node test/test-blender-library-fallback.js — writes test-blender-library-fallback.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BLENDER_FALLBACK_NOTE,
  ARMATURE_PROFILES,
  POSE_MODES,
  sanitizeBoneName,
  blenderBoneName,
  chooseProfile,
  buildArmatureSpec,
  buildBoneSegments,
  computeSkinWeights,
  measureDeformation,
  measureGates,
  listActions,
  selectActions,
  buildExportPlan,
  loadCharacter,
  exportRiggedGlb,
  mountBlenderLibraryFallback,
  PROFILES,
  DEFORM_DEG,
  TEST_RIG_MIN,
  MAPPING_MIN_PCT,
  POSE_TOTAL,
} from '../js/blender-library-fallback.js';
import { I18N } from '../js/i18n.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const OUT = path.join(DIR, 'test-blender-library-fallback.json');
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ---------- cloud tổng hợp: cột thân + bóng đặc quanh cổ/đầu ----------
// (đủ cho neck-check + skin; không phải file thật — file thật được kiểm
// trong verify_e2e.mjs bằng Blender headless.)
function synthPositions() {
  const pts = [];
  for (let i = 0; i < 40; i++) {
    const y = i / 40;
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      pts.push([Math.cos(a) * 0.10, y, Math.sin(a) * 0.10]);
    }
  }
  for (let i = 0; i < 60; i++) {
    const t = i * 2.39996;
    pts.push([Math.cos(t) * 0.02, 0.80 + Math.sin(t) * 0.015, Math.sin(t * 1.3) * 0.02]);
    pts.push([Math.cos(t) * 0.02, 0.90 + Math.sin(t) * 0.015, Math.sin(t * 1.3) * 0.02]);
  }
  return pts;
}
const BOSS1_BONES_22 = ['Root', 'Hips', 'Spine', 'Chest', 'Neck', 'Head',
  'Shoulder_L', 'UpperArm_L', 'ForeArm_L', 'Hand_L',
  'Shoulder_R', 'UpperArm_R', 'ForeArm_R', 'Hand_R',
  'Thigh_L', 'Calf_L', 'Foot_L', 'Toe_L',
  'Thigh_R', 'Calf_R', 'Foot_R', 'Toe_R'];
const MIXAMO_21 = ['Hips', 'Spine', 'Spine1', 'Neck', 'Head',
  'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand',
  'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand',
  'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase',
  'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase'];
const BOSS1_ACTIONS_14 = ['Attack_Punch', 'Attack_Slash', 'Cast', 'Crouch', 'Death', 'Hit', 'Idle', 'Jump', 'Kick', 'Run', 'Sit', 'Taunt', 'Walk', 'Wave'];

// ---------- 1) profiles / Armature names ----------
check('ARMATURE_PROFILES: 3 profile, 35/64/133 xương',
  ARMATURE_PROFILES.basic35.boneCount === 35 && ARMATURE_PROFILES.standard64.boneCount === 64 && ARMATURE_PROFILES.advanced133.boneCount === 133,
  Object.values(ARMATURE_PROFILES).map((p) => `${p.id}:${p.boneCount}`).join(', '));
check('ARMATURE_PROFILES: tên Armature kiểu Blender',
  ARMATURE_PROFILES.basic35.armatureName === 'Armature_Basic35' && ARMATURE_PROFILES.standard64.armatureName === 'Armature_Standard64',
  ARMATURE_PROFILES.standard64.armatureName);
check('POSE_MODES: Object Mode + Pose Mode',
  POSE_MODES.length === 2 && POSE_MODES[0].id === 'object' && POSE_MODES[1].id === 'pose',
  POSE_MODES.map((m) => m.label).join(' / '));

// ---------- 2) sanitize tên xương ----------
check('sanitize: mixamorig:Hips -> Hips', sanitizeBoneName('mixamorig:Hips') === 'Hips');
check('sanitize: ModelmixamorigHips -> Hips', sanitizeBoneName('ModelmixamorigHips') === 'Hips');
check('sanitize: "Shoulder L" -> Shoulder_L', sanitizeBoneName('Shoulder L') === 'Shoulder_L');
check('sanitize: rỗng -> Bone', sanitizeBoneName('') === 'Bone');
check('blenderBoneName = sanitizeBoneName', blenderBoneName('mixamorig:Spine1') === 'Spine1');

// ---------- 3) chooseProfile ----------
{
  const c1 = chooseProfile({ boneNames: BOSS1_BONES_22, height: 1.0 });
  check('choose: file đã rig 22 xương -> keep-existing', c1.profile === 'keep-existing' && c1.keepExisting === true, c1.reason);
  const c2 = chooseProfile({ boneNames: [], height: 1.0 });
  check('choose: mesh-only cao 1,0 m -> basic35 (chibi)', c2.profile === 'basic35', c2.reason);
  const c3 = chooseProfile({ boneNames: [], height: 1.8 });
  check('choose: mesh-only cao 1,8 m -> standard64', c3.profile === 'standard64', c3.reason);
  const c4 = chooseProfile({ boneNames: [], height: 1.8, profile: 'advanced133' });
  check('choose: advanced133 chỉ khi chọn tường minh', c4.profile === 'advanced133' && c4.reason === 'explicit');
  const c5 = chooseProfile({ boneNames: [], height: 1.8, profile: 'keep-existing' });
  check('choose: keep-existing tường minh nhưng không có rig -> fallback standard64 + warning',
    c5.profile === 'standard64' && !!c5.warning, c5.reason);
  let threw = null;
  try { chooseProfile({ boneNames: [], height: 1.0, profile: 'nope' }); } catch (e) { threw = e; }
  check('choose: profile lạ -> throw', !!threw && /Unknown rig profile/.test(threw.message));
  threw = null;
  try { chooseProfile({ boneNames: [], height: 1.0, form: 'quadruped' }); } catch (e) { threw = e; }
  check('choose: quadruped -> throw rõ (không rig người cho thú)', !!threw && /4 chân/.test(threw.message));
}

// ---------- 4) buildArmatureSpec ----------
{
  for (const [pid, n] of [['basic35', 35], ['standard64', 64], ['advanced133', 133]]) {
    const spec = buildArmatureSpec({ profileId: pid, height: 1.8 });
    const names = new Set(spec.joints.map((j) => j.name));
    const parentsOk = spec.joints.every((j) => j.parent === null || names.has(j.parent));
    const posOk = spec.joints.every((j) => j.position.length === 3 && j.position.every(Number.isFinite));
    check(`armature ${pid}: ${n} khớp, cha tồn tại, vị trí hữu hạn`,
      spec.boneCount === n && spec.joints.length === n && parentsOk && posOk,
      `${spec.armatureName}, parentsOk=${parentsOk}`);
  }
  const spec = buildArmatureSpec({ profileId: 'standard64', height: 1.0, positions: synthPositions() });
  check('armature standard64 với positions thật đo được: 64 khớp', spec.boneCount === 64);
  let threw = null;
  try { buildArmatureSpec({ profileId: 'nope', height: 1.0 }); } catch (e) { threw = e; }
  check('armature: profile lạ -> throw', !!threw);
}

// ---------- 5) skin weights ----------
{
  const spec = buildArmatureSpec({ profileId: 'basic35', height: 1.0 });
  const { segments, segmentBone } = buildBoneSegments(spec.joints);
  check('segments: 1 segment/khớp, map đúng tên xương',
    segments.length === 35 && segmentBone.length === 35 && segmentBone[0] === spec.joints[0].name);
  const pts = synthPositions();
  const skin = computeSkinWeights(pts, spec.joints);
  const sumsOk = skin.weights.every((ws) => ws.length === 0 || approx(ws.reduce((s, x) => s + x.w, 0), 1, 1e-6));
  check('skin: mọi weight cộng lại = 1.0 (±1e-6)', sumsOk, `maxDev ${skin.maxDev}, unweighted ${skin.unweighted}`);
  check('skin: boundVerts > 0 và ghi rõ phương pháp nearest-bone (không phải Bone Heat)',
    skin.boundVerts > 0 && /nearest-bone/.test(skin.method) && /không phải Bone Heat/.test(skin.method),
    `bound ${skin.boundVerts}/${skin.totalVerts}`);
  check('skin: maxDev nhỏ', skin.maxDev < 1e-9, `maxDev ${skin.maxDev}`);
}

// ---------- 6) đo biến dạng (tái dùng rigbiendang) ----------
{
  const REST = { Hips: [0, 0, 0], RightArm: [0, 0, 0], LeftUpLeg: [0, 0, 0], Head: [0, 0, 0] };
  const cur = { ...REST, RightArm: [70, 0, 0], LeftUpLeg: [0, 0, 25] };
  const r = measureDeformation({ current: cur, rest: REST });
  check('deform: khớp lệch 70° -> deformed, maxDeg 70', r.deformed === true && approx(r.maxDeg, 70), `maxDeg ${r.maxDeg}`);
  check('deform: ngưỡng 15° (DEFORM_DEG)', DEFORM_DEG === 15);
  const clean = measureDeformation({ current: { ...REST, RightArm: [5, 0, 0] }, rest: REST });
  check('deform: lệch 5° -> không biến dạng', clean.deformed === false && clean.joints.length === 0);
}

// ---------- 7) cổng kiểm (tái dùng runGates) ----------
{
  const gates = await measureGates({ boneNames: MIXAMO_21, positions: synthPositions(), height: 1.0 });
  check('gates: Mixamo 21 map >= 80% (fallback 23/23)', gates.mapping.pct >= MAPPING_MIN_PCT && gates.mapping.pass === true,
    `mapping ${gates.mapping.pct}%`);
  check('gates: neck-check PASS trên cloud có bóng cổ/đầu', gates.neck.pass === true, JSON.stringify(gates.neck.detail));
  check('gates: không có testRigInput -> testRig unmeasured (không crash, không bịa điểm)',
    gates.testRig.unmeasured === true && gates.testRig.score === null);
  check('gates: poses unmeasured khi chưa đo Test Rig', gates.poses.unmeasured === true);
  check('gates: ngưỡng Test Rig 70 / poses 14', TEST_RIG_MIN === 70 && POSE_TOTAL === 14);
}

// ---------- 8) Action list / select ----------
{
  const anims = BOSS1_ACTIONS_14.map((n) => ({ name: n, duration: 2 }));
  const listed = listActions(anims);
  check('listActions: 14 action boss1', listed.length === 14 && listed[0].name === 'Attack_Punch');
  const sel = selectActions(listed, ['Idle', 'Walk']);
  check('selectActions: chọn 2 -> đúng 2, không missing', sel.selected.length === 2 && sel.missing.length === 0, sel.selectedNames.join(', '));
  const sel2 = selectActions(listed, ['Idle', 'Nope']);
  check('selectActions: action không có -> missing liệt kê', sel2.selected.length === 1 && sel2.missing[0] === 'Nope');
  const selAll = selectActions(listed, null);
  check('selectActions: không chọn = tất cả', selAll.selected.length === 14);
}

// ---------- 9) buildExportPlan ----------
{
  const spec = buildArmatureSpec({ profileId: 'standard64', height: 1.8 });
  const actions = [{ name: 'Idle', duration: 2 }, { name: 'Walk', duration: 1.4 }];
  const plan = buildExportPlan({ sourceName: 'nv2_1.glb', armatureSpec: spec, actions, selectedNames: ['Idle', 'Walk'] });
  check('plan: fileName .glb, 2 action, ready', plan.fileName === 'nv2_1-blender-library.glb' && plan.actionCount === 2 && plan.ready === true, plan.fileName);
  check('plan: ghi rõ không cần Blender trên máy', /không cần cài Blender/.test(plan.note));
  const plan2 = buildExportPlan({ sourceName: 'x.glb', armatureSpec: spec, actions: [], selectedNames: [] });
  check('plan: 0 action -> warning, vẫn ready (chỉ có rig)', plan2.warnings.length > 0 && plan2.ready === true);
  const plan3 = buildExportPlan({ sourceName: 'x.glb', armatureSpec: spec, actions, selectedNames: ['Idle'], deformation: { deformed: true, maxDeg: 70 } });
  check('plan: còn biến dạng -> warning Rigbiendang', plan3.warnings.some((w) => /Rigbiendang/.test(w)));
}

// ---------- 10) exportRiggedGlb với fake exporter ----------
{
  let captured = null;
  const fakeFactory = async () => ({
    parseAsync: async (obj, opts) => { captured = opts; return new ArrayBuffer(8); },
  });
  const fakeClips = [{ name: 'Idle' }, { name: 'Walk' }, { name: 'Run' }];
  const res = await exportRiggedGlb({ object: {}, animations: fakeClips, selectedNames: ['Idle', 'Walk'], exporterFactory: fakeFactory });
  check('export: trả Blob GLB, đúng byte', res.blob instanceof Blob && res.blob.type === 'model/gltf-binary' && res.bytes === 8, `bytes ${res.bytes}`);
  check('export: chỉ xuất action đã chọn (2/3)', captured.animations.length === 2 && res.actionCount === 2, res.actions.join(', '));
  check('export: binary=true', captured.binary === true);
  // r128 callback-style exporter (không có parseAsync)
  let capturedCb = null;
  const cbFactory = async () => ({
    parse: (obj, onDone, opts) => { capturedCb = opts; onDone(new ArrayBuffer(16)); },
  });
  const res2 = await exportRiggedGlb({ object: {}, animations: fakeClips, selectedNames: null, exporterFactory: cbFactory });
  check('export: tương thích exporter r128 callback-style', res2.bytes === 16 && capturedCb.animations.length === 3);
  // Abort
  const ac = new AbortController();
  ac.abort();
  let threw = null;
  try { await exportRiggedGlb({ object: {}, animations: [], exporterFactory: fakeFactory, signal: ac.signal }); } catch (e) { threw = e; }
  check('export: signal đã abort -> throw cancelled', !!threw && /cancelled/i.test(threw.message));
  // loadCharacter: không file -> throw
  threw = null;
  try { await loadCharacter({}); } catch (e) { threw = e; }
  check('loadCharacter: không file -> throw', !!threw);
}

// ---------- 11) mount (stub DOM) ----------
{
  const container = { children: [], appendChild(c) { this.children.push(c); return c; } };
  const downloads = [];
  const statuses = [];
  const fakeChar = (fileName, bones, height, skinned, actions) => ({
    object: { name: 'scene-stub' },
    stats: { name: fileName, bones, height, skinnedMeshes: skinned ? 1 : 0, positions: synthPositions(), positionsFull: synthPositions() },
    animations: actions.map((n) => ({ name: n, duration: 2 })),
  });
  const m = mountBlenderLibraryFallback(container, {
    loadFile: async (f) => fakeChar(f.name, BOSS1_BONES_22, 1.0, true, BOSS1_ACTIONS_14),
    exportGlb: async (args) => {
      if (args.signal && args.signal.aborted) throw new Error('Export cancelled');
      return { blob: new Blob([new Uint8Array([0x67, 0x6c, 0x54, 0x46])], { type: 'model/gltf-binary' }), bytes: 4, actionCount: 2, actions: ['Idle', 'Walk'] };
    },
    download: async ({ name, blob }) => { downloads.push({ name, type: blob.type, size: blob.size }); },
    onStatus: (t) => statuses.push(t),
  });
  check('mount: đủ control (file/profile/posemode/actions/export/cancel/progress/status)',
    m.fileInput.id === 'bl-fb-file' && m.profileSelect.id === 'bl-fb-profile' && m.poseModeSelect.id === 'bl-fb-posemode'
    && m.actionsBox.id === 'bl-fb-actions' && m.exportButton.id === 'bl-fb-export' && m.cancelButton.id === 'bl-fb-cancel'
    && m.progressText.textContent === '0%');
  check('mount: nút Xuất GLB disable khi chưa có file', m.exportButton.disabled === true);
  check('mount: Pose Mode mặc định Object Mode', m.poseModeSelect.value === 'object' && m.getState().poseMode === 'object');
  const r1 = await m.loadFile({ name: 'boss1.glb' });
  check('mount load: file đã rig -> rigged, giữ rig 22 xương', r1.status === 'rigged' && m.getState().armatureSpec.boneCount === 22, m.getState().armatureSpec.profile);
  check('mount load: liệt kê đủ 14 action', m.actionsBox.children.length === 14 && m.getState().actions.length === 14);
  check('mount load: plan fileName .glb', m.getState().plan.fileName === 'boss1-blender-library.glb');
  check('mount load: nút Xuất GLB enable sau khi rig', m.exportButton.disabled === false);
  const r2 = await m.exportGlb();
  check('mount export: done + download đúng tên .glb',
    r2.status === 'done' && downloads.length === 1 && downloads[0].name === 'boss1-blender-library.glb' && downloads[0].type === 'model/gltf-binary',
    downloads.map((d) => d.name).join(', '));
  check('mount export: tiến độ về 100%', m.progressText.textContent === '100%');
  // Mesh-only: mount thứ 2
  const container2 = { children: [], appendChild(c) { this.children.push(c); return c; } };
  const m2 = mountBlenderLibraryFallback(container2, {
    loadFile: async (f) => fakeChar(f.name, [], 1.0, false, []),
    exportGlb: async () => ({ blob: new Blob([new Uint8Array(4)]), bytes: 4, actionCount: 0, actions: [] }),
    download: async () => {},
  });
  const r3 = await m2.loadFile({ name: 'nv2_1.glb' });
  check('mount load mesh-only 1,0 m -> Basic 35 + skin tính được',
    r3.status === 'rigged' && m2.getState().armatureSpec.boneCount === 35
    && m2.getState().skinSummary && m2.getState().skinSummary.boundVerts > 0,
    `skin bound ${m2.getState().skinSummary?.boundVerts}`);
  check('mount load mesh-only 0 action -> báo rõ chỉ có rig', /chỉ có rig/.test(m2.actionsBox.textContent));
  // Hồi quy export-rigged (probe trình duyệt 2026-12-01: GLB xuất ra 0 skin /
  // 0 khớp dù báo "Đã rig xong" — module chỉ tính spec thuần dữ liệu mà
  // không bind xương thật). Sửa: loadFile bind thật qua js/auto-rig.js khi
  // object là THREE thật; stub Node (không có traverse) thì bỏ qua, không
  // được crash vì import động 'three'.
  check('bind-guard: stub Node không traverse -> bỏ qua bind, vẫn rigged, boundRig null',
    m2.getState().boundRig === null && m2.getState().status === 'rigged');
  check('bind-guard: file đã rig (giữ rig sẵn) -> không bind lại, boundRig null',
    m.getState().boundRig === null);
  {
    const src = fs.readFileSync(path.join(ROOT, 'js/blender-library-fallback.js'), 'utf8');
    check('bind-wired: loadFile mesh-only gọi bindRealBones + computeSkinForCharacter (import động auto-rig.js)',
      /await import\('\.\/auto-rig\.js'\)/.test(src)
      && /bindRealBones\(character\.object, spec\.joints, perMeshSkin\)/.test(src)
      && /computeSkinForCharacter\(meshes, spec\.joints/.test(src));
  }
  // Cancel
  m2.cancel();
  check('mount cancel: trạng thái cancelled', m2.getState().status === 'cancelled');
  // Pose mode change -> adapter
  let modeSeen = null;
  const container3 = { children: [], appendChild(c) { this.children.push(c); return c; } };
  const m3 = mountBlenderLibraryFallback(container3, { onPoseModeChange: (mode) => { modeSeen = mode; } });
  m3.poseModeSelect.value = 'pose';
  await m3.poseModeSelect.dispatch('change');
  check('mount: đổi Pose Mode báo qua adapter', modeSeen === 'pose' && m3.getState().poseMode === 'pose');
  // Hồi quy DOM thật (probe trình duyệt 2026-12-01: nhập boss1 kẹt 80% với lỗi
  // "Cannot set property length of #<HTMLCollection> which has only a getter"):
  // children của phần tử DOM thật là HTMLCollection — length chỉ có getter,
  // gán .length = 0 ném TypeError. Stub Node dùng mảng thường (length ghi
  // được) nên test cũ không bắt được — lần đầu thử getter-only cũng không
  // bắt được vì `el.children.length = 0` ghi lên MẢNG trả về, không phải lên
  // thuộc tính children. Muốn bắt đúng phải giả lập HTMLCollection thật:
  // length getter-only + appendChild/textContent như DOM thật, rồi đưa
  // phần tử đó vào mount qua container.querySelector (module tái dùng control
  // có sẵn theo id — như snippet panel trên trang thật).
  const domLikeActionsBox = (() => {
    const items = [];
    const col = {
      get length() { return items.length; },
      item(i) { return items[i] ?? null; },
      [Symbol.iterator]: function* () { yield* items; },
    };
    let text = '';
    const el = {
      tagName: 'DIV', style: {}, className: 'bl-fb-actions', id: 'bl-fb-actions',
      type: '', value: '', checked: false, disabled: false, files: null, _handlers: {},
      get children() { return col; },
      get textContent() { return text; },
      set textContent(v) { text = String(v); items.length = 0; },
      appendChild(c) { items.push(c); return c; },
      setAttribute(k, v) { this[k] = v; },
      getAttribute(k) { return this[k]; },
      addEventListener(t, f) { (this._handlers[t] = this._handlers[t] || []).push(f); },
      removeEventListener(t, f) { if (this._handlers[t]) this._handlers[t] = this._handlers[t].filter((h) => h !== f); },
      dispatch(type, event = {}) { return Promise.all((this._handlers[type] || []).map((f) => f({ type, target: this, ...event }))); },
      click() { return this.dispatch('click'); },
    };
    return el;
  })();
  const container4 = {
    children: [],
    appendChild(c) { this.children.push(c); return c; },
    querySelector(sel) { return sel === '#bl-fb-actions' ? domLikeActionsBox : null; },
  };
  const m4 = mountBlenderLibraryFallback(container4, {
    loadFile: async (f) => fakeChar(f.name, BOSS1_BONES_22, 1.0, true, BOSS1_ACTIONS_14),
    exportGlb: async () => ({ blob: new Blob([new Uint8Array(4)]), bytes: 4, actionCount: 0, actions: [] }),
    download: async () => {},
  });
  const r4 = await m4.loadFile({ name: 'boss1.glb' });
  check('regression DOM thật: renderActions không gán .length lên HTMLCollection',
    r4.status === 'rigged' && m4.actionsBox.children.length === 14,
    `status=${r4.status} err=${r4.error ? String(r4.error.message || r4.error).slice(0, 100) : ''}`);
}

// ---------- 12) trung thực: không .py, không "Blender thật trên điện thoại" ----------
{
  const src = fs.readFileSync(path.join(ROOT, 'js/blender-library-fallback.js'), 'utf8');
  check('honesty: module KHÔNG chứa .py / blender_library_', !/\.py\b/.test(src) && !/blender_library_/.test(src));
  check('honesty: module KHÔNG ghi "Blender thật trên điện thoại"', !/Blender thật trên điện thoại/.test(src));
  check('honesty: note ghi rõ không cần cài Blender trên máy', /không cần cài Blender trên máy/.test(BLENDER_FALLBACK_NOTE));
  const snippetPath = path.join(process.env.HOME, 'workspace/blender-library-test/fallback/panel-snippet.html');
  if (fs.existsSync(snippetPath)) {
    const snip = fs.readFileSync(snippetPath, 'utf8');
    // Không nút/link tải script .py. Bỏ comment HTML/JS trước khi kiểm
    // (comment giải thích "KHÔNG có nút tải script .py" được phép).
    const snipNoComments = snip.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\/[^\n]*/g, '');
    const hasPyDownload = /href="[^"]*\.py/i.test(snipNoComments) || /download="[^"]*\.py/i.test(snipNoComments)
      || /<button[^>]*>[^<]*tải script/i.test(snipNoComments) || /blLib\.download/.test(snipNoComments);
    check('honesty: snippet KHÔNG có nút/link tải script .py', !hasPyDownload);
    check('honesty: snippet có lời gọi mount đúng', /mountBlenderLibraryFallback\(document\.getElementById\('bl-fallback-panel'\)\)/.test(snip));
    check('honesty: snippet ghi rõ nút Xuất GLB dùng exportRiggedGlb', /exportRiggedGlb/.test(snip));
  } else {
    check('honesty: snippet panel-snippet.html tồn tại', false, snippetPath);
  }
}

// ---------- 13) i18n khối BLENDER-LIBRARY ----------
{
  const keys = ['blFallback.title', 'blFallback.importFile', 'blFallback.profile', 'blFallback.poseMode',
    'blFallback.actions', 'blFallback.exportGlb', 'blFallback.exportNote', 'blFallback.cancel', 'blFallback.ready'];
  for (const k of keys) {
    check(`i18n: có key ${k} (vi + en)`, typeof I18N.vi[k] === 'string' && I18N.vi[k].length > 0 && typeof I18N.en[k] === 'string' && I18N.en[k].length > 0);
  }
  check('i18n: exportNote vi ghi rõ không cần cài Blender trên máy', /không cần cài Blender trên máy/.test(I18N.vi['blFallback.exportNote']));
  check('i18n: exportNote en ghi rõ no need to install Blender', /no need to install Blender/i.test(I18N.en['blFallback.exportNote']));
  check('i18n: không key nào ghi "Blender thật trên điện thoại"',
    !Object.values(I18N.vi).some((v) => typeof v === 'string' && /Blender thật trên điện thoại/.test(v))
    && !Object.values(I18N.en).some((v) => typeof v === 'string' && /real Blender on (your )?phone/i.test(v)));
}

const summary = {
  generatedAt: new Date().toISOString(),
  note: 'Blender-library fallback tests (Node, no browser, no THREE). Browser-only rig/animation per Blender rules + GLB export, no Blender install on PC, no .py scripts for the user. Real GLB export verified separately in Blender 5.1.2 headless on the VM — see ~/workspace/blender-library-test/fallback/VERIFY.md.',
  thresholds: { DEFORM_DEG, TEST_RIG_MIN, MAPPING_MIN_PCT, POSE_TOTAL },
  pass, fail, failures,
};
fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
console.log(`\n${pass} PASS / ${fail} FAIL`);
if (fail) process.exit(1);
