// test-rigbiendang.js — tests for js/rigbiendang.js (nút "Rigbiendang":
// tự phát hiện + tự sửa biến dạng, KHÔNG dựa vào fix Viewer.play()).
// Node, không cần DOM/trình duyệt (mount dùng stub document tối thiểu).
// Run: node test/test-rigbiendang.js — writes test/test-rigbiendang.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  detectDeformation, runGates, fixDeformation, mountRigbiendangButton,
  formatGatesSummary, formatFixReport, roleOfBone,
  DEFORM_DEG, MESH_DEFORM_MM, TEST_RIG_MIN, MAPPING_MIN_PCT, POSE_TOTAL,
  checkNeckHeadGeometry, autoMapWithFallbacks, POSES,
} from '../js/rigbiendang.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const OUT = path.join(DIR, 'test-rigbiendang.json');
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, eps = 0.5) => Math.abs(a - b) <= eps;

// ---------- pose tổng hợp ----------
// Rest: nhân vật đứng thẳng, tay xuôi (Euler độ). Mixamo-style: tên xương
// có tiền tố mixamorig:.
const REST = {
  'mixamorig:Hips': [0, 0, 0],
  'mixamorig:Spine': [0, 0, 0],
  'mixamorig:RightArm': [0, 0, 0],
  'mixamorig:LeftArm': [0, 0, 0],
  'mixamorig:RightUpLeg': [0, 0, 0],
  'mixamorig:LeftUpLeg': [0, 0, 0],
  'mixamorig:Head': [0, 0, 0],
};
const clone = (o) => JSON.parse(JSON.stringify(o));

// ---------- 1) detect: khớp lệch 70° -> deformed + liệt kê đúng khớp ----------
// (Số đo thật của bug gốc: Combo tay phải 116,4°, đùi trái 77,7°.)
{
  const cur = clone(REST);
  cur['mixamorig:RightArm'] = [70, 0, 0]; // tay phải vung 70° về trước
  cur['mixamorig:LeftUpLeg'] = [0, 0, 25]; // đùi trái lệch 25°
  const r = detectDeformation({ current: cur, rest: REST });
  check('detect: khớp lệch 70° -> deformed=true', r.deformed === true, `maxDeg ${r.maxDeg}`);
  check('detect: liệt kê đúng 2 khớp lệch, khớp lệch nhất đứng đầu',
    r.joints.length === 2 && r.joints[0].name === 'mixamorig:RightArm' && r.joints[1].name === 'mixamorig:LeftUpLeg',
    r.joints.map((j) => `${j.name} ${j.deg}°`).join(', '));
  check('detect: số độ từng khớp đúng (±0.5°)', approx(r.joints[0].deg, 70) && approx(r.joints[1].deg, 25),
    r.joints.map((j) => j.deg).join(', '));
  check('detect: maxDeg = 70', approx(r.maxDeg, 70), `maxDeg ${r.maxDeg}`);
  check('detect: role tra đúng từ tên Mixamo (RightArm -> upperArmR)',
    r.joints[0].role === 'upperArmR' && r.joints[1].role === 'thighL',
    `${r.joints[0].role} / ${r.joints[1].role}`);
}

// ---------- 2) detect: khớp lệch 5° -> không biến dạng ----------
{
  const cur = clone(REST);
  cur['mixamorig:RightArm'] = [0, 0, 5]; // idle procedural vẫy tay ±3°, 5° vẫn là nhiễu
  cur['mixamorig:Spine'] = [2.5, 0, 0];
  const r = detectDeformation({ current: cur, rest: REST });
  check('detect: khớp lệch 5° -> deformed=false', r.deformed === false, `maxDeg ${r.maxDeg}`);
  check('detect: 5° không vào danh sách khớp lệch', r.joints.length === 0, `${r.joints.length} khớp`);
}

// ---------- 3) detect: mesh lệch 60mm -> deformed dù khớp đúng ----------
{
  const r = detectDeformation({ current: clone(REST), rest: REST, meshMm: 60 });
  check('detect: mesh lệch 60mm -> deformed=true (dù khớp 0°)', r.deformed === true, `meshMm ${r.meshMm}`);
  check('detect: meshMm được echo lại đúng', r.meshMm === 60, `meshMm ${r.meshMm}`);
  const r2 = detectDeformation({ current: clone(REST), rest: REST, meshMm: 30.9 });
  check('detect: mesh lệch 30.9mm (idle sạch đo thật) -> deformed=false', r2.deformed === false, `meshMm ${r2.meshMm}`);
}

// ---------- 4) ngưỡng biên 15° / 50mm ----------
{
  const at15 = clone(REST); at15['mixamorig:RightArm'] = [15, 0, 0];
  const r15 = detectDeformation({ current: at15, rest: REST });
  check('biên: đúng 15° -> KHÔNG biến dạng (> 15° mới tính)', r15.deformed === false, `maxDeg ${r15.maxDeg}`);
  const at151 = clone(REST); at151['mixamorig:RightArm'] = [15.1, 0, 0];
  check('biên: 15.1° -> biến dạng', detectDeformation({ current: at151, rest: REST }).deformed === true, '15.1°');
  const m50 = detectDeformation({ current: clone(REST), rest: REST, meshMm: 50 });
  check('biên: mesh đúng 50mm -> KHÔNG biến dạng (> 50mm mới tính)', m50.deformed === false, `meshMm ${m50.meshMm}`);
  const m501 = detectDeformation({ current: clone(REST), rest: REST, meshMm: 50.1 });
  check('biên: mesh 50.1mm -> biến dạng', m501.deformed === true, `meshMm ${m501.meshMm}`);
  check('ngưỡng export đúng contract (15° / 50mm / 70 / 80% / 14 pose)',
    DEFORM_DEG === 15 && MESH_DEFORM_MM === 50 && TEST_RIG_MIN === 70 && MAPPING_MIN_PCT === 80 && POSE_TOTAL === 14,
    `${DEFORM_DEG}° / ${MESH_DEFORM_MM}mm / ${TEST_RIG_MIN} / ${MAPPING_MIN_PCT}% / ${POSE_TOTAL}`);
}

