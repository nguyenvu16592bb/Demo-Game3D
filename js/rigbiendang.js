// rigbiendang.js — nút "Rigbiendang": TỰ PHÁT HIỆN + TỰ SỬA biến dạng.
// Pure core (không DOM, không THREE) + một mount() mỏng cho trình duyệt.
//
// BỐI CẢNH (đo thật 2026-11-30, đã sửa + đẩy commit 73343c6a): nguyên nhân
// gốc biến dạng là đổi clip KHÔNG bấm Stop — Viewer.play() trong
// js/viewer.js snapshot tư thế nền từ clip đang phát nên "nướng" tư thế cũ
// vào clip mới (live Combo tay phải 116,4°, đùi trái 77,7°; đã sửa bằng 1
// dòng this.resetPose() trước snapshot ở js/viewer.js:311 → Combo tay
// 29,4°, đùi 0°). Module này KHÔNG dựa vào fix đó: nó tự đo lệch khớp so
// với tư thế nghỉ, tự reset + căn lại khớp, rồi chạy lại các cổng kiểm.
// Sau sửa, model phải PASS các cổng kiểm của clone theo chuẩn trang thật
// 3DLabTools: Test Rig >= 70, mapping >= 80%, 14 pose check, neck-check.
//
// CONTRACT (2 builder khác code theo contract này — không đổi tên/tham số):
//   detectDeformation({current, rest, meshMm?, eulerUnit?})
//     -> {deformed, joints:[{role, name, deg}], maxDeg, meshMm}
//   runGates(ctx) -> Promise<{testRig:{score,pass}, mapping:{pct,pass},
//     neck:{pass,detail}, poses:{passed,total,pass}}> (+ extras: pass,
//     unmeasured). ctx: {runTestRig?, runMapping?, runNeckCheck?} và/hoặc
//     dữ liệu thô {testRigInput?, boneNames?, positions?, height?}.
//   fixDeformation(ctx) -> Promise<{fixed, joints, gates}> (+ extras:
//     jointsBefore, deformedBefore/After, fixedJoints, notes, reason).
//     ctx: {getPose, getRestPose, resetPose, setJointPose?,
//     getMeshDeviationMm?, runTestRig?, runMapping?, runNeckCheck?}.
//   mountRigbiendangButton(container, adapters)
//     -> {root, button, checkbox, report, run, autoGenEnabled, ...}.
//     adapters = {getPose, getRestPose, resetPose, runNeckCheck, runMapping,
//     runTestRig, setJointPose?, onAutoGenChange?(enabled),
//     getMeshDeviationMm?}. Nút đúng tên "Rigbiendang".
//
// runGates/fixDeformation là ASYNC (trả Promise): callback runTestRig của
// trang có thể là measureTestRigAsync (đo thật trên mesh 50k verts, cần
// yield để thanh tiến độ vẽ được). mount() await chúng trong handler.
// detectDeformation là SYNC (toán thuần).
//
// TÁI DÙNG (import, không viết lại):
//   - neck-autofix.js: checkNeckHeadGeometry (re-export từ rig.js),
//     computeNeckAutofix, canRigWithoutNeckFix, neckCheckPoints,
//     NECK_CHECK_FRACS, CHECK_RADIUS — cho cổng neck-check.
//   - testrig-measure.js: measureTestRig (+Async), POSES (14 pose),
//     POSE_P95_MAX/POSE_MAX_MAX — cho cổng poses + đo Test Rig khi trang
//     đưa testRigInput thô.
//   - testrig.js: scoreTestRig, TEST_RIG_PASS (= 70) — chấm điểm Test Rig
//     từ kết quả measureTestRig.
//   - mapping.js: autoMap, autoMapWithFallbacks, ROLES — cho cổng mapping
//     khi trang đưa boneNames thô + tra role từ tên xương.
// KHÔNG tái dùng được (ghi rõ lý do):
//   - Viewer.resetPose()/play()/stop() (js/viewer.js): file đó import
//     'three' nên không chạy được trong Node harness; trang truyền qua
//     adapter resetPose/getPose/getRestPose/setJointPose thay cho import.
//   - computeNeckAutofix: đó là sửa HÌNH HỌC cổ (thêm cylinder/ball ẩn),
//     không phải sửa TƯ THẾ biến dạng — fixDeformation không gọi nó; nếu
//     cổng neck FAIL, báo cáo ghi rõ "dùng nút neck-autofix", không giả
//     vờ đã sửa cổ.
//   - js/autogen-progress.js runSteps: chỉ là contract tích hợp — trang
//     bọc fixDeformation() thành 1 step của runSteps (xem cuối file);
//     module này không import nó (kéo theo progress-bar.js/DOM).
//   - js/app.js state/viewer: module-scoped (state = freshState() dòng 54,
//     viewer = new Viewer dòng 4098), KHÔNG có window.state — trang phải
//     tự nối adapter vào state/viewer của nó, module này không đọc global.
import {
  checkNeckHeadGeometry,
  computeNeckAutofix,
  canRigWithoutNeckFix,
  neckCheckPoints,
  NECK_CHECK_FRACS,
  CHECK_RADIUS,
} from './neck-autofix.js';
import {
  measureTestRig,
  measureTestRigAsync,
  POSES,
  POSE_P95_MAX,
  POSE_MAX_MAX,
} from './testrig-measure.js';
import { scoreTestRig, TEST_RIG_PASS } from './testrig.js';
import { autoMap, autoMapWithFallbacks, ROLES } from './mapping.js';

