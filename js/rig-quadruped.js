// rig-quadruped.js — quadruped (4-leg) detection + rig generation.
// Pure, no DOM, no THREE. For wolf/dog-shaped characters whose body is
// longer than it is tall (soidown: an armored grey wolf). The biped
// generator (js/rig.js) places a vertical spine and hanging arms —
// wrong for a quadruped, whose spine is horizontal and whose "arms"
// are the front legs. This module detects the shape from the mesh
// bounding box and generates a horizontal-spine rig instead.
//
// Coordinate frame (same as the rest of the clone): +y up, +z forward
// (the head end). Body length is the z-extent, height the y-extent.

export const QUADRUPED_JOINTS = [
  'Root', 'Pelvis', 'Spine01', 'Spine02', 'Chest', 'Neck', 'Head',
  'Tail01', 'Tail02', 'Tail03',
  'Shoulder_L', 'FrontUpper_L', 'FrontLower_L', 'FrontPaw_L',
  'Shoulder_R', 'FrontUpper_R', 'FrontLower_R', 'FrontPaw_R',
  'Hip_L', 'HindUpper_L', 'HindLower_L', 'HindPaw_L',
  'Hip_R', 'HindUpper_R', 'HindLower_R', 'HindPaw_R',
];

const QUAD_PARENTS = {
  Root: null, Pelvis: 'Root', Spine01: 'Pelvis', Spine02: 'Spine01',
  Chest: 'Spine02', Neck: 'Chest', Head: 'Neck',
  Tail01: 'Pelvis', Tail02: 'Tail01', Tail03: 'Tail02',
  Shoulder_L: 'Chest', FrontUpper_L: 'Shoulder_L', FrontLower_L: 'FrontUpper_L', FrontPaw_L: 'FrontLower_L',
  Shoulder_R: 'Chest', FrontUpper_R: 'Shoulder_R', FrontLower_R: 'FrontUpper_R', FrontPaw_R: 'FrontLower_R',
  Hip_L: 'Pelvis', HindUpper_L: 'Hip_L', HindLower_L: 'HindUpper_L', HindPaw_L: 'HindLower_L',
  Hip_R: 'Pelvis', HindUpper_R: 'Hip_R', HindLower_R: 'HindUpper_R', HindPaw_R: 'HindLower_R',
};

// Detect a quadruped stance from a mesh bounding box.
// bbox: {min:[x,y,z], max:[x,y,z]}. positions: optional flat [[x,y,z]...]
// for the 4-leg-cluster check (verts near the ground in each quadrant).
// Quadruped when the body is clearly longer than tall (length/height
// > 1.25) and not wider than tall. Returns {isQuadruped, ratio, reason,
// legQuadrants?}.
export function detectQuadruped(bbox, positions = null) {
  if (!bbox || !bbox.min || !bbox.max) return { isQuadruped: false, ratio: 0, reason: 'no bbox' };
  const sx = bbox.max[0] - bbox.min[0];
  const sy = bbox.max[1] - bbox.min[1];
  const sz = bbox.max[2] - bbox.min[2];
  const length = Math.max(sx, sz); // body runs along the longer horizontal axis
  const height = Math.max(sy, 1e-6);
  const ratio = length / height;
  let legQuadrants = null;
  if (positions && positions.length) {
    // Ground-level verts (bottom 25% of height) in each of the 4
    // horizontal quadrants (x sign x z sign). 4 legs -> 4 quadrants.
    const yGround = bbox.min[1] + 0.25 * sy;
    const cx = (bbox.min[0] + bbox.max[0]) / 2;
    const cz = (bbox.min[2] + bbox.max[2]) / 2;
    const quads = new Set();
    for (const p of positions) {
      if (p[1] > yGround) continue;
      quads.add((p[0] >= cx ? 'R' : 'L') + (p[2] >= cz ? 'F' : 'B'));
    }
    legQuadrants = quads.size;
  }
  if (ratio <= 1.1) {
    return { isQuadruped: false, ratio, reason: 'body not longer than tall (ratio ' + ratio.toFixed(2) + ' <= 1.1) — looks biped', legQuadrants };
  }
  // Long body: quadruped when clearly longer than tall (ratio > 1.2),
  // or when the body is longer and all 4 leg quadrants have ground
  // verts (stocky quadruped, e.g. soidown: 1.000 long x 0.813 tall =
  // ratio 1.23). A biped with a wide robe can reach ~1.0, never 1.2.
  if (ratio > 1.2) {
    return { isQuadruped: true, ratio, reason: 'body length ' + ratio.toFixed(2) + 'x height' + (legQuadrants !== null ? ', ' + legQuadrants + '/4 leg quadrants' : ''), legQuadrants };
  }
  if (legQuadrants !== null && legQuadrants >= 4) {
    return { isQuadruped: true, ratio, reason: 'long body (ratio ' + ratio.toFixed(2) + ') + 4/4 leg quadrants near the ground', legQuadrants };
  }
  return { isQuadruped: false, ratio, reason: 'long body but only ' + (legQuadrants === null ? 'no leg data' : legQuadrants + '/4 leg quadrants near the ground'), legQuadrants };
}

