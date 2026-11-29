// rig-ik.js — two-bone IK + FK/IK switching (pure, no DOM, no THREE).
// Written from scratch for the Rig Extra round (does NOT import
// js/basicrig-ik.js — that belongs to the separate BasicRig page).
// Analytic two-bone IK (law of cosines) with a pole target for the
// elbow/knee bend direction. Honest limit: this is a 2-bone analytic
// solver, NOT Blender's full multi-bone IK — no stretch, no rotation
// limits, no pole-vector auto-placement beyond the given pole direction.
//
// Joints are plain {name, parent, position:[x,y,z]} lists (generateRig
// output). The solver never moves the root joint; it places the mid
// joint and the end joint (clamped to max reach when the target is out
// of range, and reports `reachable: false` in that case).

function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function len(a) { return Math.hypot(a[0], a[1], a[2]); }
function norm(a) { const l = len(a); return l < 1e-12 ? [0, 0, 0] : scale(a, 1 / l); }
function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }

// Angle at joint B of the triangle A-B-C, in degrees.
export function angleAtJoint(a, b, c) {
  const v1 = norm(sub(a, b)), v2 = norm(sub(c, b));
  return Math.acos(clamp(dot(v1, v2), -1, 1)) * 180 / Math.PI;
}

// Two-bone IK. root/mid/end are [x,y,z]; target is [x,y,z]; pole is a
// direction vector (elbow/knee bend hint, e.g. [0,0,-1] = bend backward).
// Returns {root, mid, end, reachable, clampedTarget, bendDeg}.
// The end lands EXACTLY on the (possibly clamped) target; the mid joint
// sits on the bend plane defined by root->target and the pole direction.
export function solveTwoBoneIK(root, mid, end, target, pole = [0, 0, -1]) {
  const L1 = Math.max(len(sub(mid, root)), 1e-6);
  const L2 = Math.max(len(sub(end, mid)), 1e-6);
  const toTarget = sub(target, root);
  const dRaw = len(toTarget);
  const dMax = L1 + L2 - 1e-4;
  const dMin = Math.abs(L1 - L2) + 1e-4;
  const reachable = dRaw <= dMax && dRaw >= dMin;
  const d = clamp(dRaw, dMin, dMax);
  const u = dRaw < 1e-12 ? [0, -1, 0] : norm(toTarget);
  const clampedTarget = add(root, scale(u, d));
  // Law of cosines: angle at the root between root->target and root->mid.
  const cosA = clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
  const angleA = Math.acos(cosA);
  // Bend plane normal: perpendicular to both u and the pole direction.
  // If the pole is parallel to u, fall back to a stable perpendicular.
  let n = norm(cross(u, pole));
  if (len(n) < 1e-6) {
    const fallback = Math.abs(u[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    n = norm(cross(u, fallback));
  }
  // Rotate u by angleA around n: midDir = u*cosA + (n x u)*sinA.
  const midDir = add(scale(u, Math.cos(angleA)), scale(cross(n, u), Math.sin(angleA)));
  const midPos = add(root, scale(norm(midDir), L1));
  const bendDeg = angleAtJoint(root, midPos, clampedTarget);
  return { root: [...root], mid: midPos, end: [...clampedTarget], reachable, clampedTarget, bendDeg };
}

// Chain definitions per naming style. Pole = bend hint in character space
// (character faces +z, up is +y): elbows point backward (-z), knees forward (+z).
export const CHAINS = {
  standard64: {
    armL: { root: 'UpperArm_L', mid: 'ForeArm_L', end: 'Hand_L', pole: [0.3, 0, -1] },
    armR: { root: 'UpperArm_R', mid: 'ForeArm_R', end: 'Hand_R', pole: [-0.3, 0, -1] },
    legL: { root: 'Thigh_L', mid: 'Calf_L', end: 'Foot_L', pole: [0, 0, 1] },
    legR: { root: 'Thigh_R', mid: 'Calf_R', end: 'Foot_R', pole: [0, 0, 1] },
  },
  basic35: {
    armL: { root: 'LeftArm', mid: 'LeftForeArm', end: 'LeftHand', pole: [0.3, 0, -1] },
    armR: { root: 'RightArm', mid: 'RightForeArm', end: 'RightHand', pole: [-0.3, 0, -1] },
    legL: { root: 'LeftUpLeg', mid: 'LeftLeg', end: 'LeftFoot', pole: [0, 0, 1] },
    legR: { root: 'RightUpLeg', mid: 'RightLeg', end: 'RightFoot', pole: [0, 0, 1] },
  },
};
// Mixamo 21/22-bone rigs use the same names as basic35.
CHAINS.mixamo = CHAINS.basic35;

// Find which chain table fits a joint list (by name availability).
export function detectChainStyle(joints) {
  const names = new Set(joints.map((j) => j.name));
  for (const style of ['standard64', 'basic35']) {
    const defs = CHAINS[style];
    const ok = Object.values(defs).every((c) => names.has(c.root) && names.has(c.mid) && names.has(c.end));
    if (ok) return style;
  }
  return null;
}

// Solve IK for one limb on a joint list. Returns a NEW joint list
// (mid + end moved, root untouched) plus diagnostics.
// target: [x,y,z] world position for the end joint.
// pole: optional override for the bend direction.
export function applyIKToJoints(joints, chain, target, pole) {
  const byName = new Map(joints.map((j) => [j.name, j]));
  const root = byName.get(chain.root), mid = byName.get(chain.mid), end = byName.get(chain.end);
  if (!root || !mid || !end) return { joints, error: 'missing chain joints: ' + [chain.root, chain.mid, chain.end].filter((n) => !byName.has(n)).join(', ') };
  const elbowBefore = angleAtJoint(root.position, mid.position, end.position);
  const solved = solveTwoBoneIK(root.position, mid.position, end.position, target, pole || chain.pole);
  const endError = len(sub(solved.end, target));
  const elbowAfter = solved.bendDeg;
  // Descendants ride along: every joint that is NOT on the chain moves
  // by the delta of its nearest moved chain ancestor (mid or end), so
  // fingers stay attached to the hand and twist bones stay attached to
  // their limb segment. Without this, dragging the hand left the fingers
  // behind at their old absolute positions (0.4 m phantom finger bones).
  const deltas = new Map([
    [chain.mid, sub(solved.mid, mid.position)],
    [chain.end, sub(solved.end, end.position)],
  ]);
  const movedAncestorDelta = (joint) => {
    let cur = joint;
    while (cur) {
      if (deltas.has(cur.name)) return deltas.get(cur.name);
      cur = cur.parent ? byName.get(cur.parent) : null;
    }
    return null;
  };
  const out = joints.map((j) => {
    if (j.name === chain.mid) return { ...j, position: [...solved.mid] };
    if (j.name === chain.end) return { ...j, position: [...solved.end] };
    const d = movedAncestorDelta(j);
    return d ? { ...j, position: add(j.position, d) } : { ...j, position: [...j.position] };
  });
  return {
    joints: out,
    reachable: solved.reachable,
    endError,
    elbowBefore,
    elbowAfter,
    elbowDelta: Math.abs(elbowAfter - elbowBefore),
    clampedTarget: solved.clampedTarget,
  };
}

// FK -> IK switch that KEEPS the current pose: the IK target is the
// current end position, so the solved limb should reproduce the FK pose.
// Returns {target, endError, elbowDelta, maxAngleDeltaDeg} — maxAngleDelta
// is the largest joint-angle change across the chain (root/mid/end).
export function fkToIkPose(joints, chain) {
  const byName = new Map(joints.map((j) => [j.name, j]));
  const root = byName.get(chain.root), mid = byName.get(chain.mid), end = byName.get(chain.end);
  if (!root || !mid || !end) return { error: 'missing chain joints' };
  const target = [...end.position];
  // Pole from the CURRENT bend: the perpendicular component of
  // root->mid relative to root->end, so the solved limb reproduces the
  // FK pose instead of snapping to the default pole plane. Falls back
  // to the chain pole when the limb is (nearly) straight.
  const toEnd = sub(end.position, root.position);
  const toMid = sub(mid.position, root.position);
  const dEnd = len(toEnd);
  let pole = chain.pole;
  if (dEnd > 1e-9) {
    const u = scale(toEnd, 1 / dEnd);
    const perp = sub(toMid, scale(u, dot(toMid, u)));
    if (len(perp) > 1e-4) pole = norm(perp);
  }
  const solved = applyIKToJoints(joints, chain, target, pole);
  if (solved.error) return solved;
  // Joint-angle change: elbow angle before vs after + shoulder direction
  // change (root->mid direction) before vs after.
  const shoulderBefore = angleAtJoint(
    add(root.position, [0, 1, 0]), root.position, mid.position);
  const midAfter = solved.joints.find((j) => j.name === chain.mid);
  const shoulderAfter = angleAtJoint(
    add(root.position, [0, 1, 0]), root.position, midAfter.position);
  return {
    target,
    joints: solved.joints,
    reachable: solved.reachable,
    endError: solved.endError,
    elbowDelta: solved.elbowDelta,
    shoulderDelta: Math.abs(shoulderAfter - shoulderBefore),
    maxAngleDeltaDeg: Math.max(solved.elbowDelta, Math.abs(shoulderAfter - shoulderBefore)),
  };
}

// IK -> FK switch: just report the current end position (the FK pose that
// matches it is the current joint angles — nothing moves).
export function ikToFkPose(joints, chain) {
  const byName = new Map(joints.map((j) => [j.name, j]));
  const end = byName.get(chain.end);
  if (!end) return { error: 'missing end joint ' + chain.end };
  return { endPosition: [...end.position], moved: false };
}
