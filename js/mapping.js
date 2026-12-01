// mapping.js — 23 anatomical roles, auto-map by bone-name matching. Pure.
// Roles: Root/Hips is ONE role (Hips). Spine1 is an ALIAS candidate of the
// Spine role (not its own role) — that is why a Mixamo 21-bone rig maps
// 19/23 cleanly: Spine is ambiguous (Spine + Spine1 both match), Spine2 /
// Chest / UpperChest are missing. Manual fix (pick Spine->Spine,
// Chest->Spine1) raises coverage, exactly as on the real tool.
export const ROLES = [
  { id: 'hips', label: 'Root / Hips', aliases: ['Hips', 'Pelvis', 'pelvis', 'mixamorig:Hips', 'CC_Base_Hip'] },
  { id: 'spine', label: 'Spine', aliases: ['Spine', 'Spine1', 'Spine01', 'spine_01', 'spine1', 'spine', 'CC_Base_Spine01'] },
  { id: 'spine2', label: 'Spine2', aliases: ['Spine2', 'Spine02', 'spine_02', 'spine2', 'spine.001', 'CC_Base_Spine02'] },
  { id: 'chest', label: 'Chest', aliases: ['Chest', 'spine_03', 'spine3', 'spine.002', 'CC_Base_Chest'] },
  { id: 'upperChest', label: 'UpperChest', aliases: ['UpperChest', 'spine_04', 'spine.003', 'CC_Base_UpperChest'] },
  { id: 'neck', label: 'Neck', aliases: ['Neck', 'Neck01', 'neck_01', 'neck', 'CC_Base_Neck'] },
  { id: 'head', label: 'Head', aliases: ['Head', 'head', 'CC_Base_Head'] },
  { id: 'shoulderL', label: 'Shoulder L', aliases: ['LeftShoulder', 'Clavicle_L', 'clavicle_l', 'shoulder.L', 'Shoulder.L', 'ShoulderL', 'CC_Base_L_Clavicle'] },
  { id: 'shoulderR', label: 'Shoulder R', aliases: ['RightShoulder', 'Clavicle_R', 'clavicle_r', 'shoulder.R', 'Shoulder.R', 'ShoulderR', 'CC_Base_R_Clavicle'] },
  { id: 'upperArmL', label: 'UpperArm L', aliases: ['LeftArm', 'UpperArm_L', 'upperarm_l', 'shoulder_L', 'upper_arm.L', 'UpperArm.L', 'UpperArmL', 'CC_Base_L_Upperarm'] },
  { id: 'upperArmR', label: 'UpperArm R', aliases: ['RightArm', 'UpperArm_R', 'upperarm_r', 'shoulder_R', 'upper_arm.R', 'UpperArm.R', 'UpperArmR', 'CC_Base_R_Upperarm'] },
  { id: 'foreArmL', label: 'ForeArm L', aliases: ['LeftForeArm', 'ForeArm_L', 'lowerarm_l', 'forearm_l', 'elbow_L', 'forearm.L', 'LowerArm.L', 'LowerArmL', 'CC_Base_L_Forearm'] },
  { id: 'foreArmR', label: 'ForeArm R', aliases: ['RightForeArm', 'ForeArm_R', 'lowerarm_r', 'forearm_r', 'elbow_R', 'forearm.R', 'LowerArm.R', 'LowerArmR', 'CC_Base_R_Forearm'] },
  { id: 'handL', label: 'Hand L', aliases: ['LeftHand', 'Hand_L', 'hand_l', 'hand_L', 'hand.L', 'Hand.L', 'HandL', 'CC_Base_L_Hand'] },
  { id: 'handR', label: 'Hand R', aliases: ['RightHand', 'Hand_R', 'hand_r', 'hand_R', 'hand.R', 'Hand.R', 'HandR', 'CC_Base_R_Hand'] },
  { id: 'thighL', label: 'Thigh L', aliases: ['LeftUpLeg', 'Thigh_L', 'thigh_l', 'hip_L', 'thigh.L', 'UpperLeg.L', 'UpperLegL', 'CC_Base_L_Thigh'] },
  { id: 'thighR', label: 'Thigh R', aliases: ['RightUpLeg', 'Thigh_R', 'thigh_r', 'hip_R', 'thigh.R', 'UpperLeg.R', 'UpperLegR', 'CC_Base_R_Thigh'] },
  { id: 'calfL', label: 'Calf L', aliases: ['LeftLeg', 'Calf_L', 'calf_l', 'knee_L', 'shin.L', 'LowerLeg.L', 'LowerLegL', 'CC_Base_L_Calf'] },
  { id: 'calfR', label: 'Calf R', aliases: ['RightLeg', 'Calf_R', 'calf_r', 'knee_R', 'shin.R', 'LowerLeg.R', 'LowerLegR', 'CC_Base_R_Calf'] },
  { id: 'footL', label: 'Foot L', aliases: ['LeftFoot', 'Foot_L', 'foot_l', 'foot_L', 'foot.L', 'Foot.L', 'FootL', 'CC_Base_L_Foot'] },
  { id: 'footR', label: 'Foot R', aliases: ['RightFoot', 'Foot_R', 'foot_r', 'foot_R', 'foot.R', 'Foot.R', 'FootR', 'CC_Base_R_Foot'] },
  { id: 'toeL', label: 'Toe L', aliases: ['LeftToeBase', 'Toe_L', 'toe_l', 'toe.L', 'Toe.L', 'ToeL', 'toe0_L', 'CC_Base_L_ToeBase'] },
  { id: 'toeR', label: 'Toe R', aliases: ['RightToeBase', 'Toe_R', 'toe_r', 'toe.R', 'Toe.R', 'ToeR', 'toe0_R', 'CC_Base_R_ToeBase'] },
];

