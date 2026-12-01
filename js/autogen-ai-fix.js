// autogen-ai-fix.js — ENGINE "AUTO AI" TỰ SỬA BIẾN DẠNG (kế hoạch theo luật đo được).
//
// TRUNG THỰC (bắt buộc, ghi ở header + mọi chuỗi hiển thị):
// "Tự sửa theo luật đo được, chạy ngay trong trình duyệt — không phải AI
// trên cloud, không gọi API ngoài."
// Engine này KHÔNG phải model AI trên cloud: nó chỉ đo lệch khớp / chạy
// các cổng kiểm đã có, tra bảng luật (nguyên nhân -> bước sửa) rồi áp dụng
// từng bước và đo lại. Không gọi API ngoài, không gửi dữ liệu đi đâu.
// (Kế thừa quy tắc nút RIG-AI trang basicAI đã ghi rõ không chạy UniRig thật.)
//
// KIẾN TRÚC (đã quyết): file MỚI riêng, KHÔNG sửa js/rigbiendang.js.
// js/rigbiendang.js đã kiểm chứng xong (69/0) nên giữ nguyên làm nền:
// engine này import detectDeformation + runGates + các ngưỡng từ đó, và
// chỉ thêm lớp lập kế hoạch / vòng lặp sửa / hủy / gắn nút.
//   - js/mapping.js: FORM_ROLE_TABLES, CREATURE_FORMS, autoMapByTopology,
//     autoMapMonster, autoMapQuadruped, autoMapForm (CHỈ ĐỌC bảng dạng).
//   - js/neck-autofix.js: computeNeckAutofix (chỉ dùng làm fallback khi
//     trang không đưa runNeckAutofix mà có positions+height+applyNeckGeometry).
//   - js/testrig-measure.js: POSES (tra label pose khi cổng poses chỉ trả id).
//   - js/autogen-progress.js: runSteps (chạy từng bước + Hủy thật),
//     stepLabel, stepPercent (CHỈ IMPORT để chạy bước + Hủy, không sửa).
//   - js/app.js: CHỈ ĐỌC (state/viewer module-scoped, không import được);
//     trang truyền mọi thứ qua ctx adapter, như rigbiendang.js.
// Core không DOM; chỉ renderPlan() chạm DOM tối thiểu (như mount() của
// rigbiendang.js). Không import viewer.js ('three') hay app.js.
//
// NGUYÊN NHÂN GỐC ĐÃ BIẾT (đo thật 2026-11-30): đổi clip không Stop làm
// Viewer.play() snapshot tư thế cũ vào clip mới (pose-bake) — Combo tay
// phải 116,4°, đùi trái 77,7°. Engine không dựa vào fix đó: nó tự đo,
// tự lập kế hoạch theo số đo, tự sửa, đo lại tới khi gates PASS.
//
// CONTRACT (builder tích hợp cuối dùng):
//   diagnoseToPlan(diagnosis, form, ctx?) -> {cause, causes, form,
//     formLabel, steps:[{id,label,action,cause,requires,available,note?,
//     joints?|poseId?}], notes, honesty}
//   autoFix(ctx, {onStep, signal, maxRounds=3, bar?}={}) -> Promise<{
//     fixed, rounds, steps:[{id,label,ok,detail,round}], gates,
//     unfixable:[{cause,reason}], cancelled}>
//   detectForm(ctx) -> form id ('human'|'monster2'|'quadruped'|'winged'|
//     'arms2'|'centaur'|'snake'|'spider'|'ghost'|'unknown')
//   renderPlan(container, plan) -> lines[] (chuỗi hiển thị kế hoạch)
//   formatAutoFixReport(res) -> string
//   attachAutoAi(mountResult, engineCtx) -> mountResult (run/runAutoAi mới)
//
// ctx (adapter của trang — mọi callback đều tùy chọn; thiếu thì plan ghi
// rõ "không làm được vì thiếu callback X", không bịa bước):
//   { getPose, getRestPose, getIdealPose?, resetPose, stopClip?,
//     setJointPose?, remap?, applyMapping?, rebind?, runNeckAutofix?,
//     applyNeckGeometry?, fixPose?, getMeshDeviationMm?,
//     runTestRig?, runMapping?, runNeckCheck?, testRigInput?, boneNames?,
//     bones?, positions?, height?, form?, afterClipChange?, causeHint?,
//     mapping?, onStatusUpdate? }
//   recheck không cần callback riêng: đo lại bằng detectDeformation +
//   runGates (qua callback đo đã có trong ctx).
import {
  detectDeformation,
  runGates,
  formatGatesSummary,
  DEFORM_DEG,
  MESH_DEFORM_MM,
  TEST_RIG_MIN,
  MAPPING_MIN_PCT,
} from './rigbiendang.js';
import {
  FORM_ROLE_TABLES,
  CREATURE_FORMS,
  autoMapByTopology,
  autoMapMonster,
  autoMapQuadruped,
  autoMapForm,
  getFormRoles,
} from './mapping.js';
import { computeNeckAutofix } from './neck-autofix.js';
import { POSES } from './testrig-measure.js';
import { runSteps, stepLabel, stepPercent } from './autogen-progress.js';

// Re-export cho builder tích hợp dùng chung một import point.
export {
  detectDeformation, runGates, formatGatesSummary,
  DEFORM_DEG, MESH_DEFORM_MM, TEST_RIG_MIN, MAPPING_MIN_PCT,
  FORM_ROLE_TABLES, CREATURE_FORMS, autoMapByTopology, autoMapMonster,
  autoMapQuadruped, autoMapForm, getFormRoles,
  computeNeckAutofix, POSES, runSteps, stepLabel, stepPercent,
};

// Câu trung thực — xuất hiện trong header file này, renderPlan() và
// formatAutoFixReport() (mọi chuỗi hiển thị do engine viết).
export const HONESTY_NOTE =
  'Tự sửa theo luật đo được, chạy ngay trong trình duyệt — không phải AI trên cloud, không gọi API ngoài';
export const HONESTY_SHORT = 'Luật đo được, chạy trong trình duyệt — không phải AI cloud';

export const CAUSES = [
  'pose-bake', 'joint-misplaced', 'skin-weight',
  'neck-fail', 'mapping-fail', 'pose-fail', 'clean', 'unknown',
  // AUTOGEN-POSROT (2026-12-01): rotation/position causes — measured by
  // js/autorig-armaxis.js (hingeAxisCheck / measureArmSwing),
  // js/autogen-locomotion.js (kind) and js/mocap-import.js (track table).
  // These are CODE bugs: the engine diagnoses them but cannot fix them at
  // runtime (see the 'none' steps in diagnoseToPlan).
  'loco-kind-missing', 'arm-axis', 'hinge-roll', 'retarget-track-loss',
];

