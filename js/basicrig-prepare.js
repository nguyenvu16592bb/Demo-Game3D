// basicrig-prepare.js — Step 1 helpers (pure: no THREE, no DOM).
// Used by the Basic Rig page (tools/basicrig.html) and the Node harness.
// Blender Step 1: Apply Transforms (Ctrl+A), topology check at the joints,
// and T-Pose / A-Pose check.
//
// - bakeCheck(scale, rotationEuler): Blender's "Apply All Transforms" bakes
//   the object's scale/rotation into the mesh so the bind pose is clean.
//   Returns what would change (scale != 1 or rotation != 0 means "needs
//   bake"). The page does the actual baking with THREE (geometry.
//   applyMatrix4 + reset object transform) and reports these numbers.
// - rigWorldPositions(rig, bbox): generateRig() places joints in rig space
//   (feet at y = 0, centred x = 0 / z = 0, height H). Map them into the
//   mesh's world box: x/z shift by the bbox centre, y shifts by the feet.
// - topologyCounts(positions, rig, bbox, height): vertices within 0.05*H of
//   the elbow and knee joints. Fewer than MIN_JOINT_VERTS (20) means the
//   joint will crease/fold when bent — Blender's "enough edge loops" check.
// - classifyPose(positions, height, bbox): T-Pose vs A-Pose from the mesh
//   itself (heuristic, documented as such): arm vertices (|x| > 0.12H in
//   the 0.45H..0.80H band) give a mean arm direction from the shoulder
//   point; its angle from straight down classifies the pose:
//   T = 70..110 deg, A = 25..65 deg, otherwise "arms down / unknown"
//   with the measured angle. A chibi with arms hanging (~0-10 deg) is
//   NOT a T/A pose and is reported honestly instead of guessed.

import { countVertsNear } from './rig.js';

export const MIN_JOINT_VERTS = 20;

export function bakeCheck(scale, rotationEuler) {
  const s = scale || [1, 1, 1];
  const r = rotationEuler || [0, 0, 0];
  const scaleOff = Math.max(...s.map((v) => Math.abs(v - 1)));
  const rotOff = Math.max(...r.map((v) => Math.abs(v)));
  return {
    scaleBefore: [...s], rotationBefore: [...r],
    needsBake: scaleOff > 1e-6 || rotOff > 1e-6,
    scaleOff, rotOff,
  };
}

// bbox: { min: [x,y,z], max: [x,y,z] } (world). rig: generateRig() output.
// Returns { name: [x, y, z] } in world coordinates.
export function rigWorldPositions(rig, bbox) {
  const cx = (bbox.min[0] + bbox.max[0]) / 2;
  const cz = (bbox.min[2] + bbox.max[2]) / 2;
  const feetY = bbox.min[1];
  const out = {};
  for (const j of rig.joints) {
    out[j.name] = [cx + j.position[0], feetY + j.position[1], cz + j.position[2]];
  }
  return out;
}

// Build bone segments [{ a, b }] from a rig (world positions) + parent map:
// segment i runs parent joint -> joint; the root joint gets a zero-length
// segment at its own position (distPointSegment handles it).
export function rigSegments(rig, worldPos, parentOf) {
  return rig.joints.map((j) => {
    const p = j.parent ? worldPos[j.parent] : null;
    return { a: p || worldPos[j.name], b: worldPos[j.name], name: j.name };
  });
}

