// quadruped-rig.js — Profile rig THÚ 4 CHÂN (pure, no DOM, no THREE).
//
// BỐI CẢNH: mọi profile rig hiện có (Basic 35 / Standard 64 / Advanced 133)
// + mapping 23 vai trò đều giả định NGƯỜI ĐỨNG THẲNG 2 chân 2 tay. File thú
// 4 chân (sói soidown) có thân NGANG dài hơn cao, 4 chân, đầu phía trước,
// đuôi phía sau — rig người đặt cột sống dọc + tay dang ngang là sai hẳn.
// Module này: phát hiện thú từ bbox + vị trí đỉnh (Y-up, +y lên, +z trước),
// sinh khớp theo TỈ LỆ bbox thật (không hard-code 1 cỡ), đuôi chỉ thêm khi
// ĐO ĐƯỢC phần nhô ra phía sau (không bịa đuôi), skinning gán verts theo
// xương gần nhất (như rig người hiện có).
//
// Tỉ lệ khớp được hiệu chỉnh từ số đo thật trên sói soidown
// (tripo_convert_soidown.glb, 38.063 verts, bbox 0,52 x 0,813 x 1,0 m,
// L/H = 1,23, 4/4 cụm chân chạm đất):
//   - cụm chân trước z ≈ +0,21L, chân sau z ≈ -0,21L, x ≈ ±0,21W
//   - tâm đầu (y > p90, nửa trước) ≈ (0,02, 0,71, 0,23) → đầu y 0,87H
//   - lưng (p75 y) ≈ 0,49 → cột sống y 0,60H
//   - đuôi: phần nhô sau chậu dài 0,35 m (vượt ngưỡng 0,12L), tới mép sau bbox
// Khác js/rig-quadruped.js (26 khớp, tỉ lệ cố định, đuôi luôn có):
// module này đo cụm chân + đuôi từ mesh thật và trả về lý do đo được.
//
// Tích hợp: đăng ký profile qua hook `registerBodyForm` của builder người
// (js/auto-rig.js) NẾU hook tồn tại — kiểm tra lúc làm (2026-11-30):
// hook CHƯA có, nên registerQuadrupedProfile() trả {registered:false} và
// module vẫn chạy độc lập qua buildQuadrupedRig(mesh) / detectQuadruped(mesh).

export const QUADRUPED_JOINTS = [
  'Root', 'Pelvis', 'Spine01', 'Spine02', 'Chest', 'Neck', 'Head',
  'Tail01', 'Tail02', 'Tail03',
  'Shoulder_L', 'FrontUpper_L', 'FrontLower_L', 'FrontPaw_L',
  'Shoulder_R', 'FrontUpper_R', 'FrontLower_R', 'FrontPaw_R',
  'Hip_L', 'HindUpper_L', 'HindLower_L', 'HindPaw_L',
  'Hip_R', 'HindUpper_R', 'HindLower_R', 'HindPaw_R',
];

export const QUAD_PARENTS = {
  Root: null, Pelvis: 'Root', Spine01: 'Pelvis', Spine02: 'Spine01',
  Chest: 'Spine02', Neck: 'Chest', Head: 'Neck',
  Tail01: 'Pelvis', Tail02: 'Tail01', Tail03: 'Tail02',
  Shoulder_L: 'Chest', FrontUpper_L: 'Shoulder_L', FrontLower_L: 'FrontUpper_L', FrontPaw_L: 'FrontLower_L',
  Shoulder_R: 'Chest', FrontUpper_R: 'Shoulder_R', FrontLower_R: 'FrontUpper_R', FrontPaw_R: 'FrontLower_R',
  Hip_L: 'Pelvis', HindUpper_L: 'Hip_L', HindLower_L: 'HindUpper_L', HindPaw_L: 'HindLower_L',
  Hip_R: 'Pelvis', HindUpper_R: 'Hip_R', HindLower_R: 'HindUpper_R', HindPaw_R: 'HindLower_R',
};

