// js/body-forms.js — registry + bảng định nghĩa DẠNG CƠ THỂ (kiến trúc dữ liệu).
//
// 1 định nghĩa dạng = { id, label (tên), system (hệ: human / monster-biped /
// quadruped / other), kind (cơ chế đặt khớp: biped / quadruped / centaur /
// snake / spider / floating / winged / four-armed), detect (đặc điểm nhận
// dạng đo được — ngưỡng trên tỉ lệ thật), ratios (tỉ lệ khớp),
// limbs { armPairs, legPairs } (số chi/cặp chi), spineSegments (số đốt sống),
// tail / wings (có đuôi/cánh không), restPose (tư thế nghỉ),
// profile (profile rig), flags, mappingRoles (khi khác 23 vai trò chuẩn) }.
//
// Engine (js/rig.js) đọc các định nghĩa này để đặt khớp — KHÔNG rẽ nhánh
// code theo từng dạng, trừ cơ chế thật sự khác nhau (chuỗi đốt sống rắn vs
// chuỗi chân, thân lai nhân mã). Thêm dạng mới = thêm 1 entry vào bảng,
// không đổi engine. Builder thú (js/rig-quadruped.js) và builder clip
// (js/packs.js) tham chiếu cùng registry này; guard khi chưa có module
// đăng ký (registry bắt đầu RỖNG — xem registerBodyForm).
//
// Không import gì — file thuần dữ liệu, test được bằng node trực tiếp.
// ---------- bảng dạng người ----------
// height: khoảng chiều cao (m) của lớp cao; ratios: tỉ lệ đặc trưng
// (headUnits, armSpanRatio, legRatio, shoulderHip, torsoRatio). Phân loại
// đo thật rồi so khoảng — KHÔNG hard-code 1 dáng. Vóc dáng (gầy/chuẩn/
// vạm vỡ/chắc nịch) và cờ tỉ lệ (tay dài, chân dài, đầu to, thân dài...)
// là 2 chiều ĐỘC LẬP với lớp cao (xem classifyHumanVariant).
export const HUMAN_VARIANTS = {
  chibi: { id: 'chibi', label: 'Chibi đầu to', form: 'human', height: [0.85, 1.15],
    ratios: { headUnits: 4.0, armSpanRatio: 0.85, legRatio: 0.42, shoulderHip: 1.25, torsoRatio: 0.26 }, restPose: 'arms-down' },
  child: { id: 'child', label: 'Trẻ em', form: 'human', height: [1.10, 1.35],
    ratios: { headUnits: 6.0, armSpanRatio: 0.92, legRatio: 0.46, shoulderHip: 1.20, torsoRatio: 0.26 }, restPose: 'arms-down' },
  short: { id: 'short', label: 'Người lùn', form: 'human', height: [1.35, 1.62],
    ratios: { headUnits: 7.0, armSpanRatio: 0.97, legRatio: 0.50, shoulderHip: 1.25, torsoRatio: 0.27 }, restPose: 'arms-down' },
  standard: { id: 'standard', label: 'Người chuẩn', form: 'human', height: [1.62, 1.92],
    ratios: { headUnits: 7.5, armSpanRatio: 1.00, legRatio: 0.53, shoulderHip: 1.25, torsoRatio: 0.26 }, restPose: 'arms-down' },
  tall: { id: 'tall', label: 'Người cao', form: 'human', height: [1.88, 2.15],
    ratios: { headUnits: 7.8, armSpanRatio: 1.02, legRatio: 0.55, shoulderHip: 1.25, torsoRatio: 0.26 }, restPose: 'arms-down' },
};

