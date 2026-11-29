// rig-ai.js — "Rig AI — Công nghệ mới nhất" (Phase RIG-AI, Round 6).
// Pure module (no THREE, no DOM): works in Node + browser.
//
// HONEST FRAMING (also stated in the UI + docs, do not overclaim): this is
// NOT the real UniRig model. UniRig (SIGGRAPH 2025, VAST-AI-Research) needs
// a GPU + heavy learned weights and only runs on Colab (the user already
// has it there, repo nguyenvu16592bb/UniRig). This button is the best rig
// pipeline achievable LOCALLY in the browser: it places joints FIT TO THE
// MESH (region centroids — the way UniRig predicts joints from the mesh
// shape, instead of the old rig's height-ratio guess) + region skinning.
// The joint names and the 3 profiles (Basic 35 / Standard 64 / Advanced
// 133) follow the real 3DLabTools tree observed live on nv2 (2026-11-29).
//
// Calibration source (measured, see docs/TOOLS-ROUND6-RIGAI.md): the
// hand-rigged 21-bone Mixamo rig in ~/workspace/nhanvat23/
// nv2_NeckFix_v2_Rigged.glb (Blender rig, 2026-11-29). Its joints sit
// 0.04–0.11H LOWER and ~0.04H more outward than the old height-ratio
// placement (the chibi's big head + short limbs do not match the
// height-ratio assumptions). The region centroids below land much closer
// to those hand-placed joints than the height-ratio does (9/11 core
// joints; the legs' x is the exception — the robe hides the legs, so the
// leg x follows the foot cluster instead of the robe-wide centroid).
//
// Method:
//   1. Neck/head surrounding-geometry check (reuses checkNeckHeadGeometry
//      from js/rig.js): no neck geometry -> FAIL with the real site's exact
//      error, 0 joints, no fabricated neck.
//   2. Anatomical region detection: horizontal bands over the mesh, vertex
//      counts + x-clusters per band, per-region confidence (self-defined
//      formula, documented below — NOT a 3DLabTools score).
//   3. Core joints placed at the CENTROID of the vertices in their
//      anatomical region (not a fixed height fraction), then mirrored
//      left/right. The leg chain's x follows the foot cluster (the robe
//      hides the legs, so a robe-wide centroid would put the knees ~0.08H
//      too far out).
//   4. Secondary joints (twists, fingers, toes, face, IK) interpolated
//      from the mesh-fit core joints (anchored to the core, not to the
//      height ratio).
//   5. Region skinning + Laplacian smoothing + normalisation (reuses
//      regionSkin from js/rig-autogen.js — no duplicate code).
//   6. The new rig's Test Rig score + poses are measured immediately with
//      the shared js/testrig-measure.js (measureRig from rig-autogen.js).

import { PROFILES, parentOf, checkNeckHeadGeometry } from './rig.js';
import { regionSkin, measureRig } from './rig-autogen.js';

export const RIG_AI_ERROR_NECK = 'Skeleton not usable: head (Neck has no surrounding geometry). Skin weights were not generated.';

// ---------- region detection ----------
// 14 regions, like the real site reports (Torso, Spine, Shoulders, Arms,
// Elbows, Wrists, Hands, Pelvis, Legs, Knees, Ankles, Feet, Fingers, Toes).
// Confidence is SELF-DEFINED (not a 3DLabTools score):
//   evidence = min(1, vertices in the region / 1000)   (1000+ verts = full)
//   symmetry = 1 - |nLeft - nRight| / (nLeft + nRight)  (paired regions only)
//   confidence = 0.5 * evidence + 0.5 * symmetry  (paired)
//   confidence = evidence                          (single regions)
//   Fingers / Toes have no distinct vertices (fused into the hand/foot
//   mesh), so they sit at the 0.15 floor — the same 15% the real site
//   reported for them on nv2_1.
// A region is "found" when confidence >= 0.5.
export const REGIONS = ['Torso', 'Spine', 'Shoulders', 'Arms', 'Elbows', 'Wrists', 'Hands', 'Pelvis', 'Legs', 'Knees', 'Ankles', 'Feet', 'Fingers', 'Toes'];