export function topologyCounts(positions, rig, bbox, height) {
  // Slab definition (honest proxy for "enough edge loops at the joint"):
  // vertices in a horizontal slab |y - jointY| <= 0.04H and within 0.18H
  // horizontally of the joint axis. A plain sphere around the joint point
  // reads 0 on robe-covered characters (the knee point sits in the hollow
  // under the robe — measured 0 verts within 0.05 m on nv2, while the slab
  // at the same height holds ~1500 robe/leg verts that DO deform when the
  // knee bends). Fewer than MIN_JOINT_VERTS means the joint will crease.
  const world = rigWorldPositions(rig, bbox);
  const yTol = 0.04 * height, hRad = 0.18 * height;
  const pick = (names) => {
    for (const n of names) if (world[n]) return world[n];
    return null;
  };
  const slabCount = (pt) => {
    if (!pt) return 0;
    let n = 0;
    for (const p of positions) {
      if (Math.abs(p[1] - pt[1]) > yTol) continue;
      if (Math.hypot(p[0] - pt[0], p[2] - pt[2]) <= hRad) n++;
    }
    return n;
  };
  const elbowL = pick(['ForeArm_L', 'LeftForeArm']);
  const elbowR = pick(['ForeArm_R', 'RightForeArm']);
  const kneeL = pick(['Calf_L', 'LeftLeg']);
  const kneeR = pick(['Calf_R', 'RightLeg']);
  const eL = slabCount(elbowL), eR = slabCount(elbowR);
  const kL = slabCount(kneeL), kR = slabCount(kneeR);
  const elbow = Math.min(eL, eR);
  const knee = Math.min(kL, kR);
  return {
    elbowL: eL, elbowR: eR, kneeL: kL, kneeR: kR,
    elbow, knee, slab: { yTol, hRad },
    ok: elbow >= MIN_JOINT_VERTS && knee >= MIN_JOINT_VERTS,
    warn: (elbow < MIN_JOINT_VERTS ? `khuỷu tay chỉ ${elbow} đỉnh (< ${MIN_JOINT_VERTS}) — sẽ gấp khúc khi gập; ` : '')
      + (knee < MIN_JOINT_VERTS ? `đầu gối chỉ ${knee} đỉnh (< ${MIN_JOINT_VERTS}) — sẽ gấp khúc khi gập;` : ''),
  };
}

export function classifyPose(positions, height, bbox) {
  const cx = (bbox.min[0] + bbox.max[0]) / 2;
  const cz = (bbox.min[2] + bbox.max[2]) / 2;
  const feetY = bbox.min[1];
  // Shoulder point (world): (cx, feetY + 0.78H, cz).
  const shoulder = [cx, feetY + 0.78 * height, cz];
  // Arm-band vertices: |x - cx| > 0.12H, y in [0.45H, 0.80H].
  // Both arms are FOLDED to one side (|x|): summing the raw x vectors
  // cancels left against right and the mean direction would read straight
  // down for every pose.
  let sx = 0, sy = 0, sz = 0, n = 0;
  for (const p of positions) {
    const y = (p[1] - feetY) / height;
    if (y < 0.45 || y > 0.80) continue;
    if (Math.abs(p[0] - cx) < 0.12 * height) continue;
    sx += Math.abs(p[0] - shoulder[0]); sy += p[1] - shoulder[1]; sz += p[2] - shoulder[2];
    n++;
  }
  if (n < 10) return { pose: 'unknown', angleDeg: null, armVerts: n, reason: 'không đủ đỉnh tay để đo' };
  const l = Math.hypot(sx, sy, sz) || 1;
  // Angle from straight DOWN (0, -1, 0): T-pose arms point sideways (~90),
  // A-pose arms point down-out (~45), hanging arms ~0-15.
  const cosA = Math.max(-1, Math.min(1, -sy / l));
  const angleDeg = Math.acos(cosA) * 180 / Math.PI;
  let pose = 'unknown';
  if (angleDeg >= 70 && angleDeg <= 110) pose = 'T';
  else if (angleDeg >= 25 && angleDeg <= 65) pose = 'A';
  else if (angleDeg < 25) pose = 'arms-down';
  return { pose, angleDeg: Math.round(angleDeg * 10) / 10, armVerts: n,
    reason: pose === 'T' ? 'tay ngang ~90° — T-Pose'
      : pose === 'A' ? 'tay xuôi ~45° — A-Pose'
      : pose === 'arms-down' ? 'tay buông thõng — không phải T/A, rig vẫn làm được nhưng nên xoay tay ra trước khi Bind'
      : 'không xác định được tư thế — kiểm tra lại bằng mắt' };
}
