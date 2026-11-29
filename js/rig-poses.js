// rig-poses.js — pose library: built-in presets + user-saved poses.
// Pure (storage is injected, so Node tests pass a mock). A pose is a
// set of joint rotations in degrees: {jointName: [rx, ry, rz]}.
// applyPose runs real forward kinematics: each joint's children rotate
// with it, so a shoulder rotation swings the whole arm. Angles are
// Euler XYZ in degrees, applied in the joint's local frame.
//
// Built-ins: T-pose, A-pose, Rest + the 14 Test Rig poses (same names as
// the real 3DLabTools Test Rig: Rest, Raise Arms, Arms Forward, Bend
// Elbows, Wrist Flex, Finger Curl, Finger Spread, Hip Flex, Knee Bend,
// Ankle Flex, Ball / Toe Bend, Legs Apart, Combined Crouch, Combined
// Reach). Poses are defined on Standard-64 joint names; joints that do
// not exist in the current rig are skipped (reported in `skipped`).

// ---- minimal quaternion math (XYZ euler, degrees) ----
function eulerToQuat([rx, ry, rz]) {
  const [hx, hy, hz] = [rx, ry, rz].map((d) => d * Math.PI / 360);
  const [cx, sx] = [Math.cos(hx), Math.sin(hx)];
  const [cy, sy] = [Math.cos(hy), Math.sin(hy)];
  const [cz, sz] = [Math.cos(hz), Math.sin(hz)];
  // q = qz * qy * qx (intrinsic XYZ)
  return [
    sx * cy * cz - cx * sy * sz,
    cx * sy * cz + sx * cy * sz,
    cx * cy * sz - sx * sy * cz,
    cx * cy * cz + sx * sy * sz,
  ];
}
function quatMul(a, b) {
  const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}
function quatRotate(q, v) {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [
    v[0] + w * tx + (y * tz - z * ty),
    v[1] + w * ty + (z * tx - x * tz),
    v[2] + w * tz + (x * ty - y * tx),
  ];
}
const IDENTITY_QUAT = [0, 0, 0, 1];

// ---- built-in poses (Standard-64 names; angles in degrees) ----
export const POSE_PRESETS = {
  't-pose': { label: 'T-pose', angles: { UpperArm_L: [0, 0, 90], UpperArm_R: [0, 0, -90] } },
  'a-pose': { label: 'A-pose', angles: { UpperArm_L: [0, 0, 45], UpperArm_R: [0, 0, -45] } },
  'rest': { label: 'Rest', angles: {} },
  'raise-arms': { label: 'Raise Arms', angles: { UpperArm_L: [0, 0, 150], UpperArm_R: [0, 0, -150] } },
  'arms-forward': { label: 'Arms Forward', angles: { UpperArm_L: [-90, 0, 0], UpperArm_R: [-90, 0, 0] } },
  'bend-elbows': { label: 'Bend Elbows', angles: { ForeArm_L: [-120, 0, 0], ForeArm_R: [-120, 0, 0] } },
  'wrist-flex': { label: 'Wrist Flex', angles: { Hand_L: [-45, 0, 0], Hand_R: [-45, 0, 0] } },
  'finger-curl': { label: 'Finger Curl', angles: { Index01_L: [-60, 0, 0], Middle01_L: [-60, 0, 0], Index01_R: [-60, 0, 0], Middle01_R: [-60, 0, 0] } },
  'finger-spread': { label: 'Finger Spread', angles: { Index01_L: [0, 0, 15], Pinky01_L: [0, 0, -15], Index01_R: [0, 0, -15], Pinky01_R: [0, 0, 15] } },
  'hip-flex': { label: 'Hip Flex', angles: { Thigh_L: [-90, 0, 0], Thigh_R: [-90, 0, 0] } },
  'knee-bend': { label: 'Knee Bend', angles: { Calf_L: [90, 0, 0], Calf_R: [90, 0, 0] } },
  'ankle-flex': { label: 'Ankle Flex', angles: { Foot_L: [-40, 0, 0], Foot_R: [-40, 0, 0] } },
  'ball-toe-bend': { label: 'Ball / Toe Bend', angles: { Ball_L: [-50, 0, 0], Ball_R: [-50, 0, 0] } },
  'legs-apart': { label: 'Legs Apart', angles: { Thigh_L: [0, 0, 30], Thigh_R: [0, 0, -30] } },
  'combined-crouch': { label: 'Combined Crouch', angles: { Thigh_L: [-60, 0, 0], Thigh_R: [-60, 0, 0], Calf_L: [60, 0, 0], Calf_R: [60, 0, 0], Spine01: [15, 0, 0] } },
  'combined-reach': { label: 'Combined Reach', angles: { UpperArm_L: [-90, 0, 0], UpperArm_R: [-90, 0, 0], Spine01: [-15, 0, 0], Thigh_L: [-30, 0, 0], Thigh_R: [-30, 0, 0] } },
};

