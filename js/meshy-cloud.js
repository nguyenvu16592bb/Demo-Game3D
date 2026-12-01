// meshy-cloud.js — Meshy Rigging Cloud + Animation Cloud, mô phỏng trong trình duyệt (pure).
// Nguồn: phân tích Rigging Cloud / Animation Cloud của user (2026-11-30).
// TRUNG THỰC: trang KHÔNG gọi API Meshy thật (cần API key + credit, không hỏi
// key trong chat). Mọi thứ ở đây là mô phỏng local theo đúng mô hình task của
// Meshy: Rigging Check 1 credit, rigging web 0 / API 5, Text-to-Motion
// Swift 3 (BVH) / Prime 10 (FBX), Animation preset tính riêng từng action,
// gói Free 100 credit/tháng, model Free theo CC BY 4.0 (cần ghi công).
import { checkTriLimit, detectFacing, checkGroundAndOrigin } from './meshy-limits.js';
import { classifyCreature, countLimbs, clusterXZ } from './meshy-smartrig.js';
import { FPS_OPTIONS, presetBoneMap } from './meshy-clips.js';

// ================= CREDIT =================
export const CREDIT_PRICES = {
  riggingWeb: 0, // Rigging trên web Meshy: 0 credit
  riggingApi: 5, // Rigging qua API: 5 credit / task
  riggingCheck: 1, // Rigging Check: 1 credit / lần
  text2motionSwift: 3, // Text-to-Motion Swift: 3 credit, trả BVH
  text2motionPrime: 10, // Text-to-Motion Prime: 10 credit, trả FBX, chất lượng cao hơn
  // Animation preset "tính riêng từng action" theo phân tích, nhưng phân tích
  // KHÔNG ghi số credit/action. Máy tính dùng GIÁ GIẢ ĐỊNH 1 credit/action,
  // ô giá sửa được trong trang, UI + docs ghi rõ là giả định — xem bảng giá
  // Meshy hiện tại để biết giá thật.
  animationPerAction: 1,
};
export const FREE_PLAN = {
  creditsPerMonth: 100,
  license: 'CC BY 4.0',
  attributionRequired: true,
  note: 'Model tạo bằng gói Free theo CC BY 4.0 — cần ghi công Meshy khi dùng.',
};

// selections: { rigging: 'web'|'api'|null, riggingCheck: bool,
//   t2m: { mode: 'swift'|'prime', count: n } | null,
//   animationActions: n, perActionPrice?: number }
// Returns { total, breakdown: [{id,label,credits,webCredits}], webTotal,
//   freeRemaining, overFree }.
export function calculateCredits(sel = {}) {
  const perAction = Number.isFinite(sel.perActionPrice) && sel.perActionPrice >= 0
    ? sel.perActionPrice : CREDIT_PRICES.animationPerAction;
  const breakdown = [];
  if (sel.rigging === 'web') {
    breakdown.push({ id: 'rigging-web', label: 'Rigging (web)', credits: 0, webCredits: 0 });
  } else if (sel.rigging === 'api') {
    breakdown.push({ id: 'rigging-api', label: 'Rigging (API)', credits: CREDIT_PRICES.riggingApi, webCredits: 0 });
  }
  if (sel.riggingCheck) {
    breakdown.push({ id: 'rigging-check', label: 'Rigging Check', credits: CREDIT_PRICES.riggingCheck, webCredits: null });
  }
  if (sel.t2m && sel.t2m.count > 0) {
    const mode = sel.t2m.mode === 'prime' ? 'prime' : 'swift';
    const unit = mode === 'prime' ? CREDIT_PRICES.text2motionPrime : CREDIT_PRICES.text2motionSwift;
    breakdown.push({
      id: `t2m-${mode}`, label: `Text-to-Motion ${mode === 'prime' ? 'Prime' : 'Swift'} × ${sel.t2m.count}`,
      credits: unit * sel.t2m.count, webCredits: null,
    });
  }
  const nActions = Math.max(0, Math.floor(sel.animationActions || 0));
  if (nActions > 0) {
    breakdown.push({
      id: 'animation', label: `Animation preset × ${nActions} action`,
      credits: perAction * nActions, webCredits: null,
      note: 'Giá/action là giả định — xem bảng giá Meshy hiện tại.',
    });
  }
  const total = breakdown.reduce((s, b) => s + b.credits, 0);
  const webTotal = breakdown.reduce((s, b) => s + (b.webCredits ?? 0), 0);
  return {
    total, breakdown, webTotal,
    freeRemaining: FREE_PLAN.creditsPerMonth - total,
    overFree: total > FREE_PLAN.creditsPerMonth,
    freePlanCredits: FREE_PLAN.creditsPerMonth,
  };
}

// ================= RIGGING CHECK (7 điều kiện) =================
export const RIGGING_CHECK_CONDITIONS = [
  { id: 'single', label: '1 nhân vật duy nhất', code: 'multiple_characters' },
  { id: 'type', label: 'Humanoid hoặc quadruped', code: 'unsupported_type' },
  { id: 'upright', label: 'Đứng thẳng (quadruped: đứng cả 4 chân)', code: 'not_upright' },
  { id: 'limbs', label: 'Tay chân tách khỏi thân và nhau', code: 'limbs_not_separated' },
  { id: 'platform', label: 'Không đứng trên bệ/đế', code: 'on_platform' },
  { id: 'facing', label: 'Quay mặt về phía trước (+Z)', code: 'facing_wrong' },
  { id: 'faces', label: 'Trong giới hạn face (≤ 380.000 tris)', code: 'too_many_faces' },
];
export const RIGGING_CHECK_CREDITS = 1;

// Tay chân có tách khỏi thân không? Đo bằng KHE HỞ KHÔNG KHÍ theo trục X
// (lát khuỷu 58–68% cho tay, lát gối 25–35% cho chân) + — với file đã
// rig — bằng VỊ TRÍ XƯƠNG (xem checkLimbsByBones).
//
// LỖI GỐC của phép đo cũ (đếm cụm bằng lưới 5,4 cm trong lát khuỷu):
// tay buông dọc thân LUÔN chạm thân trong lát đó — cánh tay đi chéo qua
// lát cao 10% nên nối thân với tay — kể cả file rig đúng (boss1, nv2 đã
// rig) cũng chỉ ra 1 cụm. Đo bằng số trên 5 file thật (2026-12-01):
// lát khuỷu full-verts: thandieu 2 cụm (1 tay tách, 1 tay dính), 4 file
// GLB còn lại đều 1 cụm; histogram X của lát khuỷu LIỀN MẠCH, không có
// ô trống nào (nv2/boss1/nv3) — tay áp sát thân, không có khe hở.
// Hạ eps chỉ làm vỡ cụm giả (thandieu eps 0,02 → 8 cụm, trong đó có
// mảnh áo/kiếm sau lưng) nên KHÔNG sửa bằng hạ ngưỡng.
// Phép đo mới: 1 bên được tính là "tách" khi có 1 khối đỉnh (≥ max(20,
// 3% lát)) nằm ngoài khối thân, cách khối thân ≥ 1 ô histogram trống
// (≥ 1 cm) theo trục X. File tay thật sự dính thân vẫn fail đúng
// (thandieu: tay phải dính, detail nêu rõ bên nào).
export function limbGapSides(slice, height) {
  if (!slice || !slice.length) return null;
  const binW = Math.max(0.01, 0.01 * height);
  const hist = new Map();
  for (const p of slice) {
    const b = Math.floor(p[0] / binW);
    hist.set(b, (hist.get(b) || 0) + 1);
  }
  const bins = [...hist.keys()].sort((a, b) => a - b);
  const runs = [];
  let start = bins[0], prev = bins[0], n = hist.get(bins[0]);
  for (let i = 1; i < bins.length; i++) {
    if (bins[i] === prev + 1) { n += hist.get(bins[i]); prev = bins[i]; }
    else { runs.push({ lo: start, hi: prev, n }); start = bins[i]; prev = bins[i]; n = hist.get(bins[i]); }
  }
  runs.push({ lo: start, hi: prev, n });
  const minSide = Math.max(20, Math.round(0.03 * slice.length));
  const gapMin = binW; // ≥ 1 ô trống (≥ 1 cm) mới tính là khe hở thật.
  // Khối thân = dãy chứa x=0 (thân luôn qua trục giữa vì bbox đã căn giữa).
  const ci = runs.findIndex((r) => r.lo <= 0 && 0 <= r.hi);
  if (ci >= 0) {
    const central = runs[ci];
    let leftVerts = 0, rightVerts = 0;
    for (let i = 0; i < ci; i++) leftVerts += runs[i].n;
    for (let i = ci + 1; i < runs.length; i++) rightVerts += runs[i].n;
    const leftGap = ci > 0 ? (central.lo - runs[ci - 1].hi - 1) * binW : 0;
    const rightGap = ci < runs.length - 1 ? (runs[ci + 1].lo - central.hi - 1) * binW : 0;
    return {
      leftSeparated: leftGap >= gapMin && leftVerts >= minSide,
      rightSeparated: rightGap >= gapMin && rightVerts >= minSide,
      leftVerts, rightVerts, leftGap, rightGap, minSide, centralN: central.n, hasTorso: true,
    };
  }
  // Không có khối thân trong lát này (lát chỉ có chi — vd. lát gối nằm
  // dưới đáy thân): 2 bên được tính tách khi mỗi bên có đủ đỉnh và cách
  // trục giữa ≥ 1 ô trống. (Không có dãy chứa x=0 thì KHÔNG được lấy dãy
  // chi lớn nhất làm "thân" giả — lỗi đó từng làm 1 chân thành "thân"
  // và chân còn lại thành "tách" một cách ngẫu nhiên.)
  let leftVerts = 0, rightVerts = 0, leftHi = -Infinity, rightLo = Infinity;
  for (const r of runs) {
    if (r.hi < 0) { leftVerts += r.n; if (r.hi > leftHi) leftHi = r.hi; }
    else if (r.lo > 0) { rightVerts += r.n; if (r.lo < rightLo) rightLo = r.lo; }
  }
  const leftGap = leftHi > -Infinity ? (0 - leftHi - 1) * binW : 0;
  const rightGap = rightLo < Infinity ? (rightLo - 0 - 1) * binW : 0;
  return {
    leftSeparated: leftGap >= gapMin && leftVerts >= minSide,
    rightSeparated: rightGap >= gapMin && rightVerts >= minSide,
    leftVerts, rightVerts, leftGap, rightGap, minSide, centralN: 0, hasTorso: false,
  };
}

// Đo độ tách chi bằng XƯƠNG (chỉ dùng khi file đã rig — joints là map
// tên xương -> [x, y, z] trong không gian rig, tức đã căn giữa, chân Y=0).
// Xương là bằng chứng trực tiếp 1 chi là chi riêng, kể cả khi bề mặt mesh
// của tay áp sát thân (trường hợp của mọi file chibi tay buông): tay tách
// khi 2 bàn tay dang rộng hơn 2 vai (tỉ lệ khoảng cách tay/vai ≥ 1,5×) và
// mỗi bàn tay nằm ngoài vai ≥ 2% chiều cao; chân tách khi 2 bàn chân cách
// nhau ≥ 10% chiều cao. Trục ngang lấy theo hướng vai dang ra (x hoặc z,
// tùy nhân vật quay mặt hướng nào) nên file quay mặt +x/-z vẫn đo đúng.
// Trả null khi không đủ xương để đo (trang tự rơi về phép đo khe hở).
export function checkLimbsByBones(joints, height) {
  if (!joints || typeof joints !== 'object') return null;
  const names = Object.keys(joints);
  if (names.length < 10) return null;
  const norm = (n) => String(n).toLowerCase().replace(/^mixamorig:/, '').replace(/[^a-z0-9]/g, '');
  const sideOf = (n) => {
    const s = norm(n);
    if (s.includes('left')) return 'L';
    if (s.includes('right')) return 'R';
    if (s.endsWith('l')) return 'L';
    if (s.endsWith('r')) return 'R';
    return null;
  };
  const pick = (re) => {
    const out = { L: null, R: null };
    for (const n of names) {
      if (!re.test(norm(n))) continue;
      const s = sideOf(n);
      if (s && !out[s]) out[s] = joints[n];
    }
    return out;
  };
  const shoulder = pick(/shoulder|clavicle/);
  const forearm = pick(/forearm|lowerarm|elbow/);
  const hand = pick(/hand|wrist|palm/);
  const foot = pick(/foot|ankle|toe/);
  const calf = pick(/calf|lowerleg|shin/);
  const usable =
    shoulder.L && shoulder.R && forearm.L && forearm.R && hand.L && hand.R
    && (foot.L || calf.L) && (foot.R || calf.R);
  if (!usable) return null;
  const H = height || 1;
  // Trục ngang = hướng vai dang ra (x hoặc z).
  const axis = Math.abs(shoulder.L[0] - shoulder.R[0]) >= Math.abs(shoulder.L[2] - shoulder.R[2]) ? 0 : 2;
  const span = (a, b) => Math.abs(a[axis] - b[axis]);
  const handSpan = span(hand.L, hand.R);
  const shoulderSpan = span(shoulder.L, shoulder.R) || 1e-9;
  const ratio = handSpan / shoulderSpan;
  const beyond = Math.min(
    Math.abs(hand.L[axis]) - Math.abs(shoulder.L[axis]),
    Math.abs(hand.R[axis]) - Math.abs(shoulder.R[axis]),
  );
  const feet = { L: foot.L || calf.L, R: foot.R || calf.R };
  const footSpan = span(feet.L, feet.R);
  const armsOk = ratio >= 1.5 && beyond >= 0.02 * H;
  const legsOk = footSpan >= 0.10 * H;
  const arms = { ok: armsOk, handSpan, shoulderSpan, ratio, beyond };
  const legs = { ok: legsOk, footSpan };
  return {
    usable: true, method: 'bones', separated: armsOk && legsOk, arms, legs,
    detail: armsOk && legsOk
      ? `Tay tách thân theo xương (2 bàn tay cách nhau ${handSpan.toFixed(2)} m = ${ratio.toFixed(1)}× khoảng cách vai, tay ngoài vai ${(beyond * 100).toFixed(0)} cm), chân tách nhau (2 bàn chân cách nhau ${footSpan.toFixed(2)} m).`
      : `Theo xương: ${armsOk ? `tay tách (tay/vai ${ratio.toFixed(1)}×)` : `tay DÍNH thân (2 bàn tay chỉ cách nhau ${handSpan.toFixed(2)} m = ${ratio.toFixed(1)}× khoảng cách vai, cần ≥ 1,5×)`}; ${legsOk ? `chân tách (${footSpan.toFixed(2)} m)` : `chân DÍNH nhau (2 bàn chân chỉ cách nhau ${footSpan.toFixed(2)} m, cần ≥ ${(0.10 * H).toFixed(2)} m)`}.`,
  };
}