// Tên khớp thú -> ý nghĩa giải phẫu (4 pivot/chân: vai/hông – khuỷu/gối –
// cổ chân/cổ tay – bàn chân). FrontUpper_L là PIVOT KHUỶU, FrontLower_L là
// pivot cổ tay (trước) / cổ chân (sau) — giữ tên của js/rig-quadruped.js
// để tương thích profile "Quadruped 26" đã có.
export const QUAD_JOINT_MEANING = {
  Shoulder_L: 'vai trước trái', FrontUpper_L: 'khuỷu trước trái', FrontLower_L: 'cổ tay trái', FrontPaw_L: 'bàn chân trước trái',
  Shoulder_R: 'vai trước phải', FrontUpper_R: 'khuỷu trước phải', FrontLower_R: 'cổ tay phải', FrontPaw_R: 'bàn chân trước phải',
  Hip_L: 'hông sau trái', HindUpper_L: 'gối sau trái', HindLower_L: 'cổ chân sau trái', HindPaw_L: 'bàn chân sau trái',
  Hip_R: 'hông sau phải', HindUpper_R: 'gối sau phải', HindLower_R: 'cổ chân sau phải', HindPaw_R: 'bàn chân sau phải',
};

function bboxSize(bbox) {
  return [0, 1, 2].map((k) => bbox.max[k] - bbox.min[k]);
}

// Chuyển 1 đỉnh GLB thô (Blender Z-up: z là cao) sang Y-up của viewer.
// CHỈ dùng cho dữ liệu accessor thô; nodeWorlds() của GLB đã chuyển rồi —
// đừng chuyển 2 lần (lỗi double-convert đã gặp khi đo boss1).
export function zUpToYUp(p) { return [p[0], p[2], -p[1]]; }

// Vector "trái" của thú khi biết hướng trước (Y-up): left = up x forward.
function leftVector(forwardAxis, headSign) {
  // forward +z -> left +x; -z -> -x; +x -> -z; -x -> +z
  if (forwardAxis === 'z') return [headSign, 0, 0];
  return [0, 0, -headSign];
}

