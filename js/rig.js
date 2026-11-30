// rig.js — rig profiles + height-ratio placement + nearest-bone skinning
// + Neck/Head surrounding-geometry check. Pure (no DOM, no THREE).
// Profile names (Basic 35 / Standard 64 / Advanced 133) come from prior live
// 3DLabTools tests on nhanvat2/3 (2026-11-28); Standard 64 layout matches the
// skeleton the real tool generated there (Chest, UpperChest, Neck01/02,
// Twist, fingers, Talus/Calcaneus/MidFoot/Ball).

export const PROFILES = {
  basic35: {
    id: 'basic35', label: 'Basic 35', joints: 35,
    bones: ['Hips','Spine','Spine1','Spine2','Neck','Head',
      'LeftShoulder','RightShoulder','LeftArm','RightArm',
      'LeftForeArm','RightForeArm','LeftHand','RightHand',
      'LeftUpLeg','RightUpLeg','LeftLeg','RightLeg',
      'LeftFoot','RightFoot','LeftToeBase','RightToeBase',
      'LeftHandThumb1','LeftHandIndex1','LeftHandMiddle1','LeftHandRing1','LeftHandPinky1',
      'RightHandThumb1','RightHandIndex1','RightHandMiddle1','RightHandRing1','RightHandPinky1',
      'LeftEye','RightEye','Jaw'],
  },
  standard64: {
    id: 'standard64', label: 'Standard 64', joints: 64,
    bones: ['Root','Pelvis','Spine01','Spine02','Chest','UpperChest','Neck01','Neck02','Head',
      'Clavicle_L','Clavicle_R','UpperArm_L','UpperArm_R','ForeArm_L','ForeArm_R','Hand_L','Hand_R',
      'UpperArmTwist_L','UpperArmTwist_R','ForeArmTwist_L','ForeArmTwist_R',
      'Thumb01_L','Index01_L','Middle01_L','Ring01_L','Pinky01_L',
      'Thumb02_L','Index02_L','Middle02_L','Ring02_L','Pinky02_L',
      'Thumb01_R','Index01_R','Middle01_R','Ring01_R','Pinky01_R',
      'Thumb02_R','Index02_R','Middle02_R','Ring02_R','Pinky02_R',
      'Thigh_L','Thigh_R','Calf_L','Calf_R','Foot_L','Foot_R',
      'Talus_L','Talus_R','Calcaneus_L','Calcaneus_R','MidFoot_L','MidFoot_R',
      'Ball_L','Ball_R','Toe_L','Toe_R',
      'ThighTwist_L','ThighTwist_R','CalfTwist_L','CalfTwist_R',
      'CenterOfMass','IKFoot_L','IKFoot_R'],
  },
  advanced133: {
    id: 'advanced133', label: 'Advanced 133', joints: 133, bones: [],
  },
};

// Advanced 133 = Standard 64 + 69 extra bones (twist02, 3rd finger segments,
// fingertips, face, palms/wrists, poles, props/IK, heels/ankles, toe tips).
PROFILES.advanced133.bones = [
  ...PROFILES.standard64.bones,
  'Spine03','Spine04','Spine05','Neck03',
  'UpperArmTwist02_L','UpperArmTwist02_R','ForeArmTwist02_L','ForeArmTwist02_R',
  'ThighTwist02_L','ThighTwist02_R','CalfTwist02_L','CalfTwist02_R',
  'Thumb03_L','Index03_L','Middle03_L','Ring03_L','Pinky03_L',
  'Thumb03_R','Index03_R','Middle03_R','Ring03_R','Pinky03_R',
  'ThumbTip_L','IndexTip_L','MiddleTip_L','RingTip_L','PinkyTip_L',
  'ThumbTip_R','IndexTip_R','MiddleTip_R','RingTip_R','PinkyTip_R',
  'Jaw','Eye_L','Eye_R','Brow_L','Brow_R','Cheek_L','Cheek_R',
  'MouthCorner_L','MouthCorner_R','Tongue',
  'EyelidUpper_L','EyelidUpper_R','EyelidLower_L','EyelidLower_R',
  'Palm_L','Palm_R','Wrist_L','Wrist_R',
  'Elbow_L','Elbow_R','Knee_L','Knee_R',
  'ShoulderTwist_L','ShoulderTwist_R',
  'Weapon_L','Weapon_R',
  'IKHand_L','IKHand_R','IKHandRoot','IKFootRoot','Interaction',
  'Heel_L','Heel_R','Ankle_L','Ankle_R',
  'ToeTip_L','ToeTip_R',
];

// Parent map (used for bone segments in skinning + Test Rig stretch).
const PARENTS = {
  Hips: null, Spine: 'Hips', Spine1: 'Spine', Spine2: 'Spine1', Neck: 'Spine2', Head: 'Neck',
  LeftShoulder: 'Spine2', RightShoulder: 'Spine2',
  LeftArm: 'LeftShoulder', RightArm: 'RightShoulder',
  LeftForeArm: 'LeftArm', RightForeArm: 'RightArm',
  LeftHand: 'LeftForeArm', RightHand: 'RightForeArm',
  LeftUpLeg: 'Hips', RightUpLeg: 'Hips',
  LeftLeg: 'LeftUpLeg', RightLeg: 'RightUpLeg',
  LeftFoot: 'LeftLeg', RightFoot: 'RightLeg',
  LeftToeBase: 'LeftFoot', RightToeBase: 'RightFoot',
  Root: null, Pelvis: 'Root', Spine01: 'Pelvis', Spine02: 'Spine01',
  Chest: 'Spine02', UpperChest: 'Chest', Neck01: 'UpperChest', Neck02: 'Neck01',
  Clavicle_L: 'UpperChest', Clavicle_R: 'UpperChest',
  UpperArm_L: 'Clavicle_L', UpperArm_R: 'Clavicle_R',
  ForeArm_L: 'UpperArm_L', ForeArm_R: 'UpperArm_R',
  Hand_L: 'ForeArm_L', Hand_R: 'ForeArm_R',
  UpperArmTwist_L: 'UpperArm_L', UpperArmTwist_R: 'UpperArm_R',
  ForeArmTwist_L: 'ForeArm_L', ForeArmTwist_R: 'ForeArm_R',
  Thigh_L: 'Pelvis', Thigh_R: 'Pelvis',
  Calf_L: 'Thigh_L', Calf_R: 'Thigh_R',
  Foot_L: 'Calf_L', Foot_R: 'Calf_R',
  Talus_L: 'Foot_L', Talus_R: 'Foot_R', Calcaneus_L: 'Foot_L', Calcaneus_R: 'Foot_R',
  MidFoot_L: 'Foot_L', MidFoot_R: 'Foot_R', Ball_L: 'MidFoot_L', Ball_R: 'MidFoot_R',
  Toe_L: 'Ball_L', Toe_R: 'Ball_R',
  ThighTwist_L: 'Thigh_L', ThighTwist_R: 'Thigh_R',
  CalfTwist_L: 'Calf_L', CalfTwist_R: 'Calf_R',
  CenterOfMass: 'Pelvis', IKFoot_L: 'Foot_L', IKFoot_R: 'Foot_R',
  Spine03: 'Spine02', Spine04: 'Spine03', Spine05: 'Spine04', Neck03: 'Neck02',
  IKHandRoot: 'Root', IKFootRoot: 'Root', Interaction: 'Root',
};
function parentOf(name, profileId) {
  // Head's parent depends on the profile: standard64/advanced133 have a
  // Neck01/Neck02 chain (no plain Neck), basic35 has only Neck.
  // H3: the old unconditional 'Neck' dangled on standard64/advanced133.
  if (name === 'Head' && profileId && PROFILES[profileId]
      && PROFILES[profileId].bones.includes('Neck02')) return 'Neck02';
  // Tail chain (multiform monster variants): Tail01 hangs off the pelvis
  // (Standard/Advanced) or the hips (Basic); Tail02/03 continue the chain.
  // Only generated when the variant has a tail — no profile lists Tail
  // joints by default, so the standard profiles are unaffected.
  if (name === 'Tail01' && profileId && PROFILES[profileId]) {
    return PROFILES[profileId].bones.includes('Pelvis') ? 'Pelvis' : 'Hips';
  }
  if (name === 'Tail02') return 'Tail01';
  if (name === 'Tail03') return 'Tail02';
  if (name in PARENTS) return PARENTS[name];
  if (/^(Left|Right)Hand(Thumb|Index|Middle|Ring|Pinky)/.test(name)) {
    return name.startsWith('Left') ? 'LeftHand' : 'RightHand';
  }
  if (/^(Left|Right)Eye$/.test(name) || name === 'Jaw') return 'Head';
  const finger = name.match(/^(Thumb|Index|Middle|Ring|Pinky)(01|02|03)_([LR])$/);
  if (finger) {
    const hand = `Hand_${finger[3]}`;
    if (finger[2] === '01') return hand;
    return `${finger[1]}0${parseInt(finger[2]) - 1}_${finger[3]}`;
  }
  // H3: ToeTip must be checked BEFORE the generic /Tip/ rule below — the
  // generic rule turned ToeTip_L into Toe03_L, which does not exist.
  if (/^ToeTip_[LR]$/.test(name)) return name.replace('ToeTip', 'Toe');
  if (/Tip_[LR]$/.test(name)) return name.replace('Tip', '03');
  if (/Twist02/.test(name)) return name.replace('Twist02', 'Twist');
  if (/^(Jaw|Eye|Brow|Cheek|MouthCorner|Tongue|Eyelid)/.test(name)) return 'Head';
  if (/^Palm_[LR]$/.test(name)) return name.replace('Palm', 'Hand');
  if (/^Wrist_[LR]$/.test(name)) return name.replace('Wrist', 'ForeArm');
  if (/^Elbow_[LR]$/.test(name)) return name.replace('Elbow', 'ForeArm');
  if (/^Knee_[LR]$/.test(name)) return name.replace('Knee', 'Calf');
  if (/^ShoulderTwist_[LR]$/.test(name)) return name.replace('ShoulderTwist', 'Clavicle');
  if (/^Weapon_[LR]$/.test(name)) return name.replace('Weapon', 'Hand');
  if (/^IKHand_[LR]$/.test(name)) return name.replace('IKHand', 'Hand');
  if (/^Heel_[LR]$/.test(name)) return name.replace('Heel', 'Foot');
  if (/^Ankle_[LR]$/.test(name)) return name.replace('Ankle', 'Calf');
  return null;
}
export { parentOf };
// chin 0.85H, shoulder 0.78H, elbow 0.63H, wrist 0.49H, groin 0.52H,
// knee 0.28H, ankle 0.06H. X offsets are fractions of H too.
export const HEIGHT_RATIOS = {
  chin: 0.85, shoulder: 0.78, elbow: 0.63, wrist: 0.49,
  groin: 0.52, knee: 0.28, ankle: 0.06,
};

// [bone, parent, yFrac, xFrac] for the core chain; other bones inherit parent pos.
const CORE_PLACEMENT = [
  ['Hips', null, 0.52, 0], ['Spine', 'Hips', 0.60, 0], ['Spine1', 'Spine', 0.68, 0],
  ['Spine2', 'Spine1', 0.74, 0], ['Neck', 'Spine2', 0.80, 0], ['Head', 'Neck', 0.90, 0],
  ['LeftShoulder', 'Spine2', 0.78, 0.11], ['RightShoulder', 'Spine2', 0.78, -0.11],
  ['LeftArm', 'LeftShoulder', 0.76, 0.16], ['RightArm', 'RightShoulder', 0.76, -0.16],
  ['LeftForeArm', 'LeftArm', 0.63, 0.20], ['RightForeArm', 'RightArm', 0.63, -0.20],
  ['LeftHand', 'LeftForeArm', 0.49, 0.22], ['RightHand', 'RightForeArm', 0.49, -0.22],
  ['LeftUpLeg', 'Hips', 0.50, 0.06], ['RightUpLeg', 'Hips', 0.50, -0.06],
  ['LeftLeg', 'LeftUpLeg', 0.28, 0.07], ['RightLeg', 'RightUpLeg', 0.28, -0.07],
  ['LeftFoot', 'LeftLeg', 0.06, 0.07], ['RightFoot', 'RightLeg', 0.06, -0.07],
  // Toe points forward (+z) and slightly down from the ankle, not straight
  // below the foot (H3: the old [±0.07, 0.03, 0] put the toe segment vertical).
  ['LeftToeBase', 'LeftFoot', 0.02, 0.07, 0.09], ['RightToeBase', 'RightFoot', 0.02, -0.07, 0.09],
];

// Explicit placement (fractions of H) for joints the core chain does not
// place. H3: the old fallback put every unplaced joint at [0, 0.52H, 0]
// (12 joints on standard64, 37 on advanced133), all twists at
// [±0.18H, 0.70H, 0] and all fingers at [±0.22H, 0.47H, 0], giving
// zero-length bone segments and wrong nearest-bone skinning. Every joint
// below now has its own anatomically plausible position, scaled by H
// (nothing hardcoded to one character). x: + = character's left, z: + = forward.

// Joints with one fixed position (no side).
const EXPLICIT = {
  // Spine/neck split (was: Chest = UpperChest = Spine2 @0.74H,
  // Neck01 = Neck02 = Neck @0.80H).
  Chest: [0, 0.72, 0], UpperChest: [0, 0.76, 0],
  Neck01: [0, 0.80, 0], Neck02: [0, 0.84, 0], Neck03: [0, 0.87, 0],
  Spine03: [0, 0.69, 0], Spine04: [0, 0.70, 0], Spine05: [0, 0.71, 0],
  // Near Pelvis (0.52H) but not on it, so Pelvis->CenterOfMass has length.
  CenterOfMass: [0, 0.53, 0.01],
  IKHandRoot: [0, 0.49, 0], IKFootRoot: [0, 0.03, 0.02],
  Interaction: [0, 0.52, 0.05],
  Jaw: [0, 0.855, 0.02], Tongue: [0, 0.862, 0.04],
};

// Joints with a mirrored per-side position: base name -> [x, y, z] fractions,
// x signed + for _L, - for _R.
const SIDE_EXPLICIT = {
  // Foot chain, split along the foot (was: all at [0, 0.52H, 0]).
  // Ankle 0.06H -> heel back / ball forward, down to ~0.01H at the toe tip.
  Talus: [0.07, 0.055, 0.01], Calcaneus: [0.07, 0.04, -0.03],
  MidFoot: [0.07, 0.035, 0.03], Ball: [0.07, 0.02, 0.06],
  ToeTip: [0.07, 0.01, 0.13], Heel: [0.07, 0.03, -0.045],
  Ankle: [0.07, 0.065, 0.01], IKFoot: [0.07, 0.03, 0.04],
  Palm: [0.22, 0.485, 0.01], Wrist: [0.215, 0.505, 0],
  // Pole joints sit on their limb joint but offset, so the segment has length.
  Elbow: [0.195, 0.635, 0.01], Knee: [0.07, 0.285, 0.01],
  Weapon: [0.23, 0.465, 0.03], IKHand: [0.22, 0.49, 0.03],
  // Face (was: all at [±0.03H, 0.88H, 0.02H], Jaw included).
  Eye: [0.03, 0.90, 0.04], Brow: [0.03, 0.925, 0.035],
  Cheek: [0.045, 0.875, 0.03], MouthCorner: [0.02, 0.855, 0.035],
  EyelidUpper: [0.03, 0.908, 0.045], EyelidLower: [0.03, 0.892, 0.045],
};

// Fingers hang down from the hand (0.49H); each finger has its own x offset
// across the hand and each segment steps down, so no two finger joints share
// a point (was: all 10/20 per hand at [±0.22H, 0.47H, 0]).
const FINGERS = {
  Thumb:  { dx: 0.025, y0: 0.475, step: 0.012, z: 0.015, drift: 0.005 },
  Index:  { dx: 0.010, y0: 0.470, step: 0.015, z: 0.005, drift: 0 },
  Middle: { dx: 0,     y0: 0.470, step: 0.016, z: 0.005, drift: 0 },
  Ring:   { dx: -0.010, y0: 0.470, step: 0.015, z: 0.005, drift: 0 },
  Pinky:  { dx: -0.020, y0: 0.470, step: 0.012, z: 0.005, drift: 0 },
};

// Limb anchors (fractions of H) for twist interpolation.
const LIMB_ANCHOR = {
  UpperArm: (s) => [0.16 * s, 0.76, 0], ForeArm: (s) => [0.20 * s, 0.63, 0],
  Hand: (s) => [0.22 * s, 0.49, 0], Thigh: (s) => [0.06 * s, 0.50, 0],
  Calf: (s) => [0.07 * s, 0.28, 0], Foot: (s) => [0.07 * s, 0.06, 0],
  Clavicle: (s) => [0.11 * s, 0.78, 0],
};