// Tay chân có tách khỏi thân không? Đo bằng lát cắt ngang:
// - biped: lát khuỷu tay (58–68% chiều cao) phải có ≥ 3 cụm (thân + 2 tay);
//   lát gối (25–35%) phải có ≥ 2 cụm (2 chân). Áo choàng/váy che kín chân
//   → 1 cụm → fail limbs_not_separated (đúng hành vi Meshy thật).
// - quadruped: 4 cụm chi dưới đất đã tách nhau (countLimbs).
export function checkLimbsSeparated(positions, bbox, height, type, opts = {}) {
  const minY = bbox.min[1];
  if (type === 'quadruped') {
    const limbs = countLimbs(positions, bbox, height);
    const ok = limbs.limbCount === 4;
    return {
      separated: ok,
      detail: ok ? '4 chân tách nhau, đứng cả 4 chân.' : `Chỉ thấy ${limbs.limbCount}/4 cụm chân dưới đất — chân dính nhau hoặc thiếu chân.`,
      elbowClusters: null, kneeClusters: null, groundLimbs: limbs.limbCount, method: 'ground',
    };
  }
  if (type !== 'humanoid') {
    return { separated: false, detail: 'Không phải humanoid/quadruped — không đo được độ tách chi.', elbowClusters: 0, kneeClusters: 0, groundLimbs: 0, method: 'none' };
  }
  const elbow = positions.filter((p) => p[1] >= minY + 0.58 * height && p[1] <= minY + 0.68 * height);
  const knee = positions.filter((p) => p[1] >= minY + 0.25 * height && p[1] <= minY + 0.35 * height);
  const eps = Math.max(0.03, 0.03 * height);
  // Số cụm cũ giữ lại làm trường chẩn đoán (test cũ + log), KHÔNG dùng
  // để kết luận nữa — xem ghi chú ở đầu hàm về lỗi gốc của phép đếm cụm.
  const elbowClusters = elbow.length ? clusterXZ(elbow, eps).length : 0;
  const kneeClusters = knee.length ? clusterXZ(knee, eps).length : 0;
  const groundLimbs = countLimbs(positions, bbox, height).limbCount;
  // 1. File đã rig: đo bằng xương (bằng chứng trực tiếp, không bị lừa
  // bởi tay áp sát thân).
  const bone = checkLimbsByBones(opts.joints, height);
  if (bone && bone.usable) {
    return {
      separated: bone.separated, detail: bone.detail,
      elbowClusters, kneeClusters, groundLimbs, method: 'bones',
      arms: bone.arms, legs: bone.legs,
    };
  }
  // 2. File mesh-only: đo khe hở không khí theo trục X ở lát khuỷu/gối.
  const arms = limbGapSides(elbow, height);
  const legs = limbGapSides(knee, height);
  const armsOk = !!arms && arms.leftSeparated && arms.rightSeparated;
  const legsOk = !!legs && legs.leftSeparated && legs.rightSeparated;
  const ok = armsOk && legsOk;
  const sideText = (g, label) => {
    if (!g) return `${label}: không đo được`;
    const side = (sep, verts, gap) => (sep
      ? `tách (khe hở ${(gap * 100).toFixed(1)} cm, ${verts} đỉnh)`
      : 'DÍNH thân (không có khe hở — chi áp sát thân)');
    return `${label}: trái ${side(g.leftSeparated, g.leftVerts, g.leftGap)}, phải ${side(g.rightSeparated, g.rightVerts, g.rightGap)}`;
  };
  return {
    separated: ok,
    detail: ok
      ? `Tay tách thân cả 2 bên (lát khuỷu: ${sideText(arms, '')}), chân tách nhau (lát gối: ${sideText(legs, '')}).`
      : `Chi dính thân/nhau — lát khuỷu: ${sideText(arms, 'tay')}; lát gối: ${sideText(legs, 'chân')}. Tay/chân áp sát thân (không có khe hở) thì Meshy thật cũng không tách được — cần dang chi ra (A/T-pose). Áo choàng/váy che kín chân cũng fail ở đây.`,
    elbowClusters, kneeClusters, groundLimbs, method: 'gaps', arms, legs,
  };
}

// Có đứng trên bệ/đế không? Bệ = lát đáy (0–4% chiều cao) rộng hơn hẳn lát
// mắt cá (10–16%): tỉ lệ span > 1.3 trên CẢ HAI trục X và Z. Cần cả hai
// trục vì mũi chân nhô ra phía trước (+Z) làm span Z ở đáy to hơn — đó
// không phải bệ. Bệ hẹp 1 chiều (ván dài) có thể không phát hiện — ghi rõ
// trong docs.
export function checkOnPlatform(positions, bbox, height) {
  const minY = bbox.min[1];
  const span = (lo, hi) => {
    const pts = positions.filter((p) => p[1] >= minY + lo * height && p[1] <= minY + hi * height);
    if (pts.length < 10) return { x: 0, z: 0, n: pts.length };
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of pts) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[2] < z0) z0 = p[2]; if (p[2] > z1) z1 = p[2]; }
    return { x: x1 - x0, z: z1 - z0, n: pts.length };
  };
  const bottom = span(0, 0.04);
  const ankle = span(0.10, 0.16);
  const ratioX = bottom.x / (ankle.x || 1e-9);
  const ratioZ = bottom.z / (ankle.z || 1e-9);
  const onPlatform = bottom.n >= 30 && ratioX > 1.3 && ratioZ > 1.3;
  return {
    onPlatform,
    detail: onPlatform
      ? `Lát đáy rộng gấp ${ratioX.toFixed(2)}× (X) và ${ratioZ.toFixed(2)}× (Z) lát mắt cá — nhân vật đứng trên bệ/đế, Meshy sẽ rig cả cái bệ.`
      : `Không thấy bệ — lát đáy / lát mắt cá = ${ratioX.toFixed(2)}× (X), ${ratioZ.toFixed(2)}× (Z).`,
    ratioX, ratioZ,
  };
}

// Đo toàn bộ facts cho Rigging Check từ geometry (positions là mảng [x,y,z]).
// characterCount: số nhân vật phát hiện (mặc định 1 — trang đếm theo số mesh
// tách rời / số object gốc khi import).
export function measureRiggingCheckFacts(positions, bbox, height, tris, characterCount = 1, opts = {}) {
  const cls = classifyCreature(positions, bbox, height);
  const type = cls.type; // 'humanoid' | 'quadruped' | 'multi-limb' | 'unknown'
  const size = bbox.size;
  const upright = type === 'humanoid'
    ? size[1] >= size[0] && size[1] >= size[2]
    : type === 'quadruped'
      ? countLimbs(positions, bbox, height).limbCount === 4 && !checkGroundAndOrigin(bbox).needsFix
      : false;
  const limbs = checkLimbsSeparated(positions, bbox, height, type, { joints: opts.joints });
  const platform = checkOnPlatform(positions, bbox, height);
  const facing = detectFacing(positions, bbox);
  const tri = checkTriLimit(tris);
  return {
    characterCount, type, upright, groundLimbs: limbs.groundLimbs,
    limbsSeparated: limbs.separated, limbsDetail: limbs.detail,
    limbsMethod: limbs.method, limbsArms: limbs.arms, limbsLegs: limbs.legs,
    onPlatform: platform.onPlatform, platformDetail: platform.detail,
    facing, tris, triOk: tri.ok, triDetail: tri.message,
    classification: cls,
  };
}

// Chạy Rigging Check trên facts đã đo. Trả riggable + animation_type +
// từng điều kiện + mã lỗi đầu tiên (null nếu pass hết). 1 credit / lần.
export function runRiggingCheck(facts) {
  const checks = [];
  const add = (id, label, status, code, detail) => checks.push({ id, label, status, code: status === 'fail' ? code : null, detail });
  add('single', '1 nhân vật duy nhất', facts.characterCount === 1 ? 'pass' : 'fail', 'multiple_characters',
    facts.characterCount === 1 ? 'Chỉ 1 nhân vật.' : `Phát hiện ${facts.characterCount} nhân vật — Meshy chỉ rig 1 nhân vật / task.`);
  const typeOk = facts.type === 'humanoid' || facts.type === 'quadruped';
  add('type', 'Humanoid hoặc quadruped', typeOk ? 'pass' : 'fail', 'unsupported_type',
    typeOk ? `Loại: ${facts.type}.` : `Loại: ${facts.type} — Meshy chỉ rig humanoid hoặc quadruped (sinh vật nhiều chi dùng Smart Rig Beta của trang).`);
  add('upright', 'Đứng thẳng', facts.upright ? 'pass' : 'fail', 'not_upright',
    facts.upright ? 'Đứng thẳng.' : 'Nhân vật không đứng thẳng (quadruped phải đứng cả 4 chân).');
  add('limbs', 'Tay chân tách khỏi thân và nhau', facts.limbsSeparated ? 'pass' : 'fail', 'limbs_not_separated',
    facts.limbsDetail || '');
  add('platform', 'Không đứng trên bệ/đế', !facts.onPlatform ? 'pass' : 'fail', 'on_platform',
    facts.platformDetail || '');
  const facingOk = facts.facing && facts.facing.axis === '+z';
  add('facing', 'Quay mặt về phía trước (+Z)', facingOk ? 'pass' : 'fail', 'facing_wrong',
    facts.facing ? facts.facing.detail : 'Không đo được hướng mặt.');
  add('faces', 'Trong giới hạn face', facts.triOk ? 'pass' : 'fail', 'too_many_faces',
    facts.triDetail || '');
  const failed = checks.filter((c) => c.status === 'fail');
  // Phân loại chặn: chỉ 2 lỗi này chặn cả pipeline LOCAL (validate Bảng
  // Rig chặn thật: nhiều nhân vật 403, quá nhiều tris 400). Các lỗi còn
  // lại (limbs 422, facing — pipeline tự xoay về +Z, on_platform,
  // not_upright, unsupported_type) chỉ là TƯ VẤN với pipeline local:
  // API Meshy thật có thể từ chối, nhưng bản local vẫn rig được.
  const localBlocking = failed.filter((c) => LOCAL_BLOCKING_CHECK_CODES.has(c.code));
  return {
    riggable: failed.length === 0,
    animationType: failed.length === 0 ? facts.type : null,
    checks, failedCount: failed.length,
    errorCode: failed.length ? failed[0].code : null,
    localBlocking, localBlockingCodes: localBlocking.map((c) => c.code),
    advisoryOnly: failed.length > 0 && localBlocking.length === 0,
    credits: RIGGING_CHECK_CREDITS,
    note: 'Mô phỏng Rigging Check của Meshy (1 credit / lần trên API thật). Fail ở đây KHÔNG chặn pipeline local của trang — chỉ báo trước khả năng fail khi gọi API Meshy thật. Ngoại lệ: multiple_characters và too_many_faces thì pipeline local cũng chặn (nhiều nhân vật / quá nhiều tris).',
  };
}

// Các mã lỗi Rigging Check chặn cả pipeline local (còn lại chỉ là tư vấn).
export const LOCAL_BLOCKING_CHECK_CODES = new Set(['multiple_characters', 'too_many_faces']);

// Chia lỗi validateRigRequest theo chính sách của PIPELINE LOCAL (chạy
// trên scene THREE đã nhập xong, không gọi API Meshy thật):
// - invalid_file_format (400, FBX — API bắt buộc GLB) là ADVISORY: file
//   FBX đã nhập thành công thì local xử lý được, xuất GLB ở Bước 5.
//   Giữ nguyên validateRigRequest (nó mô tả API thật, vẫn báo 400).
// - Các lỗi 400 khác + bas-relief / multi-character (403) vẫn BLOCKING.
// - 422 / 403 untextured / 429 vẫn advisory như trước.
export function splitLocalRigErrors(errors = []) {
  const blocking = [], advisory = [];
  for (const e of errors) {
    if (e.code === 'invalid_file_format') {
      advisory.push({ ...e, localNote: 'API Meshy thật chỉ nhận GLB; pipeline local xử lý được file FBX đã nhập và sẽ xuất GLB ở Bước 5.' });
    } else if (e.status === 400 || e.code === 'bas_relief_rejected' || e.code === 'multiple_characters') {
      blocking.push(e);
    } else advisory.push(e);
  }
  return { blocking, advisory };
}