function stripPrefix(name) {
  // Mixamo names come as 'mixamorig:Hips' (colon) or 'mixamorigHips'
  // (no colon, e.g. thieulam-Rigged-Mocap.fbx). Strip both forms.
  // FBXLoader còn thêm tiền tố 'Model' -> 'ModelmixamorigHips'
  // (X-Bot-Mixamo.fbx, 65 xương): lột cả 'Model' trước mixamorig.
  return name.replace(/^Model(?=mixamorig:?)/, '').replace(/^mixamorig:?/, '');
}

// BOSS1-WALK-FIX 2026-12-01 — chuẩn hóa tên xương CHỈ LÚC SO KHỚP:
// bỏ khoảng trắng, dấu chấm, gạch dưới, gạch nối, không phân biệt
// hoa/thường ("Shoulder L" / "Shoulder.L" / "ShoulderL" / "shoulder_l"
// đều -> "shoulderl"). Không đổi tên vai trò, API/export hay chữ ký hàm.
// An toàn với bẫy case-sensitive cũ: 'Toe_L' -> 'toel' còn 'ball_l' ->
// 'balll' (khác khóa), nên 2 xương khác nhau không bị nhập nhằng; nếu
// chuẩn hóa xong mà >1 xương KHÁC NHAU cùng khớp 1 vai trò thì cơ chế
// ambiguous cũ vẫn giữ (trả null + warning, chờ gán tay).
export function normalizeBoneName(name) {
  return stripPrefix(String(name)).toLowerCase().replace(/[\s._-]+/g, '');
}

// Chỉ mục xương theo khóa cho trước: khóa -> TẤT CẢ xương gốc cùng về
// 1 khóa (giữ đủ ứng viên để phát hiện ambiguous, không mất xương nào).
function buildBoneIndex(boneNames, keyFn) {
  const index = new Map();
  for (const b of boneNames) {
    const key = keyFn(b);
    if (!index.has(key)) index.set(key, []);
    if (!index.get(key).includes(b)) index.get(key).push(b);
  }
  return index;
}

// Ứng viên của 1 vai trò — SO KHỚP 2 TẦNG (BOSS1-WALK-FIX):
// (1) exact trước: stripPrefix, giữ nguyên hành vi cũ (test cũ assert
// Mixamo 21 strict 19/23, Standard 64 strict 23/23);
// (2) chuẩn hóa chỉ là fallback khi exact không có kết quả.
// Lý do phải 2 tầng: alias cũ 'shoulder_L' của vai trò upperArmL mà
// chuẩn hóa ngay sẽ va với xương 'Shoulder.L' thật của rig Blender
// (2 ứng viên -> ambiguous, mất tay); exact trước thì 'UpperArm.L'
// khớp đúng 1 xương, còn 'shoulder_L' không khớp 'Shoulder.L'.
function roleCandidates(role, exactIndex, normIndex) {
  const exact = [...new Set(role.aliases.flatMap((a) => exactIndex.get(stripPrefix(a)) || []))];
  if (exact.length) return exact;
  return [...new Set(role.aliases.flatMap((a) => normIndex.get(normalizeBoneName(a)) || []))];
}

// Auto-map: alias match sau khi chuẩn hóa tên (xem normalizeBoneName).
// 'Toe_L' và 'ball_l' vẫn là 2 xương KHÁC NHAU trên rig standard64/ARP:
// chuẩn hóa cho 'toel' vs 'balll' (khác khóa) nên vai trò toe không bị
// nhập nhằng; chỉ khi 2 xương khác nhau thật sự cùng chuẩn hóa về 1 khóa
// thì vai trò đó mới ambiguous (giữ nguyên cơ chế cũ). Tên Puppet
// viết thường ('spine1', 'neck', 'hand_L'…) vẫn nằm trong alias riêng.
// Returns {map: {roleId: bone|null}, coverage, mapped, warnings[]}
// A role with >1 candidate is AMBIGUOUS: not counted as cleanly mapped until
// the user picks one manually (applyManualFix).
export function autoMap(boneNames) {
  const exactIndex = buildBoneIndex(boneNames, stripPrefix);
  const normIndex = buildBoneIndex(boneNames, normalizeBoneName);
  const map = {};
  const warnings = [];
  let mapped = 0;
  for (const role of ROLES) {
    const unique = roleCandidates(role, exactIndex, normIndex);
    if (unique.length === 0) {
      map[role.id] = null;
      warnings.push({ role: role.id, level: role.id === 'chest' ? 'High' : 'Medium',
        text: `${role.label} missing — no bone matches this role.` });
    } else if (unique.length === 1) {
      map[role.id] = unique[0];
      mapped++;
    } else {
      map[role.id] = null; // ambiguous: needs a manual pick
      warnings.push({ role: role.id, level: 'High',
        text: `${role.label} ambiguous (${unique.length} candidates: ${unique.join(', ')}). Pick one manually.` });
    }
  }
  // The real tool reports Spine ambiguous + Chest missing as the 2 HIGH
  // warnings on a Mixamo 21-bone rig; Spine2/UpperChest missing are Medium.
  const coverage = mapped / ROLES.length;
  return { map, mapped, total: ROLES.length, coverage, warnings,
    ready: coverage >= 0.8,
    summary: `${mapped}/${ROLES.length} roles mapped (${Math.round(coverage * 100)}%)` };
}