export const CAUSE_LABELS = {
  'pose-bake': 'Pose-bake (tư thế clip cũ bị "nướng" vào clip mới)',
  'joint-misplaced': 'Khớp sai vị trí (tư thế nghỉ lệch tỉ lệ dạng cơ thể)',
  'skin-weight': 'Skin weight lệch (Test Rig deformation thấp / edge stretch cao)',
  'neck-fail': 'Neck-check FAIL (thiếu hình học quanh cổ/đầu)',
  'mapping-fail': 'Mapping FAIL (map xương thiếu, dưới 80%)',
  'pose-fail': 'Pose Test Rig FAIL (từng pose cụ thể)',
  // AUTOGEN-POSROT (2026-12-01) — xem thêm key i18n autogenPosrot.cause.*.
  'loco-kind-missing': 'Clip Locomotion thiếu kind (khuỷu không được tiêm)',
  'arm-axis': 'Trục vung tay sai (clip xoay sai trục)',
  'hinge-roll': 'Trục bản lề lệch (roll nghỉ sai, |dot| < 0,9995)',
  'retarget-track-loss': 'Retarget mất track rotation (khuỷu/gối/bàn chân không phát)',
  clean: 'Không biến dạng',
  unknown: 'Chưa xác định được nguyên nhân từ số đo',
};

export const FORM_LABELS = {
  human: 'Người 2 chân 2 tay',
  monster2: 'Quái 2 chân',
  quadruped: 'Thú 4 chân',
  winged: 'Quái có cánh',
  arms2: 'Quái 4 tay',
  centaur: 'Nhân mã',
  snake: 'Quái rắn',
  spider: 'Quái nhện 8 chân',
  ghost: 'Ma bay (không chân)',
  unknown: 'Chưa xác định dạng',
};

// Alias tên dạng -> id chuẩn trong FORM_ROLE_TABLES (trang có thể đưa
// 'monster-biped', 'quad', '4 tay'... đều quy về một id).
const FORM_ALIASES = {
  human: ['human', 'nguoi', 'người', 'biped', 'humanoid', 'mixamo', 'standard', 'nguoi-2-chan'],
  monster2: ['monster2', 'monster2leg', 'monster-biped', 'monster', 'quai-2-chan', 'quai2chan'],
  quadruped: ['quadruped', 'quad', 'four-legged', 'thu-4-chan', 'thu4chan', 'soidown', 'wolf'],
  winged: ['winged', 'wing', 'co-canh', 'cocanh'],
  arms2: ['arms2', 'four-arms', 'fourarms', '4-tay', '4tay', 'second-arms'],
  centaur: ['centaur', 'nhan-ma', 'nhanma'],
  snake: ['snake', 'ran', 'serpent'],
  spider: ['spider', 'nhen', 'nhện'],
  ghost: ['ghost', 'ma-bay', 'mabay', 'ma'],
};

export function normalizeForm(form) {
  if (typeof form !== 'string') return 'unknown';
  const f = form.trim().toLowerCase();
  if (FORM_ROLE_TABLES[f]) return f;
  for (const [id, aliases] of Object.entries(FORM_ALIASES)) {
    if (aliases.includes(f)) return id;
  }
  return 'unknown';
}

function maybeAwait(v) {
  return v && typeof v.then === 'function' ? v : Promise.resolve(v);
}

function stripBonePrefix(name) {
  return String(name)
    .replace(/^Model(?=mixamorig:?)/, '')
    .replace(/^mixamorig:?/, '');
}

// ---------- detectForm ----------
// Ưu tiên: ctx.form (trang đưa) -> dấu hiệu riêng từng dạng trong tên
// xương (đuôi/cánh/chân trước ngựa/chân nhện...) -> chấm điểm alias theo
// FORM_ROLE_TABLES. Không đoán được -> 'unknown' + dùng bước sửa chung an
// toàn (resetPose + gates), KHÔNG áp cách sửa của người lên thú.
export function detectForm(ctx = {}) {
  if (ctx && typeof ctx.form === 'string' && ctx.form.trim()) {
    const norm = normalizeForm(ctx.form);
    // Trang đưa tên dạng lạ (không có trong bảng) -> 'unknown', không đoán.
    if (norm !== 'unknown') return norm;
    return 'unknown';
  }
  const names = [];
  if (Array.isArray(ctx?.boneNames)) names.push(...ctx.boneNames);
  if (Array.isArray(ctx?.bones)) {
    for (const b of ctx.bones) if (b && b.name) names.push(b.name);
  }
  const mapping = ctx?.mapping;
  if (mapping && typeof mapping === 'object') {
    const map = mapping.map && typeof mapping.map === 'object' ? mapping.map : mapping;
    for (const v of Object.values(map)) if (typeof v === 'string') names.push(v);
  }
  if (!names.length) return 'unknown';
  const stripped = names.map((n) => stripBonePrefix(n));
  const has = (re) => stripped.some((n) => re.test(n));
  // Dấu hiệu riêng (kiểm trước vì alias người/thú trùng nhau nhiều):
  if (has(/^Leg[1-8][_ ]?(Coxa|Hip|Femur|Knee)/i) || has(/^leg[1-8]_(coxa|hip)/)) return 'spider';
  if (has(/^(WingShoulder|WingElbow|WingTip|Wing)[_ ]?[LR]?$/i) || has(/^wing_(shoulder|elbow|tip)/i)) return 'winged';
  if (has(/^(Shoulder2|SecondShoulder|Arm2)[_ ]?[LR]?$/i) || has(/^upperarm2_/i)) return 'arms2';
  if (has(/^HorseSpine/i) || has(/^horse_spine/i)) return 'centaur';
  if (has(/^(FrontUpper|HindUpper|FrontPaw|HindPaw)_[LR]$/)
    || has(/^thigh\.F[LR]$/) || has(/^thigh\.H[LR]$/)) return 'quadruped';
  if (has(/^Spine0[1-8]$/)) {
    // Chuỗi 8 đốt sống + không có chân -> rắn; có chân thì không phải rắn.
    const hasLegs = has(/(Thigh|UpLeg|Arm|Leg)[LR]?$/) || has(/^(Left|Right)(Arm|UpLeg)/);
    if (!hasLegs) return 'snake';
  }
  const hasTail = has(/^Tail0?[123]$/i) || has(/^tail_[0-9]/i);
  // Chấm điểm alias theo từng bảng dạng (tên khớp đúng là bằng chứng).
  const aliasSets = {};
  for (const [formId, roles] of Object.entries(FORM_ROLE_TABLES)) {
    const set = new Set();
    for (const r of roles) for (const a of (r.aliases || [])) set.add(a);
    aliasSets[formId] = set;
  }
  let best = null, bestScore = 0;
  for (const [formId, set] of Object.entries(aliasSets)) {
    let score = 0;
    for (const n of stripped) if (set.has(n)) score++;
    if (score > bestScore) { bestScore = score; best = formId; }
  }
  // Đuôi + đủ vai trò người -> quái 2 chân (bảng monster2 = người + đuôi).
  if (hasTail && bestScore >= 5) return 'monster2';
  if (best && bestScore >= 3) return best;
  return 'unknown';
}