// ================= SKELETON TEMPLATES =================
// 22 xương lõi Mixamo (chuẩn): Hips, Spine, Spine1, Spine2, Neck, Head,
// vai/tay/chân 2 bên + bàn chân + ngón chân.
export const MIXAMO_CORE_BONES = [
  'Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head',
  'LeftShoulder', 'RightShoulder', 'LeftArm', 'RightArm',
  'LeftForeArm', 'RightForeArm', 'LeftHand', 'RightHand',
  'LeftUpLeg', 'RightUpLeg', 'LeftLeg', 'RightLeg',
  'LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase',
];
export const MANNEQUIN_CORE_BONES = [
  'root', 'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head',
  'clavicle_l', 'clavicle_r', 'upperarm_l', 'upperarm_r',
  'lowerarm_l', 'lowerarm_r', 'hand_l', 'hand_r',
  'thigh_l', 'thigh_r', 'calf_l', 'calf_r', 'foot_l', 'foot_r', 'ball_l', 'ball_r',
];
// 9 skeleton template của Meshy Rigging API. meshyrig là mặc định, file
// tính bằng cm; các template khác → file chuyển sang mét + dùng bone của
// skeleton đó. Animation sau đó kế thừa skeleton đã chọn.
export const SKELETON_TEMPLATES = {
  meshyrig: {
    id: 'meshyrig', label: 'MeshyRig v1', default: true, boneCount: 24, naming: 'mixamo', unit: 'cm',
    coreBones: MIXAMO_CORE_BONES,
    note: 'Mặc định. MeshyRig v1 — 24 xương theo tài liệu Meshy CLI; tên xương theo convention Mixamo; file tính bằng cm. 22 xương lõi map đủ; 2 xương còn lại không được đặt tên trong tài liệu công khai — bản clone ghi rõ phần này là chưa xác minh.',
  },
  mixamo: {
    id: 'mixamo', label: 'Mixamo', default: false, boneCount: 22, naming: 'mixamo', unit: 'm',
    coreBones: MIXAMO_CORE_BONES,
    note: 'Skeleton 22 xương chuẩn Mixamo — tương thích trực tiếp với thư viện animation Mixamo và Unity Humanoid. File chuyển sang mét.',
  },
  ue5_mannequin: {
    id: 'ue5_mannequin', label: 'UE5 Mannequin', default: false, boneCount: 23, naming: 'mannequin', unit: 'm',
    coreBones: MANNEQUIN_CORE_BONES,
    note: 'Xương lõi UE5 Mannequin (23 xương). Mannequin đầy đủ còn twist/finger — bản clone map xương lõi, twist giữ tên gốc. File chuyển sang mét.',
  },
  max_biped: {
    id: 'max_biped', label: '3ds Max Biped', default: false, boneCount: 22, naming: 'biped', unit: 'm',
    coreBones: ['Bip001 Pelvis', 'Bip001 Spine', 'Bip001 Spine1', 'Bip001 Spine2', 'Bip001 Neck', 'Bip001 Head',
      'Bip001 L Clavicle', 'Bip001 R Clavicle', 'Bip001 L UpperArm', 'Bip001 R UpperArm',
      'Bip001 L Forearm', 'Bip001 R Forearm', 'Bip001 L Hand', 'Bip001 R Hand',
      'Bip001 L Thigh', 'Bip001 R Thigh', 'Bip001 L Calf', 'Bip001 R Calf',
      'Bip001 L Foot', 'Bip001 R Foot', 'Bip001 L Toe0', 'Bip001 R Toe0'],
    note: '3ds Max Biped — tên xương có khoảng trắng theo đúng quy ước Biped (không phải lỗi đặt tên). Số xương thực tế tùy cấu hình Biped (ngón tay/ngón chân). File chuyển sang mét.',
  },
  unity_humanoid: {
    id: 'unity_humanoid', label: 'Unity Humanoid', default: false, boneCount: 20, naming: 'unity', unit: 'm',
    coreBones: ['Hips', 'LeftUpperLeg', 'RightUpperLeg', 'LeftLowerLeg', 'RightLowerLeg', 'LeftFoot', 'RightFoot',
      'Spine', 'Chest', 'Neck', 'Head', 'LeftShoulder', 'RightShoulder', 'LeftUpperArm', 'RightUpperArm',
      'LeftLowerArm', 'RightLowerArm', 'LeftHand', 'RightHand'],
    note: 'Unity Humanoid — 15 xương bắt buộc + tay/chân đầy đủ; ngón tay/toes là tùy chọn. File chuyển sang mét.',
  },
  maya_human_ik: {
    id: 'maya_human_ik', label: 'Maya HumanIK', default: false, boneCount: 22, naming: 'mixamo', unit: 'm',
    coreBones: MIXAMO_CORE_BONES,
    note: 'Maya HumanIK — tên xương gần giống Mixamo (Hips/Spine/LeftArm…). File chuyển sang mét.',
  },
  blender_rigify_basic_human: {
    id: 'blender_rigify_basic_human', label: 'Blender Rigify (Basic Human)', default: false, boneCount: 24, naming: 'rigify', unit: 'm',
    coreBones: ['hips', 'spine', 'spine.001', 'spine.002', 'chest', 'neck', 'head',
      'shoulder.L', 'shoulder.R', 'upper_arm.L', 'upper_arm.R', 'forearm.L', 'forearm.R',
      'hand.L', 'hand.R', 'thigh.L', 'thigh.R', 'shin.L', 'shin.R', 'foot.L', 'foot.R', 'toe.L', 'toe.R', 'pelvis'],
    note: 'Blender Rigify Basic Human — tên xương snake_case + hậu tố .L/.R. File chuyển sang mét.',
  },
  cc5_hd_neutral_base: {
    id: 'cc5_hd_neutral_base', label: 'CC5 HD Neutral Base', default: false, boneCount: 22, naming: 'cc5', unit: 'm',
    coreBones: ['CC_Base_Hips', 'CC_Base_Spine01', 'CC_Base_Spine02', 'CC_Base_Chest', 'CC_Base_Neck', 'CC_Base_Head',
      'CC_Base_L_Clavicle', 'CC_Base_R_Clavicle', 'CC_Base_L_Upperarm', 'CC_Base_R_Upperarm',
      'CC_Base_L_Forearm', 'CC_Base_R_Forearm', 'CC_Base_L_Hand', 'CC_Base_R_Hand',
      'CC_Base_L_Thigh', 'CC_Base_R_Thigh', 'CC_Base_L_Calf', 'CC_Base_R_Calf',
      'CC_Base_L_Foot', 'CC_Base_R_Foot', 'CC_Base_L_ToeBase', 'CC_Base_R_ToeBase'],
    note: 'Character Creator 5 HD Neutral Base — tiền tố CC_Base_*. File chuyển sang mét.',
  },
  daz_genesis9: {
    id: 'daz_genesis9', label: 'DAZ Genesis 9', default: false, boneCount: 24, naming: 'genesis9', unit: 'm',
    coreBones: ['hip', 'abdomenLower', 'abdomenUpper', 'chestLower', 'chestUpper', 'neckLower', 'neckUpper', 'head',
      'lShldr', 'rShldr', 'lUpperArm', 'rUpperArm', 'lForeArm', 'rForeArm', 'lHand', 'rHand',
      'lThigh', 'rThigh', 'lShin', 'rShin', 'lFoot', 'rFoot', 'lToe', 'rToe'],
    note: 'DAZ Genesis 9 — tên camelCase, tiền tố l/r. File chuyển sang mét.',
  },
};

// Đổi chiều cao theo đơn vị của template: MeshyRig tính bằng cm, template
// khác chuyển sang mét.
export function convertHeightMeters(heightMeters, templateId) {
  const template = SKELETON_TEMPLATES[templateId] || SKELETON_TEMPLATES.meshyrig;
  if (template.unit === 'cm') return { value: heightMeters * 100, unit: 'cm', template: template.id };
  return { value: heightMeters, unit: 'm', template: template.id };
}

// Map tên xương clone (standard64) -> tên Mixamo.
const MIXAMO_MAP = {
  Pelvis: 'Hips', Spine01: 'Spine', Spine02: 'Spine1', Chest: 'Spine2',
  Neck01: 'Neck', Head: 'Head',
  Clavicle_L: 'LeftShoulder', Clavicle_R: 'RightShoulder',
  UpperArm_L: 'LeftArm', UpperArm_R: 'RightArm',
  ForeArm_L: 'LeftForeArm', ForeArm_R: 'RightForeArm',
  Hand_L: 'LeftHand', Hand_R: 'RightHand',
  Thigh_L: 'LeftUpLeg', Thigh_R: 'RightUpLeg',
  Calf_L: 'LeftLeg', Calf_R: 'RightLeg',
  Foot_L: 'LeftFoot', Foot_R: 'RightFoot',
  Ball_L: 'LeftToeBase', Ball_R: 'RightToeBase',
  Thumb01_L: 'LeftHandThumb1', Thumb01_R: 'RightHandThumb1',
  Thumb02_L: 'LeftHandThumb2', Thumb02_R: 'RightHandThumb2',
  Index01_L: 'LeftHandIndex1', Index01_R: 'RightHandIndex1',
  Index02_L: 'LeftHandIndex2', Index02_R: 'RightHandIndex2',
  Middle01_L: 'LeftHandMiddle1', Middle01_R: 'RightHandMiddle1',
  Middle02_L: 'LeftHandMiddle2', Middle02_R: 'RightHandMiddle2',
  Ring01_L: 'LeftHandRing1', Ring01_R: 'RightHandRing1',
  Ring02_L: 'LeftHandRing2', Ring02_R: 'RightHandRing2',
  Pinky01_L: 'LeftHandPinky1', Pinky01_R: 'RightHandPinky1',
  Pinky02_L: 'LeftHandPinky2', Pinky02_R: 'RightHandPinky2',
};