export function applyManualFix(mapping, roleId, boneName) {
  const next = { ...mapping, map: { ...mapping.map, [roleId]: boneName } };
  const mapped = ROLES.filter((r) => next.map[r.id]).length;
  next.mapped = mapped;
  next.coverage = mapped / ROLES.length;
  next.ready = next.coverage >= 0.8;
  next.warnings = next.warnings.filter((w) => w.role !== roleId);
  next.summary = `${mapped}/${ROLES.length} roles mapped (${Math.round(next.coverage * 100)}%)`;
  return next;
}

// ===========================================================================
// MỞ RỘNG 2026-11-30 — thú 4 chân + quái 2 chân + alias mọi nguồn rig người.
// autoMap()/ROLES/applyManualFix() ở trên KHÔNG ĐỔI (test cũ assert Mixamo 21
// strict 19/23, Standard 64 strict 23/23 — giữ nguyên).
// ===========================================================================

// --- Fallback dùng chung 1 xương cho 2 vai trò (ghi rõ "shared", không giả
// vờ là xương riêng). Áp dụng khi rig thật THIẾU xương: Mixamo 21 thiếu
// Spine2/Chest/UpperChest, Mixamo 41 thiếu Chest/UpperChest.
// Thứ tự ưu tiên: xương gần vai trò nhất trước.
export const ROLE_FALLBACKS = {
  spine: ['Spine', 'Spine1'],
  spine2: ['Spine1', 'Spine', 'Chest'],
  chest: ['Spine1', 'Spine2', 'Spine'],
  upperChest: ['Chest', 'Spine2', 'Spine1'],
  // Ngón chân: rig chỉ có bàn chân (Unreal ball_l) thì bàn chân đóng vai trò ngón.
  toeL: ['Foot_L', 'foot_l', 'ball_l', 'LeftFoot'],
  toeR: ['Foot_R', 'foot_r', 'ball_r', 'RightFoot'],
};

// autoMap + fallback: strict trước, vai trò nào chưa map thì thử fallback.
// Trả về như autoMap + {shared: {roleId: bone}, strictMapped}.
// Ví dụ Mixamo 41 (Spine/Spine1/Spine2, không Chest): strict 20/23 ->
// fallbacks 23/23 (spine->Spine, chest->Spine1, upperChest->Spine2, shared).
export function autoMapWithFallbacks(boneNames) {
  const strict = autoMap(boneNames);
  const exactIndex = buildBoneIndex(boneNames, stripPrefix);
  const normIndex = buildBoneIndex(boneNames, normalizeBoneName);
  const map = { ...strict.map };
  const shared = {};
  let mapped = strict.mapped;
  for (const role of ROLES) {
    if (map[role.id]) continue;
    const fb = (ROLE_FALLBACKS[role.id] || [])
      .flatMap((a) => exactIndex.get(stripPrefix(a)) || [])
      .concat((ROLE_FALLBACKS[role.id] || [])
        .flatMap((a) => normIndex.get(normalizeBoneName(a)) || []))
      .find(Boolean);
    if (fb) { map[role.id] = fb; shared[role.id] = fb; mapped++; }
  }
  const coverage = mapped / ROLES.length;
  return {
    map, mapped, total: ROLES.length, coverage,
    strictMapped: strict.mapped, shared,
    // Cảnh báo còn lại: vai trò vẫn chưa map sau fallback.
    warnings: strict.warnings.filter((w) => !map[w.role]),
    ready: coverage >= 0.8,
    summary: `${mapped}/${ROLES.length} roles mapped (${Math.round(coverage * 100)}%)` +
      (Object.keys(shared).length ? `, ${Object.keys(shared).length} shared (${Object.entries(shared).map(([r, b]) => `${r}->${b}`).join(', ')})` : ''),
  };
}

// --- Map strict dùng chung cho bảng vai trò bất kỳ (quad/monster) ---
// So khớp qua tên đã chuẩn hóa (normalizeBoneName) như autoMap.
function strictMapRoles(roles, boneNames) {
  const exactIndex = buildBoneIndex(boneNames, stripPrefix);
  const normIndex = buildBoneIndex(boneNames, normalizeBoneName);
  const map = {};
  const warnings = [];
  let mapped = 0;
  for (const role of roles) {
    const unique = roleCandidates(role, exactIndex, normIndex);
    if (unique.length === 0) {
      map[role.id] = null;
      warnings.push({ role: role.id, level: 'Medium', text: `${role.label} missing — no bone matches this role.` });
    } else if (unique.length === 1) {
      map[role.id] = unique[0];
      mapped++;
    } else {
      map[role.id] = null;
      warnings.push({ role: role.id, level: 'High', text: `${role.label} ambiguous (${unique.length} candidates: ${unique.join(', ')}). Pick one manually.` });
    }
  }
  const coverage = mapped / roles.length;
  return { map, mapped, total: roles.length, coverage, warnings,
    ready: coverage >= 0.8,
    summary: `${mapped}/${roles.length} roles mapped (${Math.round(coverage * 100)}%)` };
}

// --- Vai trò ĐUÔI (khớp riêng, KHÔNG gộp vào cột sống) ---
// Dùng chung cho thú 4 chân (QUAD_ROLES) và quái 2 chân (MONSTER_ROLES).
export const TAIL_ROLES = [
  { id: 'tail01', label: 'Tail 1 (gốc đuôi)', aliases: ['Tail01', 'tail_01', 'Tail1', 'tail1'] },
  { id: 'tail02', label: 'Tail 2', aliases: ['Tail02', 'tail_02', 'Tail2', 'tail2'] },
  { id: 'tail03', label: 'Tail 3 (chóp đuôi)', aliases: ['Tail03', 'tail_03', 'Tail3', 'tail3'] },
];