// ---------- bảng dạng quái 2 chân ----------
// detect: ngưỡng trên tỉ lệ đo được (xem measureBodyProportions).
// flags: chỉnh rig — hunch (gù: cột sống cong về trước, lượng = hunchZ
// theo H), tail (thêm chuỗi khớp đuôi), digitigrade (chân chim: hock
// cao, bàn dài), hipsLow (hông thấp).
export const MONSTER_VARIANTS = {
  'horned-humanoid': { id: 'horned-humanoid', label: 'Humanoid có sừng', form: 'monster-biped', height: [0.90, 1.30],
    detect: { hornMin: 0.5, armorMin: 0.4 },
    ratios: { headUnits: 6.0, armSpanRatio: 0.95, legRatio: 0.48, shoulderHip: 1.10, torsoRatio: 0.27 },
    flags: { hunch: 0, tail: false, digitigrade: false, hipsLow: 0 }, restPose: 't-pose' },
  'rock-armored': { id: 'rock-armored', label: 'Quái đá giáp nặng', form: 'monster-biped', height: [0.90, 1.60],
    detect: { armorMin: 0.8, hornMin: 0.2 },
    ratios: { headUnits: 6.5, armSpanRatio: 0.95, legRatio: 0.48, shoulderHip: 1.10, torsoRatio: 0.28 },
    flags: { hunch: 0.02, tail: false, digitigrade: false, hipsLow: 0.01 }, restPose: 't-pose' },
  ogre: { id: 'ogre', label: 'Ogre vạm vỡ lùn', form: 'monster-biped', height: [1.30, 1.75],
    detect: { shoulderHipMin: 1.38, headUnitsMax: 5.5 },
    ratios: { headUnits: 5.0, armSpanRatio: 1.00, legRatio: 0.48, shoulderHip: 1.50, torsoRatio: 0.28 },
    flags: { hunch: 0.03, tail: false, digitigrade: false, hipsLow: 0.02 }, restPose: 'arms-down' },
  goblin: { id: 'goblin', label: 'Goblin gầy nhỏ', form: 'monster-biped', height: [0.80, 1.30],
    detect: { shoulderHipMax: 1.12, armSpanMin: 1.00 },
    ratios: { headUnits: 5.5, armSpanRatio: 1.05, legRatio: 0.50, shoulderHip: 1.05, torsoRatio: 0.25 },
    flags: { hunch: 0.02, tail: false, digitigrade: false, hipsLow: 0 }, restPose: 'arms-down' },
  'long-arms-short-legs': { id: 'long-arms-short-legs', label: 'Quái tay dài chân ngắn', form: 'monster-biped', height: [0.90, 2.00],
    detect: { armSpanMin: 1.05, legRatioMax: 0.47 },
    ratios: { headUnits: 6.5, armSpanRatio: 1.10, legRatio: 0.44, shoulderHip: 1.25, torsoRatio: 0.27 },
    flags: { hunch: 0.02, tail: false, digitigrade: false, hipsLow: 0.01 }, restPose: 'arms-down' },
  hunchback: { id: 'hunchback', label: 'Quái gù lưng', form: 'monster-biped', height: [0.90, 2.00],
    detect: { hunchMin: 0.6 },
    ratios: { headUnits: 7.0, armSpanRatio: 0.98, legRatio: 0.50, shoulderHip: 1.25, torsoRatio: 0.27 },
    flags: { hunch: 0.08, tail: false, digitigrade: false, hipsLow: 0.01 }, restPose: 'arms-down' },
  tailed: { id: 'tailed', label: 'Quái có đuôi', form: 'monster-biped', height: [0.90, 2.00],
    detect: { tailMin: 0.5 },
    ratios: { headUnits: 7.0, armSpanRatio: 1.00, legRatio: 0.52, shoulderHip: 1.25, torsoRatio: 0.26 },
    flags: { hunch: 0, tail: true, digitigrade: false, hipsLow: 0 }, restPose: 'arms-down' },
  digitigrade: { id: 'digitigrade', label: 'Quái chân chim (digitigrade)', form: 'monster-biped', height: [0.90, 2.00],
    detect: { digitigradeMin: 0.5 },
    ratios: { headUnits: 7.0, armSpanRatio: 1.00, legRatio: 0.50, shoulderHip: 1.25, torsoRatio: 0.26 },
    flags: { hunch: 0, tail: false, digitigrade: true, hipsLow: 0 }, restPose: 'arms-down' },
  'big-head-small-body': { id: 'big-head-small-body', label: 'Quái đầu to thân nhỏ', form: 'monster-biped', height: [0.80, 1.60],
    detect: { headUnitsMax: 4.5 },
    ratios: { headUnits: 3.8, armSpanRatio: 0.90, legRatio: 0.45, shoulderHip: 1.20, torsoRatio: 0.25 },
    flags: { hunch: 0, tail: false, digitigrade: false, hipsLow: 0 }, restPose: 'arms-down' },
  'wide-shoulders': { id: 'wide-shoulders', label: 'Quái vai rộng tay to', form: 'monster-biped', height: [1.20, 2.10],
    detect: { shoulderHipMin: 1.45 },
    ratios: { headUnits: 7.0, armSpanRatio: 1.05, legRatio: 0.52, shoulderHip: 1.55, torsoRatio: 0.27 },
    flags: { hunch: 0.01, tail: false, digitigrade: false, hipsLow: 0 }, restPose: 't-pose' },
};