// ---------- 5) quaternion + Euler lẫn + radian ----------
// Quaternion xoay 70° quanh X: [sin35, 0, 0, cos35].
{
  const s = Math.sin((35 * Math.PI) / 180), c = Math.cos((35 * Math.PI) / 180);
  const cur = clone(REST);
  cur['mixamorig:RightArm'] = [s, 0, 0, c]; // quaternion, rest là Euler [0,0,0]
  const r = detectDeformation({ current: cur, rest: REST });
  check('quat: quaternion lệch 70° (rest Euler) -> deformed, deg ~70',
    r.deformed === true && approx(r.joints[0]?.deg ?? 0, 70), `deg ${r.joints[0]?.deg}`);
  const curObj = clone(REST);
  curObj['mixamorig:RightArm'] = { x: s, y: 0, z: 0, w: c }; // object quaternion
  check('quat: object {x,y,z,w} cũng nhận',
    detectDeformation({ current: curObj, rest: REST }).deformed === true, 'object quat');
  const curRad = clone(REST);
  curRad['mixamorig:RightArm'] = [70 * Math.PI / 180, 0, 0]; // radian (THREE rotation)
  check('euler rad: 70° đưa bằng radian + eulerUnit:rad -> deformed',
    detectDeformation({ current: curRad, rest: REST, eulerUnit: 'rad' }).deformed === true, 'radian');
  check('euler rad: cùng giá trị radian mà không khai eulerUnit:rad thì KHÔNG tính là 70°',
    detectDeformation({ current: curRad, rest: REST }).deformed === false, 'mặc định là độ');
  // Map thay cho object thường.
  const curMap = new Map(Object.entries(clone(REST)));
  curMap.set('mixamorig:RightArm', [70, 0, 0]);
  const restMap = new Map(Object.entries(REST));
  check('map: current/rest dạng Map cũng nhận',
    detectDeformation({ current: curMap, rest: restMap }).deformed === true, 'Map');
}

// ---------- 6) runGates: callback giả lập PASS hết ----------
// Kết quả measureTestRig thật (đủ tốt để scoreTestRig chấm 100:
// weights 15 + unweighted 10 + joints 15 + feet 10 + symmetry 10 +
// neck 10 + p95 15 + max 15), kèm poseChecks 14/14.
const GOOD_MEASURE = {
  weightMaxDev: 0, unweightedFrac: 0, jointsInsideFrac: 1, feetMinY: 0,
  symmetryDiff: 0, neckVertsNear: 10, headVertsNear: 10,
  stretchP95: 1.2, stretchMax: 1.5,
  poseChecks: {
    passed: 14, total: 14,
    // Dùng đúng id/label thật của POSES (testrig-measure) để bộ đếm
    // "pose thiếu trong results" không cộng thêm pose giả.
    results: POSES.map((p) => ({ id: p.id, label: p.label, passed: true, p95: 1.1, max: 1.5 })),
  },
};
const GOOD_CTX = {
  runTestRig: async () => GOOD_MEASURE,
  runMapping: async () => ({ mapped: 23, total: 23, coverage: 1 }),
  runNeckCheck: async () => ({ usable: true, neck: { counts: [100, 100, 100], max: 100, ok: true }, head: { counts: [100, 100, 100], max: 100, ok: true } }),
};
{
  const g = await runGates(GOOD_CTX);
  check('gates: Test Rig 100 PASS (scoreTestRig chấm từ measure)',
    g.testRig.score === 100 && g.testRig.pass === true, `score ${g.testRig.score}`);
  check('gates: mapping 100% PASS', g.mapping.pct === 100 && g.mapping.pass === true, `pct ${g.mapping.pct}`);
  check('gates: neck PASS', g.neck.pass === true, 'neck');
  check('gates: poses 14/14 PASS', g.poses.passed === 14 && g.poses.total === 14 && g.poses.pass === true,
    `${g.poses.passed}/${g.poses.total}`);
  check('gates: pass tổng = true khi cả 4 cổng pass', g.pass === true, `pass ${g.pass}`);
  const summary = formatGatesSummary(g);
  check('gates: summary ghi đủ 4 cổng PASS',
    summary.includes('Test Rig 100 PASS') && summary.includes('Mapping 100% PASS')
    && summary.includes('Neck PASS') && summary.includes('Poses 14/14 PASS'), summary);
}

// ---------- 7) runGates: pose fail thì ghi rõ pose nào ----------
{
  const bad = JSON.parse(JSON.stringify(GOOD_MEASURE));
  bad.poseChecks.passed = 12;
  // Thay đúng entry theo id (không theo chỉ số — chỉ số 3/9 là pose khác).
  const failPose = (id, p95, max) => {
    const r = bad.poseChecks.results.find((x) => x.id === id);
    r.passed = false; r.p95 = p95; r.max = max; r.reason = `p95 ${p95} / max ${max}`;
  };
  failPose('armL-raise-120', 5, 30);
  failPose('squat', 3, 25);
  const g = await runGates({ ...GOOD_CTX, runTestRig: async () => bad });
  check('gates: poses 12/14 -> pass=false', g.poses.passed === 12 && g.poses.pass === false, `${g.poses.passed}/14`);
  check('gates: liệt kê đúng 2 pose fail (Arm L raise, Squat)',
    g.poses.failed.length === 2 && g.poses.failed.some((f) => f.id === 'armL-raise-120') && g.poses.failed.some((f) => f.id === 'squat'),
    g.poses.failed.map((f) => f.id).join(', '));
  check('gates: pass tổng = false khi 1 cổng fail', g.pass === false, `pass ${g.pass}`);
}

// ---------- 8) runGates: tái dùng hàm thật khi trang đưa dữ liệu thô ----------
{
  // Neck thật: điểm quanh cổ/đầu H=1.8m (checkNeckHeadGeometry dùng bán
  // kính 0.05*H = 0.09m quanh [0, 0.80H/0.90H, 0]).
  const positions = [];
  for (const f of [0.78, 0.80, 0.82, 0.88, 0.90, 0.92]) {
    for (let k = 0; k < 20; k++) positions.push([0.01 * k - 0.09, f * 1.8, 0.01 * ((k * 7) % 11) - 0.05]);
  }
  const neckReal = checkNeckHeadGeometry(positions, 1.8);
  check('reuse: checkNeckHeadGeometry thật pass trên point cloud quanh cổ/đầu',
    neckReal.usable === true, `neck max ${neckReal.neck.max}, head max ${neckReal.head.max}`);
  const g = await runGates({
    runTestRig: async () => GOOD_MEASURE,
    boneNames: ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftArm', 'RightArm',
      'LeftForeArm', 'RightForeArm', 'LeftHand', 'RightHand', 'LeftUpLeg', 'RightUpLeg',
      'LeftLeg', 'RightLeg', 'LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase',
      'Chest', 'UpperChest', 'LeftShoulder', 'RightShoulder'],
    positions, height: 1.8,
  });
  check('reuse: boneNames thô -> autoMapWithFallbacks 23/23 (100%)',
    g.mapping.pct === 100 && g.mapping.pass === true, `pct ${g.mapping.pct}`);
  check('reuse: positions+height thô -> neck-check thật PASS', g.neck.pass === true, 'neck');
  const strict = autoMapWithFallbacks(['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head']);
  check('reuse: autoMapWithFallbacks import từ mapping.js hoạt động',
    strict.mapped >= 6 && strict.total === 23, `${strict.mapped}/23`);
}