// --- Bảng vai trò THÚ 4 CHÂN (25 vai trò) ---
// Mỗi chân 4 pivot: vai/hông – khuỷu/gối – cổ tay/cổ chân – bàn chân.
// Alias gồm tên sinh bởi js/quadruped-rig.js + tên Mixamo (rig sói sẵn có
// dùng khung người) + ARP lowercase + Rigify (.L/.R, thigh.FL…).
export const QUAD_ROLES = [
  { id: 'pelvis', label: 'Pelvis (chậu)', aliases: ['Pelvis', 'Hips', 'pelvis'] },
  { id: 'spine01', label: 'Spine 1', aliases: ['Spine01', 'Spine1', 'Spine', 'spine_01', 'spine1', 'spine'] },
  { id: 'spine02', label: 'Spine 2', aliases: ['Spine02', 'Spine2', 'spine_02', 'spine2', 'spine.001'] },
  { id: 'chest', label: 'Chest (ngực)', aliases: ['Chest', 'spine_03', 'spine.002'] },
  { id: 'neck', label: 'Neck (cổ)', aliases: ['Neck', 'Neck01', 'neck_01', 'neck'] },
  { id: 'head', label: 'Head (đầu)', aliases: ['Head', 'head'] },
  ...TAIL_ROLES,
  { id: 'shoulderFL', label: 'Shoulder front L', aliases: ['Shoulder_L', 'LeftShoulder', 'clavicle_l', 'shoulder.L'] },
  { id: 'shoulderFR', label: 'Shoulder front R', aliases: ['Shoulder_R', 'RightShoulder', 'clavicle_r', 'shoulder.R'] },
  { id: 'elbowFL', label: 'Elbow front L (khuỷu trước)', aliases: ['FrontUpper_L', 'LeftArm', 'upperarm_l', 'upper_arm.L', 'thigh.FL'] },
  { id: 'elbowFR', label: 'Elbow front R', aliases: ['FrontUpper_R', 'RightArm', 'upperarm_r', 'upper_arm.R', 'thigh.FR'] },
  { id: 'wristFL', label: 'Wrist front L (cổ tay)', aliases: ['FrontLower_L', 'LeftForeArm', 'forearm_l', 'forearm.L', 'shin.FL'] },
  { id: 'wristFR', label: 'Wrist front R', aliases: ['FrontLower_R', 'RightForeArm', 'forearm_r', 'forearm.R', 'shin.FR'] },
  { id: 'pawFL', label: 'Paw front L', aliases: ['FrontPaw_L', 'LeftHand', 'hand_l', 'hand.L', 'foot.FL'] },
  { id: 'pawFR', label: 'Paw front R', aliases: ['FrontPaw_R', 'RightHand', 'hand_r', 'hand.R', 'foot.FR'] },
  { id: 'hipHL', label: 'Hip hind L', aliases: ['Hip_L', 'LeftUpLeg', 'thigh_l', 'thigh.L'] },
  { id: 'hipHR', label: 'Hip hind R', aliases: ['Hip_R', 'RightUpLeg', 'thigh_r', 'thigh.R'] },
  { id: 'kneeHL', label: 'Knee hind L (gối sau)', aliases: ['HindUpper_L', 'LeftLeg', 'calf_l', 'shin.L'] },
  { id: 'kneeHR', label: 'Knee hind R', aliases: ['HindUpper_R', 'RightLeg', 'calf_r', 'shin.R'] },
  { id: 'ankleHL', label: 'Ankle hind L (cổ chân sau)', aliases: ['HindLower_L', 'LeftFoot', 'foot_l', 'foot.L'] },
  { id: 'ankleHR', label: 'Ankle hind R', aliases: ['HindLower_R', 'RightFoot', 'foot_r', 'foot.R'] },
  { id: 'pawHL', label: 'Paw hind L', aliases: ['HindPaw_L', 'LeftToeBase', 'toe_l', 'toe.L'] },
  { id: 'pawHR', label: 'Paw hind R', aliases: ['HindPaw_R', 'RightToeBase', 'toe_r', 'toe.R'] },
];

export function autoMapQuadruped(boneNames) {
  return strictMapRoles(QUAD_ROLES, boneNames);
}

// --- Bảng vai trò QUÁI 2 CHÂN: 23 vai trò người + 3 vai trò đuôi = 26 ---
export const MONSTER_ROLES = [...ROLES, ...TAIL_ROLES];