// ---------- dạng thú 4 chân (định nghĩa dữ liệu; rig thật do module
// đăng ký qua registerBodyForm() xây — js/rig-quadruped.js) ----------
export const QUADRUPED_FORM = {
  id: 'quadruped', label: 'Thú 4 chân', system: 'quadruped', systemLabel: 'thú 4 chân',
  kind: 'quadruped', height: [0.30, 2.50],
  detect: { lengthHeightMin: 1.2, lengthHeightSoftMin: 1.1, legQuadrantsMin: 4 },
  ratios: { headUnits: 7.0, legRatio: 0.45, shoulderHip: 1.0, torsoRatio: 0.40 },
  flags: { hunch: 0, tail: true, digitigrade: false, hipsLow: 0 },
  limbs: { armPairs: 0, legPairs: 2 }, spineSegments: 3,
  tail: { segments: 3, lengthFrac: 0.35 }, wings: null, restPose: 'standing',
  profile: 'quadruped26',
  mappingRoles: { hips: 'Pelvis', spine: 'Spine01', spine2: 'Spine02', chest: 'Chest',
    upperChest: 'Chest', neck: 'Neck', head: 'Head',
    shoulderL: 'Shoulder_L', shoulderR: 'Shoulder_R',
    upperArmL: 'FrontUpper_L', upperArmR: 'FrontUpper_R',
    foreArmL: 'FrontLower_L', foreArmR: 'FrontLower_R',
    handL: 'FrontPaw_L', handR: 'FrontPaw_R',
    thighL: 'HindUpper_L', thighR: 'HindUpper_R',
    calfL: 'HindLower_L', calfR: 'HindLower_R',
    footL: 'HindPaw_L', footR: 'HindPaw_R', toeL: null, toeR: null },
  notes: 'Rig thật: js/rig-quadruped.js (26 khớp). Test bằng file thật: soidown (sói).',
};