// Re-export cho builder khác dùng chung một import point (không bắt buộc).
export {
  checkNeckHeadGeometry,
  computeNeckAutofix,
  canRigWithoutNeckFix,
  neckCheckPoints,
  NECK_CHECK_FRACS,
  CHECK_RADIUS,
  measureTestRig,
  measureTestRigAsync,
  POSES,
  POSE_P95_MAX,
  POSE_MAX_MAX,
  scoreTestRig,
  TEST_RIG_PASS,
  autoMap,
  autoMapWithFallbacks,
  ROLES,
};

// ---------- ngưỡng (lý do chọn: xem từng const) ----------
// 15°: dưới ngưỡng này là rung/nhiễu tư thế (idle procedural vẫy tay
// ±3°, spine ±2,5° — đo thật 2026-11-30); trên 15° là khớp lệch rõ mắt
// thường. Bug gốc đo được 70° (tay) / 25° (cột sống) — vượt xa ngưỡng.
export const DEFORM_DEG = 15;
// 50 mm: mesh lệch tối đa của idle sạch là 30,9 mm (đo thật); bug gốc
// 475,7 mm. 50 mm nằm giữa hai số đo thật, không bịa.
export const MESH_DEFORM_MM = 50;
// Test Rig >= 70: TEST_RIG_PASS của js/testrig.js (chuẩn clone theo
// 3DLabTools, đã hiệu chuẩn trên nv2_Rigged ~75-85).
export const TEST_RIG_MIN = TEST_RIG_PASS;
// Mapping >= 80%: autoMap().ready dùng đúng 0.8 (js/mapping.js).
export const MAPPING_MIN_PCT = 80;
// Poses: 14 pose của js/testrig-measure.js POSES; pass khi 14/14.
export const POSE_TOTAL = POSES.length;

// ---------- pose helpers (pure) ----------
const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

function wrapDeg(d) {
  let v = d % 360;
  if (v > 180) v -= 360;
  if (v < -180) v += 360;
  return v;
}

function isQuatValue(v) {
  if (Array.isArray(v)) return v.length === 4;
  if (v && typeof v === 'object') {
    if (Array.isArray(v.quaternion)) return true;
    if (v.quaternion && typeof v.quaternion === 'object') return true;
    return 'w' in v && 'x' in v && 'y' in v && 'z' in v;
  }
  return false;
}

// Chuẩn hoá một giá trị pose về {kind:'euler', v:[x,y,z] (độ)} hoặc
// {kind:'quat', v:[x,y,z,w]}. Chấp nhận: mảng [x,y,z] / [x,y,z,w],
// object {x,y,z} / {x,y,z,w}, {euler:[...]} / {quaternion:[...]}.
// Euler mặc định là ĐỘ (báo cáo + ngưỡng đều tính bằng độ); nếu trang
// đưa THREE rotation (radian) thì truyền eulerUnit:'rad'.
function normalizePoseValue(v, eulerUnit = 'deg') {
  if (v == null) return null;
  if (Array.isArray(v)) {
    if (v.length === 4) return { kind: 'quat', v: [v[0], v[1], v[2], v[3]] };
    if (v.length === 3) {
      const f = eulerUnit === 'rad' ? R2D : 1;
      return { kind: 'euler', v: [v[0] * f, v[1] * f, v[2] * f] };
    }
    return null;
  }
  if (typeof v === 'object') {
    if (v.euler) return normalizePoseValue(v.euler, eulerUnit);
    if (v.quaternion) return normalizePoseValue(v.quaternion, eulerUnit);
    if ('w' in v && 'x' in v && 'y' in v && 'z' in v) {
      return { kind: 'quat', v: [v.x, v.y, v.z, v.w] };
    }
    if ('x' in v && 'y' in v && 'z' in v) {
      const f = eulerUnit === 'rad' ? R2D : 1;
      return { kind: 'euler', v: [v.x * f, v.y * f, v.z * f] };
    }
  }
  return null;
}