export function listBuiltInPoses() {
  return Object.entries(POSE_PRESETS).map(([id, p]) => ({ id, label: p.label }));
}

// FK: apply joint rotations to a joint list. Returns a NEW joint list
// + {applied: [names], skipped: [names]}.
// Each joint's world rotation = parent world rotation * local rotation;
// a child's new position = parent's new position + worldRot * restOffset.
export function applyPose(joints, angles) {
  const byName = new Map(joints.map((j) => [j.name, j]));
  const children = new Map();
  for (const j of joints) {
    if (!j.parent) continue;
    if (!children.has(j.parent)) children.set(j.parent, []);
    children.get(j.parent).push(j.name);
  }
  const newPos = new Map();
  const newRot = new Map();
  const applied = [], skipped = [];
  for (const name of Object.keys(angles || {})) {
    if (byName.has(name)) applied.push(name); else skipped.push(name);
  }
  const roots = joints.filter((j) => !j.parent || !byName.has(j.parent));
  function visit(joint, parentPos, parentRot) {
    const local = angles && angles[joint.name] ? eulerToQuat(angles[joint.name]) : IDENTITY_QUAT;
    const worldRot = parentRot ? quatMul(parentRot, local) : local;
    newRot.set(joint.name, worldRot);
    const pos = parentPos ? parentPos : [...joint.position];
    newPos.set(joint.name, pos);
    for (const childName of children.get(joint.name) || []) {
      const child = byName.get(childName);
      const offset = [
        child.position[0] - joint.position[0],
        child.position[1] - joint.position[1],
        child.position[2] - joint.position[2],
      ];
      visit(child, [
        pos[0] + quatRotate(worldRot, offset)[0],
        pos[1] + quatRotate(worldRot, offset)[1],
        pos[2] + quatRotate(worldRot, offset)[2],
      ], worldRot);
    }
  }
  for (const r of roots) visit(r, null, null);
  const out = joints.map((j) => ({ ...j, position: [...(newPos.get(j.name) || j.position)] }));
  return { joints: out, applied, skipped };
}

// ---- user-saved poses (storage injected; localStorage in the browser) ----
const STORAGE_KEY = 'demo3d.rig-poses-v1';

export function savePose(storage, name, angles) {
  const all = loadAllPoses(storage);
  all[name] = { angles: { ...angles }, savedAt: new Date().toISOString() };
  storage.setItem(STORAGE_KEY, JSON.stringify(all));
  return Object.keys(all);
}

export function loadAllPoses(storage) {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch { return {}; }
}

export function deletePose(storage, name) {
  const all = loadAllPoses(storage);
  delete all[name];
  storage.setItem(STORAGE_KEY, JSON.stringify(all));
  return Object.keys(all);
}

export function listPoses(storage) {
  const saved = loadAllPoses(storage);
  return [
    ...listBuiltInPoses().map((p) => ({ ...p, saved: false })),
    ...Object.keys(saved).map((name) => ({ id: 'saved:' + name, label: name + ' (đã lưu)', saved: true })),
  ];
}

export function getPoseAngles(storage, id) {
  if (POSE_PRESETS[id]) return { ...POSE_PRESETS[id].angles };
  if (id.startsWith('saved:')) {
    const all = loadAllPoses(storage);
    const entry = all[id.slice(6)];
    return entry ? { ...entry.angles } : null;
  }
  return null;
}

// Serialize the CURRENT joint rotations as a pose (relative to a rest
// joint list): for each joint, the rotation that moves it from rest to
// current is not directly recoverable from positions alone — so a saved
// "current pose" stores the joint POSITIONS instead, and loading it
// snaps joints back to those positions. Returns {kind:'positions', joints}.
export function snapshotPose(joints) {
  return { kind: 'positions', joints: joints.map((j) => ({ name: j.name, position: [...j.position] })) };
}

export function applySnapshot(joints, snapshot) {
  const byName = new Map((snapshot.joints || []).map((j) => [j.name, j.position]));
  const out = joints.map((j) => (byName.has(j.name)
    ? { ...j, position: [...byName.get(j.name)] } : { ...j, position: [...j.position] }));
  const applied = joints.filter((j) => byName.has(j.name)).length;
  return { joints: out, applied, total: joints.length };
}