// ---------- biến thể 2 chân thêm (kind biped — chỉ khác tham số) ----------
// Chưa có file thật cho các biến thể này — kiểm bằng rig test tổng hợp.
export const BIPED_EXTRA_VARIANTS = {
  'long-neck': { id: 'long-neck', label: 'Cổ dài', form: 'monster-biped', height: [1.20, 2.20],
    detect: { neckLenMin: 0.10 },
    ratios: { headUnits: 7.5, armSpanRatio: 1.00, legRatio: 0.52, shoulderHip: 1.25, torsoRatio: 0.26, neckLenFrac: 0.12 },
    flags: { hunch: 0, tail: false, digitigrade: false, hipsLow: 0 }, restPose: 'arms-down' },
  'no-neck': { id: 'no-neck', label: 'Không cổ (đầu gắn vai)', form: 'monster-biped', height: [1.00, 2.00],
    detect: { neckLenMax: 0.02 },
    ratios: { headUnits: 7.0, armSpanRatio: 1.00, legRatio: 0.52, shoulderHip: 1.25, torsoRatio: 0.26, neckLenFrac: 0.0 },
    flags: { hunch: 0, tail: false, digitigrade: false, hipsLow: 0 }, restPose: 'arms-down' },
  'big-belly': { id: 'big-belly', label: 'Bụng to', form: 'monster-biped', height: [1.20, 2.00],
    detect: { bellyDepthMin: 0.55 },
    ratios: { headUnits: 7.0, armSpanRatio: 1.00, legRatio: 0.50, shoulderHip: 1.10, torsoRatio: 0.27, bellyFrac: 0.05 },
    flags: { hunch: 0.02, tail: false, digitigrade: false, hipsLow: 0 }, restPose: 'arms-down' },
  'heavy-hunch': { id: 'heavy-hunch', label: 'Lưng gù nặng', form: 'monster-biped', height: [0.90, 2.00],
    detect: { hunchMin: 0.85 },
    ratios: { headUnits: 7.0, armSpanRatio: 0.98, legRatio: 0.50, shoulderHip: 1.25, torsoRatio: 0.27 },
    flags: { hunch: 0.12, tail: false, digitigrade: false, hipsLow: 0.02 }, restPose: 'arms-down' },
  'small-head': { id: 'small-head', label: 'Đầu nhỏ thân to', form: 'monster-biped', height: [1.60, 2.20],
    detect: { headUnitsMin: 8.5 },
    ratios: { headUnits: 9.0, armSpanRatio: 1.00, legRatio: 0.53, shoulderHip: 1.20, torsoRatio: 0.26 },
    flags: { hunch: 0, tail: false, digitigrade: false, hipsLow: 0 }, restPose: 'arms-down' },
  'bow-legs': { id: 'bow-legs', label: 'Chân vòng kiềng', form: 'monster-biped', height: [1.00, 2.00],
    detect: { kneeBowMin: 0.03 },
    ratios: { headUnits: 7.0, armSpanRatio: 1.00, legRatio: 0.50, shoulderHip: 1.25, torsoRatio: 0.26, kneeBowFrac: 0.04 },
    flags: { hunch: 0, tail: false, digitigrade: false, hipsLow: 0 }, restPose: 'arms-down' },
};