// ---------- diagnoseToPlan ----------
// Phân loại nguyên nhân THEO SỐ ĐO (không đoán mò):
//   pose-bake: afterClipChange=true, hoặc >=2 khớp lệch cùng chiều xoay
//     (delta cùng trục cùng dấu), hoặc >=2 khớp lệch mà không có thông tin
//     trục (mặc định theo nguyên nhân gốc đã đo thật: đổi clip nướng tư
//     thế cũ vào nhiều khớp cùng lúc — ghi rõ là suy theo số khớp).
//   joint-misplaced: tư thế nghỉ bản thân lệch (diagnosis.restJoints có
//     khớp lệch), hoặc chỉ 1 khớp lệch.
//   skin-weight: Test Rig detail có weights/stretch fail (weightMaxDev >
//     0.01, stretchP95 > 3, stretchMax > 10, unweightedFrac > 0.01), hoặc
//     mesh lệch > 50mm mà không có khớp nào lệch (lệch mesh không sửa
//     được bằng căn khớp).
//   neck-fail: cổng neck FAIL (đo được, không phải unmeasured).
//   mapping-fail: mapping < 80% (đo được).
//   pose-fail: từng pose trong gates.poses.failed (liệt kê đúng pose đó).
// diagnosis.cause (nếu trang đã đo sẵn) được tôn trọng khi thuộc CAUSES.
function testRigDetail(gates) {
  const d = gates?.testRig?.detail;
  if (d && typeof d === 'object') return d;
  const raw = gates?.testRig?.raw;
  if (raw && typeof raw === 'object') return raw;
  return null;
}

function skinWeightEvidence(gates, diagnosis) {
  if (diagnosis && diagnosis.skinWeight === true) return 'trang báo skin-weight lệch';
  const d = testRigDetail(gates);
  if (!d) return null;
  if (Array.isArray(d.tests)) {
    const bad = d.tests.filter((t) => !t.passed && ['weights', 'unweighted', 'stretch-p95', 'stretch-max'].includes(t.id));
    if (bad.length) return `Test Rig: ${bad.map((t) => t.label).join(', ')} FAIL`;
  }
  if (typeof d.weightMaxDev === 'number' && d.weightMaxDev > 0.01) return `weightMaxDev ${d.weightMaxDev} > 0.01`;
  if (typeof d.unweightedFrac === 'number' && d.unweightedFrac > 0.01) return `unweightedFrac ${d.unweightedFrac} > 0.01`;
  if (typeof d.stretchP95 === 'number' && d.stretchP95 > 3) return `stretchP95 ${d.stretchP95} > 3`;
  if (typeof d.stretchMax === 'number' && d.stretchMax > 10) return `stretchMax ${d.stretchMax} > 10`;
  return null;
}

// Trục lệch chủ đạo của một khớp (nếu diagnosis.joints có delta [x,y,z]).
function dominantAxis(joint) {
  const d = joint.delta || joint.diff || null;
  if (!Array.isArray(d) || d.length < 3) return null;
  let axis = 0, best = 0;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) > best) { best = Math.abs(d[i]); axis = i; }
  }
  if (best < 1e-9) return null;
  return { axis, sign: Math.sign(d[axis]) };
}

function classifyJointCause(diagnosis) {
  const joints = diagnosis.joints || [];
  if (!joints.length) return null;
  if (diagnosis.afterClipChange === true) return { cause: 'pose-bake', why: 'lệch xuất hiện sau khi đổi clip' };
  if (Array.isArray(diagnosis.restJoints) && diagnosis.restJoints.length > 0) {
    return { cause: 'joint-misplaced', why: 'tư thế nghỉ bản thân đã lệch so với tỉ lệ dạng cơ thể' };
  }
  const withAxis = joints.map((j) => ({ j, ax: dominantAxis(j) })).filter((x) => x.ax);
  if (withAxis.length >= 2) {
    const first = withAxis[0].ax;
    const sameDir = withAxis.every((x) => x.ax.axis === first.axis && x.ax.sign === first.sign);
    if (sameDir) return { cause: 'pose-bake', why: `${withAxis.length} khớp lệch cùng chiều xoay (trục ${['X', 'Y', 'Z'][first.axis]} ${first.sign > 0 ? '+' : '-'}) như tư thế clip trước` };
  }
  if (joints.length >= 2) {
    return { cause: 'pose-bake', why: `${joints.length} khớp lệch cùng lúc (không có thông tin trục — suy theo số khớp lệch, theo nguyên nhân gốc đã đo thật)` };
  }
  return { cause: 'joint-misplaced', why: 'chỉ 1 khớp lệch — khớp sai vị trí, không phải pose-bake cả người' };
}

function poseLabelOf(poseId) {
  const p = POSES.find((x) => x.id === poseId);
  return p ? p.label : poseId;
}

// requires: tên callback ctx phải có để làm được bước này. Khi ctx được
// đưa vào, bước thiếu callback được đánh available=false + note ghi rõ.
const STEP_CALLBACK = {
  resetPose: 'resetPose',
  alignJoints: 'setJointPose',
  remap: 'remap',
  neckAutofix: 'runNeckAutofix',
  rebind: 'rebind',
  fixPose: 'fixPose',
  recheck: null, // đo lại — không cần callback sửa, chỉ cần callback đo đã có
  none: null,
};

function hasCallback(ctx, action) {
  if (!ctx) return true; // không có ctx để kiểm -> giả định có, ghi requires để trang biết
  if (action === 'remap') {
    return typeof ctx.remap === 'function'
      || typeof ctx.applyMapping === 'function'
      || (Array.isArray(ctx.boneNames) && typeof ctx.setMapping === 'function');
  }
  if (action === 'neckAutofix') {
    return typeof ctx.runNeckAutofix === 'function'
      || (typeof ctx.applyNeckGeometry === 'function'
        && Array.isArray(ctx.positions) && ctx.height > 0);
  }
  if (action === 'alignJoints') {
    return typeof ctx.setJointPose === 'function' || typeof ctx.resetPose === 'function';
  }
  const cb = STEP_CALLBACK[action];
  if (!cb) return true;
  return typeof ctx[cb] === 'function';
}

function remapLabel(form) {
  switch (form) {
    case 'quadruped':
      return 'Map lại 4 chân theo bảng thú (autoMapQuadruped) — KHÔNG dùng bảng tay người';
    case 'monster2':
      return 'Map lại: vai trò người theo cây xương + đuôi theo tên (autoMapMonster)';
    case 'human':
      return 'Map lại xương theo tên + cây xương (autoMapByTopology)';
    case 'unknown':
      return 'Map lại xương theo tên (autoMap) — chưa xác định dạng nên chỉ map bảng người chung';
    default:
      return `Map lại theo bảng dạng ${FORM_LABELS[form] || form} (autoMapForm)`;
  }
}