// Build a two-sided name map from center entries + left-side pairs.
// flipClone flips the clone's side suffix (_L -> _R); flipTemplate flips
// the template's side marker. Center bones are listed once, no flip.
function sideMap(center, pairs, flipTemplate) {
  const m = { ...center };
  for (const [c, t] of pairs) {
    m[c] = t;
    const cR = c.replace('_L', '_R');
    if (cR !== c) m[cR] = flipTemplate(t);
  }
  return m;
}
const TEMPLATE_NAME_MAPS = {
  biped: sideMap(
    { Pelvis: 'Bip001 Pelvis', Spine01: 'Bip001 Spine', Spine02: 'Bip001 Spine1', Chest: 'Bip001 Spine2', Neck01: 'Bip001 Neck', Head: 'Bip001 Head' },
    [
      ['Clavicle_L', 'Bip001 L Clavicle'], ['UpperArm_L', 'Bip001 L UpperArm'], ['ForeArm_L', 'Bip001 L Forearm'],
      ['Hand_L', 'Bip001 L Hand'], ['Thigh_L', 'Bip001 L Thigh'], ['Calf_L', 'Bip001 L Calf'],
      ['Foot_L', 'Bip001 L Foot'], ['Ball_L', 'Bip001 L Toe0'],
    ],
    (s) => s.replace(' L ', ' R '),
  ),
  unity: sideMap(
    { Pelvis: 'Hips', Spine01: 'Spine', Spine02: 'Chest', Chest: 'UpperChest', Neck01: 'Neck', Head: 'Head' },
    [
      ['Clavicle_L', 'LeftShoulder'], ['UpperArm_L', 'LeftUpperArm'], ['ForeArm_L', 'LeftLowerArm'],
      ['Hand_L', 'LeftHand'], ['Thigh_L', 'LeftUpperLeg'], ['Calf_L', 'LeftLowerLeg'],
      ['Foot_L', 'LeftFoot'], ['Ball_L', 'LeftToes'],
      ['Thumb01_L', 'Left Thumb Proximal'], ['Thumb02_L', 'Left Thumb Intermediate'],
      ['Index01_L', 'Left Index Proximal'], ['Index02_L', 'Left Index Intermediate'],
      ['Middle01_L', 'Left Middle Proximal'], ['Middle02_L', 'Left Middle Intermediate'],
      ['Ring01_L', 'Left Ring Proximal'], ['Ring02_L', 'Left Ring Intermediate'],
      ['Pinky01_L', 'Left Little Proximal'], ['Pinky02_L', 'Left Little Intermediate'],
    ],
    (s) => s.replace(/^Left/, 'Right'),
  ),
  rigify: sideMap(
    { Pelvis: 'hips', Spine01: 'spine', Spine02: 'spine.001', Chest: 'spine.002', Neck01: 'neck', Head: 'head' },
    [
      ['Clavicle_L', 'shoulder.L'], ['UpperArm_L', 'upper_arm.L'], ['ForeArm_L', 'forearm.L'],
      ['Hand_L', 'hand.L'], ['Thigh_L', 'thigh.L'], ['Calf_L', 'shin.L'],
      ['Foot_L', 'foot.L'], ['Ball_L', 'toe.L'],
      ['Thumb01_L', 'thumb.01.L'], ['Thumb02_L', 'thumb.02.L'],
      ['Index01_L', 'f_index.01.L'], ['Index02_L', 'f_index.02.L'],
      ['Middle01_L', 'f_middle.01.L'], ['Middle02_L', 'f_middle.02.L'],
      ['Ring01_L', 'f_ring.01.L'], ['Ring02_L', 'f_ring.02.L'],
      ['Pinky01_L', 'f_pinky.01.L'], ['Pinky02_L', 'f_pinky.02.L'],
    ],
    (s) => s.replace(/\.L$/, '.R'),
  ),
  cc5: sideMap(
    { Pelvis: 'CC_Base_Hips', Spine01: 'CC_Base_Spine01', Spine02: 'CC_Base_Spine02', Chest: 'CC_Base_Chest', Neck01: 'CC_Base_Neck', Head: 'CC_Base_Head' },
    [
      ['Clavicle_L', 'CC_Base_L_Clavicle'], ['UpperArm_L', 'CC_Base_L_Upperarm'], ['ForeArm_L', 'CC_Base_L_Forearm'],
      ['Hand_L', 'CC_Base_L_Hand'], ['Thigh_L', 'CC_Base_L_Thigh'], ['Calf_L', 'CC_Base_L_Calf'],
      ['Foot_L', 'CC_Base_L_Foot'], ['Ball_L', 'CC_Base_L_ToeBase'],
      ['Thumb01_L', 'CC_Base_L_Thumb1'], ['Thumb02_L', 'CC_Base_L_Thumb2'],
      ['Index01_L', 'CC_Base_L_Index1'], ['Index02_L', 'CC_Base_L_Index2'],
      ['Middle01_L', 'CC_Base_L_Middle1'], ['Middle02_L', 'CC_Base_L_Middle2'],
      ['Ring01_L', 'CC_Base_L_Ring1'], ['Ring02_L', 'CC_Base_L_Ring2'],
      ['Pinky01_L', 'CC_Base_L_Pinky1'], ['Pinky02_L', 'CC_Base_L_Pinky2'],
    ],
    (s) => s.replace('_L_', '_R_'),
  ),
  genesis9: sideMap(
    { Pelvis: 'hip', Spine01: 'abdomenLower', Spine02: 'abdomenUpper', Chest: 'chestLower', UpperChest: 'chestUpper', Neck01: 'neckLower', Neck02: 'neckUpper', Head: 'head' },
    [
      ['Clavicle_L', 'lShldr'], ['UpperArm_L', 'lUpperArm'], ['ForeArm_L', 'lForeArm'],
      ['Hand_L', 'lHand'], ['Thigh_L', 'lThigh'], ['Calf_L', 'lShin'],
      ['Foot_L', 'lFoot'], ['Ball_L', 'lToe'],
      ['Thumb01_L', 'lThumb1'], ['Thumb02_L', 'lThumb2'],
      ['Index01_L', 'lIndex1'], ['Index02_L', 'lIndex2'],
      ['Middle01_L', 'lMiddle1'], ['Middle02_L', 'lMiddle2'],
      ['Ring01_L', 'lRing1'], ['Ring02_L', 'lRing2'],
      ['Pinky01_L', 'lPinky1'], ['Pinky02_L', 'lPinky2'],
    ],
    (s) => s.replace(/^l/, 'r'),
  ),
};

// Áp template lên rig đã sinh. joints: [{name, parent, position}].
// Trả joints đã đổi tên + số xương map được + xương giữ tên gốc + thông tin
// kế thừa cho animation. Xương map trùng tên đích: xương sau giữ tên gốc.
export function applySkeletonTemplate(rigJoints, templateId) {
  const template = SKELETON_TEMPLATES[templateId] || SKELETON_TEMPLATES.meshyrig;
  const nameMap = {};
  if (template.naming === 'mixamo') {
    for (const j of rigJoints) if (MIXAMO_MAP[j.name]) nameMap[j.name] = MIXAMO_MAP[j.name];
  } else if (template.naming === 'mannequin') {
    // Dùng cùng map Unreal của meshy-clips.js (giữ nhất quán với export preset).
    const names = rigJoints.map((j) => j.name);
    const { map } = presetBoneMap('unreal', names);
    for (const j of rigJoints) if (map[j.name] && map[j.name] !== j.name) nameMap[j.name] = map[j.name];
  } else if (TEMPLATE_NAME_MAPS[template.naming]) {
    const tm = TEMPLATE_NAME_MAPS[template.naming];
    for (const j of rigJoints) if (tm[j.name]) nameMap[j.name] = tm[j.name];
  }
  // Trùng tên đích: xương sau giữ tên gốc.
  const usedTargets = new Set();
  const finalMap = {};
  const unmapped = [];
  for (const j of rigJoints) {
    const target = nameMap[j.name];
    if (target && !usedTargets.has(target)) { finalMap[j.name] = target; usedTargets.add(target); }
    else if (target) unmapped.push({ name: j.name, reason: `trùng tên đích ${target} — giữ tên gốc` });
    else unmapped.push({ name: j.name, reason: 'không có trong template — giữ tên gốc' });
  }
  const joints = rigJoints.map((j) => ({
    ...j,
    name: finalMap[j.name] || j.name,
    parent: j.parent ? (finalMap[j.parent] || j.parent) : j.parent,
  }));
  const boneNames = joints.map((j) => j.name);
  return {
    ok: true, template,
    joints, boneNames,
    mappedCount: Object.keys(finalMap).length,
    unmapped,
    inherited: inheritTemplateForAnimation(template.id),
    note: template.note,
  };
}

// Animation kế thừa skeleton đã chọn: clip sau này chỉ dùng tên xương của template.
export function inheritTemplateForAnimation(templateId) {
  const template = SKELETON_TEMPLATES[templateId] || SKELETON_TEMPLATES.meshyrig;
  return {
    skeleton: template.id, templateLabel: template.label,
    boneNames: template.coreBones,
    note: `Animation kế thừa skeleton ${template.label} — clip chỉ dùng tên xương của template này (${template.coreBones.length} xương lõi).`,
  };
}

// Rig-type vocabulary: the page's rig kinds are 'humanoid' | 'quadruped' |
// 'smartrig', but the Meshy API validators speak 'biped' | 'quadruped'.
// A humanoid rig IS a biped rig — normalize at every validator boundary,
// otherwise every biped preset / Text-to-Motion is wrongly refused with
// rig_type_mismatch (bug found in a real browser 2026-11-30: the Auto
// Pipeline rigged fine at 85/100 but could add 0 presets and export
// failed validation, and the queue clicked 60 times with 0 clips added).
export function normalizeRigType(t) {
  if (t === 'humanoid') return 'biped';
  return t;
}

// Include Fingers — CHỈ biped. Thêm 5 ngón × 2 đoạn / bàn tay.
// handType: 'normal' (20 xương), 'mitten' (tay khối găng tay — ít finger
// bone hơn: 1 ngón cái + 1 khối găng / tay = 8 xương), 'block' (tay khối
// đặc, không tách được ngón nào → 422 fingers_not_available, không tính credit).
// TRUNG THỰC: chỉ là bone ngón tay — cử động tinh xảo (cầm nắm, gõ phím,
// chụm ngón) vẫn cần keyframe thủ công.
const FINGER_DEFS = [
  { key: 'Thumb', label: 'ngón cái' }, { key: 'Index', label: 'ngón trỏ' },
  { key: 'Middle', label: 'ngón giữa' }, { key: 'Ring', label: 'ngón áp út' },
  { key: 'Pinky', label: 'ngón út' },
];
export function includeFingers(rigJoints, rigType, handType = 'normal') {
  if (normalizeRigType(rigType) !== 'biped') {
    return { ok: false, code: 'fingers_biped_only', joints: rigJoints, added: 0, reason: 'Include Fingers chỉ hỗ trợ biped — quadruped / sinh vật nhiều chi không có bàn tay người.' };
  }
  if (handType === 'block') {
    return { ok: false, code: 'fingers_not_available', status: 422, joints: rigJoints, added: 0, reason: 'Tay khối đặc (block hands) — không tách được ngón nào, chỉ rig được không có finger bone. Lỗi 422: skeleton không khả dụng với fingers → không tính credit.', creditCharged: false };
  }
  const names = new Set(rigJoints.map((j) => j.name));
  if ([...names].some((n) => /Thumb|Index|Middle|Ring|Pinky|Mitten/.test(n))) {
    return { ok: true, joints: rigJoints, added: 0, note: 'Rig đã có xương ngón tay — không thêm nữa.' };
  }
  const hands = rigJoints.filter((j) => /^(Hand_[LR]|LeftHand|RightHand)$/.test(j.name));
  if (!hands.length) {
    return { ok: false, code: 'no_hand_joint', joints: rigJoints, added: 0, reason: 'Không tìm thấy khớp bàn tay (Hand) để gắn ngón.' };
  }
  const defs = handType === 'mitten'
    ? [{ key: 'Thumb', label: 'ngón cái' }, { key: 'Mitten', label: 'khối găng' }]
    : FINGER_DEFS;
  const added = [];
  for (const hand of hands) {
    const isLeft = /_L$|^Left/.test(hand.name);
    const side = isLeft ? 'L' : 'R';
    const style = hand.name.includes('Left') || hand.name.includes('Right') ? 'mixamo' : 'clone';
    for (const f of defs) {
      const n1 = style === 'mixamo' ? `${isLeft ? 'Left' : 'Right'}Hand${f.key}1` : `${f.key}01_${side}`;
      const n2 = style === 'mixamo' ? `${isLeft ? 'Left' : 'Right'}Hand${f.key}2` : `${f.key}02_${side}`;
      const p = hand.position || [0, 0, 0];
      const spread = (defs.indexOf(f) - (defs.length - 1) / 2) * 0.024;
      added.push({ name: n1, parent: hand.name, position: [p[0] + spread, p[1] + 0.02, p[2] + 0.02] });
      added.push({ name: n2, parent: n1, position: [p[0] + spread, p[1] + 0.04, p[2] + 0.03] });
    }
  }
  return {
    ok: true, joints: [...rigJoints, ...added], added: added.length,
    note: handType === 'mitten'
      ? 'Tay găng tay (mitten): chỉ thêm ngón cái + khối găng / tay (8 xương). CHỈ là bone — cử động tinh xảo vẫn cần keyframe thủ công.'
      : 'Đã thêm xương ngón tay (5 ngón × 2 đoạn / tay). CHỈ là bone — cử động tinh xảo (cầm nắm, gõ phím, chụm ngón) vẫn cần keyframe thủ công.',
  };
}

// ================= TEXT-TO-MOTION (2 mode) =================
export const T2M_MODES = {
  swift: { id: 'swift', label: 'Swift', credits: CREDIT_PRICES.text2motionSwift, returns: 'BVH', quality: 'nhanh, chất lượng cơ bản' },
  prime: { id: 'prime', label: 'Prime', credits: CREDIT_PRICES.text2motionPrime, returns: 'FBX', quality: 'chất lượng cao hơn' },
};
export const T2M_LIMITS = {
  maxPromptChars: 400, minDurationSec: 2, maxDurationSec: 10,
  durationStepSec: 0.5, retentionDays: 3, bipedOnly: true,
};
// Validate kiểu API (lỗi mang status 400 như API Meshy thật).
export function validateTextToMotion({ prompt, durationSec, mode, rigType }) {
  const errors = [];
  const p = String(prompt ?? '');
  if (!p.trim()) errors.push({ code: 'prompt_empty', status: 400, message: 'Prompt trống — nhập mô tả động tác.' });
  if (p.length > T2M_LIMITS.maxPromptChars) {
    errors.push({ code: 'prompt_too_long', status: 400, message: `Prompt dài ${p.length} ký tự — tối đa ${T2M_LIMITS.maxPromptChars} ký tự. Bớt ${p.length - T2M_LIMITS.maxPromptChars} ký tự.` });
  }
  const d = Number(durationSec);
  const stepOk = Number.isFinite(d) && Math.abs(d * 2 - Math.round(d * 2)) < 1e-9;
  if (!Number.isFinite(d) || d < T2M_LIMITS.minDurationSec || d > T2M_LIMITS.maxDurationSec || !stepOk) {
    errors.push({ code: 'invalid_duration', status: 400, message: `Duration phải 2–10 giây, theo bước 0.5s (nhận ${durationSec}). Ví dụ hợp lệ: 2, 2.5, 5, 10.` });
  }
  if (!T2M_MODES[mode]) errors.push({ code: 'invalid_mode', status: 400, message: `Mode phải là swift hoặc prime (nhận ${mode}).` });
  if (rigType && normalizeRigType(rigType) !== 'biped') {
    errors.push({ code: 'unsupported_rig_type', status: 400, message: 'Text-to-Motion chỉ hỗ trợ biped — quadruped bị từ chối rõ ràng. Dùng preset quadruped ở Bước 4 thay vì Text-to-Motion.' });
  }
  if (errors.length) return { ok: false, errors };
  const m = T2M_MODES[mode];
  return {
    ok: true, errors: [], credits: m.credits, returns: m.returns, mode: m.id,
    retentionDays: T2M_LIMITS.retentionDays,
    warning: `Task chỉ giữ ${T2M_LIMITS.retentionDays} ngày — apply clip trước khi hết hạn, sau đó task bị xoá.`,
  };
}