// --- Map theo CÂY XƯƠNG + vị trí (cho rig tên chung bone_0..bone_45) ---
// UniRig 34/46 xương đặt tên bone_0..bone_N — map theo tên là không thể.
// Map theo cấu trúc: gốc -> chuỗi cột sống (đi lên) -> đầu; vai ở đốt cổ;
// chân từ chậu đi xuống; L/R theo hướng trước (ngón chân chỉ hướng trước,
// left = up x forward — cùng quy ước đã dùng ở retarget v8, tránh hoán đổi
// trái/phải). bones = [{name, parent|null, position:[x,y,z]}] (Y-up).
// Trả về như autoMap + {shared, method:'topology'}.
// UniRig 34/46: upperChest không có xương riêng -> shared -> chest.
export function autoMapByTopology(bones) {
  const empty = (reason) => ({ map: Object.fromEntries(ROLES.map((r) => [r.id, null])),
    mapped: 0, total: ROLES.length, coverage: 0, shared: {}, method: 'topology',
    warnings: [{ role: 'hips', level: 'High', text: reason }], ready: false, summary: `0/${ROLES.length} roles mapped (topology: ${reason})` });
  if (!bones || !bones.length) return empty('no bones');
  const byName = new Map(bones.map((b) => [b.name, b]));
  const children = new Map();
  for (const b of bones) {
    if (b.parent && byName.has(b.parent)) {
      if (!children.has(b.parent)) children.set(b.parent, []);
      children.get(b.parent).push(b.name);
    }
  }
  const roots = bones.filter((b) => !b.parent || !byName.has(b.parent));
  if (!roots.length) return empty('no root bone');
  // Gốc = root có cây con lớn nhất.
  const subSize = (n, seen = new Set()) => {
    if (seen.has(n)) return 0; seen.add(n);
    return 1 + (children.get(n) || []).reduce((a, c) => a + subSize(c, seen), 0);
  };
  const root = roots.map((r) => r.name).sort((a, b) => subSize(b) - subSize(a))[0];
  const rootPos = byName.get(root).position;
  // Chuỗi cột sống: từ gốc đi lên, mỗi bước chọn con cao nhất (y lớn nhất).
  const chain = [root];
  const seen = new Set([root]);
  let cur = root;
  for (let i = 0; i < 32; i++) {
    const kids = (children.get(cur) || []).filter((k) => !seen.has(k));
    if (!kids.length) break;
    kids.sort((a, b) => byName.get(b).position[1] - byName.get(a).position[1]);
    cur = kids[0];
    chain.push(cur);
    seen.add(cur);
  }
  if (chain.length < 3) return empty('spine chain too short (' + chain.length + ')');
  const head = chain[chain.length - 1];
  const neck = chain[chain.length - 2];
  const chest = chain.length >= 4 ? chain[chain.length - 3] : null;
  const spine = chain[1];
  const spine2 = chain.length >= 6 ? chain[2] : null;
  // Chân: con của gốc đi XUỐNG (y thấp hơn gốc). Mỗi chân là 1 chuỗi.
  const legRoots = (children.get(root) || []).filter((k) => byName.get(k).position[1] < rootPos[1]);
  const walkChain = (start, maxLen = 6) => {
    const out = [start];
    let c = start;
    const s2 = new Set([start]);
    for (let i = 0; i < maxLen; i++) {
      const kids = (children.get(c) || []).filter((k) => !s2.has(k));
      if (kids.length !== 1) break;
      c = kids[0];
      out.push(c);
      s2.add(c);
    }
    return out;
  };
  const legChains = legRoots.map((r) => walkChain(r)).filter((c) => c.length >= 3)
    .sort((a, b) => b.length - a.length).slice(0, 2);
  // Hướng trước: ngón chân -> bàn chân (ngón luôn chỉ về trước); fallback:
  // vector đầu-cổ theo chiều ngang; cuối cùng +z.
  let forward = [0, 0, 1];
  const toeOf = (chainNodes) => chainNodes.length >= 4 ? chainNodes[chainNodes.length - 1] : null;
  for (const lc of legChains) {
    const toe = toeOf(lc);
    if (toe) {
      const foot = lc[lc.length - 2];
      const dx = byName.get(toe).position[0] - byName.get(foot).position[0];
      const dz = byName.get(toe).position[2] - byName.get(foot).position[2];
      if (Math.hypot(dx, dz) > 1e-6) { forward = [dx, 0, dz]; break; }
    }
  }
  const fl = Math.hypot(forward[0], forward[2]) || 1;
  forward = [forward[0] / fl, 0, forward[2] / fl];
  // left = up x forward: up(0,1,0) x fwd = (fwd.z, 0, -fwd.x)
  const leftVec = [forward[2], 0, -forward[0]];
  const sideOf = (pos) => {
    const dx = pos[0] - rootPos[0], dz = pos[2] - rootPos[2];
    return (dx * leftVec[0] + dz * leftVec[2]) >= 0 ? 'L' : 'R';
  };
  const map = Object.fromEntries(ROLES.map((r) => [r.id, null]));
  const shared = {};
  map.hips = root;
  map.spine = spine;
  if (spine2) map.spine2 = spine2;
  else if (chest) { map.spine2 = chest; shared.spine2 = chest; }
  else { map.spine2 = spine; shared.spine2 = spine; }
  if (chest) map.chest = chest;
  else { map.chest = spine; shared.chest = spine; }
  if (chest) { map.upperChest = chest; shared.upperChest = chest; }
  else { map.upperChest = spine; shared.upperChest = spine; }
  map.neck = neck;
  map.head = head;
  // Vai: đốt cột sống (trừ đầu) có >=2 con ngang (vai). Quét từ trên xuống.
  let shoulderParent = null;
  for (let i = chain.length - 2; i >= 1; i--) {
    const kids = (children.get(chain[i]) || []).filter((k) => {
      const p = byName.get(k).position;
      return Math.abs(p[0] - rootPos[0]) > 0.03;
    });
    if (kids.length >= 2) { shoulderParent = chain[i]; break; }
  }
  const armChain = (shoulder) => walkChain(shoulder, 5);
  if (shoulderParent) {
    const shoulders = (children.get(shoulderParent) || []).filter((k) => {
      const p = byName.get(k).position;
      return Math.abs(p[0] - rootPos[0]) > 0.03;
    }).sort((a, b) => {
      const pa = byName.get(a).position, pb = byName.get(b).position;
      return Math.abs(pb[0] - rootPos[0]) - Math.abs(pa[0] - rootPos[0]);
    }).slice(0, 2);
    for (const sh of shoulders) {
      const side = sideOf(byName.get(sh).position);
      const ch = armChain(sh);
      // ch = [shoulder, upperArm, foreArm, hand, ...ngón]
      map['shoulder' + side] = ch[0] || null;
      map['upperArm' + side] = ch[1] || null;
      map['foreArm' + side] = ch[2] || null;
      map['hand' + side] = ch[3] || null;
    }
  }
  for (const lc of legChains) {
    const side = sideOf(byName.get(lc[0]).position);
    map['thigh' + side] = lc[0] || null;
    map['calf' + side] = lc[1] || null;
    map['foot' + side] = lc[2] || null;
    map['toe' + side] = lc.length >= 4 ? lc[3] : null;
  }
  const mapped = ROLES.filter((r) => map[r.id]).length;
  const coverage = mapped / ROLES.length;
  const warnings = ROLES.filter((r) => !map[r.id])
    .map((r) => ({ role: r.id, level: 'Medium', text: `${r.label} missing — no bone found by topology.` }));
  return { map, mapped, total: ROLES.length, coverage, shared, method: 'topology',
    warnings, ready: coverage >= 0.8,
    summary: `${mapped}/${ROLES.length} roles mapped (${Math.round(coverage * 100)}%, topology)` +
      (Object.keys(shared).length ? `, ${Object.keys(shared).length} shared (${Object.entries(shared).map(([r, b]) => `${r}->${b}`).join(', ')})` : '') };
}