function eulerToQuatDeg(e) {
  // XYZ order (THREE.Euler mặc định), góc vào là độ.
  const [hx, hy, hz] = [e[0] * D2R / 2, e[1] * D2R / 2, e[2] * D2R / 2];
  const cx = Math.cos(hx), sx = Math.sin(hx);
  const cy = Math.cos(hy), sy = Math.sin(hy);
  const cz = Math.cos(hz), sz = Math.sin(hz);
  return [
    sx * cy * cz + cx * sy * sz,
    cx * sy * cz - sx * cy * sz,
    cx * cy * sz + sx * sy * cz,
    cx * cy * cz - sx * sy * sz,
  ];
}

function quatAngleDeg(a, b) {
  const dot = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  const c = Math.min(1, dot);
  return 2 * Math.acos(c) * R2D;
}

// Góc lệch (độ) giữa 2 giá trị pose đã chuẩn hoá.
function poseAngleDeg(a, b) {
  if (!a || !b) return null;
  if (a.kind === 'quat' || b.kind === 'quat') {
    const qa = a.kind === 'quat' ? a.v : eulerToQuatDeg(a.v);
    const qb = b.kind === 'quat' ? b.v : eulerToQuatDeg(b.v);
    return quatAngleDeg(qa, qb);
  }
  // Euler-Euler: chuẩn của vector hiệu các trục (đã wrap về [-180,180]).
  // Ví dụ: lệch đúng 1 trục 70° -> 70°; lệch 3 trục 10° mỗi trục -> 17,3°.
  const dx = wrapDeg(a.v[0] - b.v[0]);
  const dy = wrapDeg(a.v[1] - b.v[1]);
  const dz = wrapDeg(a.v[2] - b.v[2]);
  return Math.hypot(dx, dy, dz);
}

function poseEntries(pose) {
  if (!pose) return [];
  if (pose instanceof Map) return [...pose.entries()];
  if (typeof pose === 'object') return Object.entries(pose);
  return [];
}

function poseValue(pose, name) {
  if (!pose) return undefined;
  if (pose instanceof Map) return pose.get(name);
  return pose[name];
}

function stripBonePrefix(name) {
  return String(name)
    .replace(/^Model(?=mixamorig:?)/, '')
    .replace(/^mixamorig:?/, '');
}

// Tên xương -> role id (để báo cáo "khớp nào lệch"): tra bảng ROLES của
// js/mapping.js trước (alias Mixamo/ARP/CC), rồi key generic của Viewer
// (boneMap: hips/spine/armL/armR/legL/legR/head), cuối cùng giữ nguyên tên.
const GENERIC_ROLE_KEYS = {
  hips: 'hips', spine: 'spine', spine1: 'spine', spine2: 'spine2',
  chest: 'chest', neck: 'neck', head: 'head',
  armL: 'upperArmL', armR: 'upperArmR',
  foreArmL: 'foreArmL', foreArmR: 'foreArmR',
  handL: 'handL', handR: 'handR',
  legL: 'thighL', legR: 'thighR',
  calfL: 'calfL', calfR: 'calfR',
  footL: 'footL', footR: 'footR',
};
const ALIAS_TO_ROLE = new Map();
for (const role of ROLES) {
  for (const a of role.aliases) ALIAS_TO_ROLE.set(stripBonePrefix(a), role.id);
}
export function roleOfBone(name) {
  const stripped = stripBonePrefix(name);
  if (ALIAS_TO_ROLE.has(stripped)) return ALIAS_TO_ROLE.get(stripped);
  if (GENERIC_ROLE_KEYS[stripped]) return GENERIC_ROLE_KEYS[stripped];
  return String(name);
}

// ---------- 1) detectDeformation ----------
export function detectDeformation({ current, rest, meshMm = null, eulerUnit = 'deg' } = {}) {
  const joints = [];
  let maxDeg = 0;
  let compared = 0;
  const skipped = [];
  const curEntries = poseEntries(current);
  const restNames = new Set(poseEntries(rest).map(([n]) => n));
  for (const [name, curVal] of curEntries) {
    if (!restNames.has(name)) { skipped.push(name); continue; }
    const a = normalizePoseValue(curVal, eulerUnit);
    const b = normalizePoseValue(poseValue(rest, name), eulerUnit);
    if (!a || !b) { skipped.push(name); continue; }
    compared++;
    const deg = poseAngleDeg(a, b);
    if (deg == null || !Number.isFinite(deg)) { skipped.push(name); continue; }
    if (deg > maxDeg) maxDeg = deg;
    if (deg > DEFORM_DEG) {
      joints.push({ role: roleOfBone(name), name: String(name), deg: Math.round(deg * 100) / 100 });
    }
  }
  joints.sort((x, y) => y.deg - x.deg);
  const mesh = (typeof meshMm === 'number' && Number.isFinite(meshMm)) ? meshMm : null;
  const meshDeformed = mesh != null && mesh > MESH_DEFORM_MM;
  return {
    deformed: joints.length > 0 || meshDeformed,
    joints,
    maxDeg: Math.round(maxDeg * 100) / 100,
    meshMm: mesh,
    compared,
    skipped,
    meshDeformed,
  };
}