// ---------- hệ quái hình dạng khác (kind ≠ biped — cơ chế thật sự khác) ----------
// TẤT CẢ chưa có file thật — định nghĩa profile + kiểm bằng rig test tổng
// hợp trong test/test-multiform.js. Không bịa kết quả file thật.
export const OTHER_FORMS = {
  winged: { id: 'winged', label: 'Quái có cánh', system: 'other', systemLabel: 'quái dạng khác',
    kind: 'winged', height: [0.90, 2.50],
    detect: { wingsMin: 0.5 },
    ratios: { headUnits: 7.0, armSpanRatio: 1.00, legRatio: 0.52, shoulderHip: 1.25, torsoRatio: 0.26 },
    flags: { hunch: 0.02, tail: false, digitigrade: false, hipsLow: 0 },
    limbs: { armPairs: 1, legPairs: 1 }, spineSegments: 3,
    tail: false, wings: { spanFrac: 1.6, segments: 3 }, restPose: 'arms-down',
    profile: 'standard64',
    notes: 'Cánh là CHI RIÊNG (vai cánh–khuỷu cánh–đầu cánh), không gán vào tay người. Chưa có file thật.' },
  'four-armed': { id: 'four-armed', label: 'Quái 4 tay', system: 'other', systemLabel: 'quái dạng khác',
    kind: 'four-armed', height: [1.00, 2.50],
    detect: { armPairsMin: 2 },
    ratios: { headUnits: 7.0, armSpanRatio: 1.00, legRatio: 0.52, shoulderHip: 1.30, torsoRatio: 0.28 },
    flags: { hunch: 0, tail: false, digitigrade: false, hipsLow: 0 },
    limbs: { armPairs: 2, legPairs: 1 }, spineSegments: 3,
    tail: false, wings: null, restPose: 'arms-down',
    profile: 'standard64',
    notes: '2 cặp vai/khuỷu (cặp trên + cặp dưới). Chưa có file thật.' },
  centaur: { id: 'centaur', label: 'Nhân mã (người + ngựa)', system: 'other', systemLabel: 'quái dạng khác',
    kind: 'centaur', height: [1.60, 2.60],
    detect: { lengthHeightMin: 1.1, legPairsMin: 2 },
    ratios: { headUnits: 7.5, armSpanRatio: 1.00, legRatio: 0.50, shoulderHip: 1.25, torsoRatio: 0.26 },
    flags: { hunch: 0, tail: true, digitigrade: false, hipsLow: 0 },
    limbs: { armPairs: 1, legPairs: 2 }, spineSegments: 3,
    tail: { segments: 3, lengthFrac: 0.35 }, wings: null, restPose: 'standing',
    profile: 'centaur36',
    // Lưng ngựa (đỉnh lưng) ≈ 0.61H; backY = 0.58×lưng = 0.35H; thân người
    // trên lưng cao 0.64H → đỉnh đầu ≈ 0.35H + 0.92×0.64H ≈ 0.94H.
    centaur: { horseHeightFrac: 0.61, horseLengthFrac: 0.64, torsoHeightFrac: 0.64 },
    mappingRoles: { hips: 'Pelvis', spine: 'Spine01', spine2: 'Spine02', chest: 'Chest',
      upperChest: 'Chest', neck: 'TorsoNeck', head: 'TorsoHead',
      shoulderL: 'TorsoShoulder_L', shoulderR: 'TorsoShoulder_R',
      upperArmL: 'TorsoUpperArm_L', upperArmR: 'TorsoUpperArm_R',
      foreArmL: 'TorsoForeArm_L', foreArmR: 'TorsoForeArm_R',
      handL: 'TorsoHand_L', handR: 'TorsoHand_R',
      thighL: 'HindUpper_L', thighR: 'HindUpper_R',
      calfL: 'HindLower_L', calfR: 'HindLower_R',
      footL: 'HindPaw_L', footR: 'HindPaw_R', toeL: null, toeR: null },
    notes: 'LAI: cột sống ngang phần thú (4 chân) + cột sống đứng phần người (2 tay, đầu người). Chưa có file thật.' },
  snake: { id: 'snake', label: 'Quái rắn', system: 'other', systemLabel: 'quái dạng khác',
    kind: 'snake', height: [0.30, 3.00],
    detect: { lengthHeightMin: 2.0, legPairsMax: 0 },
    ratios: { headUnits: 8.0, bodyLengthFrac: 0.90 },
    flags: { hunch: 0, tail: false, digitigrade: false, hipsLow: 0 },
    limbs: { armPairs: 0, legPairs: 0 }, spineSegments: 12,
    tail: false, wings: null, restPose: 'coiled',
    profile: 'snake12',
    notes: 'Thân dài KHÔNG CHÂN — chuỗi 12 đốt sống (đuôi–đầu). Chưa có file thật.' },
  spider: { id: 'spider', label: 'Quái nhện 8 chân', system: 'other', systemLabel: 'quái dạng khác',
    kind: 'spider', height: [0.30, 1.50],
    detect: { legPairsMin: 4 },
    ratios: { headUnits: 8.0, legRatio: 0.50 },
    flags: { hunch: 0, tail: false, digitigrade: false, hipsLow: 0 },
    limbs: { armPairs: 0, legPairs: 4 }, spineSegments: 2,
    tail: false, wings: null, restPose: 'standing',
    profile: 'spider35',
    notes: '8 chân (4 cặp), thân ngang. Chưa có file thật.' },
  floating: { id: 'floating', label: 'Quái bay không chân (ma/hồn)', system: 'other', systemLabel: 'quái dạng khác',
    kind: 'floating', height: [0.80, 2.20],
    detect: { legPairsMax: 0, floatsMin: 0.5 },
    ratios: { headUnits: 7.5, armSpanRatio: 1.00, legRatio: 0, shoulderHip: 1.25, torsoRatio: 0.26 },
    flags: { hunch: 0, tail: false, digitigrade: false, hipsLow: 0 },
    limbs: { armPairs: 1, legPairs: 0 }, spineSegments: 3,
    tail: false, wings: null, restPose: 'hover',
    profile: 'floating15',
    notes: 'Bay lơ lửng, KHÔNG khớp chân — Test Rig bỏ qua kiểm tra chân chạm đất (feetMinY=null). Chưa có file thật.' },
};