// --- Map quái 2 chân: 23 vai trò người + 3 vai trò đuôi = 26 ---
// bones (tùy chọn): [{name, parent, position}] -> 23 vai trò map theo cây
// xương (autoMapByTopology), đuôi map theo tên. Không có bones -> map cả 26
// theo tên (dùng khi quái rig bằng Mixamo/Standard 64).
export function autoMapMonster(boneNames, bones = null) {
  let base;
  if (bones && bones.length) {
    base = autoMapByTopology(bones);
  } else {
    base = autoMapWithFallbacks(boneNames);
  }
  const tailRes = strictMapRoles(TAIL_ROLES, boneNames);
  const map = { ...base.map };
  for (const t of TAIL_ROLES) map[t.id] = tailRes.map[t.id];
  const mapped = base.mapped + tailRes.mapped;
  const total = MONSTER_ROLES.length;
  const coverage = mapped / total;
  return { map, mapped, total, coverage,
    humanMapped: base.mapped, tailMapped: tailRes.mapped,
    shared: base.shared || {},
    method: bones && bones.length ? 'topology+name' : 'name+fallbacks',
    warnings: [...(base.warnings || []), ...tailRes.warnings],
    ready: coverage >= 0.8,
    summary: `${mapped}/${total} roles mapped (${Math.round(coverage * 100)}%) — người ${base.mapped}/23, đuôi ${tailRes.mapped}/3` };
}

// ===========================================================================
// MAPPING THEO DẠNG SINH VẬT (data-driven) — 2026-11-30.
// Kiến trúc đích: js/body-forms.js (builder người) là REGISTRY định nghĩa
// dạng = dữ liệu; mapping.js chỉ ĐỌC registry qua setFormRoleRegistry().
// Registry CHƯA TỒN TẠI lúc viết (đã kiểm: không có file js/body-forms.js,
// không có registerBodyForm trong repo) nên mapping dùng bảng tạm dưới đây
// (nguồn 'local-temp', ghi rõ trong kết quả) + điểm tích hợp còn chờ:
// khi registry xong, trang chỉ cần gọi setFormRoleRegistry(BODY_FORMS)
// một lần — autoMapForm() ưu tiên registry, không cần sửa mapping.js.
// Thứ tự ưu tiên: (1) người + quái 2 chân (file thật), (2) thú 4 chân
// (soidown thật), (3) quái dạng khác (CHƯA CÓ FILE THẬT — vai trò định
// nghĩa sẵn, chỉ kiểm bằng test tổng hợp, ghi rõ chưa có file thật).
// ===========================================================================

// --- Vai trò CÁNH (quái có cánh): 3 đốt/cánh x 2 cánh ---
export const WING_ROLES = [
  { id: 'wingShoulderL', label: 'Wing shoulder L (vai cánh)', aliases: ['WingShoulder_L', 'wing_shoulder_l', 'Wing_L', 'wing.L', 'wing_01_l'] },
  { id: 'wingShoulderR', label: 'Wing shoulder R', aliases: ['WingShoulder_R', 'wing_shoulder_r', 'Wing_R', 'wing.R', 'wing_01_r'] },
  { id: 'wingElbowL', label: 'Wing elbow L (khuỷu cánh)', aliases: ['WingElbow_L', 'wing_elbow_l', 'WingArm_L', 'wing_02_l'] },
  { id: 'wingElbowR', label: 'Wing elbow R', aliases: ['WingElbow_R', 'wing_elbow_r', 'WingArm_R', 'wing_02_r'] },
  { id: 'wingTipL', label: 'Wing tip L (đầu cánh)', aliases: ['WingTip_L', 'wing_tip_l', 'WingHand_L', 'wing_03_l'] },
  { id: 'wingTipR', label: 'Wing tip R', aliases: ['WingTip_R', 'wing_tip_r', 'WingHand_R', 'wing_03_r'] },
];