// ================= ANIMATION API =================
export const ANIMATION_API_LIMITS = { maxActions: 10, minActions: 1 };
// actions: [{id, name, rigType: 'biped'|'quadruped', species?: string}]
// rig_type phải khớp: biped anim chỉ lên biped rig; quadruped anim dùng được
// trên MỌI quadruped rig bất kể tên loài (species bị bỏ qua).
export function validateAnimationApi({ actions, rigType, rigSpecies }) {
  const errors = [];
  const list = Array.isArray(actions) ? actions : [];
  const rt = normalizeRigType(rigType); // 'humanoid' rig IS a biped rig
  if (list.length < ANIMATION_API_LIMITS.minActions) {
    errors.push({ code: 'no_actions', status: 400, message: 'Chưa chọn action nào — chọn 1–10 preset.' });
  }
  if (list.length > ANIMATION_API_LIMITS.maxActions) {
    errors.push({ code: 'too_many_actions', status: 400, message: `Đã chọn ${list.length} action — Animation API tối đa ${ANIMATION_API_LIMITS.maxActions} action / file. Bỏ bớt ${list.length - ANIMATION_API_LIMITS.maxActions}.` });
  }
  const seen = new Set();
  const dupes = [];
  for (const a of list) {
    if (seen.has(a.id)) dupes.push(a.id);
    seen.add(a.id);
  }
  if (dupes.length) {
    errors.push({ code: 'duplicate_action', status: 400, message: `Action trùng lặp: ${[...new Set(dupes)].join(', ')} — mỗi action chỉ được chọn 1 lần.` });
  }
  for (const a of list) {
    if (a.rigType === 'biped' && rt !== 'biped') {
      errors.push({ code: 'rig_type_mismatch', status: 400, message: `Action "${a.name}" là biped nhưng rig hiện tại là ${rigType} — biped anim chỉ lên biped rig.` });
    }
    if (a.rigType === 'quadruped' && rt !== 'quadruped') {
      errors.push({ code: 'rig_type_mismatch', status: 400, message: `Action "${a.name}" là quadruped nhưng rig hiện tại là ${rigType} — quadruped anim chỉ lên quadruped rig.` });
    }
    // Quadruped: species KHÔNG cần khớp — anim chó dùng được trên rig sói.
  }
  if (errors.length) return { ok: false, errors, credits: 0 };
  return {
    ok: true, errors: [],
    credits: list.length * CREDIT_PRICES.animationPerAction,
    perActionCredits: CREDIT_PRICES.animationPerAction,
    note: 'Credit từng action tính riêng. Quadruped anim dùng được trên mọi quadruped rig bất kể tên loài.',
    rigSpeciesNote: rt === 'quadruped' ? `Rig loài ${rigSpecies || '(không rõ)'} — anim quadruped bất kỳ loài nào cũng tương thích.` : null,
  };
}

// Post-processing: change_fps (24/25/30/60), fbx2usdz, extract_armature.
// Nếu post_process mà không có file FBX → task fail + ghi chú hoàn credit.
export const POST_PROCESS_OPS = ['change_fps', 'fbx2usdz', 'extract_armature'];
export function validatePostProcess({ ops, hasFbx }) {
  const errors = [];
  const list = Array.isArray(ops) ? ops : [];
  for (const op of list) {
    if (op.type === 'change_fps' && !FPS_OPTIONS.includes(op.fps)) {
      errors.push({ code: 'invalid_fps', status: 400, message: `FPS phải là một trong ${FPS_OPTIONS.join('/')} (nhận ${op.fps}).` });
    }
    if ((op.type === 'fbx2usdz' || op.type === 'extract_armature') && !hasFbx) {
      errors.push({
        code: 'missing_fbx', status: 400,
        message: `Post-process "${op.type}" cần file FBX nhưng task không có FBX — task fail.`,
        refund: 'Credit của task sẽ được hoàn lại (Meshy hoàn credit khi post-processing fail do thiếu FBX).',
      });
    }
    if (!POST_PROCESS_OPS.includes(op.type)) {
      errors.push({ code: 'unknown_post_process', status: 400, message: `Post-process không rõ: ${op.type}.` });
    }
  }
  return { ok: errors.length === 0, errors };
}

// ================= TASK QUEUE (mô phỏng cloud, chạy local) =================
// Mô hình task của Meshy: job nối nhau bằng task_id (rig_task_id ->
// motion_task_id -> animation), trạng thái queued/processing/succeeded/
// failed, poll trạng thái, giới hạn đồng thời, retry khi fail, timeout 300s.
export const TASK_STATES = ['queued', 'processing', 'succeeded', 'failed'];
export const TASK_TIMEOUT_MS = 300000; // 300s như API Meshy
export const TASK_MAX_ATTEMPTS = 3;
export const TASK_MAX_CONCURRENT = 2;

export function createTaskQueue({ maxConcurrent = TASK_MAX_CONCURRENT, timeoutMs = TASK_TIMEOUT_MS, nowFn = () => Date.now() } = {}) {
  let seq = 0;
  const tasks = [];
  const log = [];
  const find = (id) => tasks.find((t) => t.id === id) || null;
  const snap = (t) => ({
    id: t.id, kind: t.kind, label: t.label, parentId: t.parentId,
    state: t.state, attempts: t.attempts, maxAttempts: t.maxAttempts,
    error: t.error, detail: t.detail,
    elapsedMs: t.startedAt != null ? (t.finishedAt ?? nowFn()) - t.startedAt : 0,
  });
  const pushLog = (t, state) => log.push({ taskId: t.id, kind: t.kind, state, at: nowFn() });
  return {
    submit({ kind, label, parentId = null, payload = {} }) {
      const id = `task_${kind}_${String(++seq).padStart(3, '0')}`;
      const t = {
        id, kind, label, parentId, payload,
        state: 'queued', attempts: 0, maxAttempts: TASK_MAX_ATTEMPTS,
        createdAt: nowFn(), startedAt: null, finishedAt: null,
        error: null, detail: '',
      };
      tasks.push(t);
      pushLog(t, 'queued');
      return snap(t);
    },
    // Nối job con vào job cha: motion_task_id kế thừa rig_task_id, v.v.
    chain(parentTask, { kind, label, payload = {} }) {
      const parentId = typeof parentTask === 'string' ? parentTask : parentTask.id;
      return this.submit({ kind, label, parentId, payload });
    },
    activeCount() { return tasks.filter((t) => t.state === 'processing').length; },
    canStart() { return this.activeCount() < maxConcurrent; },
    start(id) {
      const t = find(id);
      if (!t) return { ok: false, reason: 'task_not_found' };
      if (t.state !== 'queued') return { ok: false, reason: 'task_not_queued', detail: `state=${t.state}` };
      if (!this.canStart()) return { ok: false, reason: 'concurrency_limit', detail: `Đang chạy ${this.activeCount()}/${maxConcurrent} task — chờ task khác xong.` };
      t.state = 'processing';
      t.startedAt = nowFn();
      t.attempts += 1;
      pushLog(t, 'processing');
      return { ok: true, task: snap(t) };
    },
    succeed(id, detail = '') {
      const t = find(id);
      if (!t) return { ok: false, reason: 'task_not_found' };
      t.state = 'succeeded';
      t.finishedAt = nowFn();
      t.detail = detail;
      pushLog(t, 'succeeded');
      return { ok: true, task: snap(t) };
    },
    fail(id, error, detail = '') {
      const t = find(id);
      if (!t) return { ok: false, reason: 'task_not_found' };
      t.state = 'failed';
      t.finishedAt = nowFn();
      t.error = error;
      t.detail = detail;
      pushLog(t, 'failed');
      return { ok: true, task: snap(t) };
    },
    retry(id) {
      const t = find(id);
      if (!t) return { ok: false, reason: 'task_not_found' };
      if (t.state !== 'failed') return { ok: false, reason: 'only_failed_can_retry', detail: `state=${t.state}` };
      if (t.attempts >= t.maxAttempts) return { ok: false, reason: 'max_attempts_reached', detail: `Đã thử ${t.attempts}/${t.maxAttempts} lần.` };
      t.state = 'queued';
      t.error = null;
      t.finishedAt = null;
      pushLog(t, 'queued');
      return { ok: true, task: snap(t) };
    },
    // Poll trạng thái — như client poll API Meshy.
    poll(id) {
      const t = find(id);
      return t ? snap(t) : null;
    },
    // Đánh dấu các task processing quá timeout -> failed (code 'timeout').
    checkTimeouts(now = nowFn()) {
      const timedOut = [];
      for (const t of tasks) {
        if (t.state === 'processing' && t.startedAt != null && now - t.startedAt > timeoutMs) {
          t.state = 'failed';
          t.finishedAt = now;
          t.error = 'timeout';
          t.detail = `Task quá ${timeoutMs / 1000}s — timeout như API Meshy.`;
          pushLog(t, 'failed');
          timedOut.push(snap(t));
        }
      }
      return timedOut;
    },
    list() { return tasks.map(snap); },
    taskLog() { return [...log]; },
    get maxConcurrent() { return maxConcurrent; },
    get timeoutMs() { return timeoutMs; },
  };
}

// ================= BẢNG RIG — validate toàn bộ tham số rig =================
// Tham số + mặc định + giá trị hợp lệ + mã lỗi theo phân tích "Bảng Rig".
import { PACKS, TOTAL_CLIPS } from './packs.js';

export const RIG_REQUEST_DEFAULTS = {
  animationType: 'biped',
  skeletonTemplate: 'meshyrig',
  includeFingers: false,
  heightMetersBiped: 1.7, // mặc định biped; quadruped không mặc định — giữ nguyên kích thước gốc
  maxTris: 380000,
  remeshTarget: 300000,
  remeshTargetQuadTopology: 150000,
  maxFileUrlMB: 400,
  maxFileDataUriMB: 100,
  maxFacesOver100MB: 10000000,
};
export const T2M_DEFAULT_MODE = 'prime'; // Text-to-Motion mặc định Prime