export function diagnoseToPlan(diagnosis = {}, form = 'unknown', ctx = null) {
  const formId = normalizeForm(form);
  const formLabel = FORM_LABELS[formId] || formId;
  const gates = diagnosis.gates || null;
  const joints = Array.isArray(diagnosis.joints) ? diagnosis.joints : [];
  const meshMm = typeof diagnosis.meshMm === 'number' ? diagnosis.meshMm : null;
  const causes = [];
  const whyByCause = {};

  // 1) Nguyên nhân từ khớp lệch.
  const jointCause = classifyJointCause(diagnosis);
  if (jointCause) { causes.push(jointCause.cause); whyByCause[jointCause.cause] = jointCause.why; }
  // diagnosis.cause do trang đo sẵn (tôn trọng, đưa lên đầu nếu hợp lệ).
  if (typeof diagnosis.cause === 'string' && CAUSES.includes(diagnosis.cause)
    && diagnosis.cause !== 'clean' && diagnosis.cause !== 'unknown'
    && !causes.includes(diagnosis.cause)) {
    causes.unshift(diagnosis.cause);
    whyByCause[diagnosis.cause] = 'trang đã đo sẵn nguyên nhân này';
  }
  // 2) Mapping.
  const mappingFail = gates?.mapping && gates.mapping.pass === false && !gates.mapping.unmeasured;
  if (mappingFail) {
    causes.push('mapping-fail');
    whyByCause['mapping-fail'] = `mapping ${gates.mapping.pct ?? '?'}% < ${MAPPING_MIN_PCT}%`;
  }
  // 3) Neck (thú 4 chân: kiểm tra cổ kiểu người không áp dụng — vẫn ghi
  // nguyên nhân nhưng bước sửa là "không áp dụng", xem dưới).
  const neckFail = gates?.neck && gates.neck.pass === false && !gates.neck.unmeasured;
  if (neckFail) {
    causes.push('neck-fail');
    whyByCause['neck-fail'] = formId === 'quadruped'
      ? 'cổng neck FAIL nhưng kiểm tra cổ kiểu người không áp dụng cho thân ngang 4 chân'
      : `neck-check FAIL (${gates.neck.detail?.error || 'thiếu hình học quanh cổ/đầu'})`;
  }
  // 4) Skin weight.
  const skinWhy = skinWeightEvidence(gates, diagnosis);
  if (skinWhy) { causes.push('skin-weight'); whyByCause['skin-weight'] = skinWhy; }
  if (meshMm != null && meshMm > MESH_DEFORM_MM && !joints.length && !causes.includes('skin-weight')) {
    causes.push('skin-weight');
    whyByCause['skin-weight'] = `mesh lệch ${meshMm} mm (ngưỡng ${MESH_DEFORM_MM} mm) mà không có khớp nào lệch — lệch mesh không sửa được bằng căn khớp`;
  }
  // 5) Từng pose fail.
  const failedPoses = (!gates?.poses?.unmeasured && Array.isArray(gates?.poses?.failed))
    ? gates.poses.failed : [];
  if (failedPoses.length) {
    causes.push('pose-fail');
    whyByCause['pose-fail'] = `pose fail: ${failedPoses.map((f) => f.label || f.id).join(', ')}`;
  }
  // 6) Rotation/position (AUTOGEN-POSROT 2026-12-01): measured rotation
  // evidence the page passes in diagnosis.rotation. These are CODE bugs,
  // not runtime-fixable: the engine lists each cause + the exact file to
  // fix as a 'none' step below (same pattern as the quadruped-neck case)
  // and never pretends resetPose/rebind can fix them.
  //   rotation: { kindMissing, kindMissingDetail, armAxisIssues[],
  //     hingeDots: [{joint, dot}], droppedMotionChannels: [{bone, ampDeg}] }
  const ROT_FIX_NOTE = {
    'loco-kind-missing': 'Sửa gốc: generateLocomotionClip phải trả kind (js/autogen-locomotion.js) — key i18n autogenPosrot.fix.locoKindMissing.',
    'arm-axis': 'Sửa gốc: đo lại trục bằng detectArmAxes trên file thật (js/ba-real.js) — key i18n autogenPosrot.fix.armAxis.',
    'hinge-roll': 'Sửa gốc: chạy fixArmRoll cho rig nhập (js/autorig-armaxis.js) — ngưỡng |dot| 0,9995, key i18n autogenPosrot.fix.hingeRoll.',
    'retarget-track-loss': 'Sửa gốc: thêm key phát cho khuỷu/gối/bàn chân (js/mocap-import.js, PLAYBACK_ROLES) — key i18n autogenPosrot.fix.retargetTrackLoss.',
  };
  const rot = diagnosis.rotation && typeof diagnosis.rotation === 'object' ? diagnosis.rotation : null;
  if (rot) {
    if (rot.kindMissing === true && !causes.includes('loco-kind-missing')) {
      causes.push('loco-kind-missing');
      whyByCause['loco-kind-missing'] = rot.kindMissingDetail
        || 'clip Locomotion không có kind ở cấp cao nhất nên adaptClipToRig bỏ qua tiêm khuỷu';
    }
    if (Array.isArray(rot.armAxisIssues) && rot.armAxisIssues.length && !causes.includes('arm-axis')) {
      causes.push('arm-axis');
      whyByCause['arm-axis'] = rot.armAxisIssues.join('; ');
    }
    const lowDots = Array.isArray(rot.hingeDots)
      ? rot.hingeDots.filter((h) => h && typeof h.dot === 'number' && h.dot < 0.9995) : [];
    if (lowDots.length && !causes.includes('hinge-roll')) {
      causes.push('hinge-roll');
      const worst = lowDots.reduce((a, b) => (a.dot <= b.dot ? a : b));
      whyByCause['hinge-roll'] = `${lowDots.length} khớp có |dot| trục bản lề < 0,9995 (tệ nhất ${worst.joint || '?'} ${worst.dot}) — trôi ngang ~ L·sin(lệch trục)`;
    }
    const dropped = Array.isArray(rot.droppedMotionChannels)
      ? rot.droppedMotionChannels.filter((c) => c && typeof c.ampDeg === 'number' && c.ampDeg > 1) : [];
    if (dropped.length && !causes.includes('retarget-track-loss')) {
      causes.push('retarget-track-loss');
      whyByCause['retarget-track-loss'] = `mất track rotation có chuyển động thật: ${dropped.map((c) => `${c.bone} ${c.ampDeg}°`).join(', ')} (không có key phát trong mô hình 7-key)`;
    }
  }

  const deformed = diagnosis.deformed === true || joints.length > 0
    || (meshMm != null && meshMm > MESH_DEFORM_MM)
    || (gates && gates.pass === false);
  if (!causes.length) {
    const cause = deformed ? 'unknown' : 'clean';
    return {
      cause, causes: cause === 'clean' ? [] : ['unknown'], form: formId, formLabel,
      steps: cause === 'clean' ? [] : [{
        id: 'reset-pose', label: 'Reset tư thế về tư thế nghỉ (bước chung an toàn)', action: 'resetPose',
        cause: 'unknown', requires: 'resetPose', available: hasCallback(ctx, 'resetPose'),
        note: 'Chưa xác định được nguyên nhân từ số đo — chỉ reset chung, không áp cách sửa riêng của dạng nào.',
      }, {
        id: 'recheck', label: 'Đo lại: detectDeformation + chạy lại 4 cổng kiểm', action: 'recheck',
        cause: 'unknown', requires: null, available: true,
      }],
      notes: deformed
        ? ['Không đủ số đo để phân loại nguyên nhân — chỉ làm bước chung an toàn, phần còn lại ghi vào unfixable sau khi chạy.']
        : ['Không biến dạng, các cổng PASS — không cần sửa.'],
      honesty: HONESTY_NOTE,
    };
  }

  // Thứ tự sửa: khử pose-bake trước (reset), rồi căn khớp theo tỉ lệ dạng,
  // rồi map lại, rồi cổ, rồi bind lại, rồi sửa từng pose fail, cuối cùng đo lại.
  // Rotation causes (AUTOGEN-POSROT) xếp cuối: chúng cần sửa code, không
  // sửa được bằng bước runtime — xem bước 'none' ở dưới.
  const ORDER = ['pose-bake', 'joint-misplaced', 'mapping-fail', 'neck-fail', 'skin-weight', 'pose-fail',
    'loco-kind-missing', 'arm-axis', 'hinge-roll', 'retarget-track-loss'];
  const ordered = [...causes].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
  const steps = [];
  const notes = [];
  const pushStep = (step) => {
    const available = step.action === 'none' ? false : hasCallback(ctx, step.action);
    step.available = available;
    if (!available && step.action !== 'none') {
      step.note = `không làm được vì thiếu callback ${STEP_CALLBACK[step.action] || step.action}`;
      notes.push(`Bước "${step.label}" ${step.note}.`);
    }
    steps.push(step);
  };

  if (ordered.includes('pose-bake')) {
    pushStep({
      id: 'reset-pose',
      label: 'Reset tư thế về nghỉ + snapshot lại (khử tư thế clip cũ bị "nướng" vào)',
      action: 'resetPose', cause: 'pose-bake', requires: 'resetPose', joints,
    });
    if (joints.length) {
      pushStep({
        id: 'align-joints',
        label: `Căn lại khớp còn lệch về tư thế nghỉ (${joints.map((j) => `${j.name} ${j.deg}°`).join(', ')})`,
        action: 'alignJoints', cause: 'pose-bake', requires: 'setJointPose', joints,
      });
    }
  }
  if (ordered.includes('joint-misplaced')) {
    if (!ordered.includes('pose-bake')) {
      pushStep({
        id: 'reset-pose',
        label: 'Reset tư thế về nghỉ trước khi căn khớp',
        action: 'resetPose', cause: 'joint-misplaced', requires: 'resetPose', joints,
      });
    }
    pushStep({
      id: 'align-joints',
      label: `Căn khớp theo tỉ lệ dạng cơ thể (${formLabel}) — mục tiêu: tư thế nghỉ chuẩn (ctx.getIdealPose nếu trang có, không thì tư thế nghỉ đã lưu)`,
      action: 'alignJoints', cause: 'joint-misplaced', requires: 'setJointPose', joints,
    });
  }
  if (ordered.includes('mapping-fail')) {
    pushStep({
      id: 'remap',
      label: `${remapLabel(formId)} — bảng ${formLabel} (${(getFormRoles(formId).roles || []).length} vai trò)`,
      action: 'remap', cause: 'mapping-fail', requires: 'remap',
    });
  }
  if (ordered.includes('neck-fail')) {
    if (formId === 'quadruped') {
      steps.push({
        id: 'neck-not-applicable', label: 'Neck-check kiểu người KHÔNG áp dụng cho thú 4 chân — chuyển sang dạng thú, không sửa cổ kiểu người',
        action: 'none', cause: 'neck-fail', requires: null, available: false,
        note: 'không làm được vì kiểm tra cổ kiểu người không áp dụng cho thân ngang 4 chân (xem uprightCheck trong neck-autofix.js)',
      });
      notes.push('Neck-check kiểu người không áp dụng cho thú 4 chân — không sửa cổ kiểu người.');
    } else {
      pushStep({
        id: 'neck-autofix',
        label: `Neck autofix theo tỉ lệ chiều cao (${formLabel}) — thêm hình học cổ/đầu ẩn trong mesh`,
        action: 'neckAutofix', cause: 'neck-fail', requires: 'runNeckAutofix',
      });
    }
  }
  if (ordered.includes('skin-weight')) {
    pushStep({
      id: 'rebind',
      label: 'Bind lại skin weights (rebind) — khớp đã đúng nhưng mesh vẫn lệch',
      action: 'rebind', cause: 'skin-weight', requires: 'rebind',
    });
  }
  if (ordered.includes('pose-fail')) {
    for (const f of failedPoses) {
      const poseId = f.id || f.label;
      pushStep({
        id: `fix-pose-${poseId}`,
        label: `Sửa đúng tư thế fail: ${poseLabelOf(poseId)}${f.reason ? ` (${f.reason})` : ''}`,
        action: 'fixPose', cause: 'pose-fail', requires: 'fixPose', poseId,
        poseLabel: poseLabelOf(poseId),
      });
    }
  }
  // Rotation causes (AUTOGEN-POSROT): code-level fixes only. Each gets a
  // 'none' step (available=false + note naming the exact file/function),
  // exactly like the quadruped neck-not-applicable step — the engine
  // diagnoses them but never claims a runtime step can fix them.
  for (const c of ordered) {
    if (!ROT_FIX_NOTE[c]) continue;
    steps.push({
      id: `rot-fix-${c}`,
      label: `Sửa gốc (code): ${CAUSE_LABELS[c]}`,
      action: 'none', cause: c, requires: null, available: false,
      note: ROT_FIX_NOTE[c],
    });
    notes.push(`${CAUSE_LABELS[c]} — ${ROT_FIX_NOTE[c]}`);
  }
  // Bước đo lại luôn có cuối kế hoạch (autoFix thực hiện đo lại sau mỗi
  // bước sửa; bước này chỉ để hiển thị + không chạy qua runSteps).
  steps.push({
    id: 'recheck', label: 'Đo lại: detectDeformation + chạy lại 4 cổng kiểm',
    action: 'recheck', cause: ordered[0], requires: null, available: true,
  });

  return {
    cause: ordered[0],
    causes: ordered,
    why: Object.fromEntries(ordered.map((c) => [c, whyByCause[c] || CAUSE_LABELS[c]])),
    form: formId,
    formLabel,
    steps,
    notes,
    honesty: HONESTY_NOTE,
  };
}