function placedPos(name, height) {
  if (EXPLICIT[name]) {
    const [x, y, z] = EXPLICIT[name];
    return [x * height, y * height, z * height];
  }
  // basic35 face names carry no _L/_R suffix (Jaw is in EXPLICIT above).
  if (name === 'LeftEye' || name === 'RightEye') {
    const s = name === 'LeftEye' ? 1 : -1;
    return [0.03 * s * height, 0.90 * height, 0.04 * height];
  }
  const side = name.match(/^([A-Za-z]+)_(L|R)$/);
  if (side && SIDE_EXPLICIT[side[1]]) {
    const s = side[2] === 'R' ? -1 : 1;
    const [x, y, z] = SIDE_EXPLICIT[side[1]];
    return [x * s * height, y * height, z * height];
  }
  // Fingers: Thumb01_L / Index02_R / ThumbTip_L / LeftHandIndex1.
  let m = name.match(/^(Thumb|Index|Middle|Ring|Pinky)(01|02|03)_(L|R)$/);
  let finger, seg, s;
  if (m) { [, finger, seg, s] = m; seg = parseInt(seg, 10); }
  else if ((m = name.match(/^(Thumb|Index|Middle|Ring|Pinky)Tip_(L|R)$/))) {
    [, finger, s] = m; seg = 4;
  } else if ((m = name.match(/^(Left|Right)Hand(Thumb|Index|Middle|Ring|Pinky)1$/))) {
    [, s, finger] = m; s = s === 'Left' ? 'L' : 'R'; seg = 1;
  }
  if (finger) {
    const sign = s === 'R' ? -1 : 1;
    const f = FINGERS[finger];
    return [
      (0.22 * sign + (f.dx + f.drift * (seg - 1)) * sign) * height,
      (f.y0 - f.step * (seg - 1)) * height,
      (f.z + 0.002 * (seg - 1)) * height,
    ];
  }
  // Twists sit along their limb: 25% / 75% of the segment
  // (was: every twist at [±0.18H, 0.70H, 0]).
  m = name.match(/^(UpperArm|ForeArm|Thigh|Calf)Twist(02)?_(L|R)$/);
  if (m) {
    const [, limb, two, lr] = m;
    const sign = lr === 'R' ? -1 : 1;
    const t = two ? 0.75 : 0.25;
    const ends = { UpperArm: ['UpperArm', 'ForeArm'], ForeArm: ['ForeArm', 'Hand'],
      Thigh: ['Thigh', 'Calf'], Calf: ['Calf', 'Foot'] }[limb];
    const a = LIMB_ANCHOR[ends[0]](sign), b = LIMB_ANCHOR[ends[1]](sign);
    return [0, 1, 2].map((i) => (a[i] + (b[i] - a[i]) * t) * height);
  }
  m = name.match(/^ShoulderTwist_(L|R)$/);
  if (m) {
    const sign = m[1] === 'R' ? -1 : 1;
    const a = LIMB_ANCHOR.Clavicle(sign), b = LIMB_ANCHOR.UpperArm(sign);
    return [0, 1, 2].map((i) => (a[i] + (b[i] - a[i]) * 0.5) * height);
  }
  return null;
}

// Map Standard/Advanced names onto the core chain positions.
// Chest/UpperChest/Neck01/Neck02 are NOT aliased here — placedPos() gives
// them their own heights (H3); aliasing them onto Spine2/Neck collapsed them.
const RIG_ALIAS = {
  Root: 'Hips', Pelvis: 'Hips', Spine01: 'Spine', Spine02: 'Spine1',
  Clavicle_L: 'LeftShoulder', Clavicle_R: 'RightShoulder',
  UpperArm_L: 'LeftArm', UpperArm_R: 'RightArm',
  ForeArm_L: 'LeftForeArm', ForeArm_R: 'RightForeArm',
  Hand_L: 'LeftHand', Hand_R: 'RightHand',
  Thigh_L: 'LeftUpLeg', Thigh_R: 'RightUpLeg',
  Calf_L: 'LeftLeg', Calf_R: 'RightLeg',
  Foot_L: 'LeftFoot', Foot_R: 'RightFoot',
  Toe_L: 'LeftToeBase', Toe_R: 'RightToeBase',
};

// Safety net for bones no table places (future bones only — no current
// profile bone may land here; the test asserts no coincident joints).
function fallbackJointPos(name, height) {
  const base = name.includes('_R') || name.startsWith('Right') ? -1 : 1;
  if (/Thumb|Index|Middle|Ring|Pinky/.test(name)) return [0.22 * base * height, 0.47 * height, 0];
  if (/Twist/.test(name)) return [0.18 * base * height, 0.70 * height, 0];
  if (/Eye|Brow|Cheek|Jaw|Mouth|Tongue|Eyelid/.test(name)) return [0.03 * base * height, 0.88 * height, 0.02];
  return [0, 0.52 * height, 0];
}

export function generateRig(profileId, height = 1.0, adapted = null, opts = {}) {
  const profile = PROFILES[profileId];
  if (!profile) throw new Error('Unknown rig profile: ' + profileId);
  // Session override (page dropdown bridge — see setBodyFormOverride):
  // when the caller passes no explicit adaptation, the user's dropdown
  // choice applies. 'auto'/null = no override: the behaviour below is
  // bit-identical to before this change (verified against a saved
  // baseline). 'quadruped' is NOT consumed here — a human profile cannot
  // rig a quadruped; the Auto Rig pipeline (js/auto-rig.js) handles that
  // form, and direct callers get a loud error instead of a silently
  // wrong human rig.
  // ADAPTED LÀ MẶC ĐỊNH (2026-11-30, theo repro monster): khi caller
  // không truyền adapted tường minh và user không chọn dạng tay, mà
  // caller CÓ đưa mesh vào (opts.positions = triples thế giới) thì lõi
  // TỰ ĐO dạng (detectBodyForm) rồi đặt khớp theo tỉ lệ đo được — các
  // caller cũ gọi generateRig(profile, height) không đổi vẫn hưởng lợi
  // khi họ truyền thêm opts.positions; caller không truyền positions
  // thì giữ hành vi chuẩn cũ (không đoán bừa). Thứ tự ưu tiên: adapted
  // tường minh > override của user (dropdown) > tự đo opts.positions >
  // mặc định chuẩn.
  const override = adapted == null ? getBodyFormOverride() : null;
  let resolved = resolveAdapted(adapted ?? override);
  if (!resolved && adapted == null && (override == null || override === 'auto')
      && opts.positions && opts.positions.length >= 60) {
    try {
      const det = detectBodyForm(opts.positions);
      if (det) resolved = resolveAdapted(det);
    } catch (e) { /* fall back to the standard placement */ }
  }
  if (resolved && resolved.form === 'quadruped') {
    throw new Error('Dạng thú 4 chân — không tạo được rig người (Basic/Standard/Advanced). Dùng AI Rig ở trang Basic AI (tự nhận diện 4 chân) hoặc module thú 4 chân đăng ký qua registerBodyForm().');
  }
  if (!resolved) {
    const pos = {};
    for (const [bone, , yF, xF, zF] of CORE_PLACEMENT) {
      pos[bone] = [xF * height, yF * height, (zF || 0) * height];
    }
    const joints = profile.bones.map((name) => {
      let p = pos[name];
      if (!p) p = placedPos(name, height); // explicit/computed position (H3)
      if (!p && RIG_ALIAS[name]) p = pos[RIG_ALIAS[name]];
      if (!p) p = fallbackJointPos(name, height);
      return { name, parent: parentOf(name, profileId), position: [...p] };
    });
    return { profile: profileId, label: profile.label, jointCount: joints.length, height, joints };
  }
  return generateRigAdapted(profile, profileId, height, resolved, opts);
}

// ---- nearest-bone skinning (pure) ----
// segments: [{a:[x,y,z], b:[x,y,z]}]; verts: [[x,y,z],...]
// Returns {weights: [[{bone, w}...]], unweighted, maxDev} — weights sum to 1.0.
export function distPointSegment(p, a, b) {
  const ab = [b[0]-a[0], b[1]-a[1], b[2]-a[2]];
  const ap = [p[0]-a[0], p[1]-a[1], p[2]-a[2]];
  const len2 = ab[0]*ab[0] + ab[1]*ab[1] + ab[2]*ab[2];
  let t = len2 === 0 ? 0 : (ap[0]*ab[0] + ap[1]*ab[1] + ap[2]*ab[2]) / len2;
  t = Math.max(0, Math.min(1, t));
  const c = [a[0]+ab[0]*t, a[1]+ab[1]*t, a[2]+ab[2]*t];
  return Math.hypot(p[0]-c[0], p[1]-c[1], p[2]-c[2]);
}

export function skinWeights(verts, segments) {
  let unweighted = 0, maxDev = 0;
  const weights = verts.map((v) => {
    const ds = segments.map((s, i) => ({ i, d: distPointSegment(v, s.a, s.b) }));
    ds.sort((x, y) => x.d - y.d);
    const d0 = Math.max(ds[0].d, 1e-6), d1 = Math.max(ds[1] ? ds[1].d : d0, 1e-6);
    if (!isFinite(d0)) { unweighted++; return []; }
    const w0 = (1 / d0) / (1 / d0 + 1 / d1);
    const w1 = 1 - w0;
    const sum = w0 + w1;
    maxDev = Math.max(maxDev, Math.abs(sum - 1));
    return [{ bone: ds[0].i, w: w0 }, { bone: ds[1] ? ds[1].i : ds[0].i, w: w1 }];
  });
  return { weights, unweighted, maxDev };
}

// ---- Neck/Head surrounding-geometry check (pure) ----
// counts vertices within `radius` (default 0.05m) of a candidate joint point.
// Real 3DLabTools error on mesh-only nv2: "Skeleton not usable: Neck has no
// surrounding geometry" — on the original file the count is 0 at every
// candidate Neck point; after the NeckFix it is 288.
export function countVertsNear(positions, point, radius = 0.05) {
  const r2 = radius * radius;
  let n = 0;
  for (const p of positions) {
    const dx = p[0]-point[0], dy = p[1]-point[1], dz = p[2]-point[2];
    if (dx*dx + dy*dy + dz*dz <= r2) n++;
  }
  return n;
}

// BUGFIX 2026-11-30 (blender-addons rewrite): the check radius MUST scale
// with the character height. It was a fixed 0.05 m while the neck-autofix
// geometry is built in fractions of H (cylinder radius 0.045H, balls
// 0.035H). For H=1.0 that fits (0.045 < 0.05); for the user's FBX (H=1.8 m)
// the fix geometry sits at 0.081/0.063 m — OUTSIDE the 0.05 m check radius —
// so computeNeckAutofix measured minCount 38 < 50, refused, and the whole
// import aborted before any rig was built (65/88 buttons dead). With the
// radius at 0.05*H the invariant "fix geometry is inside the check radius
// by construction" (0.045H < 0.05H, 0.035H < 0.05H) holds at every height.
// For H=1.0 the radius is exactly 0.05 as before, so existing tests/scores
// on nv2 files are unchanged.
// proportions (optional, from measureBodyProportions): khi có proportions
// đo thật — đầu/cổ lệch khỏi trục chuẩn (gù, đầu to, đầu nhô trước) —
// điểm kiểm tra theo trục THẬT. Khi caller KHÔNG truyền proportions
// (mọi caller hiện có: js/app.js, rig-ai.js, advanced-animation.js,
// analyzer.js...), hàm TỰ ĐO proportions từ positions rồi dùng trục đó
// — 1 chỗ sửa thay cho việc sửa từng caller. Không đo được (quá ít
// verts) thì dùng trục chuẩn như cũ. Trục dùng được echo ra `axis` chỉ
// khi proportions được truyền tường minh (quy ước cũ, giữ nguyên).
export function checkNeckHeadGeometry(positions, height, proportions = null, opts = {}) {
  const checkR = 0.05 * height;
  let props = proportions;
  // positions có thể là flat [x,y,z,...] (testrig) hoặc triples.
  let triples = positions;
  if (positions && typeof positions[0] === 'number') {
    triples = [];
    for (let i = 0; i + 2 < positions.length; i += 3) triples.push([positions[i], positions[i + 1], positions[i + 2]]);
  }
  if (!props && positions && positions.length >= 60) {
    try {
      // Mảng quá lớn thì đo trên mẫu stride (xác định, không ngẫu nhiên).
      let sample = triples;
      if (sample.length > 60000) {
        const k = Math.ceil(sample.length / 60000);
        sample = sample.filter((_, i) => i % k === 0);
      }
      // Ép Y-up: positions vào đây là world Y-up theo hợp đồng của hàm
      // (điểm kiểm tra đặt theo f*height); tự detect lại trục trên mesh
      // đã gộp hình học sửa sẽ sai (xem ghi chú ở measureBodyProportions).
      const m = measureBodyProportions(sample, null, { upAxis: 'y' });
      if (m && m.measured) props = m;
    } catch (e) { /* fall back to the fixed axis */ }
  }
  const axis = neckCheckAxis(props);
  // Điểm cổ ở z = neckZ (nửa đường đầu→thân), điểm đầu ở z = headZ;
  // bán kính đầu = headR (vỏ cầu rỗng), cổ = 0.05H (trụ cổ mỏng).
  // countVertsNear nhận triples — positions flat thì đếm trên triples
  // đã chuẩn hoá ở trên (cùng tập verts).
  const countPts = (typeof positions[0] === 'number') ? triples : positions;
  // Đếm cổ LOẠI verts ở trên cằm: cổ theo định nghĩa nằm DƯỚI cằm;
  // không loại thì đáy vỏ cầu đầu (vỏ rỗng H=1.0: đáy cầu ở 0.755H,
  // điểm cổ 0.78H đếm nhầm 16 verts) và hàm/cằm sẽ đội lốt cổ, làm
  // check tưởng là đạt trên mesh không có cổ. Ngưỡng = cằm đo được,
  // không đo được thì cằm chuẩn 0.85H. Chỉ áp cho điểm cổ, không áp
  // cho điểm đầu. Tắt bằng opts.neckChinCutoff=false khi đếm hình học
  // SỬA (xem computeNeckAutofix): bóng/trụ thêm vào LÀ cổ theo cấu
  // trúc, đặt đúng tại điểm kiểm tra — ngưỡng cằm sẽ loại chính chúng
  // khi cằm đo được nằm dưới điểm kiểm tra (vỏ H=1.0: cằm pinch giả
  // 0.75H là đáy cầu đầu, dưới điểm cổ 0.78–0.82H).
  const chinYAbs = ((props && props.chinYFrac != null ? props.chinYFrac : 0.85)) * height;
  const applyCutoff = opts.neckChinCutoff !== false;
  const countNeck = (pt, r) => {
    const r2 = r * r;
    let n = 0;
    for (const p of countPts) {
      if (applyCutoff && p[1] >= chinYAbs) continue;
      const dx = p[0] - pt[0], dy = p[1] - pt[1], dz = p[2] - pt[2];
      if (dx * dx + dy * dy + dz * dz <= r2) n++;
    }
    return n;
  };
  const candidates = {
    neck: axis.neck.map((f) => [axis.x * height, f * height, (axis.neckZ ?? axis.z) * height]),
    head: axis.head.map((f) => [axis.x * height, f * height, axis.z * height]),
  };
  const out = {};
  for (const [key, pts] of Object.entries(candidates)) {
    const r = key === 'head' ? (axis.headR ?? 0.08) * height : checkR;
    const counts = pts.map((pt) => (key === 'neck' ? countNeck(pt, r) : countVertsNear(countPts, pt, r)));
    out[key] = { counts, max: Math.max(...counts), ok: Math.max(...counts) > 0 };
  }
  out.usable = out.neck.ok && out.head.ok;
  if (proportions) out.axis = axis;
  out.error = out.usable ? null
    : 'Skeleton not usable: ' + [
      !out.neck.ok ? 'Neck has no surrounding geometry' : null,
      !out.head.ok ? 'Head has no surrounding geometry' : null,
    ].filter(Boolean).join('; ') + '. Skin weights were not generated.';
  out.fix = out.usable ? null
    : 'Thêm hình học cổ thật (hình trụ cổ đặc bên trong mesh, ẩn trong vỏ rỗng) rồi tạo lại skeleton — xem docs/PHASES.md mục Phase 2.';
  return out;
}

// =====================================================================
// MULTIFORM — nhiều dạng cơ thể người 2 chân + quái 2 chân (2026-11-30).
// Vấn đề: mọi profile (Basic 35 / Standard 64 / Advanced 133), neck-check
// và mapping 23 vai trò đều giả định MỘT dáng người đứng thẳng cao ~1,8 m
// với đầu/cổ trên trục thẳng đứng. File người các cỡ (chibi 1,0 m, lùn
// 1,5 m, cao 2,0 m), humanoid lùn có sừng/giáp (boss1/monster2 ~1,07 m,
// tay dang chữ T) và quái 2 chân (gù, đuôi, chân digitigrade) đều rig sai
// hoặc bị từ chối. Module này đo tỉ lệ THẬT từ mesh (bbox + phân bố
// verts) rồi đặt khớp theo tỉ lệ đó — không hard-code 1 dáng người.
//
// Khung tọa độ: mọi hàm đo nhận positions WORLD (feet ở bbox.min theo
// trục đứng). File Z-up thô (boss1_original: cao theo trục Z, node gốc
// xoay +90° về X) ĐÃ được GLTFLoader chuyển thành Y-up ở world — đo trên
// RAW accessor sẽ thấy Z là trục đứng; detectUpAxis phát hiện đúng cả 2
// trường hợp (xem dưới). Sau khi phát hiện, mọi số đo được chuẩn hóa về
// frame Y-up (đầu ở +Y) rồi mới đo tỉ lệ.
// =====================================================================

