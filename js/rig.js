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
function parentOf(name) {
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
  if (/^ToeTip_[LR]$/.test(name)) return name.replace('ToeTip', 'Toe');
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
  ['LeftToeBase', 'LeftFoot', 0.03, 0.07], ['RightToeBase', 'RightFoot', 0.03, -0.07],
];

export function generateRig(profileId, height = 1.0) {
  const profile = PROFILES[profileId];
  if (!profile) throw new Error('Unknown rig profile: ' + profileId);
  const pos = {};
  for (const [bone, , yF, xF] of CORE_PLACEMENT) {
    pos[bone] = [xF * height, yF * height, 0];
  }
  // Map Standard/Advanced names onto the core chain positions.
  const alias = {
    Root: 'Hips', Pelvis: 'Hips', Spine01: 'Spine', Spine02: 'Spine1',
    Chest: 'Spine2', UpperChest: 'Spine2', Neck01: 'Neck', Neck02: 'Neck',
    Clavicle_L: 'LeftShoulder', Clavicle_R: 'RightShoulder',
    UpperArm_L: 'LeftArm', UpperArm_R: 'RightArm',
    ForeArm_L: 'LeftForeArm', ForeArm_R: 'RightForeArm',
    Hand_L: 'LeftHand', Hand_R: 'RightHand',
    Thigh_L: 'LeftUpLeg', Thigh_R: 'RightUpLeg',
    Calf_L: 'LeftLeg', Calf_R: 'RightLeg',
    Foot_L: 'LeftFoot', Foot_R: 'RightFoot',
    Toe_L: 'LeftToeBase', Toe_R: 'RightToeBase',
  };
  const joints = profile.bones.map((name) => {
    let p = pos[name];
    if (!p && alias[name]) p = pos[alias[name]];
    if (!p) {
      // Fingers/toes/twist/face: inherit nearest core parent position.
      const base = name.includes('_R') || name.startsWith('Right') ? -1 : 1;
      if (/Thumb|Index|Middle|Ring|Pinky/.test(name)) p = [0.22 * base * height, 0.47 * height, 0];
      else if (/Twist/.test(name)) p = [0.18 * base * height, 0.70 * height, 0];
      else if (/Eye|Brow|Cheek|Jaw|Mouth|Tongue|Eyelid/.test(name)) p = [0.03 * base * height, 0.88 * height, 0.02];
      else p = [0, 0.52 * height, 0];
    }
    return { name, parent: parentOf(name), position: [...p] };
  });
  return { profile: profileId, label: profile.label, jointCount: joints.length, height, joints };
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

export function checkNeckHeadGeometry(positions, height) {
  const candidates = {
    neck: [[0, 0.80*height, 0], [0, 0.78*height, 0], [0, 0.82*height, 0]],
    head: [[0, 0.90*height, 0], [0, 0.88*height, 0], [0, 0.92*height, 0]],
  };
  const out = {};
  for (const [key, pts] of Object.entries(candidates)) {
    const counts = pts.map((pt) => countVertsNear(positions, pt, 0.05));
    out[key] = { counts, max: Math.max(...counts), ok: Math.max(...counts) > 0 };
  }
  out.usable = out.neck.ok && out.head.ok;
  out.error = out.usable ? null
    : 'Skeleton not usable: ' + [
      !out.neck.ok ? 'Neck has no surrounding geometry' : null,
      !out.head.ok ? 'Head has no surrounding geometry' : null,
    ].filter(Boolean).join('; ') + '. Skin weights were not generated.';
  out.fix = out.usable ? null
    : 'Thêm hình học cổ thật (hình trụ cổ đặc bên trong mesh, ẩn trong vỏ rỗng) rồi tạo lại skeleton — xem docs/PHASES.md mục Phase 2.';
  return out;
}
