// rig-normalize.js — T-pose / A-pose standardization + height normalization.
// Pure, no DOM, no THREE. Imported models arrive in all kinds of poses:
// arms hanging, arms out, crouched. Retarget and Test Rig both assume a
// known rest pose, so this module measures the current arm angle and
// rotates the arm chains to a chosen standard pose, and scales the whole
// character to a standard height (1.0 m).
//
// Angles: the arm angle is measured between the upper-arm direction
// (shoulder -> elbow) projected onto the frontal plane (XY) and straight
// DOWN (0,-1,0). Arms hanging = ~0°, T-pose (horizontal) = 90°,
// A-pose = 45°. Rotation happens in the frontal plane (around the
// forward axis +z) at the shoulder joint.

function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function len(a) { return Math.hypot(a[0], a[1], a[2]); }
function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }

// Rotate point p around `center` by angleDeg about axis `axis` (unit).
function rotateAround(p, center, axis, angleDeg) {
  const th = angleDeg * Math.PI / 180;
  const [x, y, z] = sub(p, center);
  const [ax, ay, az] = axis;
  const c = Math.cos(th), s = Math.sin(th);
  const d = ax * x + ay * y + az * z;
  const rx = x * c + (ay * z - az * y) * s + ax * d * (1 - c);
  const ry = y * c + (az * x - ax * z) * s + ay * d * (1 - c);
  const rz = z * c + (ax * y - ay * x) * s + az * d * (1 - c);
  return add([rx, ry, rz], center);
}

// All descendants of rootName (including rootName itself).
export function subtreeNames(joints, rootName) {
  const children = new Map();
  for (const j of joints) {
    if (!j.parent) continue;
    if (!children.has(j.parent)) children.set(j.parent, []);
    children.get(j.parent).push(j.name);
  }
  const out = [];
  const stack = [rootName];
  while (stack.length) {
    const n = stack.pop();
    out.push(n);
    for (const c of children.get(n) || []) stack.push(c);
  }
  return out;
}

// Shoulder joint names per naming style, with the side sign (+1 = left,
// character's left is +x) and the rotation sign that raises that arm.
const ARM_DEFS = [
  { style: 'standard64', shoulderL: 'Clavicle_L', upperArmL: 'UpperArm_L', shoulderR: 'Clavicle_R', upperArmR: 'UpperArm_R', elbowL: 'ForeArm_L', elbowR: 'ForeArm_R' },
  { style: 'basic35', shoulderL: 'LeftShoulder', upperArmL: 'LeftArm', shoulderR: 'RightShoulder', upperArmR: 'RightArm', elbowL: 'LeftForeArm', elbowR: 'RightForeArm' },
];

export function detectArmStyle(joints) {
  const names = new Set(joints.map((j) => j.name));
  for (const d of ARM_DEFS) {
    if (names.has(d.upperArmL) && names.has(d.elbowL) && names.has(d.upperArmR) && names.has(d.elbowR)) return d;
  }
  return null;
}

// Angle of one arm (shoulder -> elbow) from straight down, in degrees,
// measured in the FRONTAL plane (the upper-arm direction projected onto
// XY, i.e. its forward/backward component ignored). The rotation below
// only turns the arm around the forward axis (+z), so it can only change
// this projected angle — measuring the full 3D angle instead made the
// rotation miss (and even go the wrong way) whenever the arm had a
// forward component or had crossed the midline, as an IK drag leaves it.
export function measureArmAngle(joints, side) {
  const defs = detectArmStyle(joints);
  if (!defs) return null;
  const byName = new Map(joints.map((j) => [j.name, j]));
  const shoulder = byName.get(side === 'L' ? defs.upperArmL : defs.upperArmR);
  const elbow = byName.get(side === 'L' ? defs.elbowL : defs.elbowR);
  if (!shoulder || !elbow) return null;
  const dir = sub(elbow.position, shoulder.position);
  const px = dir[0], py = dir[1]; // frontal-plane projection (drop z)
  const l = Math.hypot(px, py);
  if (l < 1e-9) return null; // arm points straight forward/back — no frontal angle
  return Math.abs(Math.atan2(px, -py) * 180 / Math.PI);
}