// Generate a quadruped rig. height = top-of-back height (m), length =
// nose-to-tail length (m), width = body width (m). Forward is +z.
// Spine runs horizontally (pelvis z=-0.35L .. chest z=+0.35L); the head
// sits above the front, the tail behind; 4 legs at the body corners
// with 3 segments each (upper/lower/paw). Returns {profile:'quadruped',
// label, jointCount, height, length, width, joints}.
export function generateQuadrupedRig(height = 0.6, length = 1.0, width = 0.3) {
  const H = height, L = length, W = width;
  const backY = 0.58 * H; // top of the back
  const pos = {
    Root: [0, 0.55 * H, 0],
    Pelvis: [0, backY, -0.35 * L],
    Spine01: [0, 0.60 * H, -0.12 * L],
    Spine02: [0, 0.60 * H, 0.12 * L],
    Chest: [0, backY, 0.35 * L],
    Neck: [0, 0.64 * H, 0.46 * L],
    Head: [0, 0.68 * H, 0.56 * L],
    Tail01: [0, backY, -0.46 * L],
    Tail02: [0, 0.62 * H, -0.56 * L],
    Tail03: [0, 0.64 * H, -0.63 * L],
  };
  for (const s of ['L', 'R']) {
    const sign = s === 'L' ? 1 : -1;
    pos['Shoulder_' + s] = [0.38 * W * sign, 0.55 * H, 0.32 * L];
    pos['FrontUpper_' + s] = [0.44 * W * sign, 0.36 * H, 0.33 * L];
    pos['FrontLower_' + s] = [0.44 * W * sign, 0.18 * H, 0.33 * L];
    pos['FrontPaw_' + s] = [0.44 * W * sign, 0.02 * H, 0.37 * L];
    pos['Hip_' + s] = [0.38 * W * sign, 0.55 * H, -0.32 * L];
    pos['HindUpper_' + s] = [0.44 * W * sign, 0.36 * H, -0.33 * L];
    pos['HindLower_' + s] = [0.44 * W * sign, 0.18 * H, -0.33 * L];
    pos['HindPaw_' + s] = [0.44 * W * sign, 0.02 * H, -0.37 * L];
  }
  const joints = QUADRUPED_JOINTS.map((name) => ({
    name, parent: QUAD_PARENTS[name] || null, position: [...pos[name]],
  }));
  return { profile: 'quadruped', label: 'Quadruped 26', jointCount: joints.length, height, length, width, joints };
}

// Map a quadruped rig's joints onto the 23 anatomical roles used by
// mapping/retarget (front legs = arms, hind legs = legs, horizontal
// spine chain). Roles with no quadruped equivalent stay null.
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
