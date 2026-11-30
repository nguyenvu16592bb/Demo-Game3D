// fbx-pose-library-app.js — FBX Pose Library browser app.
//
// THƯ VIỆN TƯ THẾ CÓ SẴN áp lên file FBX đã rig — KHÁC FBX Pose Editor
// (tools/fbx-pose-editor.html: chỉnh tư thế bằng thanh trượt tay + preset
// lưu session) và KHÁC basicrig/basicaccurig (preset tư thế trong luồng
// rig): trang này KHÔNG có thanh trượt, KHÔNG rig — chỉ chọn 1 tư thế có
// sẵn trong thư viện, bấm là áp lên nhân vật, xem trước, reset về tư thế
// gốc của file, xuất GLB, chụp ảnh PNG.
//
// Mỗi preset là 1 bảng góc khớp (độ) theo vai trò xương chuẩn (hips, spine,
// shoulderL, elbowR, kneeL...), KHÔNG theo tên xương của 1 file cụ thể —
// lúc áp, tên xương thật trong file được khớp bằng matchBoneRoles() (hỗ
// trợ tên Mixamo, Blender .L/.R, UniRig dạng tên; xương số bone_0..bone_N
// không khớp được theo tên thì báo rõ "không khớp", không đoán mò).
//
// TRUNG THỰC VỀ GÓC: mọi góc trong POSE_LIBRARY đều là "tư thế ước tính
// từ tỉ lệ chuẩn" — góc đặt tay theo tư thế người chuẩn (T-pose tay ngang
// 90°, tay xuôi sát thân, cúi chào gập thân ~35°...), KHÔNG phải góc đo
// từ mocap hay từ 1 file thật nào. Ghi rõ basis này trên từng preset và
// trong UI. Góc được áp dạng offset so với tư thế gốc của file (quaternion
// = rest * Euler(offset, XYZ)), giống js/fbx-pose-editor-app.js, nên cùng
// 1 preset áp lên file T-pose và file A-pose cho ra tư thế cuối khác nhau
// đôi chút — đó là hành vi đúng, không phải lỗi.
//
// Pure helpers are exported and Node-safe: no static `three` import, no
// top-level DOM access — the browser init only runs when `document` exists
// and loads three.js r160 / OrbitControls / FBXLoader / GLTFExporter via
// dynamic import (importmap in tools/fbx-pose-library.html, y hệt mẫu
// tools/gltf-viewer.html dòng 8-11).
//
// Tái dùng (import, không viết lại, không sửa file gốc):
//   - js/autogen-progress.js (dynamic import): wireAutoGenBar + runSteps —
//     thanh loading % + tên bước + Hủy thật cho nút nạp file / xuất GLB
//     (2 nút chạy lâu duy nhất; áp tư thế là tức thì nên không cần bar).
// KHÔNG import js/fbx-viewer-app.js: module đó tự chạy initApp() của nó
// ngay khi được import trong trình duyệt (dòng 323-329) và đòi các id
// riêng của trang FBX Viewer (btn-play, clip-select, morph-list...) —
// trên trang khác nó ném "Cannot read properties of null (reading
// 'addEventListener')" (đo thật trên cả FBX Pose Editor, fbx-viewer-app.js
// :456) và còn gắn thêm 1 renderer + 1 listener file-input vào trang này.
// Vì vậy 4 helper thuần nhỏ (formatBytes, formatNumber,
// computeFitDistance, parseFBXHeader) được định nghĩa LẠI tại đây, sao
// y nguyên logic từ js/fbx-viewer-app.js (không sửa file gốc, không kéo
// theo initApp của nó). Test Node vẫn kiểm các helper này.

// ---------- helper thuần (sao y logic js/fbx-viewer-app.js) ----------