// ---------- 9) runGates: thiếu callback -> không crash, ghi unmeasured ----------
{
  const g = await runGates({});
  check('gates: không callback nào -> không throw, cả 4 cổng unmeasured',
    g.testRig.unmeasured === true && g.mapping.unmeasured === true
    && g.neck.unmeasured === true && g.poses.unmeasured === true,
    `unmeasured: ${g.unmeasured.join(', ')}`);
  check('gates: thiếu dữ liệu -> pass tổng = false (không báo PASS giả)',
    g.pass === false, `pass ${g.pass}`);
  check('gates: poses thiếu dữ liệu -> total vẫn 14, failed liệt kê đủ 14 pose',
    g.poses.total === 14 && g.poses.failed.length === 14, `failed ${g.poses.failed.length}`);
}

// ---------- 9b) VIDEOMOCAP-ALLPAGES 2026-12-01 (b): "không đo được" không phải FAIL ----------
// normalizePoses rỗng trả passed=0/total=14 + failed đủ 14 pose — dữ liệu
// vẫn vậy (không đổi), nhưng HIỂN THỊ phải ghi "không đo được", không ghi
// "Poses 0/14 FAIL" và không liệt kê 14 pose fail.
{
  const g = await runGates({});
  const summary = formatGatesSummary(g);
  check('unmeasured-display: summary ghi "Poses: không đo được", KHÔNG ghi "0/14 FAIL"',
    summary.includes('Poses: không đo được') && !summary.includes('0/14 FAIL'), summary);
  check('unmeasured-display: summary KHÔNG liệt kê pose fail khi chưa đo được',
    !summary.includes('pose fail:'), summary);
  check('unmeasured-display: dữ liệu gốc vẫn giữ failed đủ 14 (chỉ đổi hiển thị)',
    g.poses.failed.length === 14, `failed ${g.poses.failed.length}`);
}
{
  // fixDeformation trên tư thế rest + không callback nào: biến dạng đã hết
  // (deformed=false) nhưng gates không pass chỉ vì chưa đo được — reason
  // và báo cáo phải ghi "chưa đo được", không ghi "còn cổng FAIL".
  const res = await fixDeformation({
    getPose: () => clone(REST),
    getRestPose: () => clone(REST),
    resetPose: () => {},
    setJointPose: () => true,
  });
  check('unmeasured-display: fix reason ghi "chưa đo được", KHÔNG ghi "còn cổng FAIL"',
    typeof res.reason === 'string' && res.reason.includes('chưa đo được') && !res.reason.includes('còn cổng FAIL'),
    res.reason || '(không có reason)');
  const report = formatFixReport(res);
  check('unmeasured-display: báo cáo ghi "chưa đo được", KHÔNG ghi "còn cổng FAIL"',
    report.includes('chưa đo được') && !report.includes('còn cổng FAIL'), report.slice(0, 160));
}
{
  // Đối chứng: pose fail THẬT (12/14) vẫn ghi đúng "Poses 12/14 FAIL" +
  // liệt kê pose fail — sửa hiển thị không làm mất báo fail thật.
  const bad = JSON.parse(JSON.stringify(GOOD_MEASURE));
  bad.poseChecks.passed = 12;
  const r = bad.poseChecks.results.find((x) => x.id === 'squat');
  r.passed = false; r.p95 = 3; r.max = 25; r.reason = 'p95 3 / max 25';
  const g = await runGates({ ...GOOD_CTX, runTestRig: async () => bad });
  const summary = formatGatesSummary(g);
  check('unmeasured-display: pose fail thật vẫn ghi "Poses 12/14 FAIL" + liệt kê squat',
    summary.includes('Poses 12/14 FAIL') && summary.includes('pose fail:') && /squat/i.test(summary), summary);
}

// ---------- 10) fix: adapter giả lập -> resetPose + gates pass -> fixed=true ----------
// Fake Viewer: pose lưu trong object; resetPose() khôi phục rest (như
// Viewer.resetPose dùng restPose snapshot); setJointPose căn từng khớp.
function makeFakeViewer(deviated) {
  let pose = clone(deviated);
  const calls = { reset: 0, setJoint: [] };
  return {
    calls,
    getPose: () => clone(pose),
    getRestPose: () => clone(REST),
    resetPose: () => { calls.reset++; pose = clone(REST); },
    setJointPose: (name, value) => { calls.setJoint.push(name); pose[name] = clone(value); },
    _pose: () => pose,
  };
}
{
  const cur = clone(REST);
  cur['mixamorig:RightArm'] = [70, 0, 0];
  cur['mixamorig:LeftUpLeg'] = [0, 0, 25];
  const fake = makeFakeViewer(cur);
  const res = await fixDeformation({ ...fake, ...GOOD_CTX });
  check('fix: resetPose khôi phục rest -> fixed=true', res.fixed === true, `fixed ${res.fixed}`);
  check('fix: sau sửa không còn khớp lệch', res.joints.length === 0 && res.deformedAfter === false, `${res.joints.length} khớp`);
  check('fix: jointsBefore ghi đúng 2 khớp lệch ban đầu', res.jointsBefore.length === 2, `${res.jointsBefore.length}`);
  check('fix: gates sau sửa PASS hết', res.gates && res.gates.pass === true, formatGatesSummary(res.gates));
  check('fix: đã gọi resetPose đúng 1 lần', fake.calls.reset === 1, `${fake.calls.reset} lần`);
  const report = formatFixReport(res);
  check('fix: báo cáo ghi "Đã sửa biến dạng" + PASS các cổng',
    report.includes('Đã sửa biến dạng') && report.includes('PASS'), report.slice(0, 120));
}

// ---------- 11) fix: resetPose là no-op + có setJointPose -> căn từng khớp ----------
{
  let pose = clone(REST);
  pose['mixamorig:RightArm'] = [70, 0, 0];
  const setCalls = [];
  const res = await fixDeformation({
    getPose: () => clone(pose),
    getRestPose: () => clone(REST),
    resetPose: () => { /* no-op: giả lập reset không ăn */ },
    setJointPose: (name, value) => { setCalls.push(name); pose[name] = clone(value); },
    ...GOOD_CTX,
  });
  check('fix no-op reset: setJointPose được gọi cho khớp lệch (RightArm)',
    setCalls.includes('mixamorig:RightArm'), setCalls.join(', '));
  check('fix no-op reset: sau căn khớp -> fixed=true', res.fixed === true, `fixed ${res.fixed}`);
  check('fix no-op reset: fixedJoints ghi đúng khớp đã căn',
    res.fixedJoints.includes('mixamorig:RightArm'), res.fixedJoints.join(', '));
}