// --- Vai trò CẶP TAY THỨ 2 (quái 4 tay): 4 đốt/tay x 2 tay ---
export const SECOND_ARM_ROLES = [
  { id: 'shoulder2L', label: 'Shoulder 2 L (vai tay thứ 2)', aliases: ['Shoulder2_L', 'shoulder2_l', 'SecondShoulder_L', 'Arm2Shoulder_L'] },
  { id: 'shoulder2R', label: 'Shoulder 2 R', aliases: ['Shoulder2_R', 'shoulder2_r', 'SecondShoulder_R', 'Arm2Shoulder_R'] },
  { id: 'upperArm2L', label: 'UpperArm 2 L', aliases: ['Arm2_L', 'upperarm2_l', 'SecondArm_L', 'UpperArm2_L'] },
  { id: 'upperArm2R', label: 'UpperArm 2 R', aliases: ['Arm2_R', 'upperarm2_r', 'SecondArm_R', 'UpperArm2_R'] },
  { id: 'foreArm2L', label: 'ForeArm 2 L', aliases: ['ForeArm2_L', 'forearm2_l', 'SecondForeArm_L'] },
  { id: 'foreArm2R', label: 'ForeArm 2 R', aliases: ['ForeArm2_R', 'forearm2_r', 'SecondForeArm_R'] },
  { id: 'hand2L', label: 'Hand 2 L', aliases: ['Hand2_L', 'hand2_l', 'SecondHand_L'] },
  { id: 'hand2R', label: 'Hand 2 R', aliases: ['Hand2_R', 'hand2_r', 'SecondHand_R'] },
];

// --- Vai trò NHÂN MÃ (centaur): thân ngựa (chậu + sống lưng + 4 chân + đuôi)
// + thân người (cột sống + ngực + cổ + đầu + 2 tay). Ngực/cổ/đầu ngựa KHÔNG
// có — thân người mọc ở vai ngựa (withers), thay cho cổ ngựa.
const _roleById = (roles, id) => roles.find((r) => r.id === id);
// Thu hẹp alias khi 2 bảng gộp: tên Mixamo ('LeftArm'...) vừa là tay người
// vừa là chân trước ngựa — trong bảng nhân mã, chân ngựa CHỈ nhận tên riêng
// của ngựa (FrontUpper_L, thigh.FL...), tay người giữ tên Mixamo; sống lưng
// ngựa nhận HorseSpine01/Spine01, sống lưng người nhận Spine/Spine1
// (không 'Spine01'/'Spine02' — tránh ambiguous khi cả 2 cùng có).
const _narrowAliases = (roles, overrides) =>
  roles.map((r) => (overrides[r.id] ? { ...r, aliases: overrides[r.id] } : r));
export const CENTAUR_ROLES = [
  ..._narrowAliases(QUAD_ROLES.filter((r) => !['chest', 'neck', 'head'].includes(r.id)), {
    spine01: ['HorseSpine01', 'horse_spine_01', 'Spine01'],
    spine02: ['HorseSpine02', 'horse_spine_02', 'Spine02'],
    shoulderFL: ['Shoulder_L', 'shoulder.L'],
    shoulderFR: ['Shoulder_R', 'shoulder.R'],
    elbowFL: ['FrontUpper_L', 'upper_arm.L', 'thigh.FL'],
    elbowFR: ['FrontUpper_R', 'upper_arm.R', 'thigh.FR'],
    wristFL: ['FrontLower_L', 'forearm.L', 'shin.FL'],
    wristFR: ['FrontLower_R', 'forearm.R', 'shin.FR'],
    pawFL: ['FrontPaw_L', 'hand.L', 'foot.FL'],
    pawFR: ['FrontPaw_R', 'hand.R', 'foot.FR'],
    hipHL: ['Hip_L', 'thigh.L'],
    hipHR: ['Hip_R', 'thigh.R'],
    kneeHL: ['HindUpper_L', 'shin.L'],
    kneeHR: ['HindUpper_R', 'shin.R'],
    ankleHL: ['HindLower_L', 'foot.L'],
    ankleHR: ['HindLower_R', 'foot.R'],
    pawHL: ['HindPaw_L', 'toe.L'],
    pawHR: ['HindPaw_R', 'toe.R'],
  }),
  ..._narrowAliases(['spine', 'spine2', 'chest', 'upperChest', 'neck', 'head',
      'shoulderL', 'shoulderR', 'upperArmL', 'upperArmR',
      'foreArmL', 'foreArmR', 'handL', 'handR'].map((id) => _roleById(ROLES, id)), {
    spine: ['Spine', 'Spine1', 'spine_01', 'spine1', 'spine'],
    spine2: ['Spine2', 'spine_02', 'spine2', 'spine.001'],
  }),
];

// --- Vai trò RẮN (snake): chuỗi 8 đốt sống + cổ + đầu + đuôi, KHÔNG chân ---
export const SNAKE_ROLES = [
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({
    id: 'spine0' + n, label: `Spine ${n} (đốt sống ${n})`,
    aliases: [`Spine0${n}`, `spine_0${n}`, `vertebra_0${n}`, `segment_0${n}`],
  })),
  { id: 'neck', label: 'Neck (cổ)', aliases: ['Neck', 'neck_01', 'neck'] },
  { id: 'head', label: 'Head (đầu)', aliases: ['Head', 'head'] },
  ...TAIL_ROLES,
];

// --- Vai trò NHỆN (spider): thân + bụng + 8 chân x 3 đốt (coxa/femur/tibia) ---
export const SPIDER_ROLES = [
  { id: 'body', label: 'Body (cephalothorax)', aliases: ['Body', 'body', 'cephalothorax', 'Cephalothorax'] },
  { id: 'abdomen', label: 'Abdomen (bụng)', aliases: ['Abdomen', 'abdomen'] },
  ...[1, 2, 3, 4, 5, 6, 7, 8].flatMap((n) => ([
    { id: `leg${n}Hip`, label: `Leg ${n} hip (coxa)`, aliases: [`Leg${n}_Coxa`, `leg${n}_coxa`, `Leg${n}Hip`, `leg${n}_hip`] },
    { id: `leg${n}Knee`, label: `Leg ${n} knee (femur)`, aliases: [`Leg${n}_Femur`, `leg${n}_femur`, `Leg${n}Knee`, `leg${n}_knee`] },
    { id: `leg${n}Foot`, label: `Leg ${n} foot (tibia)`, aliases: [`Leg${n}_Tibia`, `leg${n}_tibia`, `Leg${n}Foot`, `leg${n}_foot`] },
  ])),
];