// ---------- registry định nghĩa (1 định nghĩa = 1 dạng) ----------
// normalizeDefinition() điền mặc định theo schema — bảng người/quái cũ
// chỉ khai ratios/detect/flags, các trường còn lại lấy mặc định.
// Thêm dạng mới = thêm 1 entry vào bảng trên, KHÔNG đổi engine.
function normalizeDefinition(def) {
  const d = { ...def };
  d.kind = d.kind || (d.form === 'human' || d.form === 'monster-biped' ? 'biped' : (d.system || 'biped'));
  d.system = d.system || d.form || 'human';
  d.systemLabel = d.systemLabel || d.system;
  d.limbs = d.limbs || { armPairs: 1, legPairs: 1 };
  d.spineSegments = d.spineSegments || 3;
  d.tail = d.tail != null ? d.tail : !!(d.flags && d.flags.tail);
  d.wings = d.wings || null;
  d.profile = d.profile || 'standard64';
  d.restPose = d.restPose || 'arms-down';
  d.flags = d.flags || { hunch: 0, tail: false, digitigrade: false, hipsLow: 0 };
  d.ratios = d.ratios || {};
  d.detect = d.detect || {};
  return d;
}

export const BODY_FORM_DEFINITIONS = {};
for (const v of Object.values(HUMAN_VARIANTS)) BODY_FORM_DEFINITIONS[v.id] = normalizeDefinition(v);
for (const v of Object.values(MONSTER_VARIANTS)) BODY_FORM_DEFINITIONS[v.id] = normalizeDefinition(v);
for (const v of Object.values(BIPED_EXTRA_VARIANTS)) BODY_FORM_DEFINITIONS[v.id] = normalizeDefinition(v);
for (const v of Object.values(OTHER_FORMS)) BODY_FORM_DEFINITIONS[v.id] = normalizeDefinition(v);
BODY_FORM_DEFINITIONS.quadruped = normalizeDefinition(QUADRUPED_FORM);

export function getBodyFormDefinition(id) { return BODY_FORM_DEFINITIONS[id] || null; }
export function listBodyFormDefinitions() { return Object.values(BODY_FORM_DEFINITIONS); }

// Kiểm tra 1 định nghĩa mới có đủ trường theo schema không (test dùng).
// Trả [] khi hợp lệ, ngược lại danh sách lỗi.
export function validateBodyFormDefinition(def) {
  const errors = [];
  if (!def || typeof def !== 'object') return ['definition must be an object'];
  for (const k of ['id', 'label', 'system', 'kind']) {
    if (!def[k] || typeof def[k] !== 'string') errors.push('missing/invalid ' + k);
  }
  if (!def.ratios || typeof def.ratios !== 'object') errors.push('missing ratios');
  if (!def.limbs || typeof def.limbs.armPairs !== 'number' || typeof def.limbs.legPairs !== 'number') {
    errors.push('missing limbs {armPairs, legPairs}');
  }
  if (typeof def.spineSegments !== 'number' || def.spineSegments < 1) errors.push('missing spineSegments');
  if (!def.restPose || typeof def.restPose !== 'string') errors.push('missing restPose');
  if (!def.profile || typeof def.profile !== 'string') errors.push('missing profile');
  return errors;
}