// Validate 1 rig request. params:
// { animationType, skeletonTemplate, includeFingers, handType,
//   heightMeters, tris, fileFormat, fileSizeBytes, isDataUri, faces,
//   hasDraco, hasTexture, assetType ('normal'|'bas-relief'|'multi-character'|'unclear-limbs'|'untextured'),
//   characterCount, facing }
// Trả {ok, errors:[{code,status,message,creditCharged}], credits, creditCharged,
//   normalized:{heightMeters, unit, heightNote}}.
// Mã lỗi: 400 = tham số sai, 403 = asset bị từ chối, 422 = skeleton không
// khả dụng. Validate chạy TRƯỚC khi task bắt đầu nên lỗi nào cũng không
// tính credit — riêng 422 được ghi rõ trong phân tích là không tính credit.
export function validateRigRequest(p = {}) {
  const errors = [];
  const err = (code, status, message, creditCharged = false) =>
    errors.push({ code, status, message, creditCharged });
  const animType = p.animationType || RIG_REQUEST_DEFAULTS.animationType;
  if (animType !== 'biped' && animType !== 'quadruped') {
    err('invalid_animation_type', 400, `animation_type phải là biped hoặc quadruped (nhận ${p.animationType}).`);
  }
  const templateId = p.skeletonTemplate || RIG_REQUEST_DEFAULTS.skeletonTemplate;
  if (!SKELETON_TEMPLATES[templateId]) {
    err('invalid_skeleton_template', 400, `skeleton_template không rõ: ${templateId} — chọn 1 trong 9 mẫu (${Object.keys(SKELETON_TEMPLATES).join(', ')}).`);
  }
  // skeleton_template / include_fingers kèm quadruped → 400: quadruped
  // dùng skeleton quadruped riêng, không dùng template humanoid, không có tay người.
  if (animType === 'quadruped' && templateId !== 'meshyrig') {
    err('template_not_allowed_quadruped', 400, `Quadruped không dùng skeleton_template humanoid (${templateId}) — quadruped dùng skeleton quadruped riêng.`);
  }
  if (animType === 'quadruped' && p.includeFingers) {
    err('fingers_not_allowed_quadruped', 400, 'Include Fingers chỉ hỗ trợ biped — quadruped không có bàn tay người.');
  }
  if (p.includeFingers && p.handType === 'block') {
    err('fingers_not_available', 422, 'Tay khối đặc — chỉ rig được không có finger bone. Lỗi 422: skeleton không khả dụng với fingers → không tính credit.');
  }
  // height_meters: biped mặc định 1.7; âm → 400; quadruped giữ nguyên kích thước gốc.
  let heightMeters = null;
  let heightNote = null;
  if (animType === 'quadruped') {
    heightNote = 'Quadruped không có height_meters mặc định — giữ nguyên kích thước gốc của model.';
    if (p.heightMeters != null) heightNote += ` (height_meters=${p.heightMeters} bị bỏ qua.)`;
  } else {
    heightMeters = p.heightMeters != null ? Number(p.heightMeters) : RIG_REQUEST_DEFAULTS.heightMetersBiped;
    if (!Number.isFinite(heightMeters) || heightMeters <= 0) {
      err('invalid_height_meters', 400, `height_meters phải > 0 (nhận ${p.heightMeters}). Mặc định biped là ${RIG_REQUEST_DEFAULTS.heightMetersBiped} m.`);
    }
  }
  // Giới hạn hình học.
  if (Number.isFinite(p.tris) && p.tris > RIG_REQUEST_DEFAULTS.maxTris) {
    err('too_many_faces', 400, `Model có ${p.tris.toLocaleString()} tris — vượt giới hạn 380.000. Gợi ý remesh về ≤ ${RIG_REQUEST_DEFAULTS.remeshTarget.toLocaleString()} (≤ ${RIG_REQUEST_DEFAULTS.remeshTargetQuadTopology.toLocaleString()} nếu quad topology).`);
  }
  // Định dạng file: GLB bắt buộc cho API.
  if (p.fileFormat && p.fileFormat.toLowerCase() !== 'glb') {
    err('invalid_file_format', 400, `Rigging API bắt buộc file GLB (nhận .${p.fileFormat}). FBX chỉ dùng được trên web, không dùng cho API.`);
  }
  if (Number.isFinite(p.fileSizeBytes)) {
    const mb = p.fileSizeBytes / (1024 * 1024);
    const limit = p.isDataUri ? RIG_REQUEST_DEFAULTS.maxFileDataUriMB : RIG_REQUEST_DEFAULTS.maxFileUrlMB;
    if (mb > limit) {
      err('file_too_large', 400, `File ${mb.toFixed(1)} MB — vượt giới hạn ${limit} MB (${p.isDataUri ? 'data URI' : 'URL'}).`);
    }
    if (mb > 100 && Number.isFinite(p.faces) && p.faces > RIG_REQUEST_DEFAULTS.maxFacesOver100MB) {
      err('too_many_faces', 400, `File > 100 MB chỉ cho tối đa ${RIG_REQUEST_DEFAULTS.maxFacesOver100MB.toLocaleString()} face (nhận ${p.faces.toLocaleString()}).`);
    }
  }
  if (p.hasDraco) {
    err('draco_not_supported', 400, 'File dùng nén Draco — Rigging API không hỗ trợ Draco, xuất GLB không nén.');
  }
  if (p.facing && p.facing !== '+z') {
    err('facing_wrong', 400, `Nhân vật quay mặt về ${p.facing}, phải về +Z. Trang tự xoay được — bấm "Chuẩn hoá hướng mặt" trước khi rig.`);
  }
  // Loại asset bị từ chối.
  if (p.assetType === 'bas-relief') {
    err('bas_relief_rejected', 403, 'Bas-relief (phù điêu / mesh dẹt một mặt) bị từ chối — Meshy chỉ rig nhân vật 3D đầy đủ.');
  } else if (p.assetType === 'multi-character') {
    err('multiple_characters', 403, 'Nhiều nhân vật trong 1 mesh bị từ chối — tách thành từng nhân vật riêng.');
  } else if (p.assetType === 'untextured') {
    err('untextured_mesh', 403, 'Mesh không có texture bị từ chối — texture trước khi rig (xem Bước 2).');
  } else if (p.assetType === 'unclear-limbs') {
    err('limbs_not_separated', 422, 'Chi không rõ / dính thân — skeleton không khả dụng. Lỗi 422 → không tính credit.');
  }
  if (Number.isFinite(p.characterCount) && p.characterCount !== 1) {
    err('multiple_characters', 403, `Phát hiện ${p.characterCount} nhân vật — chỉ rig 1 nhân vật / task.`);
  }
  if (p.hasTexture === false) {
    err('untextured_mesh', 403, 'Mesh không có texture bị từ chối — texture trước khi rig (xem Bước 2).');
  }
  // ---- Bổ sung 3: mã lỗi Rigging API đầy đủ ----
  // URL-based rigging: cần model_url hoặc input_task_id.
  if (p.inputMode === 'url' && !p.modelUrl && !p.inputTaskId) {
    err('missing_model_url', 400, 'Thiếu model_url và input_task_id — rig qua URL cần 1 trong 2.');
  }
  if (p.inputMode === 'url' && p.modelUrl && p.urlDownloadable === false) {
    err('model_url_unreachable', 400, `URL không tải được: ${p.modelUrl} — kiểm tra link công khai / quyền truy cập.`);
  }
  // texture_image_url: tối đa 20 MB, phải là PNG.
  if (p.textureImageUrl) {
    if (Number.isFinite(p.textureImageSizeMB) && p.textureImageSizeMB > 20) {
      err('texture_image_too_large', 400, `texture_image_url ${p.textureImageSizeMB} MB — tối đa 20 MB.`);
    }
    if (p.textureImageFormat && p.textureImageFormat.toLowerCase() !== 'png') {
      err('texture_image_not_png', 400, `Ảnh texture phải là PNG (nhận ${p.textureImageFormat}).`);
    }
    if (p.includeFingers) {
      err('fingers_texture_image_url', 400, 'Include Fingers không dùng được cùng texture_image_url — bỏ 1 trong 2.');
    }
  }
  if (p.includeFingers && p.quadTopology) {
    err('fingers_quad_topology', 400, 'Include Fingers không dùng được với quad topology — dùng triangle topology hoặc tắt fingers.');
  }
  if (p.headerReadable === false) {
    err('header_unreadable', 400, 'File > 100 MB không đọc được header (ví dụ nén Draco) — xuất GLB không nén, header đơn giản.');
  }
  if (p.headerTooComplex) {
    err('header_too_complex', 400, 'Header file quá phức tạp — đơn giản hoá scene (ít node / material) rồi thử lại.');
  }
  // 422: body không tìm thấy / template không khả dụng cho model.
  if (p.bodyFound === false) {
    err('body_not_found', 422, 'Không tìm thấy humanoid body trong model — kiểm tra lại mesh (có thể là vật thể, không phải nhân vật). Lỗi 422 → không tính credit.');
  }
  if (p.templateAvailable === false) {
    err('template_not_available', 422, `Template ${templateId} không khả dụng cho model này. Lỗi 422 → không tính credit — thử template khác.`);
  }
  // 429: vượt rate limit — header Retry-After, chờ rồi thử lại.
  if (p.rateLimited) {
    err('rate_limited', 429, `Vượt rate limit — chờ ${p.retryAfterSec ?? 60}s (header Retry-After) rồi thử lại.`);
  }
  const unit = convertHeightMeters(heightMeters ?? RIG_REQUEST_DEFAULTS.heightMetersBiped, templateId);
  return {
    ok: errors.length === 0,
    errors,
    credits: errors.length === 0 ? CREDIT_PRICES.riggingApi : 0,
    creditCharged: false, // validate trước khi task chạy → lỗi nào cũng không tính credit
    normalized: {
      animationType: animType, skeletonTemplate: templateId,
      heightMeters, heightUnit: unit.unit, heightValue: unit.value, heightNote,
      includeFingers: !!p.includeFingers,
    },
  };
}

// ================= BẢNG ANIMATION — validate Animation API request =================
// params: { rigTaskId, rigTaskState, actions:[{id,name,rigType,species}],
//   rigType, rigSpecies, motionTaskId?, postProcess:[{type,fps?}], hasFbx,
//   downloadMode: 'current'|'all' }
// - rig_task_id bắt buộc + phải SUCCEEDED.
// - action_ids 1–10, không trùng, rig_type khớp (dùng validateAnimationApi).
// - danh sách 1 ID = action_id (dạng đơn).
// - motion_task_id: copy-on-create — animation task copy clip của motion task
//   lúc tạo; clip đầu ra tên retarget_clip, hết hạn 3 ngày.
export function validateAnimationRequest(p = {}) {
  const errors = [];
  if (!p.rigTaskId) {
    errors.push({ code: 'missing_rig_task_id', status: 400, message: 'Thiếu rig_task_id — Animation API cần rig đã xong để gắn animation.' });
  } else if (p.rigTaskState && p.rigTaskState !== 'succeeded') {
    errors.push({ code: 'rig_task_not_succeeded', status: 400, message: `rig_task_id ${p.rigTaskId} đang ở trạng thái ${p.rigTaskState} — phải SUCCEEDED mới gắn animation được.` });
  }
  const api = validateAnimationApi({ actions: p.actions, rigType: p.rigType, rigSpecies: p.rigSpecies });
  errors.push(...api.errors);
  const post = validatePostProcess({ ops: (p.postProcess || []).map((op) => ({
    ...op,
    // change_fps mặc định 30 khi không ghi fps.
    fps: op.type === 'change_fps' && op.fps == null ? 30 : op.fps,
  })), hasFbx: !!p.hasFbx });
  errors.push(...post.errors);
  const actions = Array.isArray(p.actions) ? p.actions : [];
  const downloadMode = p.downloadMode === 'current' ? 'current' : 'all';
  return {
    ok: errors.length === 0,
    errors,
    credits: errors.length === 0 ? api.credits : 0,
    rigTaskId: p.rigTaskId || null,
    singleActionId: actions.length === 1 ? actions[0].id : null,
    motion: p.motionTaskId ? {
      motionTaskId: p.motionTaskId,
      copyOnCreate: true,
      outputClipName: 'retarget_clip',
      expiresInDays: 3,
      warning: 'Animation task copy clip của motion task lúc tạo (copy-on-create) — clip retarget_clip hết hạn sau 3 ngày, apply trước khi hết hạn.',
    } : null,
    downloadMode,
    downloadNote: downloadMode === 'current'
      ? 'Current: chỉ tải clip đang phát.'
      : 'All Added: tải tất cả clip đã thêm trong 1 file.',
  };
}

// ================= THƯ VIỆN PRESET — 5 category của Meshy =================
export const PRESET_CATEGORIES = ['Walk & Run', 'Daily Actions', 'Dancing', 'Fighting', 'Body Movements'];
const PRESET_CATEGORY_BY_KIND = {
  'Walk & Run': ['walk', 'run', 'locomotion'],
  'Daily Actions': ['idle', 'sit', 'wave', 'bow', 'gesture', 'daily', 'carry', 'greeting', 'meditate', 'salute'],
  Dancing: ['dance'],
  Fighting: ['attack', 'slash', 'thrust', 'jab', 'cross', 'combo', 'block', 'parry', 'dodge', 'kick', 'uppercut', 'hook', 'spin', 'slam', 'lunge', 'counter', 'finisher', 'staff-spin', 'staff-sweep', 'sword-draw', 'flying-kick', 'palm', 'qigong', 'drunken', 'crane', 'tiger', 'whip'],
  'Body Movements': ['jump', 'fall', 'getup'],
};
export function classifyPresetCategory(kind) {
  for (const [cat, kinds] of Object.entries(PRESET_CATEGORY_BY_KIND)) {
    if (kinds.includes(kind)) return cat;
  }
  return 'Body Movements';
}
// Xếp 81 clip procedural của clone vào đúng 5 category của Meshy + 1 clip
// quadruped mẫu. Mỗi preset: ID / Name / Category / SubCategory / rig_type / Preview.
// Meshy thật có 600+ preset — ghi rõ trong trang.
export function buildPresetLibrary() {
  const presets = [];
  for (const pack of PACKS) {
    for (const c of pack.clips) {
      presets.push({
        id: `${pack.id}:${c.id}`,
        name: c.name,
        category: classifyPresetCategory(c.kind),
        subCategory: pack.name,
        rigType: 'biped',
        preview: `${c.kind} · ${c.duration.toFixed(1)}s`,
        kind: c.kind, duration: c.duration, packId: pack.id, clipId: c.id,
      });
    }
  }
  presets.push({
    id: 'quadruped:quad_walk', name: 'Quadruped Walk', category: 'Walk & Run',
    subCategory: 'Quadruped mẫu', rigType: 'quadruped',
    preview: 'walk · 2.0s (walk biped retarget qua role map quadruped)',
    kind: 'walk', duration: 2.0, packId: 'quadruped', clipId: 'quad_walk',
  });
  return { presets, total: presets.length, bipedCount: TOTAL_CLIPS, meshyRealCount: '600+' };
}

// QUADRUPED CHỈ CÓ WALKING: rig quadruped mà chọn preset khác walking →
// từ chối rõ ràng (theo Meshy).
export function validateQuadrupedPreset({ rigType, clipKind }) {
  if (rigType !== 'quadruped') return { ok: true };
  if (clipKind === 'walk') return { ok: true };
  return {
    ok: false, code: 'quadruped_only_walking', status: 400,
    message: `Quadruped chỉ có Walking — preset "${clipKind}" bị từ chối. Chọn preset Walking cho rig quadruped.`,
  };
}

// ================= KINH TẾ CREDIT =================
export const CREDIT_STRATEGIES = [
  { id: 'swift-prototype', title: 'Swift để prototype, Prime chỉ khi cần', detail: 'Text-to-Motion Swift 3 credit thay vì Prime 10 credit khi đang thử ý tưởng — tiết kiệm 7 credit / task. Chỉ dùng Prime cho sản phẩm cuối.' },
  { id: 'web-first', title: 'Thử preset trên web miễn phí trước', detail: 'Rigging web 0 credit — thử preset và xem trước trên web trước khi đưa vào pipeline API tính phí.' },
  { id: 'check-first', title: 'Rigging Check (1 credit) trước khi rig (5 credit)', detail: 'Check fail thì sửa model trước, tránh mất 5 credit cho 1 rig fail.' },
  { id: 'batch-10', title: 'Ghép tối đa 10 action / 1 file Animation API', detail: 'Mỗi action tính credit riêng — ghép chung 1 file vẫn tính từng action, nhưng đỡ task lẻ và quản lý 1 file duy nhất.' },
  { id: 'web-rig', title: 'Rig web 0 credit khi không cần tự động hoá', detail: 'Chỉ dùng Rigging API (5 credit) khi cần chạy pipeline tự động bằng script/CLI.' },
];
// Tiết kiệm khi dùng Swift thay Prime cho n task Text-to-Motion.
export function estimateT2MSavings(count) {
  const n = Math.max(0, Math.floor(count || 0));
  return {
    count: n,
    swiftTotal: n * CREDIT_PRICES.text2motionSwift,
    primeTotal: n * CREDIT_PRICES.text2motionPrime,
    saved: n * (CREDIT_PRICES.text2motionPrime - CREDIT_PRICES.text2motionSwift),
  };
}