// Phát hiện thú 4 chân từ mesh (Y-up). mesh = {bbox:{min,max}, positions?}
// positions: [[x,y,z]...] (tùy chọn; có thì kiểm thêm 4 cụm chân).
// Trả về {isQuadruped, score 0..1, ratio, length, height, width,
// longAxis ('x'|'z'), forwardAxis, headSign (+1: đầu ở đầu + của trục dài),
// legQuadrants (0..4|null), reason}.
export function detectQuadruped(mesh) {
  if (!mesh || !mesh.bbox || !mesh.bbox.min || !mesh.bbox.max) {
    return { isQuadruped: false, score: 0, ratio: 0, reason: 'no bbox' };
  }
  const { min, max } = mesh.bbox;
  const size = bboxSize(mesh.bbox);
  const height = Math.max(size[1], 1e-6);
  const longAxis = size[2] >= size[0] ? 'z' : 'x';
  const longIdx = longAxis === 'z' ? 2 : 0;
  const length = size[longIdx];
  const width = size[longIdx === 2 ? 0 : 2];
  const ratio = length / height;
  // Trục TRƯỚC-SAU (forward) khác trục DÀI NHẤT: người dang tay có trục
  // dài là sải tay (x) nhưng trước-sau là z. Xác định bằng bất đối xứng
  // đầu/đuôi: đếm đỉnh cao (y > giữa) ở mỗi đầu của từng trục ngang, trục
  // nào chênh lệch đầu-cuối lớn nhất là trục trước-sau (đầu thú nhô cao
  // hơn đuôi; người: đầu ở trên, nhưng 2 tay đối xứng nên trục x chênh
  // lệch ít). Không có positions: forward = trục dài, headSign = +1.
  let forwardAxis = longAxis, headSign = 1, headHi = 0, tailHi = 0;
  const positions = mesh.positions || null;
  if (positions && positions.length) {
    const yMid = min[1] + 0.5 * size[1];
    let best = null;
    for (const [axis, idx] of [['x', 0], ['z', 2]]) {
      const lo = min[idx] + 0.1 * size[idx], hi = max[idx] - 0.1 * size[idx];
      let plus = 0, minus = 0;
      for (const p of positions) {
        if (p[1] < yMid) continue;
        if (p[idx] > hi) plus++;
        if (p[idx] < lo) minus++;
      }
      const asym = Math.abs(plus - minus);
      if (!best || asym > best.asym) best = { axis, idx, plus, minus, asym };
    }
    forwardAxis = best.axis;
    headSign = best.plus >= best.minus ? 1 : -1;
    headHi = headSign > 0 ? best.plus : best.minus;
    tailHi = headSign > 0 ? best.minus : best.plus;
  }
  // 4 cụm chân: đỉnh sát đất (25% dưới) ở mỗi góc phần tư
  // (trục ngang còn lại x trục trước-sau).
  let legQuadrants = null;
  if (positions && positions.length) {
    const yGround = min[1] + 0.25 * size[1];
    const fwdIdx = forwardAxis === 'z' ? 2 : 0;
    const latIdx = forwardAxis === 'z' ? 0 : 2;
    const cFwd = (min[fwdIdx] + max[fwdIdx]) / 2;
    const cLat = (min[latIdx] + max[latIdx]) / 2;
    const quads = new Set();
    for (const p of positions) {
      if (p[1] > yGround) continue;
      quads.add((p[latIdx] >= cLat ? 'R' : 'L') + (p[fwdIdx] >= cFwd ? 'F' : 'B'));
    }
    legQuadrants = quads.size;
  }
  // Điểm: tỉ lệ dài/cao (thú thật 1,23; người lùn T-pose 0,87; người 0,75)
  // + 4 cụm chân. Ngưỡng: thân phải dài hơn cao rõ (ratio > 1,15).
  const ratioScore = Math.min(Math.max((ratio - 1.0) / 0.35, 0), 1);
  const quadScore = legQuadrants === null ? 0 : legQuadrants / 4;
  const score = legQuadrants === null ? ratioScore : 0.6 * ratioScore + 0.4 * quadScore;
  const isQuadruped = ratio > 1.15 && score >= 0.55;
  const reason = !isQuadruped
    ? `ratio L/H ${ratio.toFixed(2)}${ratio <= 1.15 ? ' <= 1.15' : ''}${legQuadrants !== null ? `, ${legQuadrants}/4 cụm chân` : ''} — không phải thú 4 chân`
    : `thân dài ${ratio.toFixed(2)}x cao${legQuadrants !== null ? `, ${legQuadrants}/4 cụm chân chạm đất` : ''}, đầu ở đầu ${headSign > 0 ? '+' : '-'}${forwardAxis}`;
  const fwdIdx = forwardAxis === 'z' ? 2 : 0;
  return {
    isQuadruped, score: +score.toFixed(3), ratio: +ratio.toFixed(3),
    length: +length.toFixed(4), height: +height.toFixed(4), width: +width.toFixed(4),
    forwardLength: +size[fwdIdx].toFixed(4),
    longAxis, forwardAxis, headSign, legQuadrants, headHi, tailHi, reason,
  };
}