// ---------- 12) fix: không có setJointPose + reset no-op -> KHÔNG báo sửa xong ----------
{
  let pose = clone(REST);
  pose['mixamorig:RightArm'] = [70, 0, 0];
  const res = await fixDeformation({
    getPose: () => clone(pose),
    getRestPose: () => clone(REST),
    resetPose: () => { /* no-op */ },
    ...GOOD_CTX,
  });
  check('fix thiếu setJointPose: fixed=false (không báo sửa xong giả)',
    res.fixed === false, `fixed ${res.fixed}`);
  check('fix thiếu setJointPose: joints còn 1 khớp lệch 70°',
    res.joints.length === 1 && approx(res.joints[0].deg, 70), `${res.joints.length} khớp`);
  check('fix thiếu setJointPose: notes ghi rõ thiếu setJointPose',
    res.notes.some((n) => n.includes('setJointPose')), res.notes.join(' | '));
}

// ---------- 13) fix: tư thế về nghỉ nhưng gates FAIL -> fixed=false ----------
{
  const badGates = {
    runTestRig: async () => ({ score: 55, pass: false }),
    runMapping: async () => ({ mapped: 23, total: 23, coverage: 1 }),
    runNeckCheck: async () => ({ usable: false, neck: { counts: [0, 0, 0], max: 0, ok: false }, head: { counts: [0, 0, 0], max: 0, ok: false }, error: 'Neck has no surrounding geometry' }),
  };
  const fake = makeFakeViewer(clone(REST)); // đã ở rest, không biến dạng
  const res = await fixDeformation({ ...fake, ...badGates });
  check('fix gates FAIL: fixed=false dù tư thế đã về nghỉ', res.fixed === false, `fixed ${res.fixed}`);
  check('fix gates FAIL: reason ghi rõ cổng nào fail (Test Rig 55, Neck)',
    res.reason && res.reason.includes('Test Rig 55') && res.reason.includes('Neck'),
    res.reason || '');
  check('fix gates FAIL: notes chỉ dùng neck-autofix cho lỗi hình học cổ',
    res.notes.some((n) => n.includes('neck-autofix')), res.notes.join(' | '));
}

// ---------- 14) fix: chưa có model ----------
{
  const res = await fixDeformation({
    getPose: () => null, getRestPose: () => null, resetPose: () => {}, ...GOOD_CTX,
  });
  check('fix no-model: fixed=false, reason "Chưa có model", gates=null',
    res.fixed === false && res.reason === 'Chưa có model' && res.gates === null,
    `reason ${res.reason}`);
}

// ---------- 15) mount: stub DOM tối thiểu ----------
function stubElement(tag) {
  const el = {
    tagName: String(tag).toUpperCase(), children: [], style: {}, textContent: '',
    className: '', id: '', type: '', checked: false, disabled: false, _handlers: {},
    appendChild(c) { this.children.push(c); return c; },
    setAttribute(k, v) { this[k] = v; },
    addEventListener(t, f) { (this._handlers[t] = this._handlers[t] || []).push(f); },
    dispatch(type, event = {}) {
      return Promise.all((this._handlers[type] || []).map((f) => f({ type, target: this, ...event })));
    },
    click() { return this.dispatch('click'); },
  };
  return el;
}
function stubContainer() {
  const doc = { createElement: (tag) => stubElement(tag) };
  const container = { children: [], ownerDocument: doc, appendChild(c) { this.children.push(c); return c; } };
  return container;
}
function findText(root, text) {
  // Tìm phần tử con (đệ quy) có textContent chứa text.
  const stack = [root];
  while (stack.length) {
    const el = stack.pop();
    if (el.textContent && el.textContent.includes(text)) return el;
    if (el.children) stack.push(...el.children);
  }
  return null;
}
{
  const container = stubContainer();
  const autoGenCalls = [];
  const cur = clone(REST);
  cur['mixamorig:RightArm'] = [70, 0, 0];
  const fake = makeFakeViewer(cur);
  const h = mountRigbiendangButton(container, { ...fake, ...GOOD_CTX, onAutoGenChange: (v) => autoGenCalls.push(v) });
  check('mount: tạo đúng nút "Rigbiendang"',
    h.button && h.button.textContent === 'Rigbiendang', h.button?.textContent);
  check('mount: có chú thích nhỏ "Sửa biến dạng"', !!findText(h.root, 'Sửa biến dạng'), 'note');
  check('mount: có công tắc "Tích vào Auto Gen"', !!findText(h.root, 'Tích vào Auto Gen'), 'checkbox label');
  check('mount: checkbox mặc định tắt, autoGenEnabled=false',
    h.checkbox.checked === false && h.autoGenEnabled === false, `checked ${h.checkbox.checked}`);
  // Bấm nút (stub click) -> detect 70° -> fix -> báo cáo PASS.
  await h.button.click();
  await new Promise((r) => setTimeout(r, 0));
  check('mount click: model biến dạng -> sau bấm báo cáo "Đã sửa biến dạng"',
    h.report.textContent.includes('Đã sửa biến dạng'), h.report.textContent.slice(0, 120));
  check('mount click: báo cáo ghi đủ cổng PASS sau sửa',
    h.report.textContent.includes('Test Rig 100 PASS') && h.report.textContent.includes('Poses 14/14 PASS'),
    h.report.textContent.slice(0, 200));
  // Công tắc Auto Gen: chỉ lưu trạng thái + gọi callback, không chạy Auto Gen.
  h.checkbox.checked = true;
  await h.checkbox.dispatch('change');
  check('mount toggle: bật công tắc -> onAutoGenChange(true), autoGenEnabled=true',
    autoGenCalls[0] === true && h.autoGenEnabled === true, `calls ${autoGenCalls.join(',')}`);
  h.checkbox.checked = false;
  await h.checkbox.dispatch('change');
  check('mount toggle: tắt công tắc -> onAutoGenChange(false)',
    autoGenCalls[1] === false && h.autoGenEnabled === false, `calls ${autoGenCalls.join(',')}`);
}
{
  // Chưa có model -> báo rõ, không crash.
  const container = stubContainer();
  const h = mountRigbiendangButton(container, {
    getPose: () => null, getRestPose: () => null, resetPose: () => {}, ...GOOD_CTX,
  });
  await h.button.click();
  await new Promise((r) => setTimeout(r, 0));
  check('mount no-model: báo "Chưa có model" thay vì crash',
    h.report.textContent.includes('Chưa có model'), h.report.textContent);
  // Không biến dạng -> báo "Không biến dạng" + số độ lớn nhất.
  const container2 = stubContainer();
  const fake2 = makeFakeViewer(clone(REST));
  const h2 = mountRigbiendangButton(container2, { ...fake2, ...GOOD_CTX });
  await h2.button.click();
  await new Promise((r) => setTimeout(r, 0));
  check('mount clean: báo "Không biến dạng" + maxDeg 0.0°',
    h2.report.textContent.includes('Không biến dạng') && h2.report.textContent.includes('0.0°'),
    h2.report.textContent.slice(0, 120));
  // run() trực tiếp trả về status (không cần click).
  const r = await h2.run();
  check('mount run(): trả về {status:"clean"} khi không biến dạng', r.status === 'clean', `status ${r.status}`);
  check('mount: container thiếu appendChild -> throw rõ ràng',
    (() => { try { mountRigbiendangButton({}, {}); return false; } catch (e) { return /appendChild/.test(e.message); } })(),
    'throw appendChild');
}