function bboxOfPositions(positions) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of positions) {
    for (let k = 0; k < 3; k++) { if (p[k] < min[k]) min[k] = p[k]; if (p[k] > max[k]) max[k] = p[k]; }
  }
  return { min, max, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] };
}

function percentileOf(values, q) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

// ---------- phát hiện trục đứng (up axis) ----------
// Dấu hiệu: ở ĐẦU DƯỚI của trục đứng là 2 bàn chân (người) hoặc 4 bàn
// chân (thú) — có KHOẢNG TRỐNG ở giữa (giữa 2 chân). Đo: lát cắt 8% ở
// mỗi đầu của mỗi trục, chiếu lên trục ngang rộng hơn, tỉ lệ verts rơi
// vào 1/3 giữa (middleFrac); gap = 1 - middleFrac. Trục đứng là trục có
// gap lớn nhất ở một đầu (đầu kia là đầu). Kiểm trên file thật:
// boss Y-up: gap Y ≈ 0,8 (2 bàn chân), gap Z/X thấp (thân trước/sau đặc);
// boss RAW Z-up: gap Z cao (chân ở đầu +Z), gap Y thấp; soidown: gap Y
// cao (4 bàn chân), gap Z thấp (mũi/đuôi đặc ở giữa). Không có gap rõ
// (chân khép sát, gap < 0,35) thì fallback Y-up theo chuẩn glTF + báo
// confidence 'low' — không đoán bừa.
export function detectUpAxis(positions) {
  if (!positions || positions.length < 20) {
    return { axis: 'y', feetEnd: 'min', headEnd: 'max', confidence: 'low', reason: 'không đủ verts để đo trục đứng — mặc định Y-up (chuẩn glTF).', scores: null };
  }
  const bbox = bboxOfPositions(positions);
  const scores = [];
  for (let a = 0; a < 3; a++) {
    const size = bbox.size[a];
    if (!(size > 1e-6)) { scores.push({ axis: 'xyz'[a], min: 0, max: 0 }); continue; }
    const others = [0, 1, 2].filter((k) => k !== a);
    const gapAt = (end) => {
      const lo = end === 'min' ? bbox.min[a] : bbox.max[a] - 0.08 * size;
      const hi = end === 'min' ? bbox.min[a] + 0.08 * size : bbox.max[a];
      const slice = positions.filter((p) => p[a] >= lo && p[a] <= hi);
      if (slice.length < 20) return { gap: 0, share: 0, weighted: 0 };
      // Trục ngang rộng hơn trong lát cắt = trục "ngang" để đo khoảng trống.
      let lat = others[0];
      {
        let e0 = [-Infinity, Infinity], e1 = [-Infinity, Infinity];
        for (const k of others) {
          let mn = Infinity, mx = -Infinity;
          for (const p of slice) { if (p[k] < mn) mn = p[k]; if (p[k] > mx) mx = p[k]; }
          if (k === others[0]) e0 = [mn, mx]; else e1 = [mn, mx];
        }
        lat = (e1[1] - e1[0]) > (e0[1] - e0[0]) ? others[1] : others[0];
      }
      let mn = Infinity, mx = -Infinity;
      for (const p of slice) { if (p[lat] < mn) mn = p[lat]; if (p[lat] > mx) mx = p[lat]; }
      if (!(mx - mn > 1e-6)) return { gap: 0, share: slice.length / positions.length, weighted: 0 };
      const third = (mx - mn) / 3;
      let mid = 0;
      for (const p of slice) if (p[lat] >= mn + third && p[lat] <= mn + 2 * third) mid++;
      const gap = 1 - mid / slice.length;
      const share = slice.length / positions.length;
      // Lát cắt chân thật chứa cả 2 chân + cẳng chân (vài % verts); lát cắt
      // mép (đỉnh đầu, mép áo choàng, hông thú) chỉ có <1% verts nhưng vẫn
      // cho gap ~1.0. Trọng số theo tỉ lệ verts (đủ từ 3%) để lát mỏng
      // không thắng lát chân thật: nv2_1 cho Y-min 0.88 (6.1%) thắng
      // Z-min 1.00 (0.3%) và Y-max 1.00 (1.3%); soidown cho Y-min 1.00
      // (6.6%) thắng X-max 1.00 (1.0%).
      return { gap, share, weighted: gap * Math.min(1, share / 0.03) };
    };
    const gMin = gapAt('min'), gMax = gapAt('max');
    scores.push({ axis: 'xyz'[a], min: gMin.weighted, max: gMax.weighted,
      gapMin: gMin.gap, gapMax: gMax.gap, shareMin: gMin.share, shareMax: gMax.share });
  }
  let best = null;
  for (const s of scores) {
    for (const end of ['min', 'max']) {
      if (!best || s[end] > best.gap) best = { axis: s.axis, feetEnd: end, gap: s[end],
        rawGap: end === 'min' ? s.gapMin : s.gapMax, share: end === 'min' ? s.shareMin : s.shareMax };
    }
  }
  if (!best || best.gap < 0.35) {
    return { axis: 'y', feetEnd: 'min', headEnd: 'max', confidence: 'low',
      reason: `không thấy khoảng trống giữa 2 chân rõ (gap cao nhất ${best ? best.gap.toFixed(2) : '?'}) — mặc định Y-up (chuẩn glTF).`, scores };
  }
  return { axis: best.axis, feetEnd: best.feetEnd, headEnd: best.feetEnd === 'min' ? 'max' : 'min',
    confidence: best.gap >= 0.6 ? 'high' : 'medium',
    reason: `trục đứng ${best.axis.toUpperCase()} (khoảng trống chân ${best.rawGap.toFixed(2)} ở đầu ${best.feetEnd === 'min' ? 'thấp' : 'cao'}, lát cắt ${(best.share * 100).toFixed(1)}% verts).`, scores };
}

// Xoay positions về frame Y-up (đầu ở +Y). up: kết quả detectUpAxis.
// Phép xoay là hoán vị trục có dấu, giữ định hướng phải (det = +1).
export function canonicalizePositions(positions, up) {
  const u = up || detectUpAxis(positions);
  const map = {
    'y-max': (p) => [p[0], p[1], p[2]],
    'y-min': (p) => [p[0], -p[1], p[2]],
    'z-max': (p) => [p[0], p[2], -p[1]],
    'z-min': (p) => [p[0], -p[2], p[1]],
    'x-max': (p) => [-p[1], p[0], p[2]],
    'x-min': (p) => [p[1], -p[0], p[2]],
  };
  const fn = map[`${u.axis}-${u.headEnd}`] || map['y-max'];
  return { positions: positions.map(fn), upAxis: u.axis, headEnd: u.headEnd, applied: `${u.axis}-${u.headEnd}` };
}