// Phát hiện đuôi: phần thân nhô ra SAU chậu ở dải thấp.
// low band y [0,12H, 0,45H] vs high band y [0,55H, 0,85H]: đuôi là phần dải
// thấp vươn xa hơn dải cao về phía sau. Ngưỡng hiệu chỉnh từ 4 file đo thật:
// soidown tailLen 0,353 (L=1,0) CÓ đuôi; nv2 0,019, boss1 0,074,
// monster2 0,087 (L≈0,9-1,07) KHÔNG đuôi (cape/vảy giáp chỉ nhô < 0,09).
// Ngưỡng: tailLen > 0,12L và ≥100 đỉnh nhô ra. Trả về {present, tailLen,
// threshold, protrudingVerts, reason}.
export function detectTail(mesh, det = null) {
  const d = det || detectQuadruped(mesh);
  const empty = (reason) => ({ present: false, tailLen: 0, threshold: 0, protrudingVerts: 0, reason });
  if (!mesh || !mesh.bbox) return empty('no bbox');
  const positions = mesh.positions;
  if (!positions || positions.length < 100) return empty('không có đủ đỉnh để đo đuôi — không bịa đuôi');
  const { min, max } = mesh.bbox;
  const size = bboxSize(mesh.bbox);
  const H = size[1], L = d.forwardLength || d.length || Math.max(size[0], size[2]);
  const longIdx = (d.forwardAxis || d.longAxis) === 'x' ? 0 : 2;
  const headSign = d.headSign || 1;
  // rear(): khoảng cách từ mép SAU (đầu - của hướng trước), càng lớn càng sau.
  const rear = (p) => headSign > 0 ? (max[longIdx] - p[longIdx]) : (p[longIdx] - min[longIdx]);
  const low = [], high = [];
  for (const p of positions) {
    const yn = (p[1] - min[1]) / Math.max(H, 1e-6);
    if (yn >= 0.12 && yn <= 0.45) low.push(p);
    if (yn >= 0.55 && yn <= 0.85) high.push(p);
  }
  if (!low.length || !high.length) return empty('không đủ đỉnh ở dải thấp/cao để đo đuôi');
  const rearLow = Math.max(...low.map(rear));
  const rearHigh = Math.max(...high.map(rear));
  const tailLen = rearLow - rearHigh;
  const threshold = 0.12 * L;
  const protruding = low.filter((p) => rear(p) > rearHigh);
  const present = tailLen > threshold && protruding.length >= 100;
  return {
    present, tailLen: +tailLen.toFixed(4), threshold: +threshold.toFixed(4),
    protrudingVerts: protruding.length,
    reason: present
      ? `đuôi đo được: phần thấp nhô sau chậu ${tailLen.toFixed(3)} m (> ngưỡng ${threshold.toFixed(3)} m), ${protruding.length} đỉnh`
      : `không có đuôi rõ: phần thấp chỉ nhô ${tailLen.toFixed(3)} m (ngưỡng ${threshold.toFixed(3)} m), ${protruding.length} đỉnh`,
  };
}

// Đo vị trí 4 chân từ cụm đỉnh sát đất (mỗi góc phần tư ngang 1 cụm).
// Trả về {FL, FR, HL, HR} = {x, z} (tọa độ ngang, theo trục thế giới) hoặc
// null khi không đủ 4 cụm. L/R theo hướng trước đo được (left = up x forward).
export function measureLegClusters(mesh, det = null) {
  const d = det || detectQuadruped(mesh);
  if (!mesh || !mesh.bbox || !mesh.positions || mesh.positions.length < 100) return null;
  const { min, max } = mesh.bbox;
  const size = bboxSize(mesh.bbox);
  const H = size[1];
  const fwdAxis = d.forwardAxis || d.longAxis;
  const longIdx = fwdAxis === 'x' ? 0 : 2;
  const shortIdx = fwdAxis === 'x' ? 2 : 0;
  const yGround = min[1] + 0.15 * H;
  const cLong = (min[longIdx] + max[longIdx]) / 2;
  const cShort = (min[shortIdx] + max[shortIdx]) / 2;
  const lv = leftVector(fwdAxis, d.headSign || 1);
  const clusters = {};
  for (const p of mesh.positions) {
    if (p[1] > yGround) continue;
    const end = (p[longIdx] >= cLong ? 1 : -1);
    // front = đầu có headSign; left = phía vector trái (left = up x forward)
    // trên trục ngắn.
    const isFront = (d.headSign || 1) > 0 ? end > 0 : end < 0;
    const shortAxisIsX = shortIdx === 0;
    const leftCoord = shortAxisIsX ? lv[0] : lv[2];
    const isLeftSide = (p[shortIdx] - cShort) * leftCoord > 0;
    const key = (isFront ? 'F' : 'H') + (isLeftSide ? 'L' : 'R');
    (clusters[key] = clusters[key] || []).push(p);
  }
  if (!clusters.FL || !clusters.FR || !clusters.HL || !clusters.HR) return null;
  const out = {};
  for (const k of ['FL', 'FR', 'HL', 'HR']) {
    const c = clusters[k];
    out[k] = {
      x: +(c.reduce((s, p) => s + p[0], 0) / c.length).toFixed(4),
      z: +(c.reduce((s, p) => s + p[2], 0) / c.length).toFixed(4),
      n: c.length,
    };
  }
  return out;
}