// ---------- 2) runGates ----------
async function maybeAwait(v) {
  return v && typeof v.then === 'function' ? await v : v;
}

function normalizeTestRig(raw) {
  if (raw == null) return { score: null, pass: false, unmeasured: true, detail: null };
  if (typeof raw === 'number') {
    return { score: raw, pass: raw >= TEST_RIG_MIN, unmeasured: false, detail: null };
  }
  if (typeof raw === 'object') {
    // Kết quả measureTestRig: có poseChecks + weightMaxDev... -> chấm
    // bằng scoreTestRig (js/testrig.js) thay vì tin số điểm lạ.
    if ('poseChecks' in raw || 'weightMaxDev' in raw || 'stretchP95' in raw) {
      const scored = scoreTestRig(raw);
      return { score: scored.score, pass: scored.passed, unmeasured: false, detail: scored, raw };
    }
    if ('score' in raw) {
      const pass = raw.pass ?? raw.passed ?? (raw.score >= TEST_RIG_MIN);
      return { score: raw.score, pass: !!pass, unmeasured: false, detail: raw };
    }
    if ('passed' in raw && 'score' in raw) {
      return { score: raw.score, pass: !!raw.passed, unmeasured: false, detail: raw };
    }
  }
  return { score: null, pass: false, unmeasured: true, detail: raw };
}

function normalizeMapping(raw) {
  if (raw == null) return { pct: null, pass: false, unmeasured: true, detail: null };
  if (typeof raw === 'number') {
    const pct = Math.round(raw <= 1 ? raw * 100 : raw);
    return { pct, pass: pct >= MAPPING_MIN_PCT, unmeasured: false, detail: null };
  }
  if (typeof raw === 'object') {
    if ('coverage' in raw && typeof raw.coverage === 'number') {
      const pct = Math.round(raw.coverage * 100);
      return { pct, pass: pct >= MAPPING_MIN_PCT, unmeasured: false, detail: raw };
    }
    if ('mapped' in raw && 'total' in raw && raw.total > 0) {
      const pct = Math.round((raw.mapped / raw.total) * 100);
      return { pct, pass: pct >= MAPPING_MIN_PCT, unmeasured: false, detail: raw };
    }
    if ('pct' in raw && typeof raw.pct === 'number') {
      const pct = Math.round(raw.pct);
      return { pct, pass: pct >= MAPPING_MIN_PCT, unmeasured: false, detail: raw };
    }
    if ('percent' in raw && typeof raw.percent === 'number') {
      const pct = Math.round(raw.percent);
      return { pct, pass: pct >= MAPPING_MIN_PCT, unmeasured: false, detail: raw };
    }
  }
  return { pct: null, pass: false, unmeasured: true, detail: raw };
}

function normalizeNeck(raw) {
  if (raw == null) return { pass: false, unmeasured: true, detail: null };
  if (typeof raw === 'boolean') return { pass: raw, unmeasured: false, detail: null };
  if (typeof raw === 'object') {
    // checkNeckHeadGeometry: {usable, neck:{counts,max,ok}, head:{...}}
    if ('usable' in raw) {
      return {
        pass: !!raw.usable,
        unmeasured: false,
        detail: {
          neckCounts: raw.neck?.counts ?? null,
          headCounts: raw.head?.counts ?? null,
          error: raw.error ?? null,
        },
      };
    }
    // computeNeckAutofix: {ok, status, reason, countsBefore/After}
    if ('ok' in raw || 'status' in raw) {
      return {
        pass: !!raw.ok,
        unmeasured: false,
        detail: { status: raw.status ?? null, reason: raw.reason ?? null, countsAfter: raw.countsAfter ?? null },
      };
    }
    if ('pass' in raw) return { pass: !!raw.pass, unmeasured: false, detail: raw };
    if ('passed' in raw) return { pass: !!raw.passed, unmeasured: false, detail: raw };
  }
  return { pass: false, unmeasured: true, detail: raw };
}