// ---------- đo tỉ lệ cơ thể thật ----------
// positions: world (mọi trục đứng đều được — hàm tự chuẩn hóa về Y-up).
// Trả về các tỉ lệ theo H (chiều cao) + các đặc điểm quái; metric nào
// không đo được (< 10 verts trong band) thì null — KHÔNG đoán.
// Các band đều tính theo H đã chuẩn hóa (feet y=0, đầu y=H).
// opts.upAxis ('x'|'y'|'z'): ép trục đứng, bỏ qua detectUpAxis — dùng
// khi caller ĐÃ BIẾT positions là world Y-up (checkNeckHeadGeometry:
// điểm kiểm tra vốn đặt theo f*height, giả định Y-up; tự detect lại
// trên mesh đã gộp hình học sửa sẽ sai — hình học sửa làm loãng lát
// chân dưới ngưỡng share 3% nên trục X thắng, tỉ lệ đo ra rác,
// vd headX −1.85 trên vỏ rỗng H=1.0 đã gộp fix).
export function measureBodyProportions(positions, bbox = null, opts = {}) {
  const empty = { measured: false, reason: 'không có positions' };
  if (!positions || positions.length < 20) return empty;
  const up = opts.upAxis
    ? { axis: opts.upAxis, feetEnd: 'min', headEnd: opts.headEnd || 'max', confidence: 'given', reason: 'up-axis do caller chỉ định', scores: [] }
    : detectUpAxis(positions);
  const canon = canonicalizePositions(positions, up);
  const pts = canon.positions;
  const bb = bboxOfPositions(pts);
  const H = bb.size[1];
  if (!(H > 1e-6)) return { ...empty, reason: 'chiều cao ~ 0' };
  const cx = (bb.min[0] + bb.max[0]) / 2;
  const feetY = bb.min[1];
  // Trục z của thân: MEDIAN z của verts vùng thân (yf 0.30–0.90), KHÔNG
  // phải tâm bbox — đuôi (z tới −0.32H) kéo tâm bbox ra sau, làm đầu
  // trông như lệch trước (cloud có đuôi từng đo hunchScore=1.0 dù
  // không gù); ba lô/giáp cũng vậy. Median bền với thiểu số đuôi.
  const cz = (() => {
    const zs = pts.filter((p) => { const f = (p[1] - feetY) / H; return f >= 0.30 && f <= 0.90; }).map((p) => p[2]).sort((a, b) => a - b);
    if (zs.length < 20) return (bb.min[2] + bb.max[2]) / 2;
    return zs[Math.floor(zs.length / 2)];
  })();
  const yf = (p) => (p[1] - feetY) / H;
  const band = (y0, y1, test) => pts.filter((p) => { const f = yf(p); return f >= y0 && f <= y1 && (!test || test(p)); });
  const xExt = (arr) => {
    if (!arr || arr.length < 10) return null;
    let lo = Infinity, hi = -Infinity;
    for (const p of arr) { if (p[0] < lo) lo = p[0]; if (p[0] > hi) hi = p[0]; }
    return hi - lo;
  };
  const centroid = (arr) => {
    if (!arr || !arr.length) return null;
    let x = 0, y = 0, z = 0;
    for (const p of arr) { x += p[0]; y += p[1]; z += p[2]; }
    return [x / arr.length, y / arr.length, z / arr.length];
  };
  const counts = {};

  // --- đầu: top p97 (bền với sừng: vài chục verts sừng nhọn không kéo
  // p97 như max), cằm = lát hẹp nhất trong [0.72H, 0.88H] nếu hẹp thật
  // (< 0.85x rộng ở 0.90H), không thì fallback 0.84H (chuẩn, báo rõ).
  const headBand = band(0.84, 1.5);
  counts.head = headBand.length;
  const headTopY = percentileOf(headBand.map((p) => p[1]), 0.97);
  let chinYFrac = 0.84, chinSource = 'fallback-0.84H';
  {
    // Cằm = lát hẹp nhất CAO NHẤT dưới đầu (đỉnh của cổ — nơi cổ gặp
    // đầu), không phải lát hẹp nhất toàn cục: đầu cầu tròn có chóp
    // dưới nhọn (cloud tổng hợp từng đo cằm 0.87H = chóp đầu, không
    // phải cổ; headUnits 8.9 → gắn cờ small-head oan). Lấy lát hẹp
    // (< 0.85x rộng ở 0.90H) có y0 cao nhất.
    const w90 = xExt(band(0.88, 0.94));
    let pinch = null;
    for (let s = 0; s < 8; s++) {
      const y0 = 0.72 + (s * 0.16) / 8, y1 = y0 + 0.16 / 8;
      const w = xExt(band(y0, y1));
      if (w != null && w90 != null && w < 0.85 * w90 && (!pinch || y0 > pinch.y0)) pinch = { y0, w };
    }
    if (pinch) {
      chinYFrac = pinch.y0 + 0.01;
      chinSource = 'measured-pinch';
    }
  }
  const headHeight = headTopY != null ? headTopY - (feetY + chinYFrac * H) : null;
  const headFrac = headHeight != null && headHeight > 0.02 * H ? headHeight / H : null;
  const headUnits = headFrac ? 1 / headFrac : null;
  const headC = centroid(headBand);
  const headCenterYFrac = headC ? (headC[1] - feetY) / H : null;
  const headCenterZFrac = headC ? (headC[2] - cz) / H : null;
  // Tọa độ TUYỆT ĐỐI của tâm đầu (không trừ cz): trục kiểm tra cổ/đầu
  // đặt điểm kiểm tra ở tọa độ tuyệt đối của mesh — đầu monster2 ở
  // z=+0.051H tuyệt đối nhưng chỉ +0.004H so với median thân cz
  // (+0.047H, cả thân lệch về trước) nên trục tương đối z≈0 trượt
  // khỏi đầu (0/0/0). Dùng tuyệt đối cho trục kiểm tra; tương đối
  // (headCenterZFrac) vẫn dùng cho điểm gù.
  const headCenterZAbsFrac = headC ? headC[2] / H : null;
  const headCenterXAbsFrac = headC ? headC[0] / H : null;

  // --- vai / hông (band như basicrig-human.js; vai dùng TỈ LỆ vai/hông
  // chứ không dùng rộng tuyệt đối — tay dang chữ T làm rộng tuyệt đối
  // sai: xem ghi chú ở placementRatios).
  // Rộng hông: tay xuôi đi QUA band hông (cổ tay ở ~0.49H) nên max-min x
  // của band đo cả tay, không phải hông (cloud chuẩn từng đo hipW
  // 0.86H, vai/hông 0.62). Hông = thân đặc: tìm KHE lớn nhất trong
  // |x-cx| đã sắp (cột tay mỏng tách khỏi thân đặc bởi khe ≥ 0.03H);
  // không có khe (tay áp sát thân / váy liền) thì giữ max-min.
  const shoulderW = xExt(band(0.74, 0.82));
  const hipBandPts = band(0.48, 0.56);
  let hipW = xExt(hipBandPts);
  {
    const ax = hipBandPts.map((p) => Math.abs(p[0] - cx)).sort((a, b) => a - b);
    let gapAt = -1, gapSize = 0;
    for (let i = 1; i < ax.length; i++) {
      const g = ax[i] - ax[i - 1];
      if (ax[i] >= 0.08 * H && ax[i] <= 0.30 * H && g > gapSize) { gapSize = g; gapAt = i; }
    }
    if (gapAt > 0 && gapSize >= 0.03 * H) hipW = 2 * ax[gapAt - 1];
  }
  counts.shoulder = band(0.74, 0.82).length;
  counts.hip = hipBandPts.length;
  const shoulderHip = shoulderW && hipW && hipW > 1e-6 ? shoulderW / hipW : null;
  // Vai = đỉnh của tay (p97 y của verts |x-cx| > 0.10H trong [0.60,0.90]H
  // — gốc tay), hông = háng (lát cao nhất còn khe giữa 2 chân; váy liền
  // không có khe thì fallback centroid band). Band centroid cố định
  // [0.74,0.82]/[0.48,0.56] kẹp torsoRatio ở ~0.24 — thân dài thật
  // (vai 0.82H, háng 0.45H) cũng chỉ đo được 0.24, không bao giờ chạm
  // ngưỡng long-torso 0.30.
  const shoulderC = centroid(band(0.74, 0.82));
  const hipC = centroid(band(0.48, 0.56));
  let shoulderYFrac = shoulderC ? (shoulderC[1] - feetY) / H : null;
  let hipYFrac = hipC ? (hipC[1] - feetY) / H : null;
  {
    // Gốc tay: TRUNG BÌNH y của verts tay (|x-cx| > 0.10H) trong band
    // [0.75, 0.85]H — p97 đo đỉnh giáp vai (boss 0.81H thay vì khớp
    // 0.78H), centroid band cố định thì kẹp vai dài (0.772H thay vì
    // 0.82H); trung bình band trên cân cả 2 (boss 0.78H, vai dài
    // ~0.79H). Tóc/sừng ở y > 0.85H nằm ngoài band nên không nhiễu.
    const armBand = pts.filter((p) => Math.abs(p[0] - cx) > 0.10 * H && yf(p) >= 0.75 && yf(p) <= 0.85);
    if (armBand.length >= 10) {
      shoulderYFrac = (armBand.reduce((s, p) => s + p[1], 0) / armBand.length - feetY) / H;
    }
    const legColPts = pts.filter((p) => { const a = Math.abs(p[0] - cx); return a >= 0.03 * H && a <= 0.12 * H; });
    // Háng = lát cao nhất mà khe giữa 2 chân TRỐNG và VẪN TRỐNG xuống
    // dưới (ít nhất 2/3 lát tiếp theo cũng trống): 1 lát trống lẻ có
    // thể là đáy váy/giáp (monster2 trống ở 0.41H nhưng lát dưới 0.40H
    // lại có 5 verts, 0.39H có 7 — váy, không phải háng; háng thật
    // trống liên tục xuống tới 2 chân). Quy tắc "2 lát liên tiếp" cũ
    // còn kẹt ở biên [0.40H] (cặp 0.40/0.39 bị chặn) nên dùng đa số 2/3.
    const groinBands = [];
    for (let s = 0; s < 30; s++) {
      const y0 = 0.65 - (s * 0.30) / 30, y1 = y0 + 0.01;
      const inBand = legColPts.filter((p) => yf(p) >= y0 && yf(p) < y1);
      if (inBand.length < 10) { groinBands.push({ y0, empty: false, valid: false }); continue; }
      // Khe giữa 2 chân: dải giữa (|x-cx| < 0.025H) trống trong khi 2
      // cột chân còn verts — đếm trên TOÀN bộ verts của lát (không phải
      // riêng cột chân: cột đã loại |x| < 0.03H nên đếm trong đó luôn 0).
      // Đuôi (z sau −0.15H) cũng lấp khe giữa — loại verts sau thân.
      const inBandAll = pts.filter((p) => yf(p) >= y0 && yf(p) < y1 && p[2] > cz - 0.15 * H);
      const center = inBandAll.filter((p) => Math.abs(p[0] - cx) < 0.025 * H).length;
      groinBands.push({ y0, empty: center < 2, valid: true });
    }
    for (let i = 0; i < groinBands.length; i++) {
      const b = groinBands[i];
      if (!b.valid || !b.empty) continue;
      const below = groinBands.slice(i + 1, i + 4).filter((x) => x.valid);
      const emptyBelow = below.filter((x) => x.empty).length;
      if (below.length < 2 || emptyBelow < 2) continue;
      const hip = b.y0 + 0.01;
      // Chỉ nhận háng trong [0.40H, 0.58H]: giáp dài che xuống 0.37H
      // (boss) là đáy giáp, không phải háng — fallback centroid band.
      if (hip >= 0.40 && hip <= 0.58) { hipYFrac = hip; break; }
      if (hip < 0.40) break; // càng xuống càng thấp — không còn háng trong khoảng
    }
  }
  const torsoRatio = shoulderYFrac != null && hipYFrac != null ? shoulderYFrac - hipYFrac : null;

  // --- sải tay + dài tay + hướng tay: đo từ verts NGOÀI CÙNG (top 2%
  // theo |x-cx|) — đó là bàn tay/ngón tay, không phải váy/giáp.
  // Band cũ [0.40, 0.85]H loại bàn tay boss1 (ở 0.31H) nên armLen đo
  // thiếu (0.42H thay vì 0.49H); hạ band xuống 0.25H thì váy chibi
  // (|x| 0.2H, y 0.25H) lại lọt vào. Top-2% lateral chỉ có tay.
  // Hướng tay LIÊN TỤC (vai → centroid tay): tay boss1 nghiêng 57°
  // dưới ngang — nằm giữa A-pose (45°) và tay xuôi (69°) nên 3 bucket
  // cứng đều sai; hướng đo thật đặt cổ tay đúng khớp cổ tay thật.
  const shoulderY = feetY + (shoulderYFrac ?? 0.78) * H;
  let armLen = null, armSpan = null, armDirFrac = null, armZHandFrac = null;
  {
    const latSorted = [...pts].sort((a, b) => Math.abs(b[0] - cx) - Math.abs(a[0] - cx));
    const latTop = latSorted.slice(0, Math.max(20, Math.floor(pts.length * 0.02)));
    counts.arm = latTop.length;
    if (latTop.length >= 20) {
      const latX = latTop.reduce((s, p) => s + Math.abs(p[0] - cx), 0) / latTop.length;
      const latY = latTop.reduce((s, p) => s + p[1], 0) / latTop.length;
      const dx = latX - 0.11 * H, dy = latY - shoulderY;
      const dl = Math.hypot(dx, dy);
      if (dl > 0.05 * H) armDirFrac = [dx / dl, dy / dl];
      // Dài tay = vai → đầu ngón tay xa nhất DỌC TRỤC TAY, trừ 0.08H
      // là bàn tay. Boss1/monster2 cầm VŨ KHÍ dài chĩa xuống (mũi kiếm
      // ở y 0.17H, cách vai 0.69H) — lấy max khoảng cách Euclid thì
      // armLen đo thành 0.61H (tay thật 0.49H), cổ tay vượt khỏi bàn
      // tay thật 0.05–0.07H và Test Rig joints-inside rớt (0.70→0.48).
      // Vũ khí lệch khỏi trục tay (perp 0.02–0.10H) trong khi tay nằm
      // sát trục (perp 0.007–0.014H): chỉ xét verts trong ống tay
      // (perp ≤ 0.02H), lấy projection lớn nhất dọc trục. Sải tay cũng
      // đo trong ống (tóc chibi rộng hơn tay — latMax toàn bộ đo thành
      // tóc, không phải tay).
      if (armDirFrac) {
        const tube = [];
        for (const p of latTop) {
          const vx = Math.abs(p[0] - cx) - 0.11 * H, vy = p[1] - shoulderY;
          const proj = vx * armDirFrac[0] + vy * armDirFrac[1];
          const perp = Math.abs(vx * armDirFrac[1] - vy * armDirFrac[0]);
          if (proj > 0 && perp <= 0.02 * H) tube.push({ proj, ax: Math.abs(p[0] - cx) });
        }
        if (tube.length) {
          tube.sort((a, b) => a.proj - b.proj);
          armLen = Math.max(0, tube[tube.length - 1].proj - 0.08 * H);
          armSpan = 2 * Math.max(...tube.map((x) => x.ax));
        } else {
          // Ống rỗng (tay quá mỏng / hướng lệch): fallback p50 projection.
          const projs = latTop.map((p) => {
            const vx = Math.abs(p[0] - cx) - 0.11 * H, vy = p[1] - shoulderY;
            return vx * armDirFrac[0] + vy * armDirFrac[1];
          }).filter((v) => v > 0).sort((a, b) => a - b);
          if (projs.length) armLen = Math.max(0, projs[Math.floor(projs.length * 0.5)] - 0.08 * H);
          armSpan = 2 * Math.max(...latTop.map((p) => Math.abs(p[0] - cx)));
        }
      }
      armZHandFrac = (latTop.reduce((s, p) => s + p[2], 0) / latTop.length - cz) / H;
    }
  }
  const armSpanRatio = armSpan != null ? armSpan / H : null;
  const armLenFrac = armLen != null ? armLen / H : null;

  // --- chân: cột chân |x-cx| trong [0.03H, 0.12H]; gót = p05 y của cột
  // (bền với váy dài chạm đất); hock = lát hẹp nhất trong [0.05, 0.30H].
  const legCol = (p) => { const ax = Math.abs(p[0] - cx); return ax >= 0.03 * H && ax <= 0.12 * H; };
  let legLenFrac = null, ankleYFrac = null, hockYFrac = null, footLenFrac = null;
  {
    const colLow = band(0.0, 0.30, legCol);
    counts.legCol = colLow.length;
    if (colLow.length >= 10) {
      const ankleY = percentileOf(colLow.map((p) => p[1]), 0.05);
      ankleYFrac = (ankleY - feetY) / H;
      legLenFrac = (hipYFrac ?? 0.52) - ankleYFrac;
    }
    // Hock = lát hẹp nhất trong [0.05, 0.30H] — nhưng PHẢI là chỗ thắt
    // thật (hẹp ≤ 0.65× MEDIAN các lát). Rộng đo bằng p90−p10 của
    // |x−cx| MỘT BÊN chân (bền với nhiễu mẫu: max-min một bên với
    // ~30 verts/band dao động ±20% và từng gắn digitigrade giả 0.50
    // cho cloud người; rộng toàn dải thì khe giữa 2 chân lấn át nên
    // hock thật chỉ thu 13% và không bao giờ đạt ngưỡng). So với
    // median (không phải lát kề — 1 lát kề cũng có thể nhiễu thấp):
    // hock chim thật 0.56× median, cổ chân người 0.71–0.85×.
    // Chân ống đều (cloud tổng hợp) có lát hẹp nhất do nhiễu mẫu
    // (từng 0.24H → digitigrade giả 0.50); không thắt thật thì hockY
    // = null.
    const sideWidth = (arr) => {
      const xs = arr.filter((p) => p[0] >= cx).map((p) => p[0] - cx).sort((a, b) => a - b);
      if (!xs || xs.length < 10) return null;
      return xs[Math.floor(xs.length * 0.90)] - xs[Math.floor(xs.length * 0.10)];
    };
    const hockWidths = [];
    for (let s = 0; s < 10; s++) {
      const y0 = 0.05 + (s * 0.25) / 10, y1 = y0 + 0.25 / 10;
      const w = sideWidth(band(y0, y1, legCol));
      hockWidths.push(w);
    }
    let hock = null;
    for (let s = 0; s < 10; s++) {
      const w = hockWidths[s];
      if (w == null) continue;
      if (!hock || w < hock.w) hock = { y0: 0.05 + (s * 0.25) / 10, w, s };
    }
    // Hock thật nằm dưới gối (≤ 0.25H). Chibi mặc váy: dải hẹp nhất rơi
    // ở 0.29H (khe giữa 2 đùi dưới váy) — đó là gối/váy, không phải hock;
    // bỏ qua (null) để khỏi đọc nhầm thành chân chim (nv2 từng 0.92).
    if (hock) {
      const valid = hockWidths.filter((w) => w != null).sort((a, b) => a - b);
      const medianW = valid.length ? valid[Math.floor(valid.length / 2)] : null;
      const isPinch = medianW == null || hock.w <= 0.65 * medianW;
      if (isPinch) hockYFrac = hock.y0 + 0.0125;
    }
    if (hockYFrac != null && hockYFrac > 0.25) hockYFrac = null;
    // Hock thật nằm TRÊN cổ chân (≥ 0.10H): chỗ thắt ở 0.06H là cổ
    // chân người, không phải hock — monster2 từng bị đọc thành hock
    // 0.0625H, rồi chân digitigrade giả (điểm 0.50 chỉ nhờ bàn chân
    // dài do váy đo nhầm) làm cổ chân đặt cao 0.10H khỏi mặt đất.
    if (hockYFrac != null && hockYFrac < 0.10) hockYFrac = null;
    const foot = band(0.0, 0.12, legCol);
    if (foot.length >= 10) {
      let fz0 = Infinity, fz1 = -Infinity;
      for (const p of foot) { if (p[2] < fz0) fz0 = p[2]; if (p[2] > fz1) fz1 = p[2]; }
      footLenFrac = (fz1 - fz0) / H;
    }
  }

  // --- đặc điểm quái (đo thật; xem ghi chú từng cái) ---
  // Sừng: verts đầu-band vươn ngang quá 1.6x nửa-rộng đầu (p90 |x-cx|)
  // ở nửa trên đầu, HOẶC nhọn trên đỉnh (verts trên p97 + 0.01H mà hẹp
  // theo x/z). Sừng đi theo CẶP: chỉ đếm phần ĐỐI XỨNG (2×min(trái,phải))
  // — chibi nv2 có 38 verts nhọn nhưng chỉ 1 bên (tóc dựng/ahoge),
  // boss có 31 trái + 23 phải (sừng thật); nv3/monster2 ~0.
  let hornScore = 0, hornDetail = null;
  {
    if (headBand.length >= 10) {
      const halfW90 = percentileOf(headBand.map((p) => Math.abs(p[0] - cx)), 0.90) || 0;
      const midHeadY = feetY + (chinYFrac + 0.5 * (headFrac ?? 0.16)) * H;
      let latL = 0, latR = 0;
      for (const p of headBand) {
        if (p[1] > midHeadY && Math.abs(p[0] - cx) > halfW90 * 1.6) {
          if (p[0] < cx) latL++; else latR++;
        }
      }
      const topY = headTopY ?? feetY + H;
      let spikeL = 0, spikeR = 0;
      for (const p of pts) {
        if (p[1] > topY + 0.01 * H && Math.abs(p[0] - cx) < 0.25 * H) {
          if (p[0] < cx) spikeL++; else spikeR++;
        }
      }
      const latPaired = 2 * Math.min(latL, latR);
      const spikePaired = 2 * Math.min(spikeL, spikeR);
      hornScore = Math.max(Math.min(1, latPaired / 30), Math.min(1, spikePaired / 30));
      hornDetail = { lateralVerts: latPaired, topSpikeVerts: spikePaired,
        lateralL: latL, lateralR: latR, spikeL, spikeR, halfW90: +halfW90.toFixed(3) };
    }
  }
  // Đuôi: phần nhô SAU hông, HẸP theo x (|x-cx| < 0.05H) và dài > 0.15H
  // sau lưng (lưng = cz - 0.08H... lấy mốc cz). Ba-lô/váy rộng bị loại
  // vì x-extent của phần nhô > 0.10H. Đuôi thật còn là khối 3D mỏng:
  // độ dày theo y của phần nhô phải trong [0.02H, 0.15H] — mép váy
  // nv2 chỉ dày 0.006H (mép mặt phẳng), ba-lô boss/monster2 dày
  // 0.19H (tấm rộng); đuôi tổng hợp dày ~0.08H.
  let tailScore = 0, tailLenFrac = null;
  {
    const hipBand = band(0.40, 0.60);
    let back = cz;
    const beyond = [];
    for (const p of hipBand) {
      if (p[2] < back) back = p[2];
      if (p[2] < cz - 0.15 * H && Math.abs(p[0] - cx) < 0.05 * H) beyond.push(p);
    }
    if (beyond.length >= 10) {
      let bx0 = Infinity, bx1 = -Infinity, bz = Infinity, by0 = Infinity, by1 = -Infinity;
      for (const p of beyond) {
        if (p[0] < bx0) bx0 = p[0]; if (p[0] > bx1) bx1 = p[0]; if (p[2] < bz) bz = p[2];
        if (p[1] < by0) by0 = p[1]; if (p[1] > by1) by1 = p[1];
      }
      const narrow = (bx1 - bx0) < 0.10 * H;
      const yThick = (by1 - by0) / H;
      const thickOk = yThick >= 0.02 && yThick <= 0.15;
      tailLenFrac = (cz - bz) / H;
      tailScore = (narrow && thickOk) ? Math.min(1, Math.max(0, (tailLenFrac - 0.15) / 0.10)) : 0;
    }
  }
  // Digitigrade (chân chim): hock cao (> 0.10H) + bàn chân dài.
  // Người: hock ~0.06-0.08H, bàn ~0.13H. Điểm = trung bình 2 tín hiệu,
  // NHƯNG chỉ khi có hock thật (h > 0): bàn chân dài một mình không
  // đủ — váy/giáp đo nhầm bàn dài 0.49H (monster2) từng cho 0.50
  // dù không có hock, làm cổ chân đặt sai lên cao.
  let digitigradeScore = 0;
  if (hockYFrac != null && footLenFrac != null) {
    const h = Math.min(1, Math.max(0, (hockYFrac - 0.10) / 0.10));
    const f = Math.min(1, Math.max(0, (footLenFrac - 0.13) / 0.10));
    digitigradeScore = h > 0 ? (h + f) / 2 : 0;
  }
  // Gù: đầu lệch về TRƯỚC so với trục thân (headCenterZ). z-centroid
  // thân trên không dùng — ba-lô/giáp kéo centroid sau, đo sai (đã đo:
  // monster2 hunchDz -0.129H dù không gù).
  const hunchFrac = headCenterZFrac != null ? Math.max(0, headCenterZFrac) : null;
  const hunchScore = hunchFrac != null ? Math.min(1, Math.max(0, (hunchFrac - 0.02) / 0.08)) : 0;
  // Giáp/nặng: sâu thân D/H. Người: 0.41-0.46; boss: 0.69-0.73.
  // Chỉ là cờ mềm — giáp không tự nó biến người thành quái.
  const depthFrac = bb.size[2] / H;
  const widthFrac = bb.size[0] / H;
  const armorScore = Math.min(1, Math.max(0, (depthFrac - 0.45) / 0.25));
  // Dài cổ = cằm − vai (chuẩn ~0.02H: cằm 0.80H, vai 0.78H; cổ dài
  // ≥0.10H, không cổ ≤0.02H). Vòng kiềng = gối xệ ra ngoài so với hông
  // (band 0.24–0.32H: mean |x| − hipX). Bụng to = sâu thân band bụng
  // 0.45–0.60H (chuẩn ~0.41H, bụng to ≥0.55H).
  const neckLenFrac = chinYFrac != null && shoulderYFrac != null ? chinYFrac - shoulderYFrac : null;
  let kneeBowFrac = null;
  {
    const kneeBand = band(0.24, 0.32, (p) => { const ax = Math.abs(p[0] - cx); return ax >= 0.02 * H && ax <= 0.20 * H; });
    if (kneeBand.length >= 10 && hipW) {
      const meanX = kneeBand.reduce((s, p) => s + Math.abs(p[0] - cx), 0) / kneeBand.length;
      kneeBowFrac = meanX / H - (hipW / 2) / H;
    }
  }
  let bellyDepthFrac = null;
  {
    const bellyBand = band(0.45, 0.60);
    if (bellyBand.length >= 10) {
      let z0 = Infinity, z1 = -Infinity;
      for (const p of bellyBand) { if (p[2] < z0) z0 = p[2]; if (p[2] > z1) z1 = p[2]; }
      bellyDepthFrac = (z1 - z0) / H;
    }
  }

  return {
    measured: true, upAxis: up.axis, upConfidence: up.confidence, upReason: up.reason,
    height: H, width: bb.size[0], depth: bb.size[2], widthFrac, depthFrac, czFrac: cz / H,
    headUnits, headFrac, headCenterYFrac, headCenterZFrac, headCenterZAbsFrac, headCenterXAbsFrac, chinYFrac, chinSource,
    shoulderYFrac, hipYFrac, torsoRatio, shoulderHip,
    shoulderWidth: shoulderW, hipWidth: hipW,
    armSpan, armSpanRatio, armLenFrac, armDirFrac, armZHandFrac, legLenFrac, ankleYFrac, hockYFrac, footLenFrac,
    hornScore, hornDetail, tailScore, tailLenFrac, digitigradeScore, hunchFrac, hunchScore, armorScore,
    neckLenFrac, kneeBowFrac, bellyDepthFrac,
    counts,
  };
}