// Signed frontal angle: +90 = arm horizontal toward +x (left T-pose),
// -90 = toward -x (right T-pose), 0 = hanging down, +/-180 = up.
function signedArmAngle(joints, side) {
  const defs = detectArmStyle(joints);
  if (!defs) return null;
  const byName = new Map(joints.map((j) => [j.name, j]));
  const shoulder = byName.get(side === 'L' ? defs.upperArmL : defs.upperArmR);
  const elbow = byName.get(side === 'L' ? defs.elbowL : defs.elbowR);
  if (!shoulder || !elbow) return null;
  const dir = sub(elbow.position, shoulder.position);
  const l = Math.hypot(dir[0], dir[1]);
  if (l < 1e-9) return null;
  return Math.atan2(dir[0], -dir[1]) * 180 / Math.PI;
}

export function measureArmAngles(joints) {
  return { armL: measureArmAngle(joints, 'L'), armR: measureArmAngle(joints, 'R') };
}

// Rotate both arm chains to `targetDeg` (T-pose 90, A-pose 45, hang 0).
// Rotates around the forward axis (+z) at each shoulder joint, so the
// arms swing sideways in the frontal plane. The elbow/wrist/hand/finger
// subtrees move with the shoulder (the whole arm keeps its shape).
// The rotation is the exact signed difference between the current
// frontal angle and the target signed angle (+target for the left arm,
// -target for the right), so the arm lands on the target even when it
// started out of the frontal plane or across the midline (e.g. after an
// IK drag). Returns {joints, before, after, deltas, targetDeg}.
export function normalizeToPose(joints, targetDeg) {
  const defs = detectArmStyle(joints);
  if (!defs) return { joints, error: 'no arm chain found (need UpperArm/ForeArm pairs)' };
  const byName = new Map(joints.map((j) => [j.name, j]));
  const before = measureArmAngles(joints);
  let out = joints.map((j) => ({ ...j, position: [...j.position] }));
  const axis = [0, 0, 1]; // forward
  for (const side of ['L', 'R']) {
    const shoulderName = side === 'L' ? defs.upperArmL : defs.upperArmR;
    const shoulder = byName.get(shoulderName);
    if (!shoulder) continue;
    const current = signedArmAngle(joints, side);
    if (current === null) continue; // arm points straight forward/back — cannot fix by frontal rotation
    const targetSigned = side === 'L' ? targetDeg : -targetDeg;
    const delta = targetSigned - current; // rotate about +z by this; phi' = phi + delta
    const moved = new Set(subtreeNames(out, shoulderName));
    out = out.map((j) => (moved.has(j.name)
      ? { ...j, position: rotateAround(j.position, shoulder.position, axis, delta) }
      : j));
  }
  const after = measureArmAngles(out);
  return {
    joints: out,
    before, after, targetDeg,
    deltas: {
      armL: after.armL !== null && before.armL !== null ? after.armL - before.armL : null,
      armR: after.armR !== null && before.armR !== null ? after.armR - before.armR : null,
    },
  };
}

// Scale the whole rig so the joint bbox height becomes targetHeight.
// Feet stay at y ~ 0 (scale is about the origin, not the bbox center).
// Returns {joints, scale, before, after}.
export function normalizeHeight(joints, targetHeight = 1.0) {
  if (!joints.length) return { joints, error: 'no joints' };
  const ys = joints.map((j) => j.position[1]);
  const before = Math.max(...ys) - Math.min(...ys);
  if (before < 1e-6) return { joints, error: 'zero-height rig' };
  const s = targetHeight / before;
  const out = joints.map((j) => ({ ...j, position: scale(j.position, s) }));
  const ys2 = out.map((j) => j.position[1]);
  return { joints: out, scale: s, before, after: Math.max(...ys2) - Math.min(...ys2) };
}