function normalizePoses(testRigRaw) {
  const empty = (reason) => ({
    passed: 0,
    total: POSE_TOTAL,
    pass: false,
    unmeasured: true,
    failed: POSES.map((p) => ({ id: p.id, label: p.label, reason })),
    results: [],
  });
  if (testRigRaw && typeof testRigRaw === 'object') {
    const pc = testRigRaw.poseChecks || testRigRaw.poses || null;
    if (pc && typeof pc === 'object') {
      const results = Array.isArray(pc.results) ? pc.results : [];
      const failed = results.filter((r) => !r.passed)
        .map((r) => ({ id: r.id, label: r.label, reason: r.reason || `p95 ${r.p95} / max ${r.max}` }));
      // Pose thiếu trong results (vd. thiếu xương) cũng tính là fail.
      const seen = new Set(results.map((r) => r.id));
      for (const p of POSES) {
        if (!seen.has(p.id)) failed.push({ id: p.id, label: p.label, reason: 'unmeasured' });
      }
      const passed = typeof pc.passed === 'number'
        ? pc.passed
        : results.filter((r) => r.passed).length;
      const total = typeof pc.total === 'number' ? pc.total : POSE_TOTAL;
      return { passed, total, pass: passed === total && total === POSE_TOTAL, unmeasured: false, failed, results };
    }
  }
  return empty('no poseChecks — runTestRig phải trả kết quả measureTestRig() (có poseChecks) mới đo được 14 pose');
}

export async function runGates(ctx = {}) {
  // --- Test Rig ---
  let testRigRaw = null;
  if (typeof ctx.runTestRig === 'function') {
    testRigRaw = await maybeAwait(ctx.runTestRig(ctx));
  } else if (ctx.testRigInput) {
    // Tái dùng đo thật: measureTestRig (sync) trên dữ liệu thô của trang.
    testRigRaw = measureTestRig(ctx.testRigInput);
  }
  const testRig = normalizeTestRig(testRigRaw);

  // --- Mapping ---
  let mappingRaw = null;
  if (typeof ctx.runMapping === 'function') {
    mappingRaw = await maybeAwait(ctx.runMapping(ctx));
  } else if (Array.isArray(ctx.boneNames) && ctx.boneNames.length) {
    // Tái dùng auto-map thật (fallback: Mixamo 41 thiếu Chest vẫn 23/23).
    mappingRaw = autoMapWithFallbacks(ctx.boneNames);
  }
  const mapping = normalizeMapping(mappingRaw);

  // --- Neck ---
  let neckRaw = null;
  if (typeof ctx.runNeckCheck === 'function') {
    neckRaw = await maybeAwait(ctx.runNeckCheck(ctx));
  } else if (Array.isArray(ctx.positions) && ctx.positions.length && ctx.height > 0) {
    // Tái dùng đúng hàm check của js/rig.js (qua neck-autofix re-export).
    neckRaw = checkNeckHeadGeometry(ctx.positions, ctx.height, ctx.proportions || null);
  }
  const neck = normalizeNeck(neckRaw);

  // --- Poses (14) — lấy từ poseChecks của kết quả Test Rig ---
  const poses = normalizePoses(testRigRaw);

  const unmeasured = [];
  if (testRig.unmeasured) unmeasured.push('testRig');
  if (mapping.unmeasured) unmeasured.push('mapping');
  if (neck.unmeasured) unmeasured.push('neck');
  if (poses.unmeasured) unmeasured.push('poses');
  const pass = testRig.pass && mapping.pass && neck.pass && poses.pass;
  return { testRig, mapping, neck, poses, pass, unmeasured };
}

// ---------- báo cáo chữ (dùng chung cho mount + builder khác) ----------
export function formatGatesSummary(gates) {
  if (!gates) return 'Chưa chạy cổng kiểm.';
  const tr = gates.testRig.score == null
    ? 'Test Rig: không đo được'
    : `Test Rig ${gates.testRig.score} ${gates.testRig.pass ? 'PASS' : 'FAIL'} (ngưỡng ${TEST_RIG_MIN})`;
  const mp = gates.mapping.pct == null
    ? 'Mapping: không đo được'
    : `Mapping ${gates.mapping.pct}% ${gates.mapping.pass ? 'PASS' : 'FAIL'} (ngưỡng ${MAPPING_MIN_PCT}%)`;
  const nk = `Neck ${gates.neck.pass ? 'PASS' : 'FAIL'}${gates.neck.unmeasured ? ' (không đo được)' : ''}`;
  // VIDEOMOCAP-ALLPAGES 2026-12-01 (b): poses chưa đo được (không có mesh
  // live / Test Rig chưa chạy) thì normalizePoses trả passed=0/total=14 —
  // in "Poses 0/14 FAIL" + liệt kê cả 14 pose là SAI: ghi "không đo được",
  // không liệt kê pose fail, không tính vào FAIL.
  const ps = gates.poses.unmeasured
    ? 'Poses: không đo được'
    : `Poses ${gates.poses.passed}/${gates.poses.total} ${gates.poses.pass ? 'PASS' : 'FAIL'}`;
  const failedPoses = gates.poses.unmeasured ? '' : (gates.poses.failed || []).map((f) => f.label || f.id).join(', ');
  return [tr, mp, nk, ps].join(' · ') + (failedPoses ? ` — pose fail: ${failedPoses}` : '');
}