// ---------- đo lại (detect + gates) ----------
async function measureNow(ctx) {
  const getPose = typeof ctx.getPose === 'function' ? ctx.getPose : null;
  const getRestPose = typeof ctx.getRestPose === 'function' ? ctx.getRestPose : null;
  const current = getPose ? await maybeAwait(getPose()) : null;
  const rest = getRestPose ? await maybeAwait(getRestPose()) : null;
  if (!current || !rest || Object.keys(current).length === 0 || Object.keys(rest).length === 0) {
    return null; // chưa có model
  }
  const meshMm = (typeof ctx.getMeshDeviationMm === 'function')
    ? await maybeAwait(ctx.getMeshDeviationMm()) : null;
  const detection = detectDeformation({ current, rest, meshMm });
  const gates = await runGates(ctx);
  return { detection, gates };
}

// ---------- thực thi một bước sửa ----------
async function executeStepAction(step, ctx) {
  switch (step.action) {
    case 'resetPose': {
      let detail = '';
      if (typeof ctx.stopClip === 'function') {
        await maybeAwait(ctx.stopClip());
        detail = 'Đã dừng clip đang phát + ';
      }
      await maybeAwait(ctx.resetPose());
      return { ok: true, detail: `${detail}Đã reset tư thế về tư thế nghỉ` };
    }
    case 'alignJoints': {
      const target = (typeof ctx.getIdealPose === 'function')
        ? await maybeAwait(ctx.getIdealPose())
        : (typeof ctx.getRestPose === 'function' ? await maybeAwait(ctx.getRestPose()) : null);
      if (!target) return { ok: false, detail: 'không làm được vì thiếu tư thế mục tiêu (getIdealPose/getRestPose)' };
      if (typeof ctx.setJointPose === 'function') {
        const done = [];
        for (const j of (step.joints || [])) {
          const v = target[j.name];
          if (v === undefined) continue;
          await maybeAwait(ctx.setJointPose(j.name, v));
          done.push(j.name);
        }
        return { ok: done.length > 0, detail: done.length ? `Đã căn ${done.length} khớp: ${done.join(', ')}` : 'không căn được khớp nào (tư thế mục tiêu thiếu khớp)' };
      }
      // Không có setJointPose nhưng có resetPose: reset là cách căn duy nhất.
      if (typeof ctx.resetPose === 'function') {
        await maybeAwait(ctx.resetPose());
        return { ok: true, detail: 'Không có setJointPose — đã reset về tư thế nghỉ thay cho căn từng khớp' };
      }
      return { ok: false, detail: 'không làm được vì thiếu callback setJointPose' };
    }
    case 'remap': {
      const formId = normalizeForm(step.form || ctx.form || detectForm(ctx));
      let res = null;
      if (typeof ctx.remap === 'function') {
        res = await maybeAwait(ctx.remap({ form: formId }));
      } else if (typeof ctx.applyMapping === 'function') {
        res = autoMapForm(formId, ctx.boneNames || []);
        await maybeAwait(ctx.applyMapping(res));
      } else if (Array.isArray(ctx.boneNames) && typeof ctx.setMapping === 'function') {
        if (formId === 'quadruped') res = autoMapQuadruped(ctx.boneNames);
        else if (formId === 'monster2' && Array.isArray(ctx.bones)) res = autoMapMonster(ctx.boneNames, ctx.bones);
        else if (formId === 'monster2') res = autoMapMonster(ctx.boneNames);
        else if (formId === 'human' && Array.isArray(ctx.bones)) res = autoMapByTopology(ctx.bones);
        else res = autoMapForm(formId, ctx.boneNames);
        await maybeAwait(ctx.setMapping(res));
      } else {
        return { ok: false, detail: 'không làm được vì thiếu callback remap' };
      }
      const summary = res && typeof res.summary === 'string' ? res.summary
        : (res && typeof res.coverage === 'number' ? `${Math.round(res.coverage * 100)}% roles mapped` : 'đã map lại');
      return { ok: true, detail: `Đã map lại (${formId}): ${summary}` };
    }
    case 'neckAutofix': {
      if (typeof ctx.runNeckAutofix === 'function') {
        const r = await maybeAwait(ctx.runNeckAutofix());
        if (r && r.ok === false) {
          return { ok: false, detail: `neck autofix từ chối: ${r.status || ''} ${r.reason || ''}`.trim() };
        }
        return { ok: true, detail: `Đã chạy neck autofix${r && r.status ? ` (${r.status})` : ''}` };
      }
      if (typeof ctx.applyNeckGeometry === 'function' && Array.isArray(ctx.positions) && ctx.height > 0) {
        const r = computeNeckAutofix(ctx.positions, ctx.height, { bodyForm: normalizeForm(ctx.form || detectForm(ctx)) });
        if (!r.ok) return { ok: false, detail: `neck autofix từ chối: ${r.status} — ${r.reason || ''}` };
        await maybeAwait(ctx.applyNeckGeometry(r));
        return { ok: true, detail: `Đã thêm hình học cổ/đầu (${r.addedVerts} đỉnh)` };
      }
      return { ok: false, detail: 'không làm được vì thiếu callback runNeckAutofix' };
    }
    case 'rebind': {
      // Như neckAutofix: callback trả {ok:false} (vd rig nhập sẵn không có
      // khớp generate để bind lại) thì ghi fail thật, không báo ok bịa.
      const r = await maybeAwait(ctx.rebind());
      if (r && r.ok === false) {
        return { ok: false, detail: r.reason || r.detail || 'không bind lại được skin weights' };
      }
      return { ok: true, detail: (r && r.detail) || 'Đã bind lại skin weights' };
    }
    case 'fixPose': {
      // Như neckAutofix: callback trả {ok:false} (vd sửa pose cần refit
      // khớp + skin mà trang không có máy refit) thì ghi fail thật.
      const r = await maybeAwait(ctx.fixPose(step.poseId));
      if (r && r.ok === false) {
        return { ok: false, detail: r.reason || r.detail || `không sửa được tư thế ${step.poseLabel || step.poseId}` };
      }
      return { ok: true, detail: (r && r.detail) || `Đã sửa tư thế ${step.poseLabel || step.poseId}` };
    }
    case 'recheck':
      return { ok: true, detail: 'Đã đo lại' };
    default:
      return { ok: false, detail: `không làm được vì bước "${step.id}" không có hành động thực thi` };
  }
}