// Height bands (fractions of H, relative to feetMinY) that define each
// region's vertex set. The bands come from the anatomical proportions
// (HEIGHT_RATIOS in rig.js); the JOINT is the centroid of the vertices
// inside the band, so it follows the mesh instead of the ratio.
const REGION_BANDS = {
  Torso: [0.52, 0.80], Spine: [0.55, 0.75], Shoulders: [0.66, 0.80],
  Arms: [0.40, 0.76], Elbows: [0.50, 0.60], Wrists: [0.36, 0.48],
  Hands: [0.36, 0.48], Pelvis: [0.44, 0.54], Legs: [0.05, 0.50],
  Knees: [0.22, 0.32], Ankles: [0.02, 0.12], Feet: [0.00, 0.12],
};

function bandVerts(positions, y0, y1, side = 0) {
  // side: 0 = all, 1 = left (x > 0), -1 = right (x < 0).
  const out = [];
  for (let i = 0; i < positions.length; i += 3) {
    const y = positions[i + 1];
    if (y < y0 || y >= y1) continue;
    const x = positions[i];
    if (side === 1 && x <= 0) continue;
    if (side === -1 && x >= 0) continue;
    out.push(i / 3);
  }
  return out;
}

function centroidOf(positions, indices) {
  if (!indices.length) return null;
  let x = 0, y = 0, z = 0;
  for (const vi of indices) {
    x += positions[vi * 3]; y += positions[vi * 3 + 1]; z += positions[vi * 3 + 2];
  }
  const n = indices.length;
  return [x / n, y / n, z / n];
}

export function detectRegions(positions, height, feetMinY = 0) {
  const H = height || 1;
  const y = (frac) => feetMinY + frac * H;
  const regions = {};
  for (const name of REGIONS) {
    if (name === 'Fingers' || name === 'Toes') {
      // No distinct vertices: fingers/toes are fused into the hand/foot.
      regions[name] = { confidence: 0.15, found: false, vertices: 0 };
      continue;
    }
    const [lo, hi] = REGION_BANDS[name];
    const all = bandVerts(positions, y(lo), y(hi), 0);
    const left = bandVerts(positions, y(lo), y(hi), 1);
    const right = bandVerts(positions, y(lo), y(hi), -1);
    const evidence = Math.min(1, all.length / 1000);
    const paired = ['Shoulders', 'Arms', 'Elbows', 'Wrists', 'Hands', 'Legs', 'Knees', 'Ankles', 'Feet'].includes(name);
    let confidence;
    if (paired) {
      const symmetry = (left.length + right.length) > 0
        ? 1 - Math.abs(left.length - right.length) / (left.length + right.length) : 0;
      confidence = 0.5 * evidence + 0.5 * symmetry;
    } else {
      confidence = evidence;
    }
    // Clamp to [0.15, 1] — 0.15 is the floor for a region with no evidence
    // (the same floor the real site's 15% fingers/toes sit at).
    confidence = Math.max(0.15, Math.min(1, confidence));
    regions[name] = { confidence: Math.round(confidence * 100) / 100, found: confidence >= 0.5, vertices: all.length };
  }
  return regions;
}