// ================= THƯ VIỆN ANIMATION — TÌM KIẾM / LỌC / YÊU THÍCH =================
// filters: { query, category, subCategory, rigType, minDuration, maxDuration,
// favorites: Set|string[] of preset ids } — all optional, combined with AND.
export function filterPresets(presets, filters = {}) {
  const q = (filters.query || '').trim().toLowerCase();
  const fav = filters.favorites ? new Set(filters.favorites) : null;
  return presets.filter((p) => {
    if (q && !(`${p.name} ${p.id} ${p.subCategory || ''}`.toLowerCase().includes(q))) return false;
    if (filters.category && p.category !== filters.category) return false;
    if (filters.subCategory && p.subCategory !== filters.subCategory) return false;
    if (filters.rigType && p.rigType !== filters.rigType) return false;
    if (filters.minDuration != null && p.duration < filters.minDuration) return false;
    if (filters.maxDuration != null && p.duration > filters.maxDuration) return false;
    if (fav && !fav.has(p.id)) return false;
    return true;
  });
}

// ================= LỊCH SỬ TASK TRONG PHIÊN =================
// In-memory log of every task_id the page creates (rig, T2M, animation,
// export, auto pipeline): { taskId, kind, state, credits, startedAt, detail }.
export function createTaskHistoryLog() {
  const entries = [];
  return {
    add(entry) {
      const e = { taskId: entry.taskId, kind: entry.kind || 'task', state: entry.state || 'queued', credits: entry.credits || 0, startedAt: entry.startedAt || new Date().toISOString(), detail: entry.detail || '' };
      entries.push(e);
      return e;
    },
    update(taskId, patch) {
      const e = entries.find((x) => x.taskId === taskId);
      if (e) Object.assign(e, patch);
      return e || null;
    },
    list() { return entries.slice(); },
    count() { return entries.length; },
    totalCredits() { return entries.reduce((s, e) => s + (e.credits || 0), 0); },
    byState(state) { return entries.filter((e) => e.state === state); },
    toJSON() { return JSON.stringify({ exportedAt: new Date().toISOString(), totalCredits: this.totalCredits(), count: entries.length, entries }, null, 2); },
  };
}

// ================= BỔ SUNG 3: BẢNG MÃ LỖI ĐẦY ĐỦ =================
// Bảng tra cứu mã lỗi Rigging API + Rigging Check API (ra mắt 25/11/2026).
export const ERROR_CODE_TABLE = {
  riggingApi: [
    { code: 'missing_model_url', status: 400, condition: 'Thiếu model_url và input_task_id (rig qua URL).', creditCharged: false },
    { code: 'model_url_unreachable', status: 400, condition: 'URL không tải được.', creditCharged: false },
    { code: 'invalid_file_format', status: 400, condition: 'File không phải .glb (API bắt buộc GLB).', creditCharged: false },
    { code: 'file_too_large', status: 400, condition: 'File > 400 MB (URL) / > 100 MB (data URI).', creditCharged: false },
    { code: 'too_many_faces', status: 400, condition: 'File > 100 MB có > 10.000.000 face; hoặc > 380.000 tris.', creditCharged: false },
    { code: 'header_unreadable', status: 400, condition: 'File > 100 MB không đọc được header (ví dụ Draco).', creditCharged: false },
    { code: 'header_too_complex', status: 400, condition: 'Header quá phức tạp.', creditCharged: false },
    { code: 'draco_not_supported', status: 400, condition: 'File dùng nén Draco.', creditCharged: false },
    { code: 'texture_image_too_large', status: 400, condition: 'texture_image_url > 20 MB.', creditCharged: false },
    { code: 'texture_image_not_png', status: 400, condition: 'Ảnh texture không phải PNG.', creditCharged: false },
    { code: 'invalid_height_meters', status: 400, condition: 'height_meters âm / = 0.', creditCharged: false },
    { code: 'invalid_skeleton_template', status: 400, condition: 'Template không hợp lệ (chỉ 9 mẫu).', creditCharged: false },
    { code: 'fingers_not_allowed_quadruped', status: 400, condition: 'Include Fingers kèm quadruped.', creditCharged: false },
    { code: 'fingers_texture_image_url', status: 400, condition: 'Include Fingers kèm texture_image_url.', creditCharged: false },
    { code: 'fingers_quad_topology', status: 400, condition: 'Include Fingers kèm quad topology.', creditCharged: false },
    { code: 'template_not_allowed_quadruped', status: 400, condition: 'Skeleton template humanoid kèm quadruped.', creditCharged: false },
    { code: 'facing_wrong', status: 400, condition: 'Nhân vật không quay mặt về +Z.', creditCharged: false },
    { code: 'body_not_found', status: 422, condition: 'Không tìm thấy humanoid body.', creditCharged: false },
    { code: 'fingers_not_available', status: 422, condition: 'Chỉ rig được không có finger bone khi include_fingers = true.', creditCharged: false },
    { code: 'limbs_not_separated', status: 422, condition: 'Chi không rõ / dính thân — skeleton không khả dụng.', creditCharged: false },
    { code: 'template_not_available', status: 422, condition: 'Template không khả dụng cho model này.', creditCharged: false },
    { code: 'rate_limited', status: 429, condition: 'Vượt rate limit — chờ theo header Retry-After rồi thử lại.', creditCharged: false },
  ],
  riggingCheckApi: [
    { code: 'missing_input_task_id', status: 400, condition: 'Thiếu input_task_id.', creditCharged: false },
    { code: 'task_not_found', status: 400, condition: 'Task không tồn tại.', creditCharged: false },
    { code: 'task_not_succeeded', status: 400, condition: 'Task chưa SUCCEEDED.', creditCharged: false },
    { code: 'invalid_api_key', status: 401, condition: 'API key không hợp lệ.', creditCharged: false },
    { code: 'insufficient_credits', status: 402, condition: 'Không đủ credit.', creditCharged: false },
    { code: 'free_plan_check_not_allowed', status: 402, condition: 'Gói Free không được dùng Rigging Check.', creditCharged: false },
    { code: 'bas_relief_rejected', status: 403, condition: 'Bas-relief bị từ chối.', creditCharged: false },
    { code: 'preview_not_found', status: 404, condition: 'Không tìm thấy preview image.', creditCharged: false },
    { code: 'task_expired', status: 404, condition: 'Task hết hạn (quá 3 ngày).', creditCharged: false },
    { code: 'rate_limited', status: 429, condition: 'Rate limit / quá nhiều task chờ.', creditCharged: false },
  ],
};
export const RIGGING_CHECK_API_LAUNCHED = '2026-11-25';

// 429 helper: vượt rate limit → trả Retry-After (giây).
export function checkRateLimit({ requests, limit, retryAfterSec = 60 } = {}) {
  const limited = Number.isFinite(requests) && Number.isFinite(limit) && requests > limit;
  return {
    limited,
    status: limited ? 429 : 200,
    code: limited ? 'rate_limited' : null,
    retryAfterSec: limited ? retryAfterSec : 0,
    message: limited ? `Vượt rate limit (${requests}/${limit}) — chờ ${retryAfterSec}s (header Retry-After) rồi thử lại.` : 'Trong giới hạn rate limit.',
  };
}

// Validate Rigging Check API request. params:
// { inputTaskId, taskExists, taskState, apiKeyValid, credits, creditsRequired,
//   plan, assetType, previewExists, taskExpired, pendingTasks, maxPending,
//   rateLimited, retryAfterSec }
export function validateRiggingCheckRequest(p = {}) {
  const errors = [];
  const err = (code, status, message) => errors.push({ code, status, message, creditCharged: false });
  if (!p.inputTaskId) err('missing_input_task_id', 400, 'Thiếu input_task_id.');
  else if (p.taskExists === false) err('task_not_found', 400, `Task ${p.inputTaskId} không tồn tại.`);
  else if (p.taskState && p.taskState !== 'succeeded') err('task_not_succeeded', 400, `Task ${p.inputTaskId} đang ở trạng thái ${p.taskState} — phải SUCCEEDED mới check được.`);
  if (p.apiKeyValid === false) err('invalid_api_key', 401, 'API key không hợp lệ.');
  if (p.plan === 'free') err('free_plan_check_not_allowed', 402, 'Gói Free không được dùng Rigging Check — nâng cấp gói hoặc dùng Rigging Check mô phỏng trong trang (miễn phí).');
  else if (Number.isFinite(p.credits) && Number.isFinite(p.creditsRequired) && p.credits < p.creditsRequired) {
    err('insufficient_credits', 402, `Không đủ credit — cần ${p.creditsRequired}, còn ${p.credits}.`);
  }
  if (p.assetType === 'bas-relief') err('bas_relief_rejected', 403, 'Bas-relief bị từ chối.');
  if (p.previewExists === false) err('preview_not_found', 404, 'Không tìm thấy preview image của task.');
  if (p.taskExpired) err('task_expired', 404, 'Task hết hạn (quá 3 ngày) — tạo task mới.');
  if (p.rateLimited || (Number.isFinite(p.pendingTasks) && Number.isFinite(p.maxPending) && p.pendingTasks > p.maxPending)) {
    err('rate_limited', 429, `Rate limit / quá nhiều task chờ — chờ ${p.retryAfterSec ?? 60}s rồi thử lại.`);
  }
  return {
    ok: errors.length === 0,
    errors,
    launched: RIGGING_CHECK_API_LAUNCHED,
    note: 'Rigging Check API ra mắt 25/11/2026 — kiểm tra trước khi rig, 1 credit / lần.',
  };
}

// ================= FINGER BONES SÂU =================
// Tên bone ngón theo Mixamo (ví dụ LeftHandThumb1).
export const FINGER_BONE_NAMES = {
  Left: ['LeftHandThumb1', 'LeftHandThumb2', 'LeftHandIndex1', 'LeftHandIndex2', 'LeftHandMiddle1', 'LeftHandMiddle2', 'LeftHandRing1', 'LeftHandRing2', 'LeftHandPinky1', 'LeftHandPinky2'],
  Right: ['RightHandThumb1', 'RightHandThumb2', 'RightHandIndex1', 'RightHandIndex2', 'RightHandMiddle1', 'RightHandMiddle2', 'RightHandRing1', 'RightHandRing2', 'RightHandPinky1', 'RightHandPinky2'],
};
// Bảng trường hợp bị từ chối khi include_fingers — tất cả không tính credit.
export const FINGER_CASES = [
  { case: 'fingers + quadruped', code: 'fingers_not_allowed_quadruped', status: 400, creditCharged: false, action: 'Tắt Include Fingers — quadruped không có bàn tay người.' },
  { case: 'fingers + texture_image_url', code: 'fingers_texture_image_url', status: 400, creditCharged: false, action: 'Bỏ 1 trong 2: fingers hoặc texture_image_url.' },
  { case: 'fingers + quad topology', code: 'fingers_quad_topology', status: 400, creditCharged: false, action: 'Dùng triangle topology hoặc tắt fingers.' },
  { case: 'chỉ rig được không có finger bone', code: 'fingers_not_available', status: 422, creditCharged: false, action: 'Rig không có finger bone (không tính credit) hoặc sửa topology bàn tay rồi thử lại.' },
  { case: 'không rig được bàn tay có ngón', code: 'fingers_failed', status: 'failed', creditCharged: false, action: 'Thử lại với include_fingers = false.' },
];
// Đánh giá topology bàn tay từ geometry: đếm cụm ngón ở vùng đầu ngón
// (vượt quá khớp tay theo hướng cổ tay → tay một đoạn > 0.02 m).
// positions: [[x,y,z]...]; handPos/wristPos: [x,y,z].
// full: ngón tách rõ → đủ bone; partial: mitten/stylized → ít bone, animate
// cả bàn tay như 1 khối; block: tay khối đặc → 0 bone.
// Ghi chú: skeleton có thể có thêm bone phụ cho tóc/quần áo.
export function assessHandTopology(positions, handPos, wristPos) {
  if (!positions?.length || !handPos || !wristPos) {
    return { quality: 'unknown', fingerClusters: 0, expectedBones: 0, note: 'Không đo được topology bàn tay (thiếu vị trí khớp tay/cổ tay).' };
  }
  const d = [handPos[0] - wristPos[0], handPos[1] - wristPos[1], handPos[2] - wristPos[2]];
  const len = Math.hypot(...d) || 1;
  const dir = d.map((x) => x / len);
  // Đầu ngón: vượt quá khớp tay theo hướng cổ tay → tay một đoạn > 0.02 m.
  const tips = [];
  for (const p of positions) {
    const rel = [p[0] - handPos[0], p[1] - handPos[1], p[2] - handPos[2]];
    const along = rel[0] * dir[0] + rel[1] * dir[1] + rel[2] * dir[2];
    const dist = Math.hypot(...rel);
    if (along > 0.02 && dist < 0.12) tips.push(p);
  }
  // Gom cụm đầu ngón trong 3D bằng union-find (nối chuỗi, eps 0.008 m):
  // ngón tách rõ (trục cách nhau ~0.02 m) giữ riêng; khối mitten liền
  // mạch nối thành 1 cụm. (Gom trên mặt phẳng chiếu 2D làm mặt cắt hình
  // trụ của các ngón chồng nhau nên gộp nhầm.)
  const parent = tips.map((_, i) => i);
  const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  for (let i = 0; i < tips.length; i++) {
    for (let j = i + 1; j < tips.length; j++) {
      if (Math.hypot(tips[i][0] - tips[j][0], tips[i][1] - tips[j][1], tips[i][2] - tips[j][2]) < 0.008) parent[find(i)] = find(j);
    }
  }
  const groups = new Map();
  tips.forEach((_, i) => { const r = find(i); groups.set(r, (groups.get(r) || 0) + 1); });
  const big = [...groups.values()].filter((n) => n >= 3);
  const n = big.length;
  if (n >= 4) {
    return { quality: 'full', fingerClusters: n, expectedBones: 20, note: `Ngón tách rõ (${n} cụm đầu ngón) — đủ bone ngón (5 ngón × 2 đoạn / tay, vd ${FINGER_BONE_NAMES.Left[0]}).`, animateNote: 'Animate từng ngón được.' };
  }
  if (n >= 2) {
    return { quality: 'partial', fingerClusters: n, expectedBones: 8, note: `Tay stylized/mitten (${n} cụm đầu ngón) — ít finger bone hơn (ngón cái + khối găng / tay).`, animateNote: 'Animate cả bàn tay như 1 khối.' };
  }
  return { quality: 'block', fingerClusters: n, expectedBones: 0, note: 'Tay khối đặc (0–1 cụm đầu ngón) — không tách được ngón, chỉ rig được không có finger bone (422, không tính credit).', animateNote: 'Animate cả bàn tay như 1 khối.' };
}