// ---------- autoFix ----------
// Vòng lặp: đo -> lập kế hoạch -> áp dụng từng bước (mỗi bước đo lại) ->
// còn biến dạng thì lập kế hoạch lại, tối đa maxRounds vòng, dừng sớm khi
// gates PASS. KHÔNG BAO GIỜ báo fixed=true khi gates còn FAIL.
export async function autoFix(ctx = {}, { onStep = null, signal = null, maxRounds = 3, bar = null } = {}) {
  const stepsLog = [];
  const unfixable = [];
  const addUnfixable = (cause, reason) => {
    if (!unfixable.some((u) => u.cause === cause && u.reason === reason)) {
      unfixable.push({ cause, reason });
    }
  };
  const isCancelled = () => !!(signal && signal.aborted);

  const first = await measureNow(ctx);
  if (!first) {
    return {
      fixed: false, rounds: 0, steps: [], gates: null, unfixable: [
        { cause: 'no-model', reason: 'Chưa có model — nhập nhân vật trước rồi bấm Rigbiendang.' },
      ], cancelled: false, honesty: HONESTY_NOTE,
    };
  }
  let { detection, gates } = first;
  if (!detection.deformed && gates.pass === true) {
    return {
      fixed: true, rounds: 0, steps: [], gates, unfixable: [],
      cancelled: false, honesty: HONESTY_NOTE,
    };
  }

  let roundsDone = 0;
  let fixed = false;
  let lastPlan = null;
  for (let round = 1; round <= maxRounds; round++) {
    if (isCancelled()) {
      return {
        fixed: false, rounds: roundsDone, steps: stepsLog, gates, cancelled: true,
        unfixable: [{ cause: 'cancelled', reason: `Đã hủy ở bước 1 — chưa chạy bước nào ở vòng ${round}.` }],
        honesty: HONESTY_NOTE,
      };
    }
    const form = detectForm(ctx);
    const diagnosis = {
      deformed: detection.deformed,
      joints: detection.joints,
      meshMm: detection.meshMm,
      gates,
      afterClipChange: ctx.afterClipChange === true ? true : undefined,
      cause: typeof ctx.causeHint === 'string' ? ctx.causeHint : undefined,
      restJoints: Array.isArray(ctx.restJoints) ? ctx.restJoints : undefined,
    };
    const plan = diagnoseToPlan(diagnosis, form, ctx);
    lastPlan = plan;
    // Bước 'recheck' chỉ để hiển thị — đo lại đã làm sẵn sau mỗi bước sửa
    // và cuối vòng, nên không chạy qua runSteps. Bước thiếu callback cũng
    // KHÔNG chạy (đã ghi vào log + unfixable ở trên, không bịa bước).
    const fixSteps = plan.steps.filter((s) => s.action !== 'recheck' && s.action !== 'none' && s.available !== false);
    // Bước thiếu callback: ghi vào log + unfixable, không chạy, không bịa.
    for (const s of plan.steps) {
      if (s.action === 'none' || (s.available === false && s.action !== 'recheck')) {
        stepsLog.push({ id: s.id, label: s.label, ok: false, detail: s.note || 'không làm được (thiếu callback)', round });
        addUnfixable(s.cause, s.note || `Bước "${s.label}" không làm được vì thiếu callback.`);
      }
    }
    let executedAny = false;
    let anySucceeded = false;
    if (fixSteps.length) {
      const runList = fixSteps.map((s) => ({
        label: s.label,
        run: async () => {
          let outcome;
          try {
            outcome = await executeStepAction({ ...s, form }, ctx);
          } catch (e) {
            outcome = { ok: false, detail: `lỗi khi chạy: ${e && e.message ? e.message : e}` };
          }
          executedAny = true;
          stepsLog.push({ id: s.id, label: s.label, ok: !!outcome.ok, detail: outcome.detail || '', round });
          if (!outcome.ok) addUnfixable(s.cause, outcome.detail || `Bước "${s.label}" thất bại.`);
          else anySucceeded = true;
          // Chỉ đo lại khi bước THÀNH CÔNG — bước thất bại không đổi được
          // cổng nào (gates vẫn như cũ), đo lại chỉ tốn 1 lần Test Rig
          // đầy đủ mỗi bước thất bại. Trước sửa này: soidown có 13 bước,
          // mỗi bước đo lại toàn bộ cổng (150k verts) × 3 vòng ≈ 45 lần
          // đo -> kẹt ở bước autofix > 428 s trong trình duyệt.
          if (outcome.ok) {
            const m = await measureNow(ctx);
            if (m) { detection = m.detection; gates = m.gates; }
          }
          return outcome;
        },
      }));
      const total = runList.length;
      const res = await runSteps(runList, {
        bar,
        signal,
        onStep: (i, label, frac) => {
          const step = fixSteps[Math.min(i, fixSteps.length - 1)];
          if (typeof onStep === 'function' && step) {
            onStep(step, i, total, stepPercent(i, frac, total));
          }
        },
      });
      if (res.cancelled) {
        const n = Math.min(total, res.completedSteps + 1);
        return {
          fixed: false, rounds: round, steps: stepsLog, gates, cancelled: true,
          unfixable: [{ cause: 'cancelled', reason: `Đã hủy ở bước ${n} — các bước đã xong vẫn giữ nguyên, chưa đo lại cổng cuối.` }],
          honesty: HONESTY_NOTE,
        };
      }
      if (res.error) {
        addUnfixable(lastPlan.cause, `Lỗi khi chạy bước: ${res.error && res.error.message ? res.error.message : res.error}`);
      }
    }
    roundsDone = round;
    // Đo lại cuối vòng (trường hợp không có bước nào chạy được).
    const end = await measureNow(ctx);
    if (end) { detection = end.detection; gates = end.gates; }
    if (!detection.deformed && gates.pass === true) { fixed = true; break; }
    // Không bước nào thực thi được trong vòng này -> lặp lại cũng vậy, dừng sớm.
    if (!executedAny && fixSteps.length === 0) break;
    if (!executedAny) break;
    // Không bước nào THÀNH CÔNG trong vòng này -> kế hoạch vòng sau giống
    // hệt (cùng cổng FAIL), các bước sẽ thất bại y hệt; dừng sớm thay vì
    // đo lại toàn bộ cổng thêm 2 vòng nữa (xem chú thích ở đo-lại-trên).
    if (!anySucceeded) break;
  }

  if (!fixed) {
    // Phần chưa sửa được -> unfixable kèm lý do thật, không báo fixed=true.
    if (detection.deformed && detection.joints.length) {
      addUnfixable(lastPlan ? lastPlan.cause : 'unknown',
        `Còn lệch sau ${roundsDone} vòng: ${detection.joints.map((j) => `${j.name} ${j.deg}°`).join(', ')}${detection.meshDeformed ? `; mesh lệch ${detection.meshMm} mm` : ''}.`);
    }
    if (gates && gates.pass !== true) {
      const failed = [];
      // VIDEOMOCAP-ALLPAGES 2026-12-01 (b): cổng chưa đo được (unmeasured)
      // không phải FAIL — không ghi unfixable "vẫn FAIL sau N vòng" cho nó.
      if (!gates.testRig.pass && !gates.testRig.unmeasured) { failed.push(`Test Rig ${gates.testRig.score ?? '?'} < ${TEST_RIG_MIN}`); addUnfixable('skin-weight', `Test Rig ${gates.testRig.score ?? '?'} < ${TEST_RIG_MIN} sau ${roundsDone} vòng.`); }
      if (!gates.mapping.pass && !gates.mapping.unmeasured) { failed.push(`Mapping ${gates.mapping.pct ?? '?'}% < ${MAPPING_MIN_PCT}%`); addUnfixable('mapping-fail', `Mapping ${gates.mapping.pct ?? '?'}% < ${MAPPING_MIN_PCT}% sau ${roundsDone} vòng.`); }
      if (!gates.neck.pass && !gates.neck.unmeasured) { failed.push('Neck-check FAIL'); addUnfixable('neck-fail', `Neck-check vẫn FAIL sau ${roundsDone} vòng.`); }
      if (!gates.poses.pass && !gates.poses.unmeasured) { failed.push(`Poses ${gates.poses.passed}/${gates.poses.total}`); addUnfixable('pose-fail', `Còn pose fail sau ${roundsDone} vòng: ${(gates.poses.failed || []).map((f) => f.label || f.id).join(', ')}.`); }
      void failed;
    }
    if (!unfixable.length) {
      // VIDEOMOCAP-ALLPAGES 2026-12-01 (b): chưa xong chỉ vì cổng chưa đo
      // được thì không ghi "không rõ nguyên nhân" — ghi rõ là chưa đo được.
      const allUnmeasured = gates && ['testRig', 'mapping', 'neck', 'poses'].every((k) => !gates[k] || gates[k].pass || gates[k].unmeasured);
      if (allUnmeasured && gates.unmeasured && gates.unmeasured.length) {
        addUnfixable('gates-unmeasured', `Cổng chưa đo được sau ${roundsDone} vòng: ${gates.unmeasured.join(', ')} — không tính là biến dạng, cần mesh live để đo.`);
      } else {
        addUnfixable('unknown', `Vẫn biến dạng sau ${roundsDone} vòng mà không rõ nguyên nhân từ số đo.`);
      }
    }
  }

  return {
    fixed, rounds: roundsDone, steps: stepsLog, gates,
    unfixable: fixed ? [] : unfixable, cancelled: false, honesty: HONESTY_NOTE,
  };
}