// ---------- mesh-fit core joint placement ----------
// Each core joint is the centroid of the vertices in its anatomical
// region (height band + side). Returns {name: [x, y, z]} in world units
// (the mesh's own coordinates, feetMinY included).
function coreJointPositions(positions, height, feetMinY = 0) {
  const H = height || 1;
  const y = (frac) => feetMinY + frac * H;
  const c = (lo, hi, side) => centroidOf(positions, bandVerts(positions, y(lo), y(hi), side));
  // The foot cluster's x (the feet ARE separated at the bottom, unlike the
  // robe-hidden legs): the leg chain's x follows it.
  const footL = c(0.00, 0.12, 1);
  const footR = c(0.00, 0.12, -1);
  const footX = (footL && footR) ? (Math.abs(footL[0]) + Math.abs(footR[0])) / 2 : 0.07 * H;
  const pos = {};
  // Spine chain (centre, x ~ 0): centroid of the central torso band.
  const spine = (lo, hi) => c(lo, hi, 0);
  pos.Pelvis = spine(0.44, 0.54) || [0, y(0.48), 0];
  pos.Spine = spine(0.53, 0.61) || [0, y(0.57), 0];
  pos.Spine1 = spine(0.62, 0.70) || [0, y(0.66), 0];
  pos.Spine2 = spine(0.68, 0.74) || [0, y(0.71), 0];
  pos.Chest = spine(0.70, 0.74) || [0, y(0.72), 0];
  pos.UpperChest = spine(0.74, 0.78) || [0, y(0.76), 0];
  pos.Neck = spine(0.72, 0.80, 0) || [0, y(0.76), 0];
  pos.Neck01 = spine(0.76, 0.82) || [0, y(0.79), 0];
  pos.Neck02 = spine(0.80, 0.86) || [0, y(0.83), 0];
  pos.Head = c(0.85, 1.01, 0) || [0, y(0.90), 0];
  // Arms (side centroids — the arm hangs close to the torso, so the band
  // also catches torso edge vertices; the centroid still lands ~0.03H from
  // the hand-placed joint, far closer than the height-ratio's ~0.06-0.08H).
  const arm = (lo, hi, side) => c(lo, hi, side);
  pos.LeftShoulder = arm(0.66, 0.76, 1) || [0.11 * H, y(0.78), 0];
  pos.RightShoulder = arm(0.66, 0.76, -1) || [-0.11 * H, y(0.78), 0];
  pos.LeftArm = arm(0.66, 0.76, 1) || [0.16 * H, y(0.76), 0];
  pos.RightArm = arm(0.66, 0.76, -1) || [-0.16 * H, y(0.76), 0];
  pos.LeftForeArm = arm(0.50, 0.60, 1) || [0.20 * H, y(0.63), 0];
  pos.RightForeArm = arm(0.50, 0.60, -1) || [-0.20 * H, y(0.63), 0];
  pos.LeftHand = arm(0.36, 0.48, 1) || [0.22 * H, y(0.49), 0];
  pos.RightHand = arm(0.36, 0.48, -1) || [-0.22 * H, y(0.49), 0];
  // Legs: y from the region centroid, x from the foot cluster (the robe
  // hides the legs — a robe-wide centroid would put the knees ~0.08H out).
  const legY = (lo, hi, side) => {
    const cc = c(lo, hi, side);
    return cc ? cc[1] : null;
  };
  const thighY = legY(0.42, 0.50, 1) ?? legY(0.42, 0.50, -1) ?? y(0.46);
  const kneeY = legY(0.22, 0.32, 1) ?? legY(0.22, 0.32, -1) ?? y(0.28);
  const ankleY = legY(0.02, 0.12, 1) ?? legY(0.02, 0.12, -1) ?? y(0.06);
  pos.LeftUpLeg = [footX, thighY, 0.03 * H];
  pos.RightUpLeg = [-footX, thighY, 0.03 * H];
  pos.LeftLeg = [footX, kneeY, 0.03 * H];
  pos.RightLeg = [-footX, kneeY, 0.03 * H];
  pos.LeftFoot = footL ? [footL[0], footL[1], footL[2]] : [footX, ankleY, 0.03 * H];
  pos.RightFoot = footR ? [footR[0], footR[1], footR[2]] : [-footX, ankleY, 0.03 * H];
  pos.LeftToeBase = pos.LeftFoot ? [pos.LeftFoot[0], y(0.02), pos.LeftFoot[2] + 0.09 * H] : [footX, y(0.02), 0.09 * H];
  pos.RightToeBase = pos.RightFoot ? [pos.RightFoot[0], y(0.02), pos.RightFoot[2] + 0.09 * H] : [-footX, y(0.02), 0.09 * H];
  return pos;
}