// ---------- 16) roleOfBone + source-level: import tái dùng ----------
{
  check('role: mixamorig:RightArm -> upperArmR, LeftUpLeg -> thighL, Hips -> hips',
    roleOfBone('mixamorig:RightArm') === 'upperArmR'
    && roleOfBone('LeftUpLeg') === 'thighL'
    && roleOfBone('Hips') === 'hips',
    `${roleOfBone('mixamorig:RightArm')}/${roleOfBone('LeftUpLeg')}/${roleOfBone('Hips')}`);
  check('role: key generic armL/legR của Viewer -> upperArmL/thighR',
    roleOfBone('armL') === 'upperArmL' && roleOfBone('legR') === 'thighR', 'generic keys');
  const src = fs.readFileSync(path.join(ROOT, 'js', 'rigbiendang.js'), 'utf8');
  check('source: import tái dùng từ neck-autofix/testrig-measure/testrig/mapping',
    src.includes("from './neck-autofix.js'") && src.includes("from './testrig-measure.js'")
    && src.includes("from './testrig.js'") && src.includes("from './mapping.js'"),
    '4 import tái dùng');
  check('source: KHÔNG import viewer.js (three) hay app.js (không Node-safe)',
    !src.includes("from './viewer.js'") && !src.includes("from './app.js'"), 'không import viewer/app');
  check('source: KHÔNG import autogen-progress (chỉ contract tích hợp bằng comment)',
    !src.includes("from './autogen-progress.js'"), 'không import autogen-progress');
}

// ---------- 17) AUTO AI ENGINE (js/autogen-ai-fix.js) ----------
// Engine lập kế hoạch theo luật đo được, chạy trong trình duyệt — không
// phải AI cloud. Test bằng adapter giả lập có trạng thái (gates đổi thật
// sau mỗi callback sửa), như các section trên.
import {
  diagnoseToPlan, autoFix, detectForm, renderPlan, formatAutoFixReport,
  attachAutoAi, HONESTY_NOTE, normalizeForm,
} from '../js/autogen-ai-fix.js';