// ================= QUADRUPED SÂU =================
// Walking + running tặng kèm. Nếu Meshy không tạo được 1 trong 2 thì URL
// tương ứng rỗng nhưng task VẪN thành công.
export function quadrupedBonusClips({ walkOk = true, runOk = true } = {}) {
  return {
    walkUrl: walkOk ? 'walk' : '',
    runUrl: runOk ? 'run' : '',
    taskSucceeded: true,
    note: walkOk && runOk
      ? 'Tặng kèm cả walking + running.'
      : `Không tạo được ${[!walkOk ? 'walking' : null, !runOk ? 'running' : null].filter(Boolean).join(' + ')} — URL tương ứng rỗng nhưng task vẫn thành công.`,
  };
}

// ================= SMART RIG BETA — GIỚI HẠN =================
export const SMART_RIG_LIMITS = {
  animationLibrary: false,
  textToMotion: false,
  downloadFormats: ['GLB'],
  note: 'Smart Rig (Beta) KHÔNG dùng được animation library (cả preset lẫn Text-to-Motion), chỉ tải xuống dạng GLB — là bước đệm; muốn animate phải export sang DCC (Blender/Maya) rồi rig lại hoặc animate thủ công.',
};
export function validateSmartRigAnimation({ rigType, actionType }) {
  if (rigType !== 'smartrig') return { ok: true };
  return {
    ok: false, code: 'smartrig_no_animation_library', status: 400,
    message: `Smart Rig (Beta) không dùng được ${actionType === 'text2motion' ? 'Text-to-Motion' : 'preset animation'} — Smart Rig chỉ tải xuống dạng GLB, muốn animate phải export sang DCC.`,
  };
}

// ================= MESHYRIG — NGHIÊN CỨU (27/10/2026) =================
// MeshyRig là NGHIÊN CỨU, chưa phải sản phẩm thương mại: agent-driven dùng
// vision-language model, 3 cấp (template có sẵn → skeleton primitives đặt
// bone trực tiếp → custom algorithm viết code trong sandbox); xử lý cấu
// trúc cuộn bằng geodesic distance dọc bề mặt thay vì khoảng cách đường
// thẳng (vd đuôi lợn cuộn); skinning tính độ dày cục bộ + vật cản hình học
// (bụng dày/chân mỏng không gán nhầm).
export const MESHYRIG_RESEARCH = {
  published: '2026-10-27',
  status: 'research',
  note: 'Đây là nghiên cứu, chưa phải sản phẩm thương mại.',
  levels: [
    'Cấp 1 — template có sẵn: chọn skeleton template khớp loại nhân vật.',
    'Cấp 2 — skeleton primitives: đặt bone trực tiếp lên model bằng VLM.',
    'Cấp 3 — custom algorithm: agent viết code rig trong sandbox cho trường hợp lạ.',
  ],
  geodesic: 'Cấu trúc cuộn (đuôi lợn cuộn): đo geodesic distance dọc bề mặt thay vì khoảng cách đường thẳng — đường thẳng nối nhầm qua khe cuộn, geodesic đi theo bề mặt.',
  skinning: 'Skinning tính độ dày cục bộ + vật cản hình học: bụng dày và chân mỏng không gán nhầm trọng số cho nhau.',
};
// Demo đo được: ống cuộn tổng hợp (helix). A ở vòng 1, B ở vòng 2 ngay trên
// A (cùng x/z, lệch 1 bước cuộn theo y). Đường thẳng = bước cuộn (nhỏ —
// nối nhầm qua khe); geodesic = độ dài cung 1 vòng helix (đi theo bề mặt).
export function geodesicDemo({ turns = 2, radius = 0.1, pitch = 0.02 } = {}) {
  const straight = pitch; // A->B thẳng qua khe cuộn
  const geodesic = Math.sqrt((2 * Math.PI * radius) ** 2 + pitch ** 2); // 1 vòng helix
  return {
    turns, radius, pitch,
    straight, geodesic,
    ratio: geodesic / straight,
    verdict: `Đường thẳng ${straight.toFixed(3)} m nối nhầm qua khe cuộn; geodesic ${geodesic.toFixed(3)} m đi theo bề mặt — gấp ${Math.round(geodesic / straight)}×. Rig dùng geodesic mới đặt bone đúng trên đuôi cuộn.`,
  };
}

// ================= CHẨN ĐOÁN & KHẮC PHỤC — 4 LỖI PHỔ BIẾN =================
export const DIAGNOSIS_CASES = [
  {
    id: 'stuck-props',
    symptom: 'Vật thể / quần áo di chuyển như 1 khối',
    cause: 'Phần chạm nhau bị dính khi bind — weight lan sang prop/quần áo.',
    fix: 'Prompt tách biệt khi tạo model; tách prop gắn bone sau khi rig; tách geometry trong Blender rồi bind lại.',
    check: 'Kiểm tra phụ kiện dính mesh (Bước 3 — vùng đỏ)',
  },
  {
    id: 'floating',
    symptom: 'Nhân vật lơ lửng / trên hoặc dưới sàn',
    cause: 'Root bone sai do nhân vật không căn giữa hoặc bàn chân không ở Y=0.',
    fix: 'Kiểm tra + tự sửa bằng auto-fix chuẩn hoá (mặt +Z, căn giữa, chân Y=0) đã có trong trang.',
    check: 'Kiểm tra vị trí + tự sửa (Bước 3)',
  },
  {
    id: 'tearing',
    symptom: 'Mesh rách / kéo giãn ở khớp',
    cause: 'Topology xấu ở khớp (tam giác dài, mật độ không đều).',
    fix: 'Remesh về ≤ 300.000 tris (≤ 150.000 nếu quad topology), hoặc retopology ngoài Blender.',
    check: 'Kiểm tra topology / tris (Bước 1 + Bước 3)',
  },
  {
    id: 'rig-points',
    symptom: 'Đặt rig point sai (vai/hông lệch khi đi bộ)',
    cause: 'Point không đặt tại khớp giải phẫu.',
    fix: 'Đặt point tại khớp giải phẫu; xem preview chu kỳ đi bộ 2 giây là thấy lỗi vai/hông; sai 2 lần thì sửa mesh, đừng đặt lại point trên mesh hỏng.',
    check: 'Kiểm tra mapping + preview đi bộ 2s (Bước 3 + Bước 4)',
  },
];
// facts: { extraMeshes, flareRatio, groundNeedsFix, tris, unweighted,
//   maxDev, mappingCoverage, testRigPoses }
export function diagnoseCharacter(f = {}) {
  const out = [];
  const get = (id) => DIAGNOSIS_CASES.find((c) => c.id === id);
  if ((f.extraMeshes || 0) > 0 || (f.flareRatio || 0) > 1.5) {
    out.push({ ...get('stuck-props'), severity: 'warn', detail: `extraMeshes=${f.extraMeshes || 0}, flareRatio=${(f.flareRatio || 0).toFixed(2)}` });
  }
  if (f.groundNeedsFix) {
    out.push({ ...get('floating'), severity: 'fail', detail: 'Nhân vật chưa căn giữa / chân chưa chạm Y=0.' });
  }
  if ((f.tris || 0) > 300000 || (f.unweighted || 0) > 0 || (f.maxDev || 0) > 0.05) {
    out.push({ ...get('tearing'), severity: 'warn', detail: `tris=${f.tris || 0}, unweighted=${f.unweighted || 0}, maxDev=${(f.maxDev || 0).toFixed(3)}` });
  }
  if ((f.mappingCoverage ?? 1) < 1 || (f.testRigPoses != null && f.testRigPoses < 14)) {
    out.push({ ...get('rig-points'), severity: 'warn', detail: `mapping=${Math.round((f.mappingCoverage ?? 1) * 100)}%, testRigPoses=${f.testRigPoses ?? '?'}/14` });
  }
  return out;
}

// ================= SO SÁNH 5 CÔNG CỤ =================
// Mỗi ô: { text, win } — win=true là mặt thắng của công cụ đó.
export const COMPARE_TABLE = {
  tools: ['Meshy', 'AccuRIG', 'Mixamo', 'Rigify', 'Auto-Rig Pro'],
  rows: [
    {
      aspect: 'Cloud / tự động hoá',
      Meshy: { text: 'Web + API + CLI, 1–2 phút / nhân vật', win: true },
      AccuRIG: { text: 'Desktop, cần cài đặt', win: false },
      Mixamo: { text: 'Web, nhanh', win: true },
      Rigify: { text: 'Trong Blender, thủ công', win: false },
      'Auto-Rig Pro': { text: 'Trong Blender, bán tự động', win: false },
    },
    {
      aspect: 'Quadruped / non-humanoid',
      Meshy: { text: 'Quadruped + Smart Rig (Beta)', win: true },
      AccuRIG: { text: 'Chủ yếu humanoid', win: false },
      Mixamo: { text: 'Chỉ humanoid', win: false },
      Rigify: { text: 'Có quadruped (thủ công)', win: false },
      'Auto-Rig Pro': { text: 'Chủ yếu humanoid', win: false },
    },
    {
      aspect: 'Skeleton template',
      Meshy: { text: '9 mẫu (MeshyRig/Mixamo/UE5/Max/Unity/Maya/Rigify/CC5/Genesis9)', win: true },
      AccuRIG: { text: 'Skeleton chuẩn Reallusion', win: false },
      Mixamo: { text: 'Skeleton Mixamo 22 xương', win: false },
      Rigify: { text: 'Nhiều mẫu rig có sẵn', win: true },
      'Auto-Rig Pro': { text: 'Modular rig, nhiều preset', win: true },
    },
    {
      aspect: 'Chỉnh sâu / kiểm soát',
      Meshy: { text: 'Ít — API đóng, không sửa được thuật toán', win: false },
      AccuRIG: { text: 'Khá — marker, weight paint', win: false },
      Mixamo: { text: 'Ít — auto hoàn toàn', win: false },
      Rigify: { text: 'Sâu — rig hoàn toàn trong Blender', win: true },
      'Auto-Rig Pro': { text: 'Rất sâu — production, facial, corrective', win: true },
    },
    {
      aspect: 'Miễn phí / không credit',
      Meshy: { text: 'Free 100 credit/tháng, sau đó tính theo task', win: false },
      AccuRIG: { text: 'Miễn phí (cơ bản)', win: true },
      Mixamo: { text: 'Miễn phí hoàn toàn', win: true },
      Rigify: { text: 'Miễn phí (theo Blender)', win: true },
      'Auto-Rig Pro': { text: 'Trả phí ($16–$148)', win: false },
    },
    {
      aspect: 'Thư viện animation',
      Meshy: { text: '600+ preset + Text-to-Motion', win: true },
      AccuRIG: { text: 'ActorCore (trả phí)', win: false },
      Mixamo: { text: '~2.500 clip miễn phí', win: true },
      Rigify: { text: 'Không có — tự làm', win: false },
      'Auto-Rig Pro': { text: 'Animation Library (mua thêm)', win: false },
    },
    {
      aspect: 'Production / facial',
      Meshy: { text: 'Không facial; close-up yếu (6.5/10)', win: false },
      AccuRIG: { text: 'Tốt với iClone', win: false },
      Mixamo: { text: 'Không facial', win: false },
      Rigify: { text: 'Tốt — rig tay hoàn toàn', win: true },
      'Auto-Rig Pro': { text: 'Tốt nhất — facial rig, corrective shape keys', win: true },
    },
  ],
};