export function formatFixReport(res) {
  if (!res) return 'Rigbiendang: không có kết quả.';
  if (res.reason === 'Chưa có model') return 'Chưa có model — nhập nhân vật trước rồi bấm Rigbiendang.';
  const lines = [];
  if (res.jointsBefore && res.jointsBefore.length) {
    lines.push(`Khớp lệch trước sửa: ${res.jointsBefore.map((j) => `${j.name} ${j.deg}°`).join(', ')}.`);
  }
  if (res.fixedJoints && res.fixedJoints.length) {
    lines.push(`Đã căn lại về tư thế nghỉ: ${res.fixedJoints.join(', ')}.`);
  }
  if (res.joints && res.joints.length) {
    lines.push(`Còn lệch sau sửa: ${res.joints.map((j) => `${j.name} ${j.deg}°`).join(', ')}.`);
  }
  if (res.notes && res.notes.length) lines.push(...res.notes);
  lines.push(formatGatesSummary(res.gates));
  // VIDEOMOCAP-ALLPAGES 2026-12-01 (b): chưa fixed chỉ vì cổng chưa đo
  // được (không cổng nào FAIL thật) thì ghi rõ vậy, không ghi "còn FAIL".
  const g = res.gates;
  const onlyUnmeasured = !!g && !g.pass && (g.unmeasured || []).length > 0
    && ['testRig', 'mapping', 'neck', 'poses'].every((k) => !g[k] || g[k].pass || g[k].unmeasured);
  const head = res.fixed
    ? 'Đã sửa biến dạng — PASS hết các cổng kiểm.'
    : onlyUnmeasured
      ? 'CHƯA xác nhận xong — còn cổng chưa đo được (không tính là FAIL).'
      : 'CHƯA sửa xong — còn cổng FAIL (xem chi tiết).';
  return `${head} ${lines.join(' ')}`;
}