// Fake ctx có trạng thái: gates ban đầu xấu theo opts, callback sửa đổi
// trạng thái thật (remap -> mapping 100%, neck -> neck PASS, rebind ->
// Test Rig tốt, fixPose -> pose khỏi danh sách fail).
function makeAutoFake({
  pose = null, mappingMapped = 23, testRigBad = false, neckOk = true,
  failedPoses = [], noReset = false, noSetJoint = false, noRebind = false,
  noRemap = false, noNeck = false, noFixPose = false, rebindNoop = false,
} = {}) {
  let cur = clone(pose || REST);
  const calls = { reset: 0, setJoint: [], rebind: 0, remap: [], neck: 0, fixPose: [] };
  const state = { mappingMapped, neckOk, testRigBad, failedPoses: [...failedPoses] };
  const measure = () => {
    const m = JSON.parse(JSON.stringify(GOOD_MEASURE));
    if (state.testRigBad) {
      m.weightMaxDev = 0.05; m.unweightedFrac = 0.05; m.jointsInsideFrac = 0.5;
      m.feetMinY = 0.05; m.symmetryDiff = 0.3; m.neckVertsNear = 0; m.headVertsNear = 0;
      m.stretchP95 = 5; m.stretchMax = 20;
    }
    m.poseChecks = {
      passed: 14 - state.failedPoses.length, total: 14,
      results: POSES.map((p) => ({
        id: p.id, label: p.label, passed: !state.failedPoses.includes(p.id),
        p95: 1.1, max: 1.5,
        ...(state.failedPoses.includes(p.id) ? { reason: 'p95 5 / max 30' } : {}),
      })),
    };
    return m;
  };
  const ctx = {
    calls, state,
    getPose: () => clone(cur),
    getRestPose: () => clone(REST),
    runTestRig: async () => measure(),
    runMapping: async () => ({ mapped: state.mappingMapped, total: 23, coverage: state.mappingMapped / 23 }),
    runNeckCheck: async () => ({
      usable: state.neckOk,
      neck: { counts: [100, 100, 100], max: 100, ok: state.neckOk },
      head: { counts: [100, 100, 100], max: 100, ok: state.neckOk },
    }),
  };
  if (!noReset) ctx.resetPose = () => { calls.reset++; cur = clone(REST); };
  if (!noSetJoint) ctx.setJointPose = (n, v) => { calls.setJoint.push(n); cur[n] = clone(v); };
  if (!noRebind) ctx.rebind = () => { calls.rebind++; if (!rebindNoop) state.testRigBad = false; };
  if (!noRemap) ctx.remap = ({ form }) => { calls.remap.push(form); state.mappingMapped = 23; return { mapped: 23, total: 23, coverage: 1, summary: '23/23 roles mapped (100%)' }; };
  if (!noNeck) ctx.runNeckAutofix = () => { calls.neck++; state.neckOk = true; return { ok: true, status: 'ok' }; };
  if (!noFixPose) ctx.fixPose = (id) => { calls.fixPose.push(id); state.failedPoses = state.failedPoses.filter((x) => x !== id); };
  return ctx;
}
const deviated70 = () => {
  const cur = clone(REST);
  cur['mixamorig:RightArm'] = [70, 0, 0];
  cur['mixamorig:LeftUpLeg'] = [0, 0, 25];
  return cur;
};
const gatesOf = async (ctx) => (await runGates(ctx));
{
  // 17a) pose-bake: 2 khớp lệch sau đổi clip -> reset + snapshot lại -> PASS 1 vòng.
  const ctx = makeAutoFake({ pose: deviated70() });
  ctx.afterClipChange = true;
  const g = await gatesOf(ctx);
  const plan = diagnoseToPlan({ deformed: true, joints: [{ role: 'upperArmR', name: 'mixamorig:RightArm', deg: 70 }, { role: 'thighL', name: 'mixamorig:LeftUpLeg', deg: 25 }], gates: g, afterClipChange: true }, 'human', ctx);
  check('ai pose-bake: phân loại pose-bake khi lệch sau đổi clip',
    plan.cause === 'pose-bake', `cause ${plan.cause}`);
  check('ai pose-bake: bước đầu là reset-pose (khử tư thế clip cũ)',
    plan.steps[0].id === 'reset-pose' && plan.steps[0].action === 'resetPose', plan.steps[0]?.id);
  const res = await autoFix(ctx, {});
  check('ai pose-bake: bấm 1 lần -> fixed=true, 1 vòng tới PASS',
    res.fixed === true && res.rounds === 1, `fixed ${res.fixed}, rounds ${res.rounds}`);
  check('ai pose-bake: đã gọi resetPose, gates PASS hết',
    ctx.calls.reset === 1 && res.gates && res.gates.pass === true, `reset ${ctx.calls.reset}`);
}
{
  // 17b) joint-misplaced: tư thế nghỉ bản thân lệch + chỉ reset không ăn
  // (không có resetPose) -> căn khớp theo tỉ lệ dạng -> PASS.
  const cur = clone(REST);
  cur['mixamorig:RightArm'] = [0, 0, 30];
  const ctx = makeAutoFake({ pose: cur, noReset: true });
  const g = await gatesOf(ctx);
  const plan = diagnoseToPlan({
    deformed: true,
    joints: [{ role: 'upperArmR', name: 'mixamorig:RightArm', deg: 30 }],
    restJoints: [{ role: 'upperArmR', name: 'mixamorig:RightArm', deg: 30 }],
    gates: g,
  }, 'human', ctx);
  check('ai joint-misplaced: rest lệch sẵn -> phân loại joint-misplaced',
    plan.cause === 'joint-misplaced', `cause ${plan.cause}`);
  check('ai joint-misplaced: bước căn khớp ghi rõ tỉ lệ dạng cơ thể',
    plan.steps.some((s) => s.id === 'align-joints' && s.label.includes('tỉ lệ dạng cơ thể')),
    plan.steps.map((s) => s.id).join(', '));
  check('ai joint-misplaced: bước reset thiếu callback -> available=false + ghi rõ',
    plan.steps.some((s) => s.id === 'reset-pose' && s.available === false && (s.note || '').includes('thiếu callback resetPose')),
    JSON.stringify(plan.steps.map((s) => [s.id, s.available])));
  const res = await autoFix(ctx, {});
  check('ai joint-misplaced: setJointPose căn khớp -> fixed=true',
    res.fixed === true && ctx.calls.setJoint.includes('mixamorig:RightArm'),
    `fixed ${res.fixed}, setJoint ${ctx.calls.setJoint.join(',')}`);
  check('ai joint-misplaced: bước align-joints trong log ok=true',
    res.steps.some((s) => s.id === 'align-joints' && s.ok === true),
    res.steps.map((s) => `${s.id}:${s.ok}`).join(', '));
}
{
  // 17c) skin-weight: khớp đúng nhưng Test Rig thấp (weights/stretch fail).
  const ctx = makeAutoFake({ testRigBad: true });
  const g = await gatesOf(ctx);
  check('ai skin-weight: gates Test Rig xấu thật (score < 70)',
    g.testRig.pass === false && g.testRig.score < 70, `score ${g.testRig.score}`);
  const plan = diagnoseToPlan({ deformed: false, joints: [], gates: g }, 'human', ctx);
  check('ai skin-weight: phân loại skin-weight từ detail Test Rig',
    plan.cause === 'skin-weight' || plan.causes.includes('skin-weight'),
    `causes ${plan.causes.join(',')}`);
  check('ai skin-weight: bước rebind (bind lại)',
    plan.steps.some((s) => s.id === 'rebind' && s.action === 'rebind'),
    plan.steps.map((s) => s.id).join(', '));
  const res = await autoFix(ctx, {});
  check('ai skin-weight: rebind -> fixed=true, 1 vòng',
    res.fixed === true && res.rounds === 1 && ctx.calls.rebind === 1,
    `fixed ${res.fixed}, rounds ${res.rounds}, rebind ${ctx.calls.rebind}`);
}
{
  // 17d) neck-fail: cổng neck FAIL -> neck autofix theo tỉ lệ chiều cao.
  const ctx = makeAutoFake({ neckOk: false });
  const g = await gatesOf(ctx);
  const plan = diagnoseToPlan({ deformed: false, joints: [], gates: g }, 'human', ctx);
  check('ai neck-fail: phân loại neck-fail',
    plan.causes.includes('neck-fail'), `causes ${plan.causes.join(',')}`);
  check('ai neck-fail: bước neck-autofix ghi tỉ lệ chiều cao',
    plan.steps.some((s) => s.id === 'neck-autofix' && s.label.includes('tỉ lệ chiều cao')),
    plan.steps.map((s) => s.id).join(', '));
  const res = await autoFix(ctx, {});
  check('ai neck-fail: runNeckAutofix -> fixed=true',
    res.fixed === true && ctx.calls.neck === 1, `fixed ${res.fixed}, neck ${ctx.calls.neck}`);
}
{
  // 17e) mapping-fail: mapping 52% -> map lại đúng dạng human.
  const ctx = makeAutoFake({ mappingMapped: 12 });
  ctx.boneNames = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftArm', 'RightArm', 'LeftForeArm', 'RightForeArm', 'LeftHand', 'RightHand', 'LeftUpLeg', 'RightUpLeg', 'LeftLeg', 'RightLeg', 'LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase', 'Chest', 'UpperChest', 'LeftShoulder', 'RightShoulder'];
  const g = await gatesOf(ctx);
  const plan = diagnoseToPlan({ deformed: false, joints: [], gates: g }, 'human', ctx);
  check('ai mapping-fail: phân loại mapping-fail (52% < 80%)',
    plan.causes.includes('mapping-fail'), `causes ${plan.causes.join(',')}`);
  const res = await autoFix(ctx, {});
  check('ai mapping-fail: remap với form human -> fixed=true',
    res.fixed === true && ctx.calls.remap[0] === 'human',
    `fixed ${res.fixed}, remap ${ctx.calls.remap.join(',')}`);
}
{
  // 17f) pose-fail: 2 pose fail -> sửa đúng 2 pose đó.
  const ctx = makeAutoFake({ failedPoses: ['armL-raise-120', 'squat'] });
  const g = await gatesOf(ctx);
  const plan = diagnoseToPlan({ deformed: false, joints: [], gates: g }, 'human', ctx);
  check('ai pose-fail: phân loại pose-fail, liệt kê đúng 2 pose',
    plan.causes.includes('pose-fail')
    && plan.steps.some((s) => s.id === 'fix-pose-armL-raise-120')
    && plan.steps.some((s) => s.id === 'fix-pose-squat'),
    plan.steps.map((s) => s.id).join(', '));
  const res = await autoFix(ctx, {});
  check('ai pose-fail: fixPose gọi đúng 2 pose -> fixed=true',
    res.fixed === true && ctx.calls.fixPose.includes('armL-raise-120') && ctx.calls.fixPose.includes('squat'),
    `fixed ${res.fixed}, fixPose ${ctx.calls.fixPose.join(',')}`);
}
{
  // 17g) KHÔNG sửa được: thiếu callback (không resetPose, không setJointPose).
  const ctx = makeAutoFake({ pose: deviated70(), noReset: true, noSetJoint: true });
  const res = await autoFix(ctx, {});
  check('ai unfixable thiếu callback: fixed=false, không báo sửa xong giả',
    res.fixed === false, `fixed ${res.fixed}`);
  check('ai unfixable thiếu callback: unfixable ghi đúng lý do thiếu callback',
    res.unfixable.some((u) => u.reason.includes('thiếu callback')),
    res.unfixable.map((u) => u.reason).join(' | '));
  check('ai unfixable thiếu callback: dừng sau 1 vòng (không lặp vô ích)',
    res.rounds === 1, `rounds ${res.rounds}`);
}
{
  // 17h) KHÔNG sửa được: callback có nhưng gates vẫn FAIL sau maxRounds.
  const ctx = makeAutoFake({ testRigBad: true, rebindNoop: true });
  const res = await autoFix(ctx, { maxRounds: 2 });
  check('ai unfixable gates FAIL: fixed=false sau đúng maxRounds=2 vòng',
    res.fixed === false && res.rounds === 2, `fixed ${res.fixed}, rounds ${res.rounds}`);
  check('ai unfixable gates FAIL: unfixable ghi Test Rig vẫn dưới ngưỡng',
    res.unfixable.some((u) => u.reason.includes('Test Rig')),
    res.unfixable.map((u) => u.reason).join(' | '));
  check('ai unfixable gates FAIL: rebind đã chạy 2 lần (mỗi vòng 1 lần)',
    ctx.calls.rebind === 2, `rebind ${ctx.calls.rebind}`);
}
{
  // 17i) Hủy giữa chừng: abort ở bước thứ 2 -> dừng sạch, báo đúng bước.
  const ctx = makeAutoFake({ pose: deviated70(), mappingMapped: 12, neckOk: false });
  const controller = new AbortController();
  const seen = [];
  const res = await autoFix(ctx, {
    signal: controller.signal,
    onStep: (step, i) => { seen.push(step.id); if (i === 1) controller.abort(); },
  });
  check('ai cancel: cancelled=true, fixed=false',
    res.cancelled === true && res.fixed === false, `cancelled ${res.cancelled}, fixed ${res.fixed}`);
  check('ai cancel: báo đúng "Đã hủy ở bước 2"',
    res.unfixable.some((u) => u.reason.includes('Đã hủy ở bước 2')),
    res.unfixable.map((u) => u.reason).join(' | '));
  check('ai cancel: chỉ bước 1 kịp chạy (bước 2 chưa chạy)',
    seen.length === 2 && ctx.calls.reset === 1 && ctx.calls.remap.length === 0,
    `seen ${seen.join(',')}, reset ${ctx.calls.reset}, remap ${ctx.calls.remap.length}`);
}
{
  // 17j) quadruped: detectForm + plan không chứa bước của người.
  const quadNames = ['Hips', 'Spine01', 'FrontUpper_L', 'FrontUpper_R', 'HindUpper_L', 'HindUpper_R', 'FrontPaw_L', 'HindPaw_L', 'Tail01'];
  check('ai form quadruped: detectForm từ tên xương thú -> quadruped',
    detectForm({ boneNames: quadNames }) === 'quadruped', detectForm({ boneNames: quadNames }));
  check('ai form human: detectForm từ tên Mixamo -> human',
    detectForm({ boneNames: ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftArm', 'RightArm', 'LeftForeArm', 'RightForeArm', 'LeftHand', 'RightHand', 'LeftUpLeg', 'RightUpLeg', 'LeftLeg', 'RightLeg', 'LeftFoot', 'RightFoot'] }) === 'human',
    'mixamo -> human');
  check('ai form unknown: không có dữ liệu xương -> unknown (không đoán)',
    detectForm({}) === 'unknown' && normalizeForm('ten-la') === 'unknown', 'unknown');
  const ctx = makeAutoFake({ mappingMapped: 12 });
  ctx.boneNames = quadNames;
  const g = await gatesOf(ctx);
  const plan = diagnoseToPlan({ deformed: false, joints: [], gates: g }, detectForm(ctx), ctx);
  check('ai form quadruped: plan remap ghi bảng thú + ghi rõ KHÔNG dùng bảng tay người',
    plan.steps.some((s) => s.id === 'remap' && s.label.includes('4 chân') && s.label.includes('KHÔNG dùng bảng tay người')),
    plan.steps.map((s) => s.label).join(' | '));
  const res = await autoFix(ctx, {});
  check('ai form quadruped: remap nhận form quadruped -> fixed=true',
    res.fixed === true && ctx.calls.remap[0] === 'quadruped',
    `fixed ${res.fixed}, remap ${ctx.calls.remap.join(',')}`);
  // Neck-fail trên thú: không áp cách sửa cổ người.
  const ctx2 = makeAutoFake({ neckOk: false });
  ctx2.boneNames = quadNames;
  const g2 = await gatesOf(ctx2);
  const plan2 = diagnoseToPlan({ deformed: false, joints: [], gates: g2 }, 'quadruped', ctx2);
  check('ai form quadruped: neck-fail -> bước neck-not-applicable, available=false',
    plan2.steps.some((s) => s.id === 'neck-not-applicable' && s.available === false),
    plan2.steps.map((s) => s.id).join(', '));
}
{
  // 17k) Đa nguyên nhân cùng lúc: khớp + mapping + neck -> plan đủ 3 nhóm, reset trước.
  const ctx = makeAutoFake({ pose: deviated70(), mappingMapped: 12, neckOk: false });
  ctx.afterClipChange = true;
  const g = await gatesOf(ctx);
  const plan = diagnoseToPlan({
    deformed: true,
    joints: [{ role: 'upperArmR', name: 'mixamorig:RightArm', deg: 70 }],
    gates: g, afterClipChange: true,
  }, 'human', ctx);
  check('ai đa nguyên nhân: causes đủ pose-bake + mapping-fail + neck-fail',
    plan.causes.includes('pose-bake') && plan.causes.includes('mapping-fail') && plan.causes.includes('neck-fail'),
    `causes ${plan.causes.join(',')}`);
  check('ai đa nguyên nhân: bước reset-pose đứng đầu (khử pose-bake trước)',
    plan.steps[0].id === 'reset-pose', plan.steps.map((s) => s.id).join(', '));
  const res = await autoFix(ctx, {});
  check('ai đa nguyên nhân: 1 lần bấm sửa hết -> fixed=true',
    res.fixed === true, `fixed ${res.fixed}, rounds ${res.rounds}`);
}
{
  // 17l) Trung thực: renderPlan + báo cáo đều ghi rõ không phải AI cloud.
  const plan = diagnoseToPlan({
    deformed: true,
    joints: [{ role: 'upperArmR', name: 'mixamorig:RightArm', deg: 70 }],
    gates: null, afterClipChange: true,
  }, 'human');
  const lines = renderPlan(null, plan);
  check('ai honesty: renderPlan ghi câu trung thực (không phải AI cloud, không gọi API)',
    lines.join(' ').includes('không phải AI trên cloud') && lines.join(' ').includes('không gọi API ngoài'),
    lines.slice(0, 2).join(' '));
  check('ai honesty: plan.steps ghi đủ thứ tự sửa (reset trước, đo lại cuối)',
    plan.steps[0].id === 'reset-pose' && plan.steps[plan.steps.length - 1].id === 'recheck',
    plan.steps.map((s) => s.id).join(', '));
  const report = formatAutoFixReport({
    fixed: true, rounds: 1, gates: await gatesOf(makeAutoFake({})),
    steps: [{ id: 'reset-pose', label: 'Reset tư thế', ok: true, detail: 'Đã reset' }],
    unfixable: [], cancelled: false,
  });
  check('ai honesty: báo cáo kết quả ghi câu trung thực + PASS cổng',
    report.includes(HONESTY_NOTE) && report.includes('PASS'),
    report.slice(0, 160));
  const reportBad = formatAutoFixReport({
    fixed: false, rounds: 2, gates: await gatesOf(makeAutoFake({ testRigBad: true })),
    steps: [], unfixable: [{ cause: 'skin-weight', reason: 'Test Rig 33 < 70 sau 2 vòng.' }], cancelled: false,
  });
  check('ai honesty: báo cáo FAIL ghi rõ chưa sửa được + lý do thật',
    reportBad.includes('CHƯA sửa xong') && reportBad.includes('Test Rig 33 < 70'),
    reportBad.slice(0, 200));
}
{
  // 17m) attachAutoAi: gắn vào mount giả lập -> run() mới chạy autoFix,
  // báo cáo + onStatusUpdate nhận gates PASS thật.
  const aiStubEl = (tag) => {
    const el = {
      tagName: String(tag).toUpperCase(), children: [], style: {}, textContent: '',
      className: '', id: '', type: '', checked: false, disabled: false, _handlers: {},
      appendChild(c) { this.children.push(c); return c; },
      setAttribute(k, v) { this[k] = v; },
      addEventListener(t, f) { (this._handlers[t] = this._handlers[t] || []).push(f); },
      dispatch(type, event = {}) {
        return Promise.all((this._handlers[type] || []).map((f) => f({ type, target: this, ...event })));
      },
      click() { return this.dispatch('click'); },
    };
    return el;
  };
  const ctx = makeAutoFake({ pose: deviated70() });
  ctx.afterClipChange = true;
  const statusCalls = [];
  ctx.onStatusUpdate = (gates) => statusCalls.push(gates);
  const button = aiStubEl('button');
  const reportEl = aiStubEl('div');
  let legacyRuns = 0;
  const mountResult = { root: aiStubEl('div'), button, report: reportEl, run: async () => { legacyRuns++; return { status: 'legacy' }; } };
  const attached = attachAutoAi(mountResult, ctx);
  check('ai attach: trả về runAutoAi + run đã thay bằng engine',
    typeof attached.runAutoAi === 'function' && attached.run === attached.runAutoAi,
    'runAutoAi');
  const res = await attached.run();
  check('ai attach: run() mới chạy autoFix -> fixed=true',
    res.fixed === true, `fixed ${res.fixed}`);
  check('ai attach: legacy run KHÔNG chạy khi gọi run() mới',
    legacyRuns === 0, `legacyRuns ${legacyRuns}`);
  check('ai attach: report ghi "Đã tự sửa xong" + câu trung thực',
    reportEl.textContent.includes('Đã tự sửa xong') && reportEl.textContent.includes('không phải AI trên cloud'),
    reportEl.textContent.slice(0, 160));
  check('ai attach: onStatusUpdate nhận gates PASS thật',
    statusCalls.length === 1 && statusCalls[0].pass === true, `calls ${statusCalls.length}`);
  // Bấm nút (stub: chỉ có listener capture của engine) -> cũng chạy autoFix.
  const ctx2 = makeAutoFake({ pose: deviated70() });
  const button2 = aiStubEl('button');
  const report2 = aiStubEl('div');
  const m2 = { root: aiStubEl('div'), button: button2, report: report2, run: async () => ({ status: 'legacy' }) };
  attachAutoAi(m2, ctx2);
  await button2.click();
  await new Promise((r) => setTimeout(r, 0));
  check('ai attach click: bấm nút -> autoFix chạy, report PASS',
    report2.textContent.includes('Đã tự sửa xong'), report2.textContent.slice(0, 120));
}
{
  // 17n) Nguồn: engine import đúng module (không import viewer/app, không sửa rigbiendang).
  const src = fs.readFileSync(path.join(ROOT, 'js', 'autogen-ai-fix.js'), 'utf8');
  check('ai source: import rigbiendang + mapping + neck-autofix + testrig-measure + autogen-progress',
    src.includes("from './rigbiendang.js'") && src.includes("from './mapping.js'")
    && src.includes("from './neck-autofix.js'") && src.includes("from './testrig-measure.js'")
    && src.includes("from './autogen-progress.js'"),
    '5 import');
  check('ai source: KHÔNG import viewer.js hay app.js',
    !src.includes("from './viewer.js'") && !src.includes("from './app.js'"), 'không import viewer/app');
  check('ai source: câu trung thực có trong header file',
    src.includes('không phải AI trên cloud') && src.includes('không gọi API ngoài'),
    'honesty header');
  const rbSrc = fs.readFileSync(path.join(ROOT, 'js', 'rigbiendang.js'), 'utf8');
  check('ai source: rigbiendang.js không bị sửa (không nhắc autogen-ai-fix)',
    !rbSrc.includes('autogen-ai-fix'), 'rigbiendang nguyên vẹn');
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Rigbiendang core tests (Node, no browser). Thresholds: joint >15 deg or mesh >50mm = deformed; gates Test Rig >=70, mapping >=80%, neck-check pass, poses 14/14. runGates/fixDeformation are async (Promise) — callbacks may be measureTestRigAsync. Reuse: checkNeckHeadGeometry/computeNeckAutofix (neck-autofix), measureTestRig/POSES (testrig-measure), scoreTestRig/TEST_RIG_PASS (testrig), autoMapWithFallbacks/ROLES (mapping). Viewer/app.js NOT imported (three / module-scoped state) — page passes adapters.',
  thresholds: { DEFORM_DEG, MESH_DEFORM_MM, TEST_RIG_MIN, MAPPING_MIN_PCT, POSE_TOTAL },
  pass, fail, failures,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) { console.log('Failures:\n' + failures.join('\n')); process.exit(1); }