export function formatBytes(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(2)} MB`;
}

export function formatNumber(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  return Math.round(n).toLocaleString('en-US');
}

// Distance from the bounding-box centre that fits maxDim in view.
// Pure geometry: half-size / tan(fov/2), times a margin.
export function computeFitDistance(maxDim, fovDeg = 50, margin = 1.25) {
  if (!Number.isFinite(maxDim) || maxDim <= 0) return 5;
  const fov = Number.isFinite(fovDeg) && fovDeg > 0 && fovDeg < 180 ? fovDeg : 50;
  const m = Number.isFinite(margin) && margin > 0 ? margin : 1.25;
  return (maxDim / 2 / Math.tan(((fov / 2) * Math.PI) / 180)) * m;
}

export const FBX_BINARY_MAGIC = 'Kaydara FBX Binary  \0'; // 21 bytes incl. NUL

export function toU8(buf) {
  if (buf instanceof Uint8Array) return buf;
  if (buf instanceof ArrayBuffer) return new Uint8Array(buf);
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(buf)) return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  throw new Error('parseFBXHeader expects an ArrayBuffer, Uint8Array or Buffer');
}

// Binary FBX: 21-byte magic "Kaydara FBX Binary  \0", 2 reserved bytes,
// then uint32 LE version at offset 23 (e.g. 7400 = FBX 2019, 7500 = 2020).
// ASCII FBX: starts with "; FBX" and carries "FileVersion: NNNN".
// Returns { format: 'binary'|'ascii', version } or throws.
export function parseFBXHeader(buf) {
  const u8 = toU8(buf);
  if (u8.length < 27) throw new Error('File quá ngắn, không phải FBX');
  const magic = String.fromCharCode(...u8.subarray(0, FBX_BINARY_MAGIC.length));
  if (magic === FBX_BINARY_MAGIC) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const version = dv.getUint32(23, true);
    if (version < 6000 || version > 9000) throw new Error(`Phiên bản FBX nhị phân lạ: ${version}`);
    return { format: 'binary', version };
  }
  const head = new TextDecoder('utf-8').decode(u8.subarray(0, Math.min(u8.length, 4096)));
  if (head.startsWith('; FBX')) {
    const m = head.match(/FileVersion:\s*(\d+)/);
    const version = m ? parseInt(m[1], 10) : 0;
    if (!version || version < 6000 || version > 9000) throw new Error('File FBX ASCII không đọc được phiên bản');
    return { format: 'ascii', version };
  }
  throw new Error('Không phải file FBX (không có magic nhị phân “Kaydara FBX Binary” hay đầu ASCII “; FBX”)');
}

export function isFBX(buf) {
  try { parseFBXHeader(buf); return true; } catch { return false; }
}

// Xuất GLB, không xuất FBX: trình duyệt không có FBX writer — GLTFExporter
// của three.js chỉ xuất glTF/GLB. Tư thế đã áp được "nướng" vào transform
// của xương trong file GLB xuất ra (skinned mesh + skeleton được giữ).

// ---------- nhóm tư thế ----------

export const POSE_GROUPS = [
  { id: 'stand', label: 'Đứng' },
  { id: 'greet', label: 'Chào hỏi' },
  { id: 'combat', label: 'Chiến đấu' },
  { id: 'sit', label: 'Ngồi / nằm' },
];

export const POSE_GROUP_LABELS = Object.fromEntries(
  POSE_GROUPS.map((g) => [g.id, g.label]),
);

// Mọi góc preset đều là ước tính từ tỉ lệ chuẩn (xem đầu file).
export const POSE_ANGLE_BASIS = 'ước tính từ tỉ lệ chuẩn';

// ---------- vai trò xương chuẩn ----------
// Thứ tự quan trọng cho matchBoneRoles(): khớp dài trước (forearm trước
// arm, upleg trước leg, spine2 trước spine1 trước spine) để tên dài
// không bị nuốt bởi tên ngắn ('leftforearm' chứa 'leftarm').
export const BONE_ROLES = [
  'hips', 'spine', 'spine1', 'spine2', 'neck', 'head',
  'shoulderL', 'shoulderR', 'upperArmL', 'upperArmR',
  'forearmL', 'forearmR', 'handL', 'handR',
  'thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR',
  'toeL', 'toeR',
];

// Tên đã chuẩn hoá (bỏ hoa/thường, dấu phân cách, tiền tố mixamorig:)
// khớp CHÍNH XÁC hoặc kết thúc bằng 1 trong các khóa này.
const ROLE_KEYS = {
  hips: ['hips', 'pelvis'],
  spine: ['spine'],
  spine1: ['spine1', 'spine01'],
  spine2: ['spine2', 'spine02', 'chest'],
  neck: ['neck'],
  head: ['head'],
  shoulderL: ['leftshoulder', 'shoulderl', 'lshoulder', 'leftclavicle', 'claviclel'],
  shoulderR: ['rightshoulder', 'shoulderr', 'rshoulder', 'rightclavicle', 'clavicler'],
  upperArmL: ['leftarm', 'upperarml', 'lupperarm', 'leftupperarm', 'arml'],
  upperArmR: ['rightarm', 'upperarmr', 'rupperarm', 'rightupperarm', 'armr'],
  forearmL: ['leftforearm', 'forearml', 'lforearm', 'leftlowerarm', 'lowerarml'],
  forearmR: ['rightforearm', 'forearmr', 'rforearm', 'rightlowerarm', 'lowerarmr'],
  handL: ['lefthand', 'handl', 'lhand'],
  handR: ['righthand', 'handr', 'rhand'],
  thighL: ['leftupleg', 'leftthigh', 'thighl', 'lthigh', 'leftupperleg', 'upperlegl'],
  thighR: ['rightupleg', 'rightthigh', 'thighr', 'rthigh', 'rightupperleg', 'upperlegr'],
  shinL: ['leftleg', 'shinl', 'lshin', 'leftshin', 'leftlowerleg', 'lowerlegl'],
  shinR: ['rightleg', 'shinr', 'rshin', 'rightshin', 'rightlowerleg', 'lowerlegr'],
  footL: ['leftfoot', 'footl', 'lfoot'],
  footR: ['rightfoot', 'footr', 'rfoot'],
  toeL: ['lefttoebase', 'lefttoe', 'toel', 'ltoe'],
  toeR: ['righttoebase', 'righttoe', 'toer', 'rtoe'],
};

// Thứ tự khớp: khớp dài/trước-nhánh trước để 'leftforearm' không rơi
// vào 'leftarm', 'leftupleg' không rơi vào 'leftleg'.
const ROLE_MATCH_ORDER = [
  'toeL', 'toeR', 'footL', 'footR', 'shinL', 'shinR',
  'thighL', 'thighR', 'forearmL', 'forearmR', 'handL', 'handR',
  'upperArmL', 'upperArmR', 'shoulderL', 'shoulderR',
  'spine2', 'spine1', 'spine', 'neck', 'head', 'hips',
];

export function normalizeBoneName(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

// Khớp 1 tên xương -> vai trò chuẩn, hoặc null (vd. xương số bone_12
// của UniRig, xương ngón tay, xương phụ kiện...). Không đoán mò.
export function boneNameToRole(name) {
  const norm = normalizeBoneName(name);
  if (!norm) return null;
  for (const role of ROLE_MATCH_ORDER) {
    for (const key of ROLE_KEYS[role]) {
      if (norm === key || norm.endsWith(key)) return role;
    }
  }
  return null;
}

// Khớp toàn bộ danh sách tên xương trong file -> Map role -> tên xương.
// Xương trùng vai trò (vd. 2 xương cùng khớp 'spine') thì giữ xương đầu
// tiên gặp; vai trò không có xương thật được liệt kê ở missingRoles.
export function matchBoneRoles(boneNames) {
  const roles = new Map();
  const names = Array.isArray(boneNames) ? boneNames : [];
  for (const name of names) {
    const role = boneNameToRole(name);
    if (role && !roles.has(role)) roles.set(role, String(name));
  }
  const missingRoles = BONE_ROLES.filter((r) => !roles.has(r));
  return { roles, missingRoles, matchedCount: roles.size, totalBones: names.length };
}

// ---------- thư viện tư thế ----------
// joints: { role: [x, y, z] } — góc OFFSET (độ) so với tư thế gốc của
// file, áp bằng quaternion = rest * Euler(offset, XYZ).
// QUY ƯỚC TRỤC ĐÃ ĐO THẬT bằng Node + three r160 FBXLoader trên file
// nv2_Rigged.fbx (nhân vật quay mặt +Z, lên là +Y; xem
// ~/workspace/fbx-pages-test/fbx-pose-library/nodecheck/check-axes*.mjs):
//   - vai (shoulder): trục local X là trục nâng/hạ tay trong mặt phẳng
//     trán — X +57° = tay ngang (T-pose), X -30° = tay xuôi sát thân,
//     X +147° = tay giơ thẳng lên trời; trục Z đưa tay về trước/sau
//     (trái Z -, phải Z + = về trước). Tư thế gốc của file này KHÔNG
//     phải T-pose mà tay dang chéo xuống ~57° dưới ngang, nên preset
//     T-pose PHẢI nâng tay chủ động (X +57°), không phải preset rỗng.
//   - cột sống/cổ (spine, spine1, neck, head): gập về trước = X +
//     (ngược dấu với chân — khung local của xương sống bị lật 180° so
//     với xương chân). Xoay thân (vặn) = Y.
//   - đùi (thigh): đưa chân về trước = X -; dang/khép = Z (trái Z -,
//     phải Z + = dang ra; ngược lại = khép chéo vào).
//   - gối (shin): gập gối = X + (cẳng chân gập về sau).
//   - khuỷu (forearm): trục X gập về trước/sau, trục Z khép vào trong —
//     trục đúng tùy theo hướng cánh tay lúc đó, đã chọn theo đo.
//   - hông (hips): xoay cả thân — nằm ngửa = X +85°.
// Mọi preset: basis = POSE_ANGLE_BASIS (ước tính từ tỉ lệ chuẩn).
// Chỉ xoay khớp, KHÔNG dời vị trí hông — nên các tư thế ngồi/quỳ có
// chân gập đúng nhưng hông giữ nguyên cao độ (ghi rõ trong mô tả).

export const POSE_LIBRARY = [
  // ----- Đứng -----
  {
    id: 't-pose', name: 'T-pose', group: 'stand',
    desc: 'Tay dang ngang 90°, chân thẳng. Nâng tay từ tư thế gốc của file (tay dang chéo xuống) lên ngang.',
    basis: POSE_ANGLE_BASIS,
    joints: { shoulderL: [57, 0, 0], shoulderR: [57, 0, 0] },
  },
  {
    id: 'a-pose', name: 'A-pose', group: 'stand',
    desc: 'Tay dang chéo xuống ~35° so với ngang, chân thẳng.',
    basis: POSE_ANGLE_BASIS,
    joints: { shoulderL: [22, 0, 0], shoulderR: [22, 0, 0] },
  },
  {
    id: 'rest', name: 'Tay xuôi (đứng nghiêm)', group: 'stand',
    desc: 'Hai tay xuôi sát thân, khuỷu hơi cong, đứng thẳng.',
    basis: POSE_ANGLE_BASIS,
    joints: {
      shoulderL: [-30, 0, 0], shoulderR: [-30, 0, 0],
      forearmL: [-10, 0, 0], forearmR: [-10, 0, 0],
    },
  },
  {
    id: 'relaxed', name: 'Đứng thả lỏng', group: 'stand',
    desc: 'Tay xuôi hơi cong, vai thả, thân hơi nghiêng về trước 3°.',
    basis: POSE_ANGLE_BASIS,
    joints: {
      spine: [3, 0, 0],
      shoulderL: [-25, 0, 0], shoulderR: [-25, 0, 0],
      forearmL: [-15, 0, 0], forearmR: [-15, 0, 0],
    },
  },
  {
    id: 'arms-up', name: 'Giơ 2 tay lên cao', group: 'stand',
    desc: 'Hai tay giơ thẳng lên trời, khuỷu gần thẳng.',
    basis: POSE_ANGLE_BASIS,
    joints: {
      shoulderL: [147, 0, 0], shoulderR: [147, 0, 0],
      forearmL: [-5, 0, 0], forearmR: [-5, 0, 0],
    },
  },
  {
    id: 'hands-on-hips', name: 'Chống hông 2 tay', group: 'stand',
    desc: 'Hai tay chống hông, khuỷu gập ~80° đưa ra ngoài.',
    basis: POSE_ANGLE_BASIS,
    joints: {
      shoulderL: [-10, 0, 0], shoulderR: [-10, 0, 0],
      forearmL: [-100, 0, 0], forearmR: [-100, 0, 0],
    },
  },
  {
    id: 'arms-crossed', name: 'Khoanh tay', group: 'stand',
    desc: 'Hai tay khoanh trước ngực, khuỷu gập ~90°.',
    basis: POSE_ANGLE_BASIS,
    joints: {
      shoulderL: [10, 0, -40], shoulderR: [10, 0, 40],
      forearmL: [0, 0, 130], forearmR: [0, 0, -130],
    },
  },
  {
    id: 'point', name: 'Chỉ tay phải', group: 'stand',
    desc: 'Tay phải giơ thẳng chỉ về trước, tay trái xuôi.',
    basis: POSE_ANGLE_BASIS,
    joints: {
      shoulderR: [0, 90, -60], forearmR: [0, 0, 0],
      shoulderL: [-30, 0, 0], forearmL: [-10, 0, 0],
    },
  },
  {
    id: 'head-bow', name: 'Cúi đầu', group: 'stand',
    desc: 'Đầu cúi xuống ~25°, cổ gập 10°, thân đứng yên.',
    basis: POSE_ANGLE_BASIS,
    joints: { neck: [20, 0, 0], head: [25, 0, 0] },
  },
  // ----- Chào hỏi -----
  {
    id: 'salute', name: 'Chào (tay phải lên trán)', group: 'greet',
    desc: 'Tay phải gập lên trán chào kiểu quân đội, tay trái xuôi.',
    basis: POSE_ANGLE_BASIS,
    joints: {
      shoulderR: [75, 0, 0], forearmR: [0, 0, 120],
      shoulderL: [-30, 0, 0], forearmL: [-10, 0, 0],
    },
  },
  {
    id: 'bow', name: 'Cúi chào', group: 'greet',
    desc: 'Gập thân ~35° về trước, đầu cúi thêm 15°, tay xuôi.',
    basis: POSE_ANGLE_BASIS,
    joints: {
      spine: [35, 0, 0], spine1: [10, 0, 0], neck: [10, 0, 0], head: [15, 0, 0],
      shoulderL: [0, 0, -40], shoulderR: [0, 0, 40],
    },
  },
  {
    id: 'wave', name: 'Vẫy tay chào', group: 'greet',
    desc: 'Tay phải giơ cao vẫy, khuỷu cong nhẹ 20°, tay trái xuôi.',
    basis: POSE_ANGLE_BASIS,
    joints: {
      shoulderR: [140, 0, 0], forearmR: [-20, 0, 0], handR: [0, 0, 15],
      shoulderL: [-30, 0, 0], forearmL: [-10, 0, 0],
    },
  },
  {
    id: 'palms-together', name: 'Chắp tay', group: 'greet',
    desc: 'Hai tay chắp trước ngực, khuỷu gập ~90°, vai đưa về trước.',
    basis: POSE_ANGLE_BASIS,
    joints: {
      shoulderL: [20, 0, -45], shoulderR: [20, 0, 45],
      forearmL: [-110, 0, 0], forearmR: [-110, 0, 0],
    },
  },
  // ----- Chiến đấu -----
  {
    id: 'stance', name: 'Tấn (mã bộ)', group: 'combat',
    desc: 'Tấn mã bộ: chân dang rộng, gối gập ~45°, thân thẳng, tay thủ ngang hông.',
    basis: POSE_ANGLE_BASIS,
    joints: {
      thighL: [0, 0, -25], thighR: [0, 0, 25],
      shinL: [25, 0, 0], shinR: [25, 0, 0],
      shoulderL: [-30, 0, 0], shoulderR: [-30, 0, 0],
      forearmL: [0, 0, -80], forearmR: [0, 0, 80],
    },
  },
  {
    id: 'guard', name: 'Thủ thế', group: 'combat',
    desc: 'Hai tay thủ trước mặt, khuỷu gập ~90°, gối hơi chùng 15°.',
    basis: POSE_ANGLE_BASIS,
    joints: {
      thighL: [-15, 0, 0], thighR: [-15, 0, 0],
      shinL: [15, 0, 0], shinR: [15, 0, 0],
      shoulderL: [40, 0, -40], shoulderR: [40, 0, 40],
      forearmL: [-90, 0, 30], forearmR: [-90, 0, -30],
    },
  },
  {
    id: 'punch', name: 'Đấm thẳng tay phải', group: 'combat',
    desc: 'Tay phải đấm thẳng về trước, tay trái thủ, thân xoay 20°, chân trái trước.',
    basis: POSE_ANGLE_BASIS,
    joints: {
      spine: [0, 20, 0],
      shoulderR: [57, 0, 80], forearmR: [0, 0, 0],
      shoulderL: [20, 0, -40], forearmL: [0, 0, -90],
      thighL: [-15, 0, 0], shinL: [15, 0, 0],
      thighR: [10, 0, 0], shinR: [10, 0, 0],
    },
  },
  {
    id: 'slash', name: 'Vung kiếm tay phải', group: 'combat',
    desc: 'Tay phải vung chéo từ trên cao xuống, thân xoay -25°, tay trái giữ thăng bằng.',
    basis: POSE_ANGLE_BASIS,
    joints: {
      spine: [0, -25, 0],
      shoulderR: [120, 0, 0], forearmR: [-30, 0, 0],
      shoulderL: [-30, 0, 0], forearmL: [-20, 0, 0],
      thighL: [-10, 0, 0], shinL: [10, 0, 0],
    },
  },
  {
    id: 'block', name: 'Chặn 2 tay', group: 'combat',
    desc: 'Hai cẳng tay giơ chéo chặn trước mặt, khuỷu gập ~100°.',
    basis: POSE_ANGLE_BASIS,
    joints: {
      shoulderL: [30, 0, -50], shoulderR: [30, 0, 50],
      forearmL: [0, 0, -100], forearmR: [0, 0, 100],
      thighL: [-10, 0, 0], thighR: [-10, 0, 0],
      shinL: [10, 0, 0], shinR: [10, 0, 0],
    },
  },
  {
    id: 'lunge', name: 'Tấn trước (lunge)', group: 'combat',
    desc: 'Chân trái bước dài về trước, gối trái gập 60°, chân phải duỗi sau, thân hơi nghiêng.',
    basis: POSE_ANGLE_BASIS,
    joints: {
      thighL: [-50, 0, 0], shinL: [60, 0, 0],
      thighR: [25, 0, 0], shinR: [20, 0, 0],
      spine: [8, 0, 0],
      shoulderL: [20, 0, -10], shoulderR: [20, 0, 10],
      forearmL: [-40, 0, 0], forearmR: [-40, 0, 0],
    },
  },
  {
    id: 'crouch', name: 'Ngồi xổm thủ thế', group: 'combat',
    desc: 'Ngồi xổm thấp: hông hạ ~50°, gối gập 70°, thân nghiêng 15°, tay thủ.',
    basis: POSE_ANGLE_BASIS,
    joints: {
      thighL: [-50, 0, 0], thighR: [-50, 0, 0],
      shinL: [70, 0, 0], shinR: [70, 0, 0],
      spine: [15, 0, 0],
      shoulderL: [20, 0, -40], shoulderR: [20, 0, 40],
      forearmL: [0, 0, -90], forearmR: [0, 0, 90],
    },
  },
  {
    id: 'front-kick', name: 'Đá trước chân phải', group: 'combat',
    desc: 'Chân phải đá thẳng về trước ngang hông (~80°), chân trái trụ hơi chùng.',
    basis: POSE_ANGLE_BASIS,
    joints: {
      thighR: [-80, 0, 0], shinR: [-10, 0, 0],
      thighL: [-10, 0, 0], shinL: [10, 0, 0],
      shoulderL: [-30, 0, 0], shoulderR: [-30, 0, 0],
      forearmL: [-30, 0, 0], forearmR: [-30, 0, 0],
    },
  },
  {
    id: 'uppercut', name: 'Đấm móc tay phải', group: 'combat',
    desc: 'Tay phải đấm móc từ dưới lên, khuỷu gập ~100°, thân xoay 15°, gối chùng.',
    basis: POSE_ANGLE_BASIS,
    joints: {
      spine: [0, 15, 0],
      shoulderR: [30, 0, 60], forearmR: [0, 0, 100],
      shoulderL: [20, 0, -40], forearmL: [0, 0, -90],
      thighL: [-15, 0, 0], thighR: [-15, 0, 0],
      shinL: [15, 0, 0], shinR: [15, 0, 0],
    },
  },
  // ----- Ngồi / nằm -----
  {
    id: 'kneel', name: 'Quỳ 1 gối', group: 'sit',
    desc: 'Quỳ gối phải: chân trái chống trước gối gập, gối phải gập sát đất. Chỉ xoay khớp nên hông giữ nguyên cao độ.',
    basis: POSE_ANGLE_BASIS,
    joints: {
      thighR: [15, 0, 0], shinR: [95, 0, 0],
      thighL: [-90, 0, 0], shinL: [90, 0, 0],
      shoulderL: [-30, 0, 0], shoulderR: [-30, 0, 0],
      forearmL: [-10, 0, 0], forearmR: [-10, 0, 0],
    },
  },
  {
    id: 'kneeling', name: 'Quỳ 2 gối', group: 'sit',
    desc: 'Quỳ cả 2 gối: cẳng chân gập sát đất, tay đặt trên đùi. Chỉ xoay khớp nên hông giữ nguyên cao độ.',
    basis: POSE_ANGLE_BASIS,
    joints: {
      thighL: [10, 0, 0], thighR: [10, 0, 0],
      shinL: [95, 0, 0], shinR: [95, 0, 0],
      shoulderL: [-30, 0, 0], shoulderR: [-30, 0, 0],
      forearmL: [-15, 0, 0], forearmR: [-15, 0, 0],
    },
  },
  {
    id: 'sit', name: 'Ngồi ghế', group: 'sit',
    desc: 'Ngồi: hông gập 90°, gối gập 90°, chân đưa về trước. Chỉ xoay khớp nên hông giữ nguyên cao độ (chân như ngồi trên ghế cao).',
    basis: POSE_ANGLE_BASIS,
    joints: {
      thighL: [-90, 0, 0], thighR: [-90, 0, 0],
      shinL: [90, 0, 0], shinR: [90, 0, 0],
      spine: [5, 0, 0],
      shoulderL: [-30, 0, 0], shoulderR: [-30, 0, 0],
      forearmL: [-10, 0, 0], forearmR: [-10, 0, 0],
    },
  },
  {
    id: 'cross-legged', name: 'Ngồi xếp bằng', group: 'sit',
    desc: 'Ngồi xếp bằng: hông gập 80° + dang 30°, gối gập ~100°, tay đặt trên gối.',
    basis: POSE_ANGLE_BASIS,
    joints: {
      thighL: [-80, 0, 30], thighR: [-80, 0, -30],
      shinL: [100, 0, 0], shinR: [100, 0, 0],
      shoulderL: [-30, 0, 0], shoulderR: [-30, 0, 0],
      forearmL: [-20, 0, 0], forearmR: [-20, 0, 0],
    },
  },
  {
    id: 'lie', name: 'Nằm ngửa', group: 'sit',
    desc: 'Nằm ngửa: xoay hông ~85° để toàn thân nằm ngang, đầu hướng về trước, tay xuôi 2 bên.',
    basis: POSE_ANGLE_BASIS,
    joints: {
      hips: [85, 0, 0],
      shoulderL: [-30, 0, 0], shoulderR: [-30, 0, 0],
      forearmL: [-5, 0, 0], forearmR: [-5, 0, 0],
      shinL: [5, 0, 0], shinR: [5, 0, 0],
    },
  },
  {
    id: 'squat', name: 'Ngồi xổm', group: 'sit',
    desc: 'Ngồi xổm: hông gập 70°, gối gập 90°, thân nghiêng 20°, tay đưa về trước giữ thăng bằng.',
    basis: POSE_ANGLE_BASIS,
    joints: {
      thighL: [-70, 0, 0], thighR: [-70, 0, 0],
      shinL: [90, 0, 0], shinR: [90, 0, 0],
      spine: [20, 0, 0],
      shoulderL: [20, 0, -45], shoulderR: [20, 0, 45],
      forearmL: [-20, 0, 0], forearmR: [-20, 0, 0],
    },
  },
];

export const POSE_COUNT = POSE_LIBRARY.length;

// ---------- tra cứu / lọc thư viện (thuần) ----------

export function getPoseById(id) {
  return POSE_LIBRARY.find((p) => p.id === id) || null;
}

export function countPosesByGroup() {
  const out = { all: POSE_LIBRARY.length };
  for (const g of POSE_GROUPS) out[g.id] = 0;
  for (const p of POSE_LIBRARY) out[p.group] = (out[p.group] || 0) + 1;
  return out;
}

// Lọc theo nhóm + từ khóa (tìm trong tên + mô tả, không phân biệt hoa
// thường/dấu không cần — khớp chuỗi thường). group 'all' hoặc rỗng = mọi nhóm.
export function filterPoses({ group = 'all', query = '' } = {}) {
  const q = String(query || '').trim().toLowerCase();
  return POSE_LIBRARY.filter((p) => {
    if (group && group !== 'all' && p.group !== group) return false;
    if (q && !(p.name.toLowerCase().includes(q) || p.desc.toLowerCase().includes(q))) return false;
    return true;
  });
}

// Kẹp góc preset về [-180, +180] (preset thư viện được phép tới 180°,
// khác thanh trượt Pose Editor chỉ ±60°). Trả null khi không phải số.
export function clampPoseAngle(v) {
  if (!Number.isFinite(v)) return null;
  return Math.max(-180, Math.min(180, v));
}

export function normalizePoseJoint(v) {
  if (v == null) return null;
  let x, y, z;
  if (Array.isArray(v)) {
    if (v.length < 3) return null;
    [x, y, z] = v;
  } else if (typeof v === 'object') {
    ({ x, y, z } = v);
  } else {
    return null;
  }
  const cx = clampPoseAngle(x), cy = clampPoseAngle(y), cz = clampPoseAngle(z);
  if (cx === null || cy === null || cz === null) return null;
  return { x: cx, y: cy, z: cz };
}

// Ánh xạ preset lên tên xương thật của file: trả danh sách khớp đã áp
// (role + tên xương + góc) và danh sách khớp trong preset mà file không
// có xương tương ứng (báo rõ, không áp lén xương khác).
export function resolvePose(pose, boneNames) {
  if (!pose || typeof pose !== 'object') return { applied: [], missing: [], appliedCount: 0 };
  const { roles } = matchBoneRoles(boneNames);
  const applied = [];
  const missing = [];
  for (const [role, angles] of Object.entries(pose.joints || {})) {
    const n = normalizePoseJoint(angles);
    if (!n) { missing.push({ role, reason: 'góc không hợp lệ' }); continue; }
    const boneName = roles.get(role);
    if (!boneName) { missing.push({ role, reason: 'không có xương này trong file' }); continue; }
    applied.push({ role, bone: boneName, angles: n });
  }
  return { applied, missing, appliedCount: applied.length };
}

// Dòng mô tả góc từng khớp chính của 1 preset, để hiển thị trong UI.
export function poseJointList(pose) {
  if (!pose || typeof pose !== 'object') return [];
  return Object.entries(pose.joints || {}).map(([role, v]) => {
    const n = normalizePoseJoint(v);
    return { role, angles: n, text: n ? `${role}: ${n.x}° / ${n.y}° / ${n.z}° (X/Y/Z)` : `${role}: góc không hợp lệ` };
  });
}

// Tên file GLB xuất: "<tên fbx gốc>-<poseId>.glb", ký tự lạ -> "_".
export function poseLibraryExportFileName(fbxName, poseId) {
  const base = String(fbxName || 'fbx-pose')
    .replace(/\.fbx$/i, '')
    .replace(/[^\w.-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'fbx-pose';
  const pid = String(poseId || 'pose').replace(/[^\w-]+/g, '_') || 'pose';
  return `${base}-${pid}.glb`;
}

// ---------- browser app (guarded: never runs under Node) ----------
if (typeof document !== 'undefined') {
  initApp().catch((err) => {
    const t = document.getElementById('toast');
    if (t) { t.textContent = 'Lỗi: ' + err.message; t.classList.add('show'); }
    console.error(err);
  });
}

async function initApp() {
  const $ = (id) => document.getElementById(id);
  const toast = (msg) => {
    const t = $('toast');
    t.textContent = msg; t.classList.add('show');
    setTimeout(() => t.classList.remove('show'), 4000);
  };

  // ----- state (khai báo TRƯỚC khi import three) -----
  // để thư viện tư thế render + lọc được ngay cả khi CDN three tải chậm
  // hay lỗi mạng: danh sách tư thế là dữ liệu thuần, không cần WebGL.
  // (renderPoseList / applyPose là function declaration nên được hoist —
  // gọi ở dưới vẫn thấy, dù định nghĩa nằm sau trong file.)
  let model = null;
  let boneObjects = [];
  let boneByName = new Map();
  let restQuats = new Map(); // name -> THREE.Quaternion (tư thế gốc của file)
  let skeletonHelper = null;
  let modelBox = null;
  let currentFileName = '';
  let currentPoseId = null;
  let currentApplied = [];
  let activeGroup = 'all';

  // Thư viện render + lọc ngay, trước khi three tải xong.
  renderPoseList();
  document.querySelectorAll('#group-filter .chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      activeGroup = chip.dataset.group || 'all';
      document.querySelectorAll('#group-filter .chip').forEach((c) => c.classList.toggle('on', c === chip));
      renderPoseList();
    });
  });
  $('pose-search').addEventListener('input', renderPoseList);
  $('pose-list').addEventListener('click', (e) => {
    const card = e.target.closest('.pose-card');
    if (!card || card.disabled) return;
    const pose = getPoseById(card.dataset.poseId);
    if (!pose) return;
    if (!model) { toast('Nạp file FBX trước đã.'); return; }
    const { applied, missing } = applyPose(pose);
    toast(`Đã áp “${pose.name}”: ${applied.length} khớp${missing.length ? `, bỏ qua ${missing.length} khớp không có trong file` : ''}.`);
  });

  const THREE = await import('three');
  const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
  const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
  const { wireAutoGenBar, runSteps } = await import('./autogen-progress.js');

  // ----- renderer / scene -----
  const viewport = $('viewport');
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  viewport.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x101218);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.01, 2000);
  camera.position.set(2.5, 1.6, 3.2);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.target.set(0, 0.9, 0);
  const grid = new THREE.GridHelper(10, 20, 0x4f8cff, 0x333845);
  scene.add(grid);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x223344, 1.2));
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(4, 6, 4);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0x88aaff, 0.8);
  fill.position.set(-4, 3, -4);
  scene.add(fill);

  let clock = new THREE.Clock();

  function fitCamera(announce) {
    if (!modelBox) return;
    const center = modelBox.getCenter(new THREE.Vector3());
    const size = modelBox.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z) || 1;
    const dist = computeFitDistance(maxDim, 50, 1.35);
    camera.position.set(center.x + dist * 0.55, center.y + dist * 0.45, center.z + dist * 0.85);
    controls.target.copy(center);
    controls.update();
    if (announce) toast('Đã vừa khít mô hình.');
  }

  // Áp offset (độ) lên 1 xương: quaternion = rest * Euler(offset, XYZ).
  // Chỉ xoay, không động tới position/scale/rig — đúng "chỉ áp tư thế".
  function applyJoint(bone, angles) {
    const rest = restQuats.get(bone.name);
    if (!rest) return;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(
      THREE.MathUtils.degToRad(angles.x),
      THREE.MathUtils.degToRad(angles.y),
      THREE.MathUtils.degToRad(angles.z),
      'XYZ',
    ));
    bone.quaternion.copy(rest).multiply(q);
  }

  function resetPoseToRest() {
    for (const b of boneObjects) {
      const rest = restQuats.get(b.name);
      if (rest) b.quaternion.copy(rest);
    }
    model?.updateMatrixWorld(true);
  }

  // Áp 1 preset lên nhân vật: reset về gốc trước rồi áp từng khớp đã
  // khớp tên (preset không cộng dồn lên tư thế trước đó).
  function applyPose(pose) {
    if (!model || !pose) return { applied: [], missing: [] };
    resetPoseToRest();
    const boneNames = boneObjects.map((b) => b.name);
    const { applied, missing } = resolvePose(pose, boneNames);
    for (const a of applied) {
      const bone = boneByName.get(a.bone);
      if (bone) applyJoint(bone, a.angles);
    }
    model.updateMatrixWorld(true);
    currentPoseId = pose.id;
    currentApplied = applied;
    renderPoseDetail(pose, applied, missing);
    document.querySelectorAll('#pose-list .pose-card').forEach((el) => {
      el.classList.toggle('active', el.dataset.poseId === pose.id);
    });
    $('pose-current').textContent = `Tư thế đang áp: ${pose.name}`;
    return { applied, missing };
  }

  function renderPoseDetail(pose, applied, missing) {
    const rows = poseJointList(pose).map((j) => {
      const hit = applied.find((a) => a.role === j.role);
      return `<tr><td>${j.role}</td><td>${j.angles ? `${j.angles.x}° / ${j.angles.y}° / ${j.angles.z}°` : '—'}</td><td>${hit ? hit.bone : 'không có trong file'}</td></tr>`;
    }).join('');
    $('pose-detail').innerHTML = `
      <p><b>${pose.name}</b> · Nhóm: ${POSE_GROUP_LABELS[pose.group] || pose.group}</p>
      <p class="muted">${pose.desc}</p>
      <p class="muted">Góc: ${pose.basis}. Áp được ${applied.length}/${Object.keys(pose.joints || {}).length} khớp${missing.length ? ` — bỏ qua ${missing.length} khớp (${missing.map((m) => m.role).join(', ')}) vì ${missing[0]?.reason || 'không có trong file'}` : ''}.</p>
      ${rows ? `<table class="pose-table"><thead><tr><th>Khớp</th><th>Góc X / Y / Z</th><th>Xương trong file</th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="muted">T-pose: giữ nguyên tư thế gốc của file (không xoay khớp nào).</p>'}`;
  }

  // ----- thư viện: render danh sách + lọc (đã wire ở đầu initApp) -----
  function renderPoseList() {
    const q = $('pose-search').value || '';
    const list = filterPoses({ group: activeGroup, query: q });
    const counts = countPosesByGroup();
    $('pose-count').textContent = list.length === POSE_COUNT
      ? `${POSE_COUNT} tư thế trong thư viện`
      : `${list.length} / ${POSE_COUNT} tư thế (nhóm: ${activeGroup === 'all' ? 'tất cả' : POSE_GROUP_LABELS[activeGroup]}${q ? `, tìm: “${q}”` : ''})`;
    $('pose-list').innerHTML = list.length ? list.map((p) => `
      <button class="pose-card${p.id === currentPoseId ? ' active' : ''}" data-pose-id="${p.id}" ${model ? '' : 'disabled'}>
        <b>${p.name}</b>
        <span>${POSE_GROUP_LABELS[p.group]} · ${Object.keys(p.joints).length} khớp</span>
        <span class="muted">${p.desc}</span>
      </button>`).join('') : '<p class="muted">Không có tư thế nào khớp bộ lọc — thử từ khóa khác.</p>';
    void counts;
  }

  // ----- reset / screenshot / fit -----
  $('btn-reset-pose').addEventListener('click', () => {
    if (!model) { toast('Chưa có mô hình.'); return; }
    resetPoseToRest();
    currentPoseId = null;
    currentApplied = [];
    $('pose-current').textContent = 'Tư thế đang áp: tư thế gốc của file';
    $('pose-detail').innerHTML = '<p class="muted">Bấm 1 tư thế trong thư viện để xem góc từng khớp.</p>';
    document.querySelectorAll('#pose-list .pose-card').forEach((el) => el.classList.remove('active'));
    toast('Đã về tư thế gốc của file.');
  });
  $('btn-screenshot').addEventListener('click', () => {
    if (!model) { toast('Chưa có mô hình để chụp.'); return; }
    renderer.render(scene, camera);
    renderer.domElement.toBlob((blob) => {
      if (!blob) { toast('Không chụp được ảnh.'); return; }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      const base = (currentFileName || 'fbx-pose').replace(/\.fbx$/i, '').replace(/[^\w.-]+/g, '_');
      a.download = `fbx-pose-library-${base}-${currentPoseId || 'goc'}-${Date.now()}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      toast('Đã tải ảnh PNG tư thế hiện tại.');
    }, 'image/png');
  });
  $('btn-fit').addEventListener('click', () => fitCamera(true));
  $('opt-skeleton').addEventListener('change', (e) => { if (skeletonHelper) skeletonHelper.visible = e.target.checked; });
  $('opt-grid').addEventListener('change', (e) => { grid.visible = e.target.checked; });

  // ----- export GLB (progress + Hủy thật giữa các bước) -----
  const exportWrap = wireAutoGenBar($('export-progress'), { label: 'Xuất GLB' });
  const exportBar = exportWrap.bar;
  $('btn-export-glb').addEventListener('click', async () => {
    if (!model) { toast('Chưa có mô hình — nạp file FBX trước.'); return; }
    if (exportBar && exportBar.busy) { toast('Đang xuất — chờ xong hoặc bấm Hủy.'); return; }
    exportBar.start(3, 'Chuẩn bị xuất GLB…');
    let glbBlob = null;
    const outName = poseLibraryExportFileName(currentFileName, currentPoseId);
    const result = await runSteps([
      {
        label: 'Chuẩn bị mô hình (tư thế đã áp)',
        run: async ({ progress }) => {
          model.updateMatrixWorld(true);
          progress(1);
          return true;
        },
      },
      {
        label: 'Xuất GLB bằng GLTFExporter',
        run: async ({ progress }) => {
          // GLTFExporter.parse là 1 lần gọi không hủy được giữa chừng —
          // Hủy chỉ có tác dụng TRƯỚC bước này và SAU bước này (không tải
          // file). Nếu bấm Hủy đúng lúc đang parse, file vẫn xuất xong
          // nhưng sẽ bị bỏ, không tải về — Hủy thật ở mức tải file.
          const exporter = new GLTFExporter();
          glbBlob = await new Promise((resolve, reject) => {
            exporter.parse(model, (res) => {
              if (res instanceof ArrayBuffer) resolve(new Blob([res], { type: 'model/gltf-binary' }));
              else reject(new Error('GLTFExporter không trả về ArrayBuffer GLB.'));
            }, (err) => reject(err instanceof Error ? err : new Error(String(err))), { binary: true });
          });
          progress(1);
          return glbBlob;
        },
      },
      {
        label: 'Tải file GLB về máy',
        run: async ({ progress }) => {
          if (!glbBlob) throw new Error('Chưa có dữ liệu GLB để tải.');
          const url = URL.createObjectURL(glbBlob);
          const a = document.createElement('a');
          a.href = url;
          a.download = outName;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 10000);
          progress(1);
          return outName;
        },
      },
    ], { bar: exportBar, signal: exportWrap.signal });
    if (result.cancelled) {
      toast('Đã hủy xuất GLB — không tải file nào về. Tư thế trong viewport giữ nguyên.');
      return;
    }
    if (result.error) {
      console.error(result.error);
      toast('Xuất GLB lỗi: ' + (result.error?.message || result.error));
      return;
    }
    exportBar.complete(`Đã xuất ${outName} (${formatBytes(glbBlob.size)})`);
    toast(`Đã xuất ${outName} — file GLB mang tư thế đã áp. Trình duyệt không xuất FBX trực tiếp.`);
  });

  // ----- load pipeline (progress + Hủy thật) -----
  const loadWrap = wireAutoGenBar($('load-progress'), { label: 'Nạp file FBX' });
  const loadBar = loadWrap.bar;

  async function loadFile(file) {
    if (!file) return;
    if (!/\.fbx$/i.test(file.name)) { toast('Hãy chọn file .fbx.'); return; }
    loadBar.start(4, 'Chuẩn bị nạp file…');
    let buffer = null;
    let header = null;
    let group = null;
    const result = await runSteps([
      {
        label: 'Đọc file',
        run: async ({ progress }) => {
          buffer = await file.arrayBuffer();
          progress(1);
          return buffer;
        },
      },
      {
        label: 'Kiểm tra đầu FBX',
        run: async ({ progress }) => {
          header = parseFBXHeader(buffer);
          progress(1);
          return header;
        },
      },
      {
        label: 'Phân tích FBX (FBXLoader)',
        run: async ({ progress }) => {
          const loader = new FBXLoader();
          group = loader.parse(buffer, '');
          progress(1);
          return group;
        },
      },
      {
        label: 'Dựng cảnh + chụp tư thế gốc',
        run: async ({ progress }) => {
          buildScene(group, file);
          progress(1);
          return group;
        },
      },
    ], { bar: loadBar, signal: loadWrap.signal });
    if (result.cancelled) {
      toast('Đã hủy nạp file — mô hình cũ (nếu có) vẫn giữ nguyên.');
      return;
    }
    if (result.error) {
      console.error(result.error);
      toast('Không tải được: ' + (result.error?.message || result.error));
      return;
    }
    loadBar.complete(`Đã tải ${file.name} (FBX ${header.format}, v${header.version})`);
    const st = $('fbx-status');
    st.textContent = 'Đã tải: ' + file.name;
    st.classList.remove('bad'); st.classList.add('ok');
    $('file-list').innerHTML = `<li>${file.name} — ${formatBytes(file.size)}</li>`;
    currentFileName = file.name;
    renderPoseList();
    toast('Đã tải ' + file.name + ' — chọn 1 tư thế trong thư viện để áp.');
  }

  function clearModel() {
    if (model) { scene.remove(model); model = null; }
    if (skeletonHelper) { scene.remove(skeletonHelper); skeletonHelper = null; }
    boneObjects = []; boneByName = new Map();
    restQuats = new Map();
    modelBox = null;
    currentPoseId = null; currentApplied = [];
    $('empty-state').style.display = '';
    $('results').innerHTML = '<p class="muted">Số đỉnh, tam giác, xương và dung lượng file sẽ xuất hiện ở đây khi mô hình được tải.</p>';
    $('pose-current').textContent = 'Tư thế đang áp: chưa có mô hình';
    $('pose-detail').innerHTML = '<p class="muted">Nạp file FBX rồi bấm 1 tư thế trong thư viện để xem góc từng khớp.</p>';
    renderPoseList();
  }

  function buildScene(group, file) {
    clearModel();
    model = group;
    scene.add(model);
    $('empty-state').style.display = 'none';
    modelBox = new THREE.Box3().setFromObject(model);
    boneObjects = [];
    model.traverse((o) => { if (o.isBone) boneObjects.push(o); });
    boneByName = new Map(boneObjects.map((b) => [b.name, b]));
    // Chụp tư thế gốc NGAY lúc load (quaternion từng xương).
    for (const b of boneObjects) restQuats.set(b.name, b.quaternion.clone());
    skeletonHelper = new THREE.SkeletonHelper(model);
    skeletonHelper.visible = $('opt-skeleton').checked;
    scene.add(skeletonHelper);
    const match = matchBoneRoles(boneObjects.map((b) => b.name));
    let verts = 0; let tris = 0; let meshes = 0;
    model.traverse((o) => {
      if (o.isMesh || o.isSkinnedMesh) {
        meshes++;
        const g = o.geometry;
        if (g?.attributes?.position) {
          verts += g.attributes.position.count;
          tris += Math.round((g.index ? g.index.count : g.attributes.position.count) / 3);
        }
      }
    });
    $('results').innerHTML = `<div class="stat-grid">
      <div><b>${formatNumber(verts)}</b><span>Đỉnh</span></div>
      <div><b>${formatNumber(tris)}</b><span>Tam giác</span></div>
      <div><b>${boneObjects.length}</b><span>Xương</span></div>
      <div><b>${formatBytes(file.size)}</b><span>Dung lượng file</span></div>
    </div>
    <p class="muted" style="margin-top:8px">File: ${file.name} · ${meshes} mesh · Khớp được ${match.matchedCount}/${BONE_ROLES.length} vai trò xương chuẩn (${match.missingRoles.join(', ') || 'đủ vai trò'}${match.missingRoles.length ? ' không có trong file này' : ''}). Tư thế gốc đã chụp — bấm tư thế trong thư viện để áp, Reset để về gốc.</p>`;
    $('pose-current').textContent = 'Tư thế đang áp: tư thế gốc của file';
    fitCamera(false);
  }

  $('btn-clear').addEventListener('click', () => {
    clearModel();
    $('file-list').innerHTML = '<li>Chưa chọn file nào.</li>';
    const st = $('fbx-status');
    st.textContent = 'Chưa tải mô hình';
    st.classList.remove('ok'); st.classList.add('bad');
    toast('Đã xóa mô hình.');
  });

  // ----- import / drag-drop / what-box -----
  $('btn-what').addEventListener('click', () => $('what-box').classList.toggle('open'));
  $('btn-import').addEventListener('click', () => $('file-input').click());
  $('file-input').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (file) await loadFile(file);
  });
  viewport.addEventListener('dragover', (e) => {
    e.preventDefault();
    viewport.classList.add('drop-active');
    $('drop-hint').classList.add('show');
  });
  viewport.addEventListener('dragleave', (e) => {
    if (e.target === viewport || !viewport.contains(e.relatedTarget)) {
      viewport.classList.remove('drop-active');
      $('drop-hint').classList.remove('show');
    }
  });
  viewport.addEventListener('drop', async (e) => {
    e.preventDefault();
    viewport.classList.remove('drop-active');
    $('drop-hint').classList.remove('show');
    const file = e.dataTransfer?.files?.[0];
    if (file) await loadFile(file);
  });

  renderPoseList();

  // ----- render loop -----
  function animate() {
    requestAnimationFrame(animate);
    const delta = clock.getDelta();
    void delta;
    controls.update();
    renderer.render(scene, camera);
  }
  animate();
}