// Sinh rig thú 4 chân từ mesh (Y-up). mesh = {bbox:{min,max}, positions?}
// hoặc {height, length, width} (chỉ kích thước: tâm ở gốc, đất y=0, trước +z,
// không đo được đuôi/cụm chân nên dùng tỉ lệ mặc định, không đuôi).
// Trả về {profile:'quadruped', label, jointCount, joints:[{name,parent,position}],
// detection, tail, legClusters, hasTail, warnings[]}.
export function buildQuadrupedRig(mesh) {
  if (!mesh) throw new Error('buildQuadrupedRig: cần mesh {bbox} hoặc {height,length,width}');
  let bbox, positions = mesh.positions || null;
  if (mesh.bbox) {
    bbox = mesh.bbox;
  } else if (mesh.height && mesh.length && mesh.width) {
    const { height: H, length: L, width: W } = mesh;
    bbox = { min: [-W / 2, 0, -L / 2], max: [W / 2, H, L / 2] };
  } else {
    throw new Error('buildQuadrupedRig: mesh thiếu bbox và thiếu height/length/width');
  }
  const size = bboxSize(bbox);
  const { min, max } = bbox;
  const H = size[1];
  const det0 = detectQuadruped({ bbox, positions });
  // Dài = dọc trục trước-sau (với thú thật thì trùng trục dài nhất);
  // rộng = trục ngang còn lại.
  const fwdIdx = (det0.forwardAxis || det0.longAxis) === 'x' ? 0 : 2;
  const L = size[fwdIdx], W = size[fwdIdx === 2 ? 0 : 2];
  const det = det0;
  const tail = detectTail({ bbox, positions }, det);
  const clusters = measureLegClusters({ bbox, positions }, det);
  const warnings = [];
  if (!det.isQuadruped) warnings.push('detect: ' + det.reason + ' — vẫn sinh rig theo tỉ lệ thú (người gọi quyết định có dùng).');
  if (!clusters) warnings.push('không đo được 4 cụm chân từ mesh — dùng tỉ lệ mặc định (trước +0,30L, sau -0,30L, x ±0,21W).');
  if (!tail.present) warnings.push('đuôi: ' + tail.reason);

  const cx = (min[0] + max[0]) / 2;
  const cz = (min[2] + max[2]) / 2;
  const ground = min[1];
  const y = (f) => ground + f * H;
  // Vị trí theo tỉ lệ (khung chuẩn: dài dọc z, trước +z). Chân lấy từ cụm
  // đo được (soidown: trước +0,21L / sau -0,21L, x ±0,11 ≈ ±0,21W).
  // long() = tọa độ dọc trục dài, lat() = tọa độ dọc trục ngắn (ngang).
  const fwdAxis = det.forwardAxis || det.longAxis;
  const longOf = (c) => (fwdAxis === 'x' ? c.x : c.z);
  const latOf = (c) => (fwdAxis === 'x' ? c.z : c.x);
  const cLong = fwdAxis === 'x' ? cx : cz;
  const cLat = fwdAxis === 'x' ? cz : cx;
  // legZ đo theo khung chuẩn (trước +z): nhân headSign để đầu ở -z vẫn ra +.
  const hs = det.headSign || 1;
  const legZ = {
    F: clusters ? (((longOf(clusters.FL) + longOf(clusters.FR)) / 2 - cLong) * hs) / L : 0.30,
    H: clusters ? (((longOf(clusters.HL) + longOf(clusters.HR)) / 2 - cLong) * hs) / L : -0.30,
  };
  const legX = clusters
    ? Math.abs(((latOf(clusters.FL) + latOf(clusters.HL)) / 2 - cLat)) / W
    : 0.21;
  const legXf = Math.min(Math.max(legX, 0.1), 0.45);
  // pos: [x, y, z] trong khung chuẩn (trước +z). z tính từ tâm bbox.
  const pos = {
    Root: [0, y(0.55), 0],
    Pelvis: [0, y(0.60), -0.21 * L],
    Spine01: [0, y(0.60), -0.07 * L],
    Spine02: [0, y(0.60), 0.07 * L],
    Chest: [0, y(0.60), 0.21 * L],
    Neck: [0, y(0.70), 0.30 * L],
    Head: [0, y(0.87), 0.38 * L],
    Tail01: [0, y(0.60), -0.30 * L],
    Tail02: [0, y(0.62), -0.40 * L],
    Tail03: [0, y(0.64), -0.48 * L],
  };
  for (const s of ['L', 'R']) {
    const sign = s === 'L' ? 1 : -1;
    pos['Shoulder_' + s] = [legXf * W * sign, y(0.58), legZ.F * L];
    pos['FrontUpper_' + s] = [legXf * W * sign, y(0.36), legZ.F * L];
    pos['FrontLower_' + s] = [legXf * W * sign, y(0.18), legZ.F * L];
    pos['FrontPaw_' + s] = [legXf * W * sign, y(0.03), legZ.F * L];
    pos['Hip_' + s] = [legXf * W * sign, y(0.58), legZ.H * L];
    pos['HindUpper_' + s] = [legXf * W * sign, y(0.36), legZ.H * L];
    pos['HindLower_' + s] = [legXf * W * sign, y(0.18), legZ.H * L];
    pos['HindPaw_' + s] = [legXf * W * sign, y(0.03), legZ.H * L];
  }
  // Chuyển khung chuẩn -> khung thế giới: trục dài có thể là x, đầu có thể
  // ở đầu - (left = up x forward, xem leftVector).
  const names = QUADRUPED_JOINTS.filter((n) => tail.present || !n.startsWith('Tail'));
  const joints = names.map((name) => {
    const [px, py, pz] = pos[name];
    let wx, wz;
    if ((det.forwardAxis || det.longAxis) === 'z') {
      // trước +z: trái +x; trước -z: trái -x (left = up x forward).
      wx = cx + px * (det.headSign || 1);
      wz = cz + pz * (det.headSign || 1);
    } else {
      // dài dọc x: trước (chuẩn +z) -> trục x theo headSign; trái (chuẩn +x)
      // -> trục z theo leftVector (hướng -headSign trên z).
      wx = cx + pz * (det.headSign || 1);
      wz = cz + px * (-(det.headSign || 1));
    }
    return { name, parent: QUAD_PARENTS[name] || null, position: [+wx.toFixed(5), +py.toFixed(5), +wz.toFixed(5)] };
  });
  return {
    profile: 'quadruped', label: `Quadruped ${joints.length}`, jointCount: joints.length,
    height: +H.toFixed(4), length: +L.toFixed(4), width: +W.toFixed(4),
    joints, detection: det, tail, legClusters: clusters, hasTail: tail.present, warnings,
  };
}