// ---------- 3) fixDeformation ----------
export async function fixDeformation(ctx = {}) {
  const notes = [];
  const getPose = typeof ctx.getPose === 'function' ? ctx.getPose : null;
  const getRestPose = typeof ctx.getRestPose === 'function' ? ctx.getRestPose : null;
  let current = getPose ? await maybeAwait(getPose()) : null;
  let rest = getRestPose ? await maybeAwait(getRestPose()) : null;
  if (!current || !rest || poseEntries(current).length === 0 || poseEntries(rest).length === 0) {
    return {
      fixed: false, joints: [], gates: null,
      jointsBefore: [], deformedBefore: false, deformedAfter: false,
      fixedJoints: [], maxDeg: 0, meshMm: null, notes,
      reason: 'Chưa có model',
    };
  }
  const meshBefore = (typeof ctx.getMeshDeviationMm === 'function')
    ? await maybeAwait(ctx.getMeshDeviationMm()) : null;
  const before = detectDeformation({ current, rest, meshMm: meshBefore });

  // (1) reset về tư thế nghỉ — cùng ý nghĩa với Viewer.resetPose():
  // khôi phục position/quaternion đã snapshot lúc load (không zero bừa).
  if (typeof ctx.resetPose === 'function') await maybeAwait(ctx.resetPose());
  else notes.push('Không có resetPose — bỏ qua bước reset, chỉ căn khớp lệch.');

  // Đọc lại tư thế sau reset rồi mới đo (không tin mù là reset đã xong).
  current = getPose ? await maybeAwait(getPose()) : current;
  const meshAfterReset = (typeof ctx.getMeshDeviationMm === 'function')
    ? await maybeAwait(ctx.getMeshDeviationMm()) : null;
  let after = detectDeformation({ current, rest, meshMm: meshAfterReset });

  // (2) Căn lại từng khớp còn lệch về rest (qua setJointPose nếu trang có).
  const fixedJoints = [];
  if (after.deformed && after.joints.length) {
    if (typeof ctx.setJointPose === 'function') {
      for (const j of after.joints) {
        await maybeAwait(ctx.setJointPose(j.name, poseValue(rest, j.name)));
        fixedJoints.push(j.name);
      }
      current = getPose ? await maybeAwait(getPose()) : current;
      const meshAfterAlign = (typeof ctx.getMeshDeviationMm === 'function')
        ? await maybeAwait(ctx.getMeshDeviationMm()) : null;
      after = detectDeformation({ current, rest, meshMm: meshAfterAlign });
    } else {
      notes.push(
        `Không có setJointPose — chỉ resetPose được, còn lệch: ${after.joints.map((j) => `${j.name} ${j.deg}°`).join(', ')}. ` +
        'Trang cần truyền setJointPose để căn từng khớp.',
      );
    }
  }
  if (after.meshDeformed) {
    notes.push(`Mesh vẫn lệch ${after.meshMm} mm (ngưỡng ${MESH_DEFORM_MM} mm) — lệch mesh không sửa được bằng căn khớp, cần kiểm lại skin/bind.`);
  }

  // (3) Chạy lại neck-check / mapping / Test Rig qua ctx.
  const gates = await runGates(ctx);

  // (4) KHÔNG báo "đã sửa xong" khi gates còn FAIL: fixed=true chỉ khi
  // deformed=false sau sửa VÀ gates pass hết.
  const fixed = !after.deformed && gates.pass === true;
  let reason = null;
  if (after.deformed) reason = `Còn biến dạng sau sửa: ${after.joints.map((j) => `${j.name} ${j.deg}°`).join(', ')}${after.meshDeformed ? `; mesh lệch ${after.meshMm} mm` : ''}.`;
  else if (!gates.pass) {
    const failed = [];
    // VIDEOMOCAP-ALLPAGES 2026-12-01 (b): cổng chưa đo được (unmeasured)
    // không phải FAIL — không liệt kê vào danh sách cổng FAIL.
    if (!gates.testRig.pass && !gates.testRig.unmeasured) failed.push(`Test Rig ${gates.testRig.score ?? '?'} < ${TEST_RIG_MIN}`);
    if (!gates.mapping.pass && !gates.mapping.unmeasured) failed.push(`Mapping ${gates.mapping.pct ?? '?'}% < ${MAPPING_MIN_PCT}%`);
    if (!gates.neck.pass && !gates.neck.unmeasured) failed.push('Neck-check FAIL');
    // VIDEOMOCAP-ALLPAGES 2026-12-01 (b): poses chưa đo được thì không
    // phải cổng FAIL — không liệt kê vào đây (xem formatGatesSummary).
    if (!gates.poses.pass && !gates.poses.unmeasured) failed.push(`Poses ${gates.poses.passed}/${gates.poses.total}`);
    // VIDEOMOCAP-ALLPAGES 2026-12-01 (b): chỉ còn cổng chưa đo được (không
    // cổng nào FAIL thật) thì ghi rõ vậy, không ghi "còn cổng FAIL".
    if (failed.length) reason = `Tư thế đã về nghỉ nhưng còn cổng FAIL: ${failed.join('; ')}.`;
    else if (gates.unmeasured && gates.unmeasured.length) reason = `Tư thế đã về nghỉ; cổng chưa đo được: ${gates.unmeasured.join(', ')} — không tính là FAIL.`;
    // VIDEOMOCAP-ALLPAGES 2026-12-01 (b): neck chưa đo được thì không phải
    // FAIL hình học — không đẩy note này.
    if (!gates.neck.pass && !gates.neck.unmeasured) {
      notes.push('Neck-check FAIL là lỗi HÌNH HỌC cổ (thiếu đỉnh quanh cổ/đầu), không phải lỗi tư thế — dùng nút neck-autofix (computeNeckAutofix) để thêm hình học cổ, Rigbiendang không tự thêm geometry.');
    }
  }
  return {
    fixed, joints: after.joints, gates,
    jointsBefore: before.joints, deformedBefore: before.deformed,
    deformedAfter: after.deformed, fixedJoints,
    maxDeg: after.maxDeg, meshMm: after.meshMm, notes, reason,
  };
}