// Mirror left/right: average |x|, y, z of each L/R pair (the mesh-fit
// centroids are rarely perfectly symmetric — the robe, the sword, the
// topknot all bias one side).
const MIRROR_PAIRS = [
  ['LeftShoulder', 'RightShoulder'], ['LeftArm', 'RightArm'],
  ['LeftForeArm', 'RightForeArm'], ['LeftHand', 'RightHand'],
  ['LeftUpLeg', 'RightUpLeg'], ['LeftLeg', 'RightLeg'],
  ['LeftFoot', 'RightFoot'], ['LeftToeBase', 'RightToeBase'],
];
function mirrorCore(pos) {
  const out = { ...pos };
  for (const [l, r] of MIRROR_PAIRS) {
    if (!out[l] || !out[r]) continue;
    const ax = (Math.abs(out[l][0]) + Math.abs(out[r][0])) / 2;
    const ay = (out[l][1] + out[r][1]) / 2;
    const az = (out[l][2] + out[r][2]) / 2;
    out[l] = [ax, ay, az];
    out[r] = [-ax, ay, az];
  }
  return out;
}

// ---------- secondary joints (interpolated from the mesh-fit core) ----------
// Twists sit along their limb (25% / 75% of the segment), fingers hang from
// the mesh-fit hand, toes extend from the mesh-fit foot, the face sits on
// the mesh-fit head. Nothing here uses a height ratio — every anchor is a
// mesh-fit core joint, so the whole rig follows the mesh.
function lerp(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
const FINGER_DX = { Thumb: 0.025, Index: 0.010, Middle: 0, Ring: -0.010, Pinky: -0.020 };
const FINGER_STEP = { Thumb: 0.012, Index: 0.015, Middle: 0.016, Ring: 0.015, Pinky: 0.012 };
function secondaryPos(name, core, height, feetMinY = 0) {
  const H = height || 1;
  const y = (frac) => feetMinY + frac * H;
  const side = /_R$/.test(name) ? -1 : 1;
  const L = (base) => core[base] || null;
  // Twists along a limb segment.
  const twist = name.match(/^(UpperArm|ForeArm|Thigh|Calf)Twist(02)?_(L|R)$/);
  if (twist) {
    const [, limb, two] = twist;
    const t = two ? 0.75 : 0.25;
    const ends = {
      UpperArm: ['LeftArm', 'LeftForeArm'], ForeArm: ['LeftForeArm', 'LeftHand'],
      Thigh: ['LeftUpLeg', 'LeftLeg'], Calf: ['LeftLeg', 'LeftFoot'],
    }[limb];
    const a = L(ends[0].replace('Left', side === 1 ? 'Left' : 'Right'));
    const b = L(ends[1].replace('Left', side === 1 ? 'Left' : 'Right'));
    if (a && b) return lerp(a, b, t);
    return null;
  }
  if (/^ShoulderTwist_(L|R)$/.test(name)) {
    const a = L(side === 1 ? 'LeftShoulder' : 'RightShoulder');
    const b = L(side === 1 ? 'LeftArm' : 'RightArm');
    return a && b ? lerp(a, b, 0.5) : null;
  }
  // Fingers: hang down from the mesh-fit hand, one x offset per finger.
  const fm = name.match(/^(Thumb|Index|Middle|Ring|Pinky)(01|02|03)_(L|R)$/);
  if (fm) {
    const [, finger, seg] = fm;
    const hand = L(side === 1 ? 'LeftHand' : 'RightHand');
    if (!hand) return null;
    const s = parseInt(seg, 10);
    return [
      hand[0] + (FINGER_DX[finger] + 0.005 * (s - 1)) * side * H,
      hand[1] - (0.015 + FINGER_STEP[finger] * (s - 1)) * H,
      hand[2] + 0.005 * H,
    ];
  }
  const tm = name.match(/^(Thumb|Index|Middle|Ring|Pinky)Tip_(L|R)$/);
  if (tm) {
    const [, finger] = tm;
    const hand = L(side === 1 ? 'LeftHand' : 'RightHand');
    if (!hand) return null;
    return [
      hand[0] + (FINGER_DX[finger] + 0.015) * side * H,
      hand[1] - (0.015 + FINGER_STEP[finger] * 3) * H,
      hand[2] + 0.005 * H,
    ];
  }
  const bm = name.match(/^(Left|Right)Hand(Thumb|Index|Middle|Ring|Pinky)1$/);
  if (bm) {
    const [, lr, finger] = bm;
    const hand = L(lr === 'Left' ? 'LeftHand' : 'RightHand');
    if (!hand) return null;
    const s = lr === 'Left' ? 1 : -1;
    return [hand[0] + FINGER_DX[finger] * s * H, hand[1] - 0.015 * H, hand[2] + 0.005 * H];
  }
  // Foot chain from the mesh-fit foot.
  const foot = L(side === 1 ? 'LeftFoot' : 'RightFoot');
  const footMap = {
    Talus: [0, -0.005, 0.01], Calcaneus: [0, -0.02, -0.03],
    MidFoot: [0, -0.025, 0.03], Ball: [0, -0.04, 0.06],
    Toe: [0, -0.05, 0.09], ToeTip: [0, -0.06, 0.13],
    Heel: [0, -0.03, -0.045], Ankle: [0, 0.005, 0.01], IKFoot: [0, -0.03, 0.04],
  };
  const fmk = name.match(/^(Talus|Calcaneus|MidFoot|Ball|Toe|ToeTip|Heel|Ankle|IKFoot)_(L|R)$/);
  if (fmk && foot) {
    const d = footMap[fmk[1]];
    return [foot[0] + d[0] * H, foot[1] + d[1] * H, foot[2] + d[2] * H];
  }
  // Hand extras from the mesh-fit hand.
  const hand = L(side === 1 ? 'LeftHand' : 'RightHand');
  const handMap = {
    Palm: [0, -0.005, 0.01], Wrist: [-0.005, 0.015, 0],
    Elbow: null, Knee: null, Weapon: [0.01, -0.025, 0.03], IKHand: [0, 0, 0.03],
  };
  if (/^(Palm|Wrist|Weapon|IKHand)_(L|R)$/.test(name) && hand) {
    const d = handMap[name.replace(/_(L|R)$/, '')];
    return [hand[0] + d[0] * H * side, hand[1] + d[1] * H, hand[2] + d[2] * H];
  }
  if (/^Elbow_(L|R)$/.test(name)) {
    const f = L(side === 1 ? 'LeftForeArm' : 'RightForeArm');
    return f ? [f[0], f[1] + 0.005 * H, f[2] + 0.01 * H] : null;
  }
  if (/^Knee_(L|R)$/.test(name)) {
    const k = L(side === 1 ? 'LeftLeg' : 'RightLeg');
    return k ? [k[0], k[1] + 0.005 * H, k[2] + 0.01 * H] : null;
  }
  // Face on the mesh-fit head.
  const head = L('Head');
  const faceMap = {
    Eye: [0.03, 0, 0.04], Brow: [0.03, 0.025, 0.035],
    Cheek: [0.045, -0.025, 0.03], MouthCorner: [0.02, -0.045, 0.035],
    EyelidUpper: [0.03, 0.008, 0.045], EyelidLower: [0.03, -0.008, 0.045],
  };
  const fcm = name.match(/^(Eye|Brow|Cheek|MouthCorner|EyelidUpper|EyelidLower)_(L|R)$/);
  if (fcm && head) {
    const d = faceMap[fcm[1]];
    return [head[0] + d[0] * side * H, head[1] + d[1] * H, head[2] + d[2] * H];
  }
  if ((name === 'LeftEye' || name === 'RightEye') && head) {
    const s = name === 'LeftEye' ? 1 : -1;
    return [head[0] + 0.03 * s * H, head[1], head[2] + 0.04 * H];
  }
  return null;
}

// Map a profile bone name to its mesh-fit core position (or a secondary
// position). The profile's bone list is the authority on WHICH joints exist;
// this function only decides WHERE each one goes.
function placeBone(name, core, height, feetMinY) {
  if (core[name]) return [...core[name]];
  // Standard 64 names (UpperArm_L, Thigh_L, Foot_L, ...) -> the same core
  // joints the basic35 names use. Without this map the standard64 primary
  // joints fell through to the Pelvis fallback (the calibration test
  // caught it: LeftFoot 0.42 m off).
  const std64Map = {
    Pelvis: 'Pelvis', Spine01: 'Spine', Spine02: 'Spine1',
    Chest: 'Chest', UpperChest: 'UpperChest',
    Neck01: 'Neck01', Neck02: 'Neck02', Head: 'Head',
    Clavicle_L: 'LeftShoulder', Clavicle_R: 'RightShoulder',
    UpperArm_L: 'LeftArm', UpperArm_R: 'RightArm',
    ForeArm_L: 'LeftForeArm', ForeArm_R: 'RightForeArm',
    Hand_L: 'LeftHand', Hand_R: 'RightHand',
    Thigh_L: 'LeftUpLeg', Thigh_R: 'RightUpLeg',
    Calf_L: 'LeftLeg', Calf_R: 'RightLeg',
    Foot_L: 'LeftFoot', Foot_R: 'RightFoot',
  };
  if (std64Map[name] && core[std64Map[name]]) return [...core[std64Map[name]]];
  // basic35 names (LeftArm / LeftUpLeg / ...) map to the same core joints.
  const basicMap = {
    Hips: 'Pelvis', Spine: 'Spine', Spine1: 'Spine1', Spine2: 'Spine2',
    Neck: 'Neck', Head: 'Head',
    LeftShoulder: 'LeftShoulder', RightShoulder: 'RightShoulder',
    LeftArm: 'LeftArm', RightArm: 'RightArm',
    LeftForeArm: 'LeftForeArm', RightForeArm: 'RightForeArm',
    LeftHand: 'LeftHand', RightHand: 'RightHand',
    LeftUpLeg: 'LeftUpLeg', RightUpLeg: 'RightUpLeg',
    LeftLeg: 'LeftLeg', RightLeg: 'RightLeg',
    LeftFoot: 'LeftFoot', RightFoot: 'RightFoot',
    LeftToeBase: 'LeftToeBase', RightToeBase: 'RightToeBase',
  };
  if (basicMap[name] && core[basicMap[name]]) return [...core[basicMap[name]]];
  const sec = secondaryPos(name, core, height, feetMinY);
  if (sec) return sec;
  // Last resort (a profile bone with no anchor): the pelvis — never [0,0,0]
  // and never a duplicate of another joint's exact point if avoidable.
  // These are the non-anatomical helpers (CenterOfMass, IK roots, ...).
  const H = height || 1;
  const y = (frac) => feetMinY + frac * H;
  const fallback = {
    Root: [0, y(0.52), 0], CenterOfMass: [0, y(0.53), 0.01 * H],
    IKHandRoot: [0, y(0.49), 0], IKFootRoot: [0, y(0.03), 0.02 * H],
    Interaction: [0, y(0.52), 0.05 * H], Jaw: [core.Head ? core.Head[0] : 0, y(0.855), 0.02 * H],
    Tongue: [core.Head ? core.Head[0] : 0, y(0.862), 0.04 * H],
    Neck03: core.Neck02 ? [core.Neck02[0], core.Neck02[1] + 0.03 * H, core.Neck02[2]] : [0, y(0.87), 0],
    Spine03: core.Spine2 ? [core.Spine2[0], core.Spine2[1] - 0.02 * H, core.Spine2[2]] : [0, y(0.69), 0],
    Spine04: core.Spine2 ? [core.Spine2[0], core.Spine2[1] - 0.01 * H, core.Spine2[2]] : [0, y(0.70), 0],
    Spine05: core.Spine2 ? [core.Spine2[0], core.Spine2[1], core.Spine2[2]] : [0, y(0.71), 0],
  };
  if (fallback[name]) return [...fallback[name]];
  return core.Pelvis ? [...core.Pelvis] : [0, y(0.52), 0];
}

// ---------- main entry ----------
// input: { positions, indices, profileId, height, feetMinY,
//   neckVertsNear, headVertsNear (from checkNeckHeadGeometry — if absent
//   they are computed here), mapping }
// opts.refitJoints: [{name, parent, position}] — an IMPORTED rig to refit
//   instead of generating a new one. Every joint keeps its exact name and
//   parent; only the POSITION is re-fit to the mesh (same placeBone logic),
//   then the skin is re-assigned by region. (The Rigged file's 21 Mixamo
//   names are all covered by the core/basic map below.)
// Returns { ok, profileId, joints, jointNames, segments, skinJoints,
//   skinWeights, regions, testRig: {score, poses, ...} | null, error }.
// On a neck/head failure: { ok: false, error: RIG_AI_ERROR_NECK, joints: [] }
// — the exact error the real site shows, no fabricated neck.
export function generateRigAI(input, opts = {}) {
  const profileId = input.profileId || 'standard64';
  const profile = PROFILES[profileId];
  if (!profile) throw new Error('Unknown rig profile: ' + profileId);
  const height = input.height || 1;
  const feetMinY = input.feetMinY || 0;
  // 1. Neck/head surrounding geometry (same check as the old rig). This
  // gates GENERATING a new skeleton only: a REFIT repositions a skeleton
  // that already exists (the Rigged file's mesh has no neck geometry —
  // neck.max = 0 — but its imported rig already has a Neck bone, so the
  // refit just moves that bone to the mesh-fit position). The NeckFix file
  // is the one that ADDS neck geometry to the mesh.
  const refit = !!(opts.refitJoints && opts.refitJoints.length);
  const neck = (input.neckVertsNear != null && input.headVertsNear != null)
    ? { usable: input.neckVertsNear > 0 && input.headVertsNear > 0, neck: { max: input.neckVertsNear }, head: { max: input.headVertsNear } }
    : checkNeckHeadGeometry(
      Array.from({ length: input.positions.length / 3 }, (_, i) => [input.positions[i * 3], input.positions[i * 3 + 1], input.positions[i * 3 + 2]]),
      height,
    );
  if (!neck.usable && !refit) {
    return {
      ok: false, profileId, joints: [], jointNames: [], segments: null,
      skinJoints: null, skinWeights: null, regions: null, testRig: null,
      error: RIG_AI_ERROR_NECK,
    };
  }
  // 2. Regions + confidence.
  const regions = detectRegions(input.positions, height, feetMinY);
  // 3. Mesh-fit core joints, mirrored.
  const core = mirrorCore(coreJointPositions(input.positions, height, feetMinY));
  // 4. Every profile bone placed (core or secondary) — or the imported
  // rig's joints refit in place (names + parents kept exactly).
  let joints;
  if (opts.refitJoints && opts.refitJoints.length) {
    joints = opts.refitJoints.map((j) => ({
      name: j.name,
      parent: j.parent || null,
      position: placeBone(j.name, core, height, feetMinY),
    }));
  } else {
    joints = profile.bones.map((name) => ({
      name,
      parent: parentOf(name, profileId),
      position: placeBone(name, core, height, feetMinY),
    }));
  }
  const jointNames = joints.map((j) => j.name);
  const posByName = {};
  joints.forEach((j) => { posByName[j.name] = j.position; });
  const segments = joints.filter((j) => j.parent && posByName[j.parent])
    .map((j) => ({ a: posByName[j.parent], b: j.position, joint: j.name }));
  // 5. Region skinning (reuses rig-autogen's regionSkin — same as Auto Gen).
  const skin = regionSkin(input.positions, input.indices || null, joints, input.mapping || null, height, null, 4, 0.7);
  // 6. Test Rig immediately (shared measurement — the score the UI shows).
  const testRig = measureRig({
    positions: input.positions, indices: input.indices || null,
    joints, skinJoints: skin.skinJoints, skinWeights: skin.skinWeights,
    jointNames, segments,
    height, feetMinY,
    neckVertsNear: neck.neck.max, headVertsNear: neck.head.max,
    mapping: input.mapping || null,
  });
  return {
    ok: true, profileId, joints, jointNames, segments,
    skinJoints: skin.skinJoints, skinWeights: skin.skinWeights,
    regions, testRig: { score: testRig.score, poses: testRig.poses, posesTotal: testRig.posesTotal, passed: testRig.passed },
    error: null,
  };
}