// Các trang (basicrig/basicAI/rig-algorithms/basicaccurig/testrig) KHÔNG
// sửa được app JS của chúng trong vòng này — dropdown trong HTML gọi
// setBodyFormOverride(id) và generateRig() đọc nó khi caller không truyền
// adaptation tường minh. Mặc định null = hành vi cũ. App JS sau này nên
// truyền proportions đo được trực tiếp vào generateRig() thay vì dựa vào
// override này (ghi chú cho điều phối viên trong báo cáo).
let _bodyFormOverride = null;
export function setBodyFormOverride(value) {
  if (value == null || value === 'auto') { _bodyFormOverride = null; return null; }
  if (typeof value === 'string') {
    if (value === 'quadruped' || value === 'human' || BODY_FORM_DEFINITIONS[value]
        || BODY_FORM_DEFINITIONS[value.split('-')[0]]) {
      _bodyFormOverride = value;
      return value;
    }
    throw new Error('Unknown body variant: ' + value);
  }
  throw new Error('setBodyFormOverride expects a variant id string, "auto", or null.');
}
export function getBodyFormOverride() { return _bodyFormOverride; }

// Danh sách option cho dropdown "Dạng cơ thể" trên các trang.
export const BODY_FORM_OPTIONS = [
  { value: 'auto', label: 'Tự phát hiện' },
  { value: 'human', label: 'Người 2 chân (chuẩn)' },
  ...Object.values(HUMAN_VARIANTS).map((v) => ({ value: v.id, label: `${v.label} (${v.height[0].toFixed(1)}–${v.height[1].toFixed(1)} m)` })),
  ...Object.values(MONSTER_VARIANTS).map((v) => ({ value: v.id, label: `${v.label} (quái 2 chân)` })),
  ...Object.values(BIPED_EXTRA_VARIANTS).map((v) => ({ value: v.id, label: `${v.label} (biến thể 2 chân)` })),
  ...Object.values(OTHER_FORMS).map((v) => ({ value: v.id, label: `${v.label} (${v.systemLabel})` })),
  { value: 'quadruped', label: 'Thú 4 chân' },
];


// ---------- hook đăng ký profile dạng cơ thể ----------
// Module thú 4 chân (js/rig-quadruped.js hoặc js/quadruped-rig.js mới)
// đăng ký mà KHÔNG cần sửa file này hay js/auto-rig.js:
//   import { registerBodyForm } from './rig.js';
//   registerBodyForm('quadruped', {
//     label: 'Thú 4 chân',
//     detect: (positions, bbox) => ({ score: 0..1, form: 'quadruped', reason }),
//     buildRig: (measurements) => ({ profile, label, jointCount, height, joints }),
//     mappingRoles: () => ({ hips: 'Pelvis', ... }),   // optional
//   });
// Registry bắt đầu RỖNG — pipeline (js/auto-rig.js) có guard: chưa có
// module nào đăng ký thì báo rõ "chưa có module thú", không rig bừa
// bằng profile người.
const BODY_FORM_REGISTRY = new Map();
export function registerBodyForm(name, profile) {
  if (!name || typeof name !== 'string') throw new Error('registerBodyForm: name must be a non-empty string');
  if (!profile || typeof profile.detect !== 'function' || typeof profile.buildRig !== 'function') {
    throw new Error(`registerBodyForm('${name}'): profile needs detect(positions, bbox) and buildRig(measurements) functions`);
  }
  const replaced = BODY_FORM_REGISTRY.has(name);
  BODY_FORM_REGISTRY.set(name, { ...profile, name });
  return { registered: name, replaced };
}
export function getBodyForm(name) { return BODY_FORM_REGISTRY.get(name) || null; }
export function listBodyForms() { return [...BODY_FORM_REGISTRY.keys()]; }
export function unregisterBodyForm(name) { return BODY_FORM_REGISTRY.delete(name); }
export function detectRegisteredForm(positions, bbox = null) {
  let best = null;
  for (const [name, profile] of BODY_FORM_REGISTRY) {
    let r;
    try { r = profile.detect(positions, bbox); } catch (e) { continue; }
    if (!r || typeof r.score !== 'number') continue;
    if (!best || r.score > best.score) best = { name, score: r.score, form: r.form || name, reason: r.reason || null };
  }
  return best;
}