// ---------- trục kiểm tra cổ/đầu (dùng chung rig.js / neck-autofix / testrig) ----------
// Mặc định: cổ 0.78/0.80/0.82H, đầu 0.88/0.90/0.92H trên trục x=0/z=0.
// Khi có proportions đo được: trục đi qua đầu/cổ THẬT (x/z = tâm đầu
// TUYỆT ĐỐI; cổ y quanh chinY, đầu y quanh headCenterY, ±0.02H).
// Dùng tọa độ tuyệt đối, không phải tương đối với median thân: cả thân
// monster2 lệch về trước +0.047H nên đầu chỉ +0.004H so với thân nhưng
// +0.051H tuyệt đối — trục tương đối trượt khỏi đầu (0/0/0).
export function neckCheckAxis(proportions = null) {
  const std = { x: 0, z: 0, neckZ: 0, neck: [0.78, 0.80, 0.82], head: [0.88, 0.90, 0.92], headR: 0.08 };
  if (!proportions || !proportions.measured) return std;
  const chin = proportions.chinYFrac;
  const headC = proportions.headCenterYFrac;
  const headZ = proportions.headCenterZAbsFrac ?? proportions.headCenterZFrac;
  const headX = proportions.headCenterXAbsFrac ?? 0;
  if (chin == null || headC == null) return std;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const z = headZ != null ? clamp(headZ, -0.10, 0.15) : 0;
  const x = headX != null ? clamp(headX, -0.10, 0.10) : 0;
  // Cổ nối đầu (z = headZ) với thân (z = 0) nên điểm cổ ở z = headZ/2
  // (đo thật: cổ boss1 z +0.045H khi đầu +0.086H; cổ monster2 ~+0.025H
  // khi đầu +0.051H). Dùng headZ cho cả cổ thì cổ monster2 trượt
  // (đếm cổ 85 → 37).
  // Chiều cao điểm CỔ theo cằm đo được [chin−0.02, chin, chin+0.02]:
  // cổ nằm ngay dưới cằm, nên cằm lệch (gù: cằm 0.72H; cổ dài: cằm
  // 0.90H) thì điểm cổ phải dời theo — điểm Y cố định [0.78,0.80,0.82]
  // đặt sai chỗ trên dạng gù (điểm 0.78–0.82H nằm TRONG đầu khi cằm
  // 0.72H). Đã thử cố định Y để sửa vỏ rỗng (điểm cổ trên cùng chạm
  // đáy cầu đầu) nhưng đó là sửa sai chỗ: thứ gây đếm nhầm là verts
  // ĐẦU (trên cằm) lọt vào bóng cổ — chin-cutoff trong
  // checkNeckHeadGeometry (loại verts y ≥ cằm khỏi đếm cổ) mới là sửa
  // đúng, và nó sửa được cả 2 vỏ rỗng ngay cả khi Y theo cằm
  // (H=1.8: [0,16,48] → [0,0,0]; H=1.0: [16,16,16] → [0,0,0]).
  // Chiều cao cổ KHÔNG cố định; thứ cố định là quan hệ "cổ dưới cằm".
  // Bán kính kiểm tra ĐẦU (headR): đầu là vỏ cầu rỗng bán kính
  // ~headFrac/2 — điểm kiểm tra ở tâm đầu cách mặt vỏ một bán kính
  // (monster2: 0.076H) nên bán kính cổ 0.05H không bao giờ chạm vỏ
  // (đầu 0/0/0 dù đầu có thật). headR = headFrac/2 + 0.02H; cổ vẫn
  // 0.05H (trụ cổ mỏng 0.045H — bán kính lớn sẽ đếm nhầm vai).
  const headR = proportions.headFrac != null
    ? clamp(proportions.headFrac * 0.5 + 0.02, 0.06, 0.12) : 0.08;
  return {
    x, z, neckZ: z * 0.5, headR,
    neck: [chin - 0.02, chin, chin + 0.02].map((v) => clamp(v, 0.70, 0.88)),
    head: [headC - 0.02, headC, headC + 0.02].map((v) => clamp(v, 0.80, 0.96)),
  };
}

// Bảng dạng + registry dạng cơ thể sống ở js/body-forms.js (kiến trúc
// dữ liệu: thêm dạng mới = thêm 1 định nghĩa, không đổi engine).
// Re-export để các module cũ (import từ rig.js) không vỡ.
import { HUMAN_VARIANTS, MONSTER_VARIANTS, BIPED_EXTRA_VARIANTS, OTHER_FORMS, QUADRUPED_FORM, BODY_FORM_DEFINITIONS, getBodyFormDefinition } from './body-forms.js';
export { HUMAN_VARIANTS, MONSTER_VARIANTS, BIPED_EXTRA_VARIANTS, OTHER_FORMS, QUADRUPED_FORM, BODY_FORM_DEFINITIONS, getBodyFormDefinition };
// Dùng chung bảng vai trò/alias với js/mapping.js (ROLES + autoMap):
// rig.js không tự hard-code 23 vai trò nữa; alias mới builder mapping
// thêm vào ROLES được geometricRoleMap hưởng ngay (bước tên trước,
// bước vị trí sau). mapping.js không import gì nên không có chu trình.
import { ROLES, autoMap } from './mapping.js';
function heightClassFor(H) {
  const order = ['chibi', 'child', 'short', 'standard', 'tall'];
  for (const id of order) {
    const [lo, hi] = HUMAN_VARIANTS[id].height;
    if (H >= lo && H <= hi) return id;
  }
  let best = 'standard', bestD = Infinity;
  for (const id of order) {
    const [lo, hi] = HUMAN_VARIANTS[id].height;
    const mid = (lo + hi) / 2;
    const d = Math.abs(H - mid);
    if (d < bestD) { bestD = d; best = id; }
  }
  return best;
}

function buildFor(shoulderHip) {
  if (shoulderHip == null) return 'standard';
  if (shoulderHip <= 1.12) return 'thin';
  if (shoulderHip >= 1.38) return 'muscular';
  return 'standard';
}

// Phân loại người: lớp cao (theo H) + vóc dáng (theo vai/hông) + cờ tỉ lệ.
// Trả về variantId ghép (vd 'chibi', 'tall-muscular-long-arms') + chi tiết.
export function classifyHumanVariant(proportions) {
  const p = proportions || {};
  const H = p.height ?? 1.8;
  const heightClass = heightClassFor(H);
  let build = buildFor(p.shoulderHip);
  // Chắc nịch: vai rộng + chân ngắn.
  if (p.shoulderHip != null && p.shoulderHip >= 1.32 && p.legRatio != null && p.legRatio <= 0.48) build = 'stocky';
  const flags = [];
  if (p.armSpanRatio != null && p.armSpanRatio >= 1.05) flags.push('long-arms');
  if (p.armSpanRatio != null && p.armSpanRatio <= 0.90) flags.push('short-arms');
  if (p.legRatio != null && p.legRatio >= 0.56) flags.push('long-legs');
  if (p.legRatio != null && p.legRatio <= 0.47) flags.push('short-legs');
  if (p.headUnits != null && p.headUnits <= 5.5) flags.push('big-head');
  if (p.torsoRatio != null && p.torsoRatio >= 0.30) flags.push('long-torso');
  if (p.torsoRatio != null && p.torsoRatio <= 0.23) flags.push('short-torso');
  if (p.neckLenFrac != null && p.neckLenFrac >= 0.10) flags.push('long-neck');
  if (p.neckLenFrac != null && p.neckLenFrac <= 0.02) flags.push('no-neck');
  if (p.bellyDepthFrac != null && p.bellyDepthFrac >= 0.55) flags.push('big-belly');
  if (p.kneeBowFrac != null && p.kneeBowFrac >= 0.03) flags.push('bow-legs');
  if (p.headUnits != null && p.headUnits >= 8.5) flags.push('small-head');
  const parts = [heightClass];
  if (build !== 'standard') parts.push(build);
  parts.push(...flags);
  return { variantId: parts.join('-'), heightClass, build, flags,
    base: HUMAN_VARIANTS[heightClass], label: HUMAN_VARIANTS[heightClass].label };
}

function monsterVariantScore(variant, p) {
  const d = variant.detect || {};
  let passed = 0, total = 0;
  const check = (cond) => { total++; if (cond) passed++; };
  if (d.hornMin != null) check((p.hornScore ?? 0) >= d.hornMin);
  if (d.armorMin != null) check((p.armorScore ?? 0) >= d.armorMin);
  if (d.tailMin != null) check((p.tailScore ?? 0) >= d.tailMin);
  if (d.digitigradeMin != null) check((p.digitigradeScore ?? 0) >= d.digitigradeMin);
  if (d.hunchMin != null) check((p.hunchScore ?? 0) >= d.hunchMin);
  if (d.shoulderHipMin != null) check((p.shoulderHip ?? 0) >= d.shoulderHipMin);
  if (d.shoulderHipMax != null) check((p.shoulderHip ?? 99) <= d.shoulderHipMax);
  if (d.headUnitsMax != null) check((p.headUnits ?? 99) <= d.headUnitsMax);
  if (d.armSpanMin != null) check((p.armSpanRatio ?? 0) >= d.armSpanMin);
  if (d.legRatioMax != null) check((p.legRatio ?? 99) <= d.legRatioMax);
  if (d.neckLenMin != null) check((p.neckLenFrac ?? 0) >= d.neckLenMin);
  if (d.neckLenMax != null) check((p.neckLenFrac ?? 99) <= d.neckLenMax);
  if (d.bellyDepthMin != null) check((p.bellyDepthFrac ?? 0) >= d.bellyDepthMin);
  if (d.headUnitsMin != null) check((p.headUnits ?? 0) >= d.headUnitsMin);
  if (d.kneeBowMin != null) check((p.kneeBowFrac ?? 0) >= d.kneeBowMin);
  return { passed, total, score: total ? passed / total : 0 };
}

export function classifyMonsterVariant(proportions) {
  const p = proportions || {};
  let best = null;
  // Biến thể thêm kiểm TRƯỚC: gù nặng (hunch ≥0.85) phải thắng gù thường
  // (≥0.6) khi cả 2 đều đạt 1/1 — tie giữ lại cái gặp trước.
  for (const v of [...Object.values(BIPED_EXTRA_VARIANTS), ...Object.values(MONSTER_VARIANTS)]) {
    const s = monsterVariantScore(v, p);
    if (!best || s.score > best.score || (s.score === best.score && s.passed > best.passed)) {
      best = { variant: v, ...s };
    }
  }
  return { variantId: best.variant.id, label: best.variant.label, score: best.score,
    passed: best.passed, total: best.total, base: best.variant };
}

// ---------- tư thế nghỉ ----------
// Tay ở đâu khi nghỉ: mean y của 2% verts xa trục giữa nhất (|x-cx|
// lớn nhất — thường là bàn tay/ngón tay). T-pose: tay ngang vai ~0.78H;
// A-pose: ~0.62H; tay xuôi: ~0.50H. Ngưỡng 0.70 / 0.58.
export function detectRestPose(positions, proportions = null) {
  if (!positions || positions.length < 20) return { restPose: 'arms-down', confidence: 'low', reason: 'không đủ verts' };
  const p = proportions && proportions.measured ? proportions : measureBodyProportions(positions);
  if (!p.measured) return { restPose: 'arms-down', confidence: 'low', reason: 'không đo được tỉ lệ' };
  const up = detectUpAxis(positions);
  const pts = canonicalizePositions(positions, up).positions;
  const bb = bboxOfPositions(pts);
  const H = bb.size[1];
  const cx = (bb.min[0] + bb.max[0]) / 2;
  const feetY = bb.min[1];
  const sorted = [...pts].sort((a, b) => Math.abs(b[0] - cx) - Math.abs(a[0] - cx));
  const top = sorted.slice(0, Math.max(20, Math.floor(sorted.length * 0.02)));
  const meanY = top.reduce((s, v) => s + (v[1] - feetY) / H, 0) / top.length;
  // Tay xuôi (0.54H) vs A-pose thật 45° (0.58H): ngưỡng 0.56H tách
  // được 2 trường hợp (ngưỡng cũ 0.58H bỏ sót A-pose thật, ngưỡng
  // 0.50H lại nhận nhầm tay xuôi vì cẳng tay cũng lọt top 2% lateral).
  const restPose = meanY >= 0.70 ? 't-pose' : meanY >= 0.56 ? 'a-pose' : 'arms-down';
  return { restPose, handYFrac: +meanY.toFixed(3),
    confidence: Math.abs(meanY - 0.70) < 0.04 || Math.abs(meanY - 0.56) < 0.04 ? 'medium' : 'high',
    reason: `tay xa nhất ở ${meanY.toFixed(2)}H → ${restPose}` };
}

// ---------- phát hiện dạng cơ thể (HÀM CHÍNH — clip builder dùng hàm này) ----------
// detectBodyForm(positions, opts?) -> {
//   form: 'human' | 'monster-biped' | 'quadruped' | 'unknown',
//   variantId, variantLabel, heightClass, build, flags, restPose,
//   height, upAxis, proportions, scores, reasons[], confidence }
// opts: { bbox } — bbox world (nếu có, dùng cho test quadruped).
// Quy tắc người/thú: Y hệt js/rig-quadruped.js detectQuadruped — thân dài
// hơn cao > 1.2x, hoặc > 1.1x + đủ 4 góc chân gần đất (soidown 1.23x).
// GIỮ ĐỒNG BỘ 2 chỗ này khi đổi ngưỡng (ghi chú ở cả 2 file).
// Quái 2 chân: sừng / đuôi / chân digitigrade / gù (ngưỡng trong bảng);
// giáp chỉ là cờ mềm, không tự nó đổi dạng.
export function detectBodyForm(positions, opts = {}) {
  const reasons = [];
  if (!positions || positions.length < 20) {
    return { form: 'unknown', variantId: null, variantLabel: null, heightClass: null,
      build: null, flags: [], restPose: 'arms-down', height: null, upAxis: 'y',
      proportions: { measured: false }, scores: {}, reasons: ['không có positions'], confidence: 'low' };
  }
  const up = detectUpAxis(positions);
  const canon = canonicalizePositions(positions, up);
  const pts = canon.positions;
  const bb = opts.bbox || bboxOfPositions(pts);
  const H = bb.size[1];
  const W = bb.size[0], D = bb.size[2];
  const length = Math.max(W, D);
  const ratio = length / Math.max(H, 1e-6);
  let quadrants = null;
  {
    const yGround = bb.min[1] + 0.25 * H;
    const cx = (bb.min[0] + bb.max[0]) / 2;
    const cz = (bb.min[2] + bb.max[2]) / 2;
    const quads = new Set();
    for (const p of pts) {
      if (p[1] > yGround) continue;
      quads.add((p[0] >= cx ? 'R' : 'L') + (p[2] >= cz ? 'F' : 'B'));
    }
    quadrants = quads.size;
  }
  const isQuad = ratio > 1.2 || (ratio > 1.1 && quadrants >= 4);
  const proportions = measureBodyProportions(positions);
  const rest = detectRestPose(positions, proportions);
  const scores = { lengthHeightRatio: +ratio.toFixed(2), legQuadrants: quadrants,
    horn: proportions.hornScore ?? 0, tail: proportions.tailScore ?? 0,
    digitigrade: proportions.digitigradeScore ?? 0, hunch: proportions.hunchScore ?? 0,
    armor: proportions.armorScore ?? 0 };
  if (isQuad) {
    reasons.push(`thân dài ${ratio.toFixed(2)}x chiều cao${quadrants >= 4 ? ` + ${quadrants}/4 góc chân gần đất` : ''} → thú 4 chân`);
    return { form: 'quadruped', variantId: 'quadruped', variantLabel: 'Thú 4 chân', heightClass: null,
      build: null, flags: [], restPose: rest.restPose, height: H, upAxis: up.axis,
      proportions, scores, reasons, confidence: 'high' };
  }
  reasons.push(`thân dài ${ratio.toFixed(2)}x cao, ${quadrants}/4 góc chân → không phải thú 4 chân`);
  // Giáp nặng (armorScore ≥ 0.8, sâu thân D/H ≥ 0.65) CŨNG là dấu hiệu
  // quái: monster2 không có sừng/tail/digitigrade/gù đo được (sừng
  // không phát hiện được, gù 0, đuôi 0, digitigrade 0 sau khi sửa hock
  // giả) — chỉ còn giáp 1.0 (D/H 0.73, người chỉ 0.41–0.46). Không có
  // giáp thì monster2 rớt về human/chibi (sai — user xác nhận là quái).
  const monsterish = (proportions.hornScore ?? 0) >= 0.5 || (proportions.tailScore ?? 0) >= 0.5
    || (proportions.digitigradeScore ?? 0) >= 0.5 || (proportions.hunchScore ?? 0) >= 0.6
    || (proportions.armorScore ?? 0) >= 0.8;
  if (monsterish) {
    const m = classifyMonsterVariant(proportions);
    reasons.push(`đặc điểm quái: sừng ${scores.horn}, đuôi ${scores.tail}, digitigrade ${scores.digitigrade}, gù ${scores.hunch}, giáp ${scores.armor} → ${m.label} (${m.passed}/${m.total} dấu hiệu)`);
    return { form: 'monster-biped', variantId: m.variantId, variantLabel: m.label, heightClass: null,
      build: null, flags: [], restPose: rest.restPose, height: H, upAxis: up.axis,
      proportions, scores, reasons, confidence: m.score >= 0.8 ? 'high' : 'medium' };
  }
  const h = classifyHumanVariant(proportions);
  reasons.push(`người: cao ${H.toFixed(2)} m → lớp ${h.heightClass}${h.build !== 'standard' ? `, vóc ${h.build}` : ''}${h.flags.length ? `, ${h.flags.join(', ')}` : ''}`);
  if ((proportions.armorScore ?? 0) >= 0.5) reasons.push(`giáp nặng (sâu thân ${proportions.depthFrac?.toFixed(2)}H) — chưa đủ ngưỡng quái 0.8`);
  return { form: 'human', variantId: h.variantId, variantLabel: h.base.label, heightClass: h.heightClass,
    build: h.build, flags: h.flags, restPose: rest.restPose, height: H, upAxis: up.axis,
    proportions, scores, reasons, confidence: proportions.measured ? 'high' : 'low' };
}