// --- Vai trò MA BAY (ghost): thân trên người + vạt (đuôi), KHÔNG chân ---
export const GHOST_ROLES = [
  ...['spine', 'spine2', 'chest', 'neck', 'head',
      'shoulderL', 'shoulderR', 'upperArmL', 'upperArmR',
      'foreArmL', 'foreArmR', 'handL', 'handR'].map((id) => _roleById(ROLES, id)),
  ...TAIL_ROLES, // vạt bay dùng vai trò đuôi (ghi rõ trong label khi hiển thị)
];

// --- Bảng tạm theo dạng (nguồn 'local-temp', chờ registry js/body-forms.js) ---
export const FORM_ROLE_TABLES = {
  human: ROLES,
  monster2: MONSTER_ROLES,
  quadruped: QUAD_ROLES,
  winged: [...ROLES, ...WING_ROLES],
  arms2: [...ROLES, ...SECOND_ARM_ROLES],
  centaur: CENTAUR_ROLES,
  snake: SNAKE_ROLES,
  spider: SPIDER_ROLES,
  ghost: GHOST_ROLES,
};

export const CREATURE_FORMS = [
  { id: 'human', label: 'Người 2 chân 2 tay', roles: ROLES.length, realFile: true, note: 'Mixamo 21/41, Standard 64, ARP, Rigify, UniRig 34/46 — file thật' },
  { id: 'monster2', label: 'Quái 2 chân', roles: MONSTER_ROLES.length, realFile: true, note: 'UniRig 46 xương boss1/monster2 — file thật; đuôi 0/3 (rig không có đuôi)' },
  { id: 'quadruped', label: 'Thú 4 chân', roles: QUAD_ROLES.length, realFile: true, note: 'soidown (sói) — file thật' },
  { id: 'winged', label: 'Quái có cánh', roles: ROLES.length + WING_ROLES.length, realFile: false, note: 'CHƯA CÓ FILE THẬT — vai trò định nghĩa sẵn, kiểm bằng test tổng hợp' },
  { id: 'arms2', label: 'Quái 4 tay', roles: ROLES.length + SECOND_ARM_ROLES.length, realFile: false, note: 'CHƯA CÓ FILE THẬT — vai trò định nghĩa sẵn, kiểm bằng test tổng hợp' },
  { id: 'centaur', label: 'Nhân mã', roles: CENTAUR_ROLES.length, realFile: false, note: 'CHƯA CÓ FILE THẬT — vai trò định nghĩa sẵn, kiểm bằng test tổng hợp' },
  { id: 'snake', label: 'Quái rắn', roles: SNAKE_ROLES.length, realFile: false, note: 'CHƯA CÓ FILE THẬT — vai trò định nghĩa sẵn, kiểm bằng test tổng hợp' },
  { id: 'spider', label: 'Quái nhện 8 chân', roles: SPIDER_ROLES.length, realFile: false, note: 'CHƯA CÓ FILE THẬT — vai trò định nghĩa sẵn, kiểm bằng test tổng hợp' },
  { id: 'ghost', label: 'Ma bay (không chân)', roles: GHOST_ROLES.length, realFile: false, note: 'CHƯA CÓ FILE THẬT — vai trò định nghĩa sẵn, kiểm bằng test tổng hợp' },
];

// --- Điểm tích hợp registry (js/body-forms.js) ---
// Registry có thể là: {formId: roles[]} | {forms:{formId:{roles}}} |
// {getForm(formId)} -> {roles}. Chưa có registry thì dùng bảng tạm.
let FORM_ROLE_REGISTRY = null;
export function setFormRoleRegistry(registry) {
  FORM_ROLE_REGISTRY = registry || null;
  return FORM_ROLE_REGISTRY !== null;
}
export function getFormRoleRegistry() { return FORM_ROLE_REGISTRY; }

export function getFormRoles(formId, registry = FORM_ROLE_REGISTRY) {
  if (registry) {
    const entry = registry[formId] || registry.forms?.[formId] ||
      (typeof registry.getForm === 'function' ? registry.getForm(formId) : null);
    const roles = entry ? (entry.roles || entry) : null;
    if (Array.isArray(roles) && roles.length) return { roles, source: 'registry' };
  }
  const local = FORM_ROLE_TABLES[formId];
  if (!local) return { roles: null, source: null };
  return { roles: local, source: 'local-temp' };
}

// Map vai trò theo dạng: đọc định nghĩa dạng từ registry (nếu có), không thì
// bảng tạm. Trả về như strictMapRoles + {formId, source, verifiedWithRealFile}.
export function autoMapForm(formId, boneNames, opts = {}) {
  const { roles, source } = getFormRoles(formId, opts.registry);
  const formMeta = CREATURE_FORMS.find((f) => f.id === formId);
  if (!roles) {
    return { formId, map: {}, mapped: 0, total: 0, coverage: 0, warnings: [],
      ready: false, source, verifiedWithRealFile: false,
      summary: `unknown form: ${formId}` };
  }
  const r = strictMapRoles(roles, boneNames);
  return { formId, ...r, source,
    verifiedWithRealFile: !!formMeta?.realFile,
    summary: `${r.summary} [${formId}, nguồn: ${source}${formMeta?.realFile ? ', file thật' : ', CHƯA có file thật'}]` };
}