// Skinning gần nhất (như js/rig.js skinWeights): mỗi đỉnh gán 2 đoạn xương
// gần nhất, trọng số theo nghịch đảo khoảng cách, tổng = 1.
// verts: [[x,y,z]...]; joints: [{name,parent,position}] (khung world).
// Trả về {weights: [[{bone,w}...]...], unweighted, maxDev}.
export function quadrupedSkinWeights(verts, joints) {
  const byName = new Map(joints.map((j) => [j.name, j]));
  const segments = joints
    .filter((j) => j.parent && byName.has(j.parent))
    .map((j) => ({ a: byName.get(j.parent).position, b: j.position, bone: joints.findIndex((x) => x.name === j.name) }));
  let unweighted = 0, maxDev = 0;
  const distPointSegment = (p, a, b) => {
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
    const len2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
    const t = len2 > 0 ? Math.min(Math.max((ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / len2, 0), 1) : 0;
    const dx = ap[0] - ab[0] * t, dy = ap[1] - ab[1] * t, dz = ap[2] - ab[2] * t;
    return Math.hypot(dx, dy, dz);
  };
  const weights = verts.map((v) => {
    if (!segments.length) { unweighted++; return []; }
    const ds = segments.map((s, i) => ({ i, d: distPointSegment(v, s.a, s.b) }));
    ds.sort((a, b) => a.d - b.d);
    const d0 = Math.max(ds[0].d, 1e-6), d1 = Math.max(ds[1] ? ds[1].d : d0, 1e-6);
    if (!isFinite(d0)) { unweighted++; return []; }
    const w0 = (1 / d0) / (1 / d0 + 1 / d1);
    const w1 = 1 - w0;
    maxDev = Math.max(maxDev, Math.abs(w0 + w1 - 1));
    return [{ bone: ds[0].i, w: w0 }, { bone: ds[1] ? ds[1].i : ds[0].i, w: w1 }];
  });
  return { weights, unweighted, maxDev };
}

// Map rig thú lên 23 vai trò người (chân trước = tay, chân sau = chân,
// cột sống ngang) — để tái dùng clip/retarget người. Ngón chân không có.
export function quadrupedRoleMap() {
  return {
    hips: 'Pelvis', spine: 'Spine01', spine2: 'Spine02', chest: 'Chest',
    upperChest: 'Chest', neck: 'Neck', head: 'Head',
    shoulderL: 'Shoulder_L', shoulderR: 'Shoulder_R',
    upperArmL: 'FrontUpper_L', upperArmR: 'FrontUpper_R',
    foreArmL: 'FrontLower_L', foreArmR: 'FrontLower_R',
    handL: 'FrontPaw_L', handR: 'FrontPaw_R',
    thighL: 'HindUpper_L', thighR: 'HindUpper_R',
    calfL: 'HindLower_L', calfR: 'HindLower_R',
    footL: 'HindPaw_L', footR: 'HindPaw_R',
    toeL: null, toeR: null,
  };
}

// Mô tả profile để đăng ký qua hook registerBodyForm (builder người).
export const QUADRUPED_PROFILE = {
  id: 'quadruped',
  label: 'Quadruped 26',
  detect: detectQuadruped,
  build: buildQuadrupedRig,
  roleMap: quadrupedRoleMap,
  jointNames: QUADRUPED_JOINTS,
};

// Đăng ký profile thú qua hook của builder người (js/auto-rig.js).
// Hook CHƯA TỒN TẠI lúc viết module này (2026-11-30, đã grep toàn repo:
// không có registerBodyForm) → trả {registered:false} và module vẫn chạy
// độc lập. Khi builder người thêm hook, hàm này đăng ký thật (guard typeof).
export function registerQuadrupedProfile() {
  const hook = globalThis.registerBodyForm;
  if (typeof hook !== 'function') {
    return { registered: false, reason: 'hook registerBodyForm chưa có trong js/auto-rig.js (builder người chưa thêm) — module chạy độc lập qua buildQuadrupedRig/detectQuadruped' };
  }
  hook(QUADRUPED_PROFILE);
  return { registered: true, reason: 'đã đăng ký profile quadruped qua registerBodyForm' };
}