// ---------- đặt khớp theo tỉ lệ (adapted generateRig) ----------
// resolveAdapted(adapted): chuẩn hóa đầu vào adaptation — null/'auto' =
// không thích ứng (đường cũ, bit-identical); chuỗi = id variant trong
// bảng; object tỉ lệ đo được / kết quả detectBodyForm / {variant,
// proportions}. Trả về null hoặc {form, variantId, variant, proportions,
// restPose, heightClass, build, flags, variantLabel}.
function resolveAdapted(adapted) {
  if (adapted == null) return null;
  if (typeof adapted === 'string') {
    if (adapted === 'auto') return null;
    if (adapted === 'quadruped') return { form: 'quadruped', variantId: 'quadruped' };
    if (adapted === 'human') return { form: 'human', variantId: 'standard', variant: HUMAN_VARIANTS.standard, restPose: 'arms-down', variantLabel: 'Người chuẩn' };
    const def = BODY_FORM_DEFINITIONS[adapted];
    if (def) return { form: def.system === 'quadruped' ? 'quadruped' : def.system, variantId: adapted, variant: def, restPose: def.restPose, variantLabel: def.label };
    const base = adapted.split('-')[0];
    if (HUMAN_VARIANTS[base]) return { form: 'human', variantId: adapted, variant: HUMAN_VARIANTS[base], restPose: HUMAN_VARIANTS[base].restPose, variantLabel: HUMAN_VARIANTS[base].label };
    throw new Error('Unknown body variant: ' + adapted);
  }
  if (typeof adapted === 'object') {
    if (adapted.form === 'quadruped') return { form: 'quadruped', variantId: 'quadruped' };
    const proportions = adapted.proportions || (adapted.measured ? adapted : null);
    const variantId = adapted.variantId || adapted.variant || null;
    let variant = null;
    if (typeof variantId === 'string') {
      variant = BODY_FORM_DEFINITIONS[variantId]
        || HUMAN_VARIANTS[variantId.split('-')[0]] || null;
    }
    let form = adapted.form || (variant ? (variant.form || variant.system) : null);
    let vid = variantId, vlabel = adapted.variantLabel || (variant ? variant.label : null);
    if (!variant && proportions && proportions.measured) {
      const monsterish = (proportions.hornScore ?? 0) >= 0.5 || (proportions.tailScore ?? 0) >= 0.5
        || (proportions.digitigradeScore ?? 0) >= 0.5 || (proportions.hunchScore ?? 0) >= 0.6
        || (proportions.armorScore ?? 0) >= 0.8;
      if (monsterish) {
        const m = classifyMonsterVariant(proportions);
        variant = m.base; vid = m.variantId; vlabel = m.label; form = 'monster-biped';
      } else {
        const h = classifyHumanVariant(proportions);
        variant = h.base; vid = h.variantId; vlabel = h.base.label; form = 'human';
      }
    }
    if (!form) form = 'human';
    return { form, variantId: vid, variant, proportions,
      restPose: adapted.restPose || (variant ? variant.restPose : 'arms-down'),
      heightClass: adapted.heightClass || null, build: adapted.build || null,
      flags: adapted.flags || [], variantLabel: vlabel };
  }
  return null;
}

const clampFrac = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Tỉ lệ đặt khớp (phân số theo H) — mặc định = số hiện tại của
// CORE_PLACEMENT/EXPLICIT; variant chỉnh 1 phần; tỉ lệ ĐO ĐƯỢC thắng
// variant (đo thật luôn đúng hơn bảng). Mọi giá trị đều clamp để 1 file
// đo lỗi không đặt khớp ra ngoài cơ thể.
function placementRatios(resolved) {
  const v = resolved.variant || {};
  const vr = v.ratios || {};
  const flags = v.flags || {};
  const p = resolved.proportions && resolved.proportions.measured ? resolved.proportions : null;
  const r = {
    hipY: 0.52, shoulderY: 0.78, chinY: 0.80, headY: 0.90,
    shoulderX: 0.11, hipX: 0.06,
    upperArmLen: 0.161, foreArmLen: 0.149, thighLen: 0.24, calfLen: 0.22,
    footLen: 0.09, headZ: 0, neckZ: 0, hunchZ: 0,
    ankleY: 0.06, ballY: 0.02, toeY: 0.015,
    tail: !!flags.tail, tailLen: 0.20, digitigrade: !!flags.digitigrade,
    hipsLow: flags.hipsLow || 0, restPose: resolved.restPose || 'arms-down',
    bellyZ: 0, kneeBow: 0,
  };
  // Variant: lớp cao đổi đầu/chân/tay qua headUnits/legRatio/armSpanRatio.
  // headY = tâm đầu (≈ 1 - 0.6*headFrac: chuẩn 0.92, chibi 0.85 — khớp
  // với centroid band đầu đo được); chinY ở đây là KHỚP CỔ (đáy cổ, hiện
  // tại 0.80H ở chuẩn), không phải cằm giải phẫu: chinY = headY -
  // 0.55*headFrac - 0.03 (chuẩn 0.82, chibi 0.68 — khớp pinch cổ nv3
  // đo được 0.70-0.73H). Tỉ lệ đo được (pinch/centroid) thắng các công
  // thức này khi có.
  if (vr.headUnits) {
    const headFrac = 1 / vr.headUnits;
    r.headY = 1 - headFrac * 0.6;
    r.chinY = r.headY - headFrac * 0.55 - 0.03;
  }
  if (vr.legRatio) { r.thighLen = vr.legRatio * 0.52; r.calfLen = vr.legRatio * 0.48; }
  if (vr.armSpanRatio) {
    const armLen = 0.31 * vr.armSpanRatio;
    r.upperArmLen = armLen * 0.52; r.foreArmLen = armLen * 0.48;
  }
  if (vr.shoulderHip) {
    r.shoulderX = clampFrac(0.11 * Math.sqrt(vr.shoulderHip / 1.25), 0.08, 0.17);
    r.hipX = clampFrac(0.06 * Math.sqrt(1.25 / vr.shoulderHip), 0.05, 0.10);
  }
  if (vr.torsoRatio) r.shoulderY = r.hipY + vr.torsoRatio;
  // Biến thể 2 chân thêm (chỉ tham số — không rẽ nhánh theo dạng):
  // cổ dài/không cổ (chinY = vai + độ dài cổ), bụng to (đẩy thân trước),
  // chân vòng kiềng (gối xệ ra ngoài).
  if (vr.neckLenFrac != null) {
    r.chinY = clampFrac(r.shoulderY + vr.neckLenFrac, 0.70, 0.92);
    r.headY = clampFrac(r.headY + (vr.neckLenFrac - 0.02) * 0.5, 0.82, 0.95);
  }
  if (vr.bellyFrac) { r.bellyZ = vr.bellyFrac; r.hipX = clampFrac(r.hipX + vr.bellyFrac * 0.5, 0.05, 0.12); }
  if (vr.kneeBowFrac) r.kneeBow = vr.kneeBowFrac;
  // Đo thật thắng variant (clamp từng cái).
  if (p) {
    if (p.shoulderYFrac != null) r.shoulderY = clampFrac(p.shoulderYFrac, 0.70, 0.84);
    if (p.hipYFrac != null) r.hipY = clampFrac(p.hipYFrac, 0.45, 0.58);
    if (p.chinYFrac != null) r.chinY = clampFrac(p.chinYFrac, 0.74, 0.86);
    if (p.headCenterYFrac != null) r.headY = clampFrac(p.headCenterYFrac, 0.82, 0.94);
    if (p.headCenterZFrac != null) r.headZ = clampFrac(p.headCenterZFrac, 0, 0.15);
    if (p.shoulderHip != null) {
      r.shoulderX = clampFrac(0.11 * Math.sqrt(p.shoulderHip / 1.25), 0.08, 0.17);
      r.hipX = clampFrac(0.06 * Math.sqrt(1.25 / p.shoulderHip), 0.05, 0.10);
    }
    if (p.armLenFrac != null) {
      const armLen = clampFrac(p.armLenFrac, 0.22, 0.58);
      r.upperArmLen = armLen * 0.52; r.foreArmLen = armLen * 0.48;
    }
    if (p.armZHandFrac != null) r.handZ = clampFrac(p.armZHandFrac, -0.05, 0.12);
    if (p.legLenFrac != null) {
      const legLen = clampFrac(p.legLenFrac, 0.30, 0.58);
      r.thighLen = legLen * 0.52; r.calfLen = legLen * 0.48;
    }
    if (p.footLenFrac != null) r.footLen = clampFrac(p.footLenFrac, 0.05, 0.20);
    if (p.hunchFrac != null) r.hunchZ = Math.max(r.hunchZ, Math.min(0.10, p.hunchFrac * 0.8));
    if (p.bellyDepthFrac != null && p.bellyDepthFrac >= 0.55) {
      r.bellyZ = Math.min(0.08, (p.bellyDepthFrac - 0.45) * 0.5);
      r.hipX = clampFrac(r.hipX + r.bellyZ * 0.5, 0.05, 0.12);
    }
    if (p.kneeBowFrac != null && p.kneeBowFrac >= 0.03) r.kneeBow = clampFrac(p.kneeBowFrac, 0, 0.08);
    if (p.tailScore != null && p.tailScore >= 0.5) {
      r.tail = true;
      r.tailLen = p.tailLenFrac != null ? clampFrac(p.tailLenFrac, 0.12, 0.45) : 0.20;
    }
  }
  // Digitigrade: hock cao — áp dụng cả khi chỉ có variant (không đo
  // được). Trước đây nhánh này nằm trong `if (p)` nên rig theo định nghĩa
  // (generateRigFromDefinition('digitigrade')) vẫn đặt cổ chân ở 0.06H
  // như người dù cờ digitigrade đã bật — test-multiform phát hiện.
  if ((p && (p.digitigradeScore ?? 0) >= 0.5) || flags.digitigrade || r.digitigrade) {
    r.digitigrade = true;
    r.ankleY = (p && p.hockYFrac != null) ? clampFrac(p.hockYFrac, 0.10, 0.30) : 0.20;
    r.ballY = r.ankleY * 0.45;
    r.footLen = Math.max(r.footLen, 0.12);
  } else if (p && p.ankleYFrac != null) {
    r.ankleY = clampFrac(p.ankleYFrac, 0.02, 0.12);
    r.ankleYMeasured = true;
    r.ballY = Math.max(0.01, r.ankleY * 0.35);
  }
  if (flags.hunch) r.hunchZ = Math.max(r.hunchZ, flags.hunch);
  if (r.hunchZ > 0) r.headZ = Math.max(r.headZ, r.hunchZ);
  r.neckZ = r.hunchZ * 0.9;
  if (r.hipsLow) r.hipY = clampFrac(r.hipY - r.hipsLow, 0.42, 0.58);
  // Chuỗi tay theo hướng đo thật (vai → centroid bàn tay) khi có — tay
  // boss1 nghiêng 57° dưới ngang, nằm giữa A-pose (45°) và tay xuôi
  // (69°); khi không đo được thì dùng bucket theo tư thế nghỉ.
  const dir = p && p.armDirFrac ? [p.armDirFrac[0], p.armDirFrac[1]]
    : r.restPose === 't-pose' ? [1, 0] : r.restPose === 'a-pose' ? [0.7071, -0.7071] : [0.355, -0.935];
  r.armDir = dir;
  return r;
}

function adaptedCorePositions(ratios, height) {
  const H = height, r = ratios;
  const spineT = (f) => r.hipY + f * (r.shoulderY - r.hipY);
  const hz = (f) => r.hunchZ * f;
  // Bụng to đẩy cột thân về trước, mạnh nhất ở giữa thân (sin), 0 ở
  // hông/vai — không đổi hông/vai, chỉ cong thân trước.
  const bz = (f) => (r.bellyZ || 0) * Math.sin(Math.PI * f);
  const armStart = (s) => [s * (r.shoulderX + 0.05), r.shoulderY - 0.02, hz(0.9)];
  const elbow = (s) => {
    const a = armStart(s);
    return [a[0] + s * r.armDir[0] * r.upperArmLen, a[1] + r.armDir[1] * r.upperArmLen, a[2]];
  };
  const wrist = (s) => {
    const e = elbow(s);
    // Cổ tay ở z đo thật của bàn tay (tay chibi/monster chĩa về trước);
    // khuỷu giữ z hunch (không đo được z khuỷu sạch — giáp lưng nhiễu).
    return [e[0] + s * r.armDir[0] * r.foreArmLen, e[1] + r.armDir[1] * r.foreArmLen, r.handZ != null ? r.handZ : e[2]];
  };
  const hipY = r.hipY, kneeY = hipY - r.thighLen;
  // Cổ chân: digitigrade dùng hock đo được; người dùng gót đo được (nếu
  // có) nếu không thì hipY - thighLen - calfLen (khớp với mặc định cũ).
  const ankleY = r.digitigrade ? r.ankleY : (r.ankleYMeasured ? r.ankleY : hipY - r.thighLen - r.calfLen);
  const pos = {
    Hips: [0, hipY, 0],
    Spine: [0, spineT(0.31), hz(0.31) + bz(0.31)],
    Spine1: [0, spineT(0.62), hz(0.62) + bz(0.62)],
    Spine2: [0, spineT(0.85), hz(0.85) + bz(0.85)],
    Neck: [0, r.chinY, r.neckZ],
    Head: [0, r.headY, r.headZ],
    LeftShoulder: [r.shoulderX, r.shoulderY, hz(0.9)],
    RightShoulder: [-r.shoulderX, r.shoulderY, hz(0.9)],
    LeftArm: armStart(1), RightArm: armStart(-1),
    LeftForeArm: elbow(1), RightForeArm: elbow(-1),
    LeftHand: wrist(1), RightHand: wrist(-1),
    LeftUpLeg: [r.hipX, hipY - 0.02, 0], RightUpLeg: [-r.hipX, hipY - 0.02, 0],
    LeftLeg: [r.hipX + 0.01 + (r.kneeBow || 0), kneeY, 0], RightLeg: [-(r.hipX + 0.01 + (r.kneeBow || 0)), kneeY, 0],
    LeftFoot: [r.hipX, ankleY, 0.01], RightFoot: [-r.hipX, ankleY, 0.01],
    LeftToeBase: [r.hipX, r.toeY, r.footLen], RightToeBase: [-r.hipX, r.toeY, r.footLen],
  };
  const out = {};
  for (const [k, v] of Object.entries(pos)) out[k] = [v[0] * H, v[1] * H, v[2] * H];
  out._chain = { elbowL: elbow(1), elbowR: elbow(-1), wristL: wrist(1), wristR: wrist(-1),
    kneeY, ankleY, shoulderY: r.shoulderY, hipY: r.hipY };
  return out;
}