// ---------- renderPlan / formatAutoFixReport (helper hiển thị) ----------
// Mọi chuỗi đều ghi rõ tính trung thực (HONESTY_NOTE).
export function renderPlan(container, plan) {
  const lines = [];
  lines.push(`Kế hoạch tự sửa — nguyên nhân: ${CAUSE_LABELS[plan.cause] || plan.cause} (dạng: ${plan.formLabel || plan.form})`);
  lines.push(HONESTY_NOTE + '.');
  if (plan.why && plan.why[plan.cause]) lines.push(`Vì sao: ${plan.why[plan.cause]}.`);
  if (!plan.steps || !plan.steps.length) {
    lines.push('Không cần sửa — không biến dạng, các cổng đã PASS.');
  } else {
    plan.steps.forEach((s, i) => {
      const mark = s.available === false ? '✗ KHÔNG LÀM ĐƯỢC' : '✓';
      lines.push(`${i + 1}. [${mark}] ${s.label}${s.note ? ` — ${s.note}` : ''}`);
    });
  }
  if (plan.notes && plan.notes.length) lines.push(...plan.notes);
  if (!container) return lines;
  // DOM tối thiểu: dùng createElement khi có document/stub, không thì text.
  const doc = container.ownerDocument
    || (typeof document !== 'undefined' ? document : null);
  if (doc && typeof doc.createElement === 'function' && typeof container.appendChild === 'function') {
    const wrap = doc.createElement('div');
    wrap.className = 'autogen-ai-plan';
    for (const line of lines) {
      const el = doc.createElement('div');
      el.textContent = line;
      wrap.appendChild(el);
    }
    container.appendChild(wrap);
  } else if ('textContent' in container) {
    container.textContent = lines.join('\n');
  }
  return lines;
}