// ---------- 4) mountRigbiendangButton ----------
// DOM tối thiểu (chỉ phần mount này chạm DOM; core ở trên không DOM).
// Chạy được cả khi không có document thật: tạo stub element thuần object
// (harness Node dùng stub document qua container.ownerDocument).
function stubElement(tag) {
  const el = {
    tagName: String(tag).toUpperCase(),
    children: [],
    style: {},
    textContent: '',
    className: '',
    id: '',
    type: '',
    checked: false,
    disabled: false,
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

export function mountRigbiendangButton(container, adapters = {}) {
  if (!container || typeof container.appendChild !== 'function') {
    throw new Error('mountRigbiendangButton: container cần có appendChild (phần tử DOM hoặc stub).');
  }
  const doc = container.ownerDocument
    || (typeof document !== 'undefined' ? document : null);
  const create = (tag) => (doc && typeof doc.createElement === 'function'
    ? doc.createElement(tag) : stubElement(tag));

  const root = create('div');
  root.className = 'rigbiendang';
  if (root.setAttribute) root.setAttribute('data-rigbiendang', '1');

  const button = create('button');
  button.type = 'button';
  button.id = 'btn-rigbiendang';
  button.textContent = 'Rigbiendang';

  const note = create('span');
  note.className = 'rigbiendang-note';
  note.textContent = 'Sửa biến dạng';

  const label = create('label');
  label.className = 'rigbiendang-autogen';
  const checkbox = create('input');
  checkbox.type = 'checkbox';
  checkbox.id = 'chk-rigbiendang-autogen';
  const checkboxText = create('span');
  checkboxText.textContent = 'Tích vào Auto Gen';
  label.appendChild(checkbox);
  label.appendChild(checkboxText);

  const report = create('div');
  report.className = 'rigbiendang-report';
  report.id = 'rigbiendang-report';
  report.textContent = 'Chưa kiểm tra.';

  root.appendChild(button);
  root.appendChild(note);
  root.appendChild(label);
  root.appendChild(report);
  container.appendChild(root);

  let autoGenEnabled = false;
  let running = false;
  const setReport = (t) => { report.textContent = t; };

  async function runOnce() {
    if (running) return { status: 'busy' };
    running = true;
    button.disabled = true;
    setReport('Đang kiểm tra biến dạng…');
    try {
      const current = (typeof adapters.getPose === 'function')
        ? await maybeAwait(adapters.getPose()) : null;
      const rest = (typeof adapters.getRestPose === 'function')
        ? await maybeAwait(adapters.getRestPose()) : null;
      if (!current || !rest || poseEntries(current).length === 0) {
        setReport('Chưa có model — nhập nhân vật trước rồi bấm Rigbiendang.');
        return { status: 'no-model' };
      }
      const meshMm = (typeof adapters.getMeshDeviationMm === 'function')
        ? await maybeAwait(adapters.getMeshDeviationMm()) : null;
      const det = detectDeformation({ current, rest, meshMm });
      if (!det.deformed) {
        const gates = await runGates(adapters);
        setReport(
          `Không biến dạng — khớp lệch lớn nhất ${det.maxDeg.toFixed(1)}° (ngưỡng ${DEFORM_DEG}°)` +
          `${det.meshMm != null ? `, mesh lệch ${det.meshMm} mm (ngưỡng ${MESH_DEFORM_MM} mm)` : ''}. ` +
          formatGatesSummary(gates),
        );
        return { status: 'clean', detection: det, gates };
      }
      setReport(
        `Phát hiện biến dạng: ${det.joints.map((j) => `${j.name} ${j.deg}°`).join(', ')}` +
        `${det.meshDeformed ? `; mesh lệch ${det.meshMm} mm` : ''}. Đang sửa…`,
      );
      const res = await fixDeformation(adapters);
      setReport(formatFixReport(res));
      return { status: res.fixed ? 'fixed' : 'fix-incomplete', ...res };
    } catch (e) {
      const msg = `Rigbiendang lỗi: ${e && e.message ? e.message : e}`;
      setReport(msg);
      return { status: 'error', error: e };
    } finally {
      running = false;
      button.disabled = false;
    }
  }

  button.addEventListener('click', () => { void runOnce(); });
  checkbox.addEventListener('change', () => {
    // Công tắc CHỈ lưu trạng thái + báo cho trang, KHÔNG tự chạy Auto Gen.
    // Trang nối onAutoGenChange để đưa bước fixDeformation vào pipeline
    // Auto Gen của nó (vd. 1 step trong runSteps của autogen-progress.js:
    // { label: 'Rigbiendang: sửa biến dạng', run: () => fixDeformation(ctx) }).
    autoGenEnabled = !!checkbox.checked;
    if (typeof adapters.onAutoGenChange === 'function') {
      adapters.onAutoGenChange(autoGenEnabled);
    }
  });

  return {
    root, button, checkbox, report,
    run: runOnce,
    get autoGenEnabled() { return autoGenEnabled; },
    setAutoGenEnabled(v) {
      autoGenEnabled = !!v;
      checkbox.checked = autoGenEnabled;
      if (typeof adapters.onAutoGenChange === 'function') {
        adapters.onAutoGenChange(autoGenEnabled);
      }
    },
  };
}