// placedPos() cho đường thích ứng: cùng cấu trúc nhưng tính từ ratios
// (đầu/cổ theo chinY/headY đo được, chuỗi bàn chân theo ankleY/footLen,
// ngón tay theo cổ tay, twist theo anchor thật). Đường mặc định KHÔNG
// dùng hàm này nên số cũ không đổi.
function placedPosAdapted(name, height, ratios) {
  const H = height, r = ratios;
  const chain = adaptedCorePositions(ratios, 1)._chain;
  const spineT = (f) => r.hipY + f * (r.shoulderY - r.hipY);
  const hz = (f) => r.hunchZ * f;
  const headSpan = Math.max(0.02, r.headY - r.chinY);
  const EX = {
    Chest: [0, spineT(0.77), hz(0.77) + (r.bellyZ || 0) * 0.9],
    UpperChest: [0, spineT(0.92), hz(0.92) + (r.bellyZ || 0) * 0.5],
    Neck01: [0, r.chinY, r.neckZ],
    Neck02: [0, r.chinY + 0.4 * headSpan, r.neckZ + 0.4 * (r.headZ - r.neckZ)],
    Neck03: [0, r.chinY + 0.7 * headSpan, r.neckZ + 0.7 * (r.headZ - r.neckZ)],
    Spine03: [0, spineT(0.654), hz(0.654) + (r.bellyZ || 0) * Math.sin(Math.PI * 0.654)],
    Spine04: [0, spineT(0.692), hz(0.692) + (r.bellyZ || 0) * Math.sin(Math.PI * 0.692)],
    Spine05: [0, spineT(0.731), hz(0.731) + (r.bellyZ || 0) * Math.sin(Math.PI * 0.731)],
    CenterOfMass: [0, r.hipY + 0.01, 0.01],
    IKHandRoot: [0, chain.wristL[1], 0],
    IKFootRoot: [0, 0.03, 0.02],
    Interaction: [0, r.hipY, 0.05 + (r.bellyZ || 0)],
    Jaw: [0, r.chinY + 0.55 * headSpan, 0.02],
    Tongue: [0, r.chinY + 0.62 * headSpan, 0.04],
  };
  if (EX[name]) { const [x, y, z] = EX[name]; return [x * H, y * H, z * H]; }
  if (name === 'LeftEye' || name === 'RightEye') {
    const s = name === 'LeftEye' ? 1 : -1;
    return [0.03 * s * H, r.headY * H, 0.04 * H];
  }
  if (name === 'Tail01') return [0, (r.hipY - 0.01) * H, -(0.08 + r.tailLen * 0.15) * H];
  if (name === 'Tail02') return [0, (r.hipY - 0.03) * H, -(0.08 + r.tailLen * 0.55) * H];
  if (name === 'Tail03') return [0, (r.hipY - 0.06) * H, -(0.08 + r.tailLen) * H];
  const side = name.match(/^([A-Za-z]+)_(L|R)$/);
  if (side) {
    const s = side[2] === 'R' ? -1 : 1;
    const wristX = Math.abs(chain.wristL[0]), wristY = chain.wristL[1];
    const elbowX = Math.abs(chain.elbowL[0]), elbowY = chain.elbowL[1];
    const kneeY = chain.kneeY, ankleY = chain.ankleY;
    const SIDE = {
      Talus: [r.hipX, r.ankleY - 0.005, 0.01],
      Calcaneus: [r.hipX, r.ankleY - 0.02, -0.03],
      MidFoot: [r.hipX, (r.ankleY + r.toeY) / 2, r.footLen * 0.33],
      Ball: [r.hipX, r.ballY, r.footLen * 0.66],
      ToeTip: [r.hipX, r.toeY, r.footLen * 1.4],
      Heel: [r.hipX, r.ankleY - 0.03, -0.045],
      Ankle: [r.hipX, r.ankleY + 0.005, 0.01],
      IKFoot: [r.hipX, r.ballY + 0.01, r.footLen * 0.4],
      Palm: [wristX, wristY - 0.005, 0.01],
      Wrist: [wristX - 0.005, wristY + 0.015, 0],
      Elbow: [elbowX, elbowY + 0.005, 0.01],
      Knee: [r.hipX + (r.kneeBow || 0), kneeY + 0.005, 0.01],
      Weapon: [wristX + 0.01, wristY - 0.025, 0.03],
      IKHand: [wristX, wristY, 0.03],
      Eye: [0.03, r.headY, 0.04],
      Brow: [0.03, r.headY + 0.025, 0.035],
      Cheek: [0.045, r.chinY + 0.75 * headSpan, 0.03],
      MouthCorner: [0.02, r.chinY + 0.55 * headSpan, 0.035],
      EyelidUpper: [0.03, r.headY + 0.008, 0.045],
      EyelidLower: [0.03, r.headY - 0.008, 0.045],
    };
    if (SIDE[side[1]]) {
      const [x, y, z] = SIDE[side[1]];
      return [x * s * H, y * H, z * H];
    }
  }
  let m = name.match(/^(Thumb|Index|Middle|Ring|Pinky)(01|02|03)_(L|R)$/);
  let finger, seg, s;
  if (m) { [, finger, seg, s] = m; seg = parseInt(seg, 10); }
  else if ((m = name.match(/^(Thumb|Index|Middle|Ring|Pinky)Tip_(L|R)$/))) { [, finger, s] = m; seg = 4; }
  else if ((m = name.match(/^(Left|Right)Hand(Thumb|Index|Middle|Ring|Pinky)1$/))) { [, s, finger] = m; s = s === 'Left' ? 'L' : 'R'; seg = 1; }
  if (finger) {
    const sign = s === 'R' ? -1 : 1;
    const f = FINGERS[finger];
    const wristX = Math.abs(chain.wristL[0]), wristY = chain.wristL[1];
    return [
      (wristX + (f.dx + f.drift * (seg - 1)) * sign) * H,
      (wristY - 0.02 - f.step * (seg - 1)) * H,
      (f.z + 0.002 * (seg - 1)) * H,
    ];
  }
  m = name.match(/^(UpperArm|ForeArm|Thigh|Calf)Twist(02)?_(L|R)$/);
  if (m) {
    const [, limb, two, lr] = m;
    const sign = lr === 'R' ? -1 : 1;
    const t = two ? 0.75 : 0.25;
    const aL = { UpperArm: [r.shoulderX + 0.05, r.shoulderY - 0.02, 0], ForeArm: [Math.abs(chain.elbowL[0]), chain.elbowL[1], 0],
      Thigh: [r.hipX, r.hipY - 0.02, 0], Calf: [r.hipX, chain.kneeY, 0] }[limb];
    const bL = { UpperArm: [Math.abs(chain.elbowL[0]), chain.elbowL[1], 0], ForeArm: [Math.abs(chain.wristL[0]), chain.wristL[1], 0],
      Thigh: [r.hipX, chain.kneeY, 0], Calf: [r.hipX, chain.ankleY, 0] }[limb];
    return [0, 1, 2].map((i) => (aL[i] + (bL[i] - aL[i]) * t) * (i === 0 ? sign * H : H));
  }
  m = name.match(/^ShoulderTwist_(L|R)$/);
  if (m) {
    const sign = m[1] === 'R' ? -1 : 1;
    const ax = r.shoulderX, ay = r.shoulderY;
    const bx = r.shoulderX + 0.05, by = r.shoulderY - 0.02;
    return [(ax + (bx - ax) * 0.5) * sign * H, (ay + (by - ay) * 0.5) * H, 0];
  }
  return null;
}

function generateRigAdapted(profile, profileId, height, resolved, opts) {
  const ratios = placementRatios(resolved);
  const pos = adaptedCorePositions(ratios, height);
  const joints = profile.bones.map((name) => {
    let p = pos[name];
    if (!p) p = placedPosAdapted(name, height, ratios);
    if (!p && RIG_ALIAS[name]) p = pos[RIG_ALIAS[name]];
    if (!p) p = fallbackJointPos(name, height);
    return { name, parent: parentOf(name, profileId), position: [...p] };
  });
  const extraJoints = [];
  if (ratios.tail) {
    for (const tn of ['Tail01', 'Tail02', 'Tail03']) {
      const p = placedPosAdapted(tn, height, ratios);
      joints.push({ name: tn, parent: parentOf(tn, profileId), position: [...p] });
      extraJoints.push(tn);
    }
  }
  return {
    profile: profileId, label: profile.label, jointCount: joints.length, height, joints,
    variant: resolved.variantId || null,
    variantLabel: resolved.variantLabel || (resolved.variant ? resolved.variant.label : null),
    form: resolved.form, restPose: ratios.restPose,
    adapted: {
      source: resolved.proportions && resolved.proportions.measured ? 'measured' : 'variant',
      heightClass: resolved.heightClass || null, build: resolved.build || null,
      flags: resolved.flags || [], tail: ratios.tail, digitigrade: ratios.digitigrade,
      hunchZ: +ratios.hunchZ.toFixed(3),
    },
    proportions: resolved.proportions || null, extraJoints,
  };
}

// ---------- rig theo định nghĩa (generateRigFromDefinition) ----------
// Engine chung đọc định nghĩa từ js/body-forms.js; dispatch DUY NHẤT theo
// def.kind (cơ chế thật sự khác nhau), không rẽ nhánh theo từng dạng.
// 'biped'/'winged'/'four-armed' tái dùng generateRigAdapted (vị trí khớp
// theo tỉ lệ định nghĩa); 'snake'/'spider'/'floating'/'centaur' là cơ chế
// khác thật sự (chuỗi đốt sống, 8 chân, không chân, thân lai) nên có
// builder riêng, vẫn đọc tham số từ định nghĩa (spineSegments, limbs,
// centaur{...}). 'quadruped' ủy quyền cho module đã đăng ký (guard khi
// chưa có — xem registerBodyForm).
import { generateQuadrupedRig } from './rig-quadruped.js';

export function generateRigFromDefinition(defId, height = 1.0, measurements = null, profileId = 'standard64') {
  const def = typeof defId === 'string' ? getBodyFormDefinition(defId) : defId;
  if (!def) throw new Error('Unknown body form definition: ' + defId);
  const H = height;
  const resolved = { form: def.system, variantId: def.id, variant: def, restPose: def.restPose,
    proportions: measurements && measurements.measured ? measurements : null, variantLabel: def.label };
  switch (def.kind) {
    case 'biped': {
      const profile = PROFILES[profileId];
      if (!profile) throw new Error('Unknown profile: ' + profileId);
      return generateRigAdapted(profile, profileId, H, resolved, {});
    }
    case 'winged':
    case 'four-armed': {
      const profile = PROFILES[profileId];
      if (!profile) throw new Error('Unknown profile: ' + profileId);
      const rig = generateRigAdapted(profile, profileId, H, resolved, {});
      const extras = buildExtraChains(def, rig, H);
      rig.joints.push(...extras.joints);
      rig.extraJoints.push(...extras.names);
      rig.jointCount = rig.joints.length;
      rig.kind = def.kind;
      return rig;
    }
    case 'quadruped': {
      const registered = getBodyForm('quadruped');
      if (registered && typeof registered.buildRig === 'function') {
        return registered.buildRig(measurements || { height: H });
      }
      throw new Error('quadruped-no-module: chưa có module thú 4 chân đăng ký qua registerBodyForm(). Xem js/rig-quadruped.js để đăng ký (adapter 5 dòng trong báo cáo).');
    }
    case 'snake': return buildSnakeRig(def, H, resolved);
    case 'spider': return buildSpiderRig(def, H, resolved);
    case 'floating': return buildFloatingRig(def, H, resolved);
    case 'centaur': return buildCentaurRig(def, H, resolved);
    default: throw new Error('Unsupported body form kind: ' + def.kind);
  }
}

function _defRigResult(def, H, joints, resolved, extraJoints = []) {
  return {
    profile: def.profile, label: def.label, jointCount: joints.length, height: H, joints,
    variant: def.id, variantLabel: def.label, form: def.system, restPose: def.restPose,
    kind: def.kind,
    adapted: { source: resolved.proportions ? 'measured' : 'variant',
      heightClass: null, build: null, flags: [], tail: !!def.tail, digitigrade: false, hunchZ: 0 },
    proportions: resolved.proportions || null, extraJoints,
  };
}

// Chuỗi khớp thêm cho 'winged' (cánh = chi riêng: vai cánh–khuỷu cánh–
// đầu cánh) và 'four-armed' (cặp vai thứ 2 dưới cặp trên 0.12H).
function buildExtraChains(def, rig, H) {
  const byName = (n) => rig.joints.find((j) => j.name === n);
  const joints = [], names = [];
  const add = (name, parent, x, y, z) => { joints.push({ name, parent, position: [x, y, z] }); names.push(name); };
  const ratios = placementRatios({ variant: def, restPose: def.restPose, proportions: null });
  for (const s of [1, -1]) {
    const suf = s === 1 ? '_L' : '_R';
    if (def.wings) {
      const sh = byName(s === 1 ? 'LeftShoulder' : 'RightShoulder');
      const sx = sh ? sh.position[0] : s * 0.11 * H, sy = sh ? sh.position[1] : 0.78 * H;
      const span = (def.wings.spanFrac || 1.6) * H;
      add('WingRoot' + suf, s === 1 ? 'LeftShoulder' : 'RightShoulder', sx, sy, -0.06 * H);
      add('WingMid' + suf, 'WingRoot' + suf, sx + s * 0.40 * H, sy + 0.05 * H, -0.12 * H);
      add('WingTip' + suf, 'WingMid' + suf, s * span / 2, sy + 0.10 * H, -0.10 * H);
    }
    if (def.limbs && def.limbs.armPairs >= 2) {
      const sh2x = s * (ratios.shoulderX + 0.05) * H, sh2y = (ratios.shoulderY - 0.12) * H;
      const d = ratios.armDir, ua = ratios.upperArmLen * 0.9 * H, fa = ratios.foreArmLen * 0.9 * H;
      add('Shoulder2' + suf, 'Chest', sh2x, sh2y, 0);
      add('UpperArm2' + suf, 'Shoulder2' + suf, sh2x + s * d[0] * ua, sh2y + d[1] * ua, 0);
      add('ForeArm2' + suf, 'UpperArm2' + suf, sh2x + s * d[0] * (ua + fa), sh2y + d[1] * (ua + fa), 0);
      add('Hand2' + suf, 'ForeArm2' + suf, sh2x + s * d[0] * (ua + fa), sh2y + d[1] * (ua + fa) - 0.02 * H, 0);
    }
  }
  return { joints, names };
}

// Rắn: thân dài KHÔNG CHÂN — chuỗi spineSegments đốt sống nằm ngang
// (trục z: đuôi sau → đầu trước), đầu ngẩng lên ở 30% cuối thân.
function buildSnakeRig(def, H, resolved) {
  const S = def.spineSegments || 12;
  const L = (def.ratios.bodyLengthFrac || 0.90) * H;
  const names = [];
  for (let i = 0; i < S; i++) {
    names.push(i === 0 ? 'Tail01' : i === S - 1 ? 'Head' : i === S - 2 ? 'Neck' : 'Spine' + String(i).padStart(2, '0'));
  }
  const joints = names.map((name, i) => {
    const t = S === 1 ? 0 : i / (S - 1);
    const z = (-0.45 + 0.9 * t) * L;
    const rise = t > 0.7 ? Math.pow((t - 0.7) / 0.3, 2) * 0.25 * H : 0;
    return { name, parent: i === 0 ? null : names[i - 1], position: [0, 0.05 * H + rise, z] };
  });
  return _defRigResult(def, H, joints, resolved);
}

// Nhện: 8 chân (4 cặp) + thân ngang (Thorax/Head/Abdomen). Mỗi chân 4
// khớp: Coxa–Femur–Tibia–Tarsus; bàn chân chạm đất (y ≈ 0.01H).
function buildSpiderRig(def, H, resolved) {
  const pairs = (def.limbs && def.limbs.legPairs) || 4;
  const joints = [];
  const add = (name, parent, x, y, z) => joints.push({ name, parent, position: [x, y, z] });
  add('Thorax', null, 0, 0.30 * H, 0);
  add('Head', 'Thorax', 0, 0.32 * H, 0.22 * H);
  add('Abdomen', 'Thorax', 0, 0.28 * H, -0.22 * H);
  for (let k = 0; k < pairs; k++) {
    const t = pairs === 1 ? 0 : k / (pairs - 1);
    const z = (0.18 - 0.36 * t) * H;
    for (const s of [1, -1]) {
      const suf = s === 1 ? '_L' : '_R';
      const base = 'Leg' + (k + 1);
      add(base + 'Coxa' + suf, 'Thorax', s * 0.08 * H, 0.28 * H, z);
      add(base + 'Femur' + suf, base + 'Coxa' + suf, s * 0.22 * H, 0.34 * H, z);
      add(base + 'Tibia' + suf, base + 'Femur' + suf, s * 0.30 * H, 0.18 * H, z + 0.02 * H);
      add(base + 'Tarsus' + suf, base + 'Tibia' + suf, s * 0.34 * H, 0.01 * H, z + 0.04 * H);
    }
  }
  return _defRigResult(def, H, joints, resolved);
}