export function formatAutoFixReport(res) {
  if (!res) return `Auto AI: không có kết quả. ${HONESTY_NOTE}.`;
  const lines = [];
  lines.push(`Auto AI — ${HONESTY_NOTE}.`);
  if (res.cancelled) {
    const reason = (res.unfixable && res.unfixable[0] && res.unfixable[0].reason) || 'Đã hủy.';
    lines.push(`Đã hủy: ${reason}`);
  } else if (res.fixed) {
    lines.push(`Đã tự sửa xong — PASS hết các cổng kiểm (sau ${res.rounds} vòng).`);
  } else {
    lines.push(`CHƯA sửa xong sau ${res.rounds} vòng — còn cổng FAIL, xem chi tiết dưới.`);
  }
  if (Array.isArray(res.steps) && res.steps.length) {
    lines.push('Các bước: ' + res.steps.map((s) => `${s.ok ? '✓' : '✗'} ${s.label}${s.detail ? ` (${s.detail})` : ''}`).join(' | '));
  }
  if (res.gates) lines.push(formatGatesSummary(res.gates));
  if (!res.fixed && Array.isArray(res.unfixable) && res.unfixable.length) {
    lines.push('Chưa sửa được: ' + res.unfixable.map((u) => `${CAUSE_LABELS[u.cause] || u.cause} — ${u.reason}`).join(' | '));
  }
  return lines.join(' ');
}

// ---------- attachAutoAi ----------
// Gắn engine vào kết quả mountRigbiendangButton đã có (KHÔNG sửa mount):
//   - mountResult.run được thay bằng runAutoAi (đường gọi bằng code).
//   - Nút bấm: đăng ký listener CAPTURE + stopImmediatePropagation để chạy
//     autoFix thay vì fixDeformation thường của mount (mount đăng ký
//     listener bubble; ở target, listener capture chạy trước — trình duyệt
//     thật). Harness stub không mô phỏng thứ tự capture/bubble nên test
//     attach bằng runAutoAi()/run() trực tiếp.
//   - Sau sửa: cập nhật dòng trạng thái qua engineCtx.onStatusUpdate(gates)
//     (PASS/FAIL thật) + ghi báo cáo vào mountResult.report.
// engineCtx = ctx của autoFix + {onStatusUpdate?, onStep?, signal?, maxRounds?}.
export function attachAutoAi(mountResult, engineCtx = {}) {
  if (!mountResult || typeof mountResult !== 'object') {
    throw new Error('attachAutoAi: cần mountResult từ mountRigbiendangButton.');
  }
  const reportEl = mountResult.report || null;
  const setReport = (t) => { if (reportEl) reportEl.textContent = t; };

  async function runAutoAi() {
    setReport(`Đang lập kế hoạch tự sửa… ${HONESTY_NOTE}.`);
    // Hiện kế hoạch trước khi chạy (nếu trang đưa container riêng thì vẽ vào đó).
    const form = detectForm(engineCtx);
    const first = await measureNow(engineCtx);
    let plan = null;
    if (first) {
      plan = diagnoseToPlan({
        deformed: first.detection.deformed,
        joints: first.detection.joints,
        meshMm: first.detection.meshMm,
        gates: first.gates,
        afterClipChange: engineCtx.afterClipChange === true ? true : undefined,
      }, form, engineCtx);
      if (engineCtx.planContainer) renderPlan(engineCtx.planContainer, plan);
      setReport(renderPlanLines(plan));
    }
    const res = await autoFix(engineCtx, {
      signal: engineCtx.signal || null,
      maxRounds: engineCtx.maxRounds || 3,
      onStep: (step, i, total, pct) => {
        setReport(`${stepLabel(step.label, i, total)} — ${Math.round(pct)}%. ${HONESTY_SHORT}.`);
        if (typeof engineCtx.onStep === 'function') engineCtx.onStep(step, i, total, pct);
      },
    });
    setReport(formatAutoFixReport(res));
    if (typeof engineCtx.onStatusUpdate === 'function') {
      try { engineCtx.onStatusUpdate(res.gates); } catch (e) { /* trạng thái là phụ, không làm hỏng kết quả */ void e; }
    }
    return res;
  }

  function renderPlanLines(plan) {
    const lines = renderPlan(null, plan);
    return lines.join(' ');
  }

  mountResult.runAutoAi = runAutoAi;
  mountResult.run = runAutoAi;
  mountResult.autoAi = { runAutoAi, honesty: HONESTY_NOTE };
  const button = mountResult.button;
  if (button && typeof button.addEventListener === 'function') {
    const handler = (e) => {
      if (e && typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
      if (e && typeof e.preventDefault === 'function') e.preventDefault();
      void runAutoAi();
    };
    try { button.addEventListener('click', handler, true); } catch (err) {
      // Stub DOM không nhận tham số thứ 3: thử lại không có capture.
      button.addEventListener('click', handler);
      void err;
    }
    mountResult._autoAiClickHandler = handler;
  }
  return mountResult;
}