// Ma bay: phần trên cơ thể người (hông–đầu–tay) + HoverRoot, KHÔNG khớp
// chân. Test Rig bỏ qua kiểm tra chân chạm đất với dạng này (feetMinY
// = null trong js/testrig-measure.js).
function buildFloatingRig(def, H, resolved) {
  const ratios = placementRatios({ variant: def, restPose: def.restPose, proportions: null });
  const pos = adaptedCorePositions(ratios, H);
  const parents = { Hips: 'HoverRoot', Spine: 'Hips', Spine1: 'Spine', Spine2: 'Spine1',
    Neck: 'Spine2', Head: 'Neck', LeftShoulder: 'Spine2', RightShoulder: 'Spine2',
    LeftArm: 'LeftShoulder', RightArm: 'RightShoulder',
    LeftForeArm: 'LeftArm', RightForeArm: 'RightArm',
    LeftHand: 'LeftForeArm', RightHand: 'RightForeArm' };
  const joints = [{ name: 'HoverRoot', parent: null, position: [0, ratios.hipY * H, 0] }];
  for (const n of Object.keys(parents)) {
    joints.push({ name: n, parent: parents[n], position: [...pos[n]] });
  }
  return _defRigResult(def, H, joints, resolved);
}

// Nhân mã: nền thú 4 chân (js/rig-quadruped.js, BỎ đầu/ngựa — cổ ngựa
// và đầu ngựa không tồn tại trên nhân mã) + thân người ghép trên Chest
// ngựa (TorsoSpine–TorsoChest–TorsoNeck–TorsoHead + 2 tay). Đỉnh đầu
// người ≈ H (chiều cao tổng).
function buildCentaurRig(def, H, resolved) {
  const c = def.centaur || { horseHeightFrac: 0.50, horseLengthFrac: 0.64, torsoHeightFrac: 0.45 };
  const horseH = c.horseHeightFrac * H, horseL = c.horseLengthFrac * H, horseW = 0.18 * H;
  const base = generateQuadrupedRig(horseH, horseL, horseW);
  const joints = base.joints
    .filter((j) => j.name !== 'Neck' && j.name !== 'Head')
    .map((j) => ({ name: j.name, parent: j.parent, position: [...j.position] }));
  const chest = base.joints.find((j) => j.name === 'Chest');
  const backY = chest ? chest.position[1] : 0.58 * horseH;
  const backZ = chest ? chest.position[2] : 0.35 * horseL;
  const T = c.torsoHeightFrac * H; // chiều cao thân người trên lưng ngựa
  const ratios = placementRatios({ variant: def, restPose: def.restPose, proportions: null });
  const add = (name, parent, x, y, z) => joints.push({ name, parent, position: [x, y, z] });
  add('TorsoSpine', 'Chest', 0, backY + 0.15 * T, backZ);
  add('TorsoChest', 'TorsoSpine', 0, backY + 0.45 * T, backZ);
  add('TorsoNeck', 'TorsoChest', 0, backY + 0.72 * T, backZ);
  add('TorsoHead', 'TorsoNeck', 0, backY + 0.92 * T, backZ);
  for (const s of [1, -1]) {
    const suf = s === 1 ? '_L' : '_R';
    const shx = s * (ratios.shoulderX + 0.05) * H, shy = backY + 0.45 * T;
    const d = ratios.armDir, ua = ratios.upperArmLen * H, fa = ratios.foreArmLen * H;
    add('TorsoShoulder' + suf, 'TorsoChest', shx, shy, backZ);
    add('TorsoUpperArm' + suf, 'TorsoShoulder' + suf, shx + s * d[0] * ua, shy + d[1] * ua, backZ);
    add('TorsoForeArm' + suf, 'TorsoUpperArm' + suf, shx + s * d[0] * (ua + fa), shy + d[1] * (ua + fa), backZ);
    add('TorsoHand' + suf, 'TorsoForeArm' + suf, shx + s * d[0] * (ua + fa), shy + d[1] * (ua + fa) - 0.02 * H, backZ);
  }
  return _defRigResult(def, H, joints, resolved);
}

// ---------- cầu nối dropdown (session override) ----------
import { setBodyFormOverride, getBodyFormOverride, BODY_FORM_OPTIONS } from './body-forms.js';
export { setBodyFormOverride, getBodyFormOverride, BODY_FORM_OPTIONS };
import { registerBodyForm, getBodyForm, listBodyForms, unregisterBodyForm, detectRegisteredForm } from './body-forms.js';
export { registerBodyForm, getBodyForm, listBodyForms, unregisterBodyForm, detectRegisteredForm };
// ---------- nhận diện nguồn rig (file đã rig sẵn) ----------
// Dùng tên xương để biết file đến từ đâu — Mixamo 41 / Standard 64 /
// Basic 35 (Blender tay 21 là tập con của Basic 35) / ARP (snake_case +
// control c_*) / UniRig 34-46 (bone_0..bone_N: KHÔNG có tên vai trò,
// phải map theo VỊ TRÍ — xem geometricRoleMap).
const MIXAMO_CORE = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head',
  'LeftShoulder', 'RightShoulder', 'LeftArm', 'RightArm', 'LeftForeArm', 'RightForeArm',
  'LeftHand', 'RightHand', 'LeftUpLeg', 'RightUpLeg', 'LeftLeg', 'RightLeg',
  'LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase'];
export function detectRigSource(boneNames) {
  const names = (boneNames || []).map(String);
  const n = names.length;
  if (!n) return { source: 'unknown', joints: 0, confidence: 'low', detail: 'no bones' };
  const strip = (s) => s.replace(/^mixamorig:?/, '');
  const stripped = names.map(strip);
  const set = new Set(stripped);
  if (names.every((b) => /^bone_\d+$/.test(b))) {
    return { source: 'unirig', joints: n, confidence: 'high',
      detail: `UniRig-style numeric bones bone_0..bone_${n - 1} — roles must be assigned by POSITION, not by name (see geometricRoleMap)` };
  }
  const mixamoHits = MIXAMO_CORE.filter((b) => set.has(b)).length;
  const hasFingers = stripped.some((b) => /Thumb|Index|Middle|Ring|Pinky/.test(b));
  const isMixamo = names.some((b) => /^mixamorig:?/.test(b)) || mixamoHits >= 15;
  if (isMixamo && (n >= 30 || hasFingers)) return { source: 'mixamo', joints: n, confidence: mixamoHits >= 15 ? 'high' : 'medium', detail: `${mixamoHits}/${MIXAMO_CORE.length} Mixamo core bones` };
  // Rig Blender tay 21 dùng ĐÚNG tên Mixamo (Hips/Spine1/LeftArm…)
  // nhưng không có ngón tay và chỉ có 21 xương — không phải Mixamo 41.
  // Rơi xuống nhánh basic35 bên dưới (basicHits === n) thay vì nhận
  // nhầm là mixamo; clip builder nhờ đó không chờ ngón tay/toe Mixamo.
  const std = new Set(PROFILES.standard64.bones);
  const stdHits = stripped.filter((b) => std.has(b)).length;
  if (stdHits >= 40) return { source: 'standard64', joints: n, confidence: 'high', detail: `${stdHits} Standard 64 names` };
  const basic = new Set(PROFILES.basic35.bones);
  const basicHits = stripped.filter((b) => basic.has(b)).length;
  if (basicHits >= 15 && basicHits === n) return { source: 'basic35', joints: n, confidence: 'high', detail: `${basicHits} Basic 35 names (Blender manual ${n} bones)` };
  const arpHits = stripped.filter((b) => /^[a-z]+(_[a-z0-9]+)+$/.test(b) || b.startsWith('c_')).length;
  if (arpHits >= 15) return { source: 'arp', joints: n, confidence: 'medium', detail: `${arpHits} snake_case / c_ control names (Auto-Rig Pro style)` };
  return { source: 'unknown', joints: n, confidence: 'low',
    detail: `closest: mixamo ${mixamoHits}/${MIXAMO_CORE.length}, standard64 ${stdHits}, basic35 ${basicHits}` };
}

// ---------- map vai trò theo TÊN (alias chung) rồi VỊ TRÍ ----------
// Hai bước, cùng bảng 23 vai trò của js/mapping.js (ROLES):
//  (0) tên — autoMap với alias chung (Mixamo/Standard/ARP/Blender…).
//      Rig xương số (bone_0..N) cho 0/23 ở bước này.
//  (1) vị trí — đi bộ chuỗi khớp từ neo giải phẫu (vai ±0.11H, 0.78H;
//      hông ±0.06H, 0.50H) cho các vai trò còn thiếu.
// joints: [{name, position}] (cùng frame, feet y≈minY).
// opts.children: cây xương {cha: [con]} (object hoặc Map, ví dụ từ GLB
// skin) — chuỗi tay/chân đi theo con duy nhất thì chính xác tuyệt đối;
// không có thì đi bộ hình học có hướng (tay ra ngoài, chân đi xuống).
// Trả về map 23 vai trò như js/mapping.js autoMap.
export function geometricRoleMap(joints, opts = {}) {
  const list = (joints || []).map((j) => ({ name: j.name, position: [...j.position] }));
  const roleIds = ROLES.map((r) => r.id);
  const map = {};
  const unmapped = [];
  if (list.length < 10) return { map, mapped: 0, total: roleIds.length, coverage: 0, method: 'name-alias+position-chain-walk', unmapped: ['too-few-joints'], detail: 'need >= 10 joints' };
  let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity;
  for (const j of list) {
    if (j.position[1] < minY) minY = j.position[1];
    if (j.position[1] > maxY) maxY = j.position[1];
    if (j.position[0] < minX) minX = j.position[0];
    if (j.position[0] > maxX) maxX = j.position[0];
  }
  const H = Math.max(maxY - minY, 1e-6);
  const cx = (minX + maxX) / 2;
  const cy = (v) => (v - minY) / H;
  const used = new Set();
  const take = (role, joint) => { if (joint) { map[role] = joint.name; used.add(joint.name); } };
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const byName = new Map(list.map((j) => [j.name, j]));
  const nearestTo = (pt, pred) => {
    let best = null, bestD = Infinity;
    for (const j of list) {
      if (used.has(j.name) || (pred && !pred(j))) continue;
      const d = dist(j.position, pt);
      if (d < bestD) { bestD = d; best = j; }
    }
    return best;
  };
  // Bước 0 — tên (alias chung js/mapping.js).
  const nameMapped = autoMap(list.map((j) => j.name));
  for (const role of roleIds) {
    const bone = nameMapped.map[role];
    if (bone && byName.has(bone)) take(role, byName.get(bone));
  }
  // Đầu = khớp cao nhất; cổ = khớp gần nhất dưới đầu; hông = gần
  // (cx, 0.52H); cột sống = các khớp giữa hông và cổ theo Y, GẦN TRỤC
  // GIỮA (|x-cx| < 0.10H) — trước đây xương tay (boss bone_7/bone_23
  // ở y 0.54H) lọt vào cột sống, chiếm mất vai và làm mất tay phải.
  const head = [...list].sort((a, b) => b.position[1] - a.position[1])[0];
  if (!map.head) take('head', head);
  const neck = nearestTo([cx, head.position[1] - 0.08 * H, head.position[2]], (j) => j.position[1] < head.position[1] && j.position[1] > head.position[1] - 0.20 * H);
  if (!map.neck) take('neck', neck);
  const hips = nearestTo([cx, minY + 0.52 * H, head.position[2]], (j) => Math.abs(cy(j.position[1]) - 0.52) < 0.15);
  if (!map.hips) take('hips', hips);
  const spineCands = list.filter((j) => !used.has(j.name) && Math.abs(j.position[0] - cx) < 0.10 * H
    && j.position[1] > (hips ? hips.position[1] : minY + 0.4 * H) && j.position[1] < (neck ? neck.position[1] : maxY))
    .sort((a, b) => a.position[1] - b.position[1]);
  if (!map.spine || !map.spine2 || !map.chest || !map.upperChest) {
    if (spineCands.length >= 3) {
      if (!map.spine) take('spine', spineCands[0]);
      if (!map.spine2) take('spine2', spineCands[Math.floor(spineCands.length / 2)]);
      if (!map.chest) take('chest', spineCands[spineCands.length - 1]);
      if (!map.upperChest) {
        const uc = [...spineCands].reverse().find((j) => j.name !== map.chest && j.name !== map.spine2);
        if (uc) take('upperChest', uc);
        else if (map.chest) map.upperChest = map.chest; // chỉ có 3 đốt: trùng chest, ghi rõ trong detail
      }
    } else if (spineCands.length) {
      if (!map.spine) take('spine', spineCands[0]);
      if (!map.chest) take('chest', spineCands[spineCands.length - 1]);
    }
  }
  // Tay/chân: đi bộ chuỗi từ neo. Neo vai (±0.11H, 0.78H), neo hông
  // (±0.06H, 0.50H). Mỗi bước lấy khớp chưa dùng gần nhất trong 0.35H,
  // phải đi ĐÚNG HƯỚNG (tay ra xa trục giữa, chân đi xuống — trước đây
  // ngón tay/đùi chen vào chuỗi vì chỉ lấy "gần nhất"). Có cây xương
  // (opts.children) thì đi theo con duy nhất — chính xác tuyệt đối.
  const childrenOf = (name) => {
    if (!opts.children) return null;
    if (opts.children instanceof Map) return opts.children.get(name) || null;
    return opts.children[name] || null;
  };
  const walkChain = (anchor, steps, kind) => {
    const chain = [];
    let cur = anchor;
    let curJoint = null;
    for (let i = 0; i < steps; i++) {
      let nxt = null;
      if (curJoint) {
        const kids = childrenOf(curJoint.name);
        if (kids && kids.length === 1) {
          const cand = byName.get(kids[0]);
          if (cand && !used.has(cand.name) && dist(cand.position, cur) < 0.6 * H) nxt = cand;
        }
      }
      if (!nxt) {
        let bestD = 0.35 * H;
        for (const j of list) {
          if (used.has(j.name)) continue;
          const d = dist(j.position, cur);
          if (d >= bestD) continue;
          if (kind === 'arm' && Math.abs(j.position[0] - cx) < Math.abs(cur[0] - cx) - 0.02 * H) continue;
          if (kind === 'leg' && j.position[1] > cur[1] + 0.02 * H) continue;
          bestD = d; nxt = j;
        }
      }
      if (!nxt) break;
      chain.push(nxt);
      used.add(nxt.name);
      cur = nxt.position;
      curJoint = nxt;
    }
    return chain;
  };
  for (const side of ['L', 'R']) {
    const s = side === 'L' ? 1 : -1;
    const shRole = side === 'L' ? 'shoulderL' : 'shoulderR';
    if (!map[shRole]) {
      const sh = nearestTo([cx + s * 0.11 * H, minY + 0.78 * H, 0], (j) => Math.abs(cy(j.position[1]) - 0.78) < 0.20 && Math.sign(j.position[0] - cx) === s);
      take(shRole, sh);
    }
    const shJoint = map[shRole] ? byName.get(map[shRole]) : null;
    const armAnchor = shJoint ? shJoint.position : [cx + s * 0.11 * H, minY + 0.78 * H, 0];
    const arm = walkChain(armAnchor, 3, 'arm');
    if (arm[0]) take(side === 'L' ? 'upperArmL' : 'upperArmR', arm[0]);
    if (arm[1]) take(side === 'L' ? 'foreArmL' : 'foreArmR', arm[1]);
    if (arm[2]) take(side === 'L' ? 'handL' : 'handR', arm[2]);
    const hipAnchor = [cx + s * 0.06 * H, minY + 0.50 * H, 0];
    const leg = walkChain(hipAnchor, 4, 'leg');
    if (leg[0]) take(side === 'L' ? 'thighL' : 'thighR', leg[0]);
    if (leg[1]) take(side === 'L' ? 'calfL' : 'calfR', leg[1]);
    if (leg[2]) take(side === 'L' ? 'footL' : 'footR', leg[2]);
    if (leg[3]) take(side === 'L' ? 'toeL' : 'toeR', leg[3]);
  }
  for (const r of roleIds) if (!map[r]) unmapped.push(r);
  const mapped = roleIds.filter((r) => map[r]).length;
  return { map, mapped, total: roleIds.length, coverage: mapped / roleIds.length, method: 'name-alias+position-chain-walk',
    unmapped, detail: `height ${H.toFixed(2)} m, ${list.length} joints, name-mapped ${nameMapped.mapped}/23, hierarchy ${opts.children ? 'yes' : 'no'}` };
}
