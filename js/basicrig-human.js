// basicrig-human.js — Humanoid Nâng cao for the Basic Rig page
// (tools/basicrig.html). Pure: no THREE, no DOM, no network.
// Everything here is measured from the mesh / rig, never invented:
// proportions come from vertex bands, skeleton counts from generateRig,
// face bones from measured head geometry (autogen-face.js), IK errors
// from the analytic solvers, foot slide from generated track values.
// Honest limits (also shown in the UI + docs):
// - Face bones are ESTIMATED from head geometry (no blendshapes, no real
//   facial capture); production expressions still need DCC work.
// - Muscle bulge / corrective keys use a cylinder bend model (LBS-style
//   collapse at the joint plane), NOT a Blender muscle simulation.
// - Locomotion clips are procedural (sine / analytic planting), not mocap.
// - The page cannot export FBX in a browser (GLB + BVH + Blender script).
import { generateRig, distPointSegment } from './rig.js';
import { solveTwoBoneIK, applyIKToJoints, CHAINS, detectChainStyle } from './rig-ik.js';
import { addSpringChain, estimateSwing } from './rig-spring.js';
import { faceBones } from './autogen-face.js';
import { generateLocomotionClip, measureFootSlide } from './autogen-locomotion.js';
import { autoMap } from './mapping.js';
import { normalizeVertexWeights, smoothWeightsOnce } from './basicrig-weights.js';
import { alignChainToPole, poleDeviationDeg } from './basicrig-ik.js';
import { neighbourWeightVariance } from './auto-weights.js';
import { generateProceduralClip } from './packs.js';

// ---------------- tiny vec / quat math (pure) ----------------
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
const D2R = Math.PI / 180;

// Euler (degrees, XYZ order — same convention as THREE.Euler 'XYZ') -> quat.
export function eulerToQuat([rx, ry, rz]) {
  const cx = Math.cos(rx * D2R / 2), sx = Math.sin(rx * D2R / 2);
  const cy = Math.cos(ry * D2R / 2), sy = Math.sin(ry * D2R / 2);
  const cz = Math.cos(rz * D2R / 2), sz = Math.sin(rz * D2R / 2);
  return [
    sx * cy * cz - cx * sy * sz,
    cx * sy * cz + sx * cy * sz,
    cx * cy * sz - sx * sy * cz,
    cx * cy * cz + sx * sy * sz,
  ];
}
export function quatMul(a, b) {
  const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}
export function quatRotate(q, v) {
  const [x, y, z, w] = q;
  const t = scale(cross([x, y, z], v), 2);
  return add(add(v, scale(t, w)), cross([x, y, z], t));
}
export function angleBetween(a, b) {
  const na = norm(a), nb = norm(b);
  return Math.acos(clamp(dot(na, nb), -1, 1)) / D2R;
}

// ---- Forward kinematics on a joint list (pure) ----
// joints: [{name, parent, position:[x,y,z]}] (bind positions, absolute).
// rotationsDeg: {name: [rx,ry,rz]} (degrees, relative to bind pose).
// Returns {positions: {name:[x,y,z]}, quats: {name:[x,y,z,w]}}.
// Parents are resolved topologically, so the input order does not matter.
export function fkWorldPositions(joints, rotationsDeg = {}, rootOffset = [0, 0, 0]) {
  const byName = new Map(joints.map((j) => [j.name, j]));
  const out = { positions: {}, quats: {} };
  const placed = new Set();
  let guard = 0;
  while (placed.size < joints.length && guard++ < joints.length + 2) {
    for (const j of joints) {
      if (placed.has(j.name)) continue;
      if (j.parent && byName.has(j.parent) && !placed.has(j.parent)) continue;
      const localQ = eulerToQuat(rotationsDeg[j.name] || [0, 0, 0]);
      const parent = j.parent ? byName.get(j.parent) : null;
      if (parent && out.positions[parent.name]) {
        const off = sub(j.position, parent.position);
        out.quats[j.name] = quatMul(out.quats[parent.name], localQ);
        out.positions[j.name] = add(out.positions[parent.name], quatRotate(out.quats[parent.name], off));
      } else {
        out.quats[j.name] = localQ;
        out.positions[j.name] = add(j.position, rootOffset);
      }
      placed.add(j.name);
    }
  }
  return out;
}

// ---------------- 1. Body proportions ----------------
// Average-human reference values (head units etc.). Chibi/child presets
// differ on purpose — the report table shows measured vs average side by side.
export const HUMAN_AVERAGES = {
  headUnits: 7.5, armSpanRatio: 1.0, shoulderHip: 1.25,
  legRatio: 0.53, torsoRatio: 0.30,
};
export const BODY_PRESETS = {
  male: { id: 'male', label: 'Nam', headUnits: 7.5, shoulderHip: 1.35, armSpanRatio: 1.0, legRatio: 0.53 },
  female: { id: 'female', label: 'Nữ', headUnits: 7.5, shoulderHip: 1.15, armSpanRatio: 0.97, legRatio: 0.53 },
  child: { id: 'child', label: 'Trẻ em', headUnits: 6.0, shoulderHip: 1.2, armSpanRatio: 0.92, legRatio: 0.46 },
  elderly: { id: 'elderly', label: 'Người già', headUnits: 7.0, shoulderHip: 1.25, armSpanRatio: 0.96, legRatio: 0.5 },
  chibi: { id: 'chibi', label: 'Chibi đầu to', headUnits: 3.5, shoulderHip: 1.25, armSpanRatio: 0.85, legRatio: 0.42 },
  muscular: { id: 'muscular', label: 'Cơ bắp', headUnits: 7.5, shoulderHip: 1.5, armSpanRatio: 1.02, legRatio: 0.53 },
};

// positions: [[x,y,z],...] in world space (feet at bbox.min.y).
// Returns measured ratios; a metric is null when its band has < 10 verts
// (reported as "không đo được", never guessed).
export function measureProportions(positions, height, bbox) {
  const feetY = bbox.min[1];
  const cx = (bbox.min[0] + bbox.max[0]) / 2;
  const band = (y0, y1, test) => {
    const out = [];
    for (const p of positions) {
      const y = (p[1] - feetY) / height;
      if (y >= y0 && y <= y1 && (!test || test(p))) out.push(p);
    }
    return out;
  };
  const extent = (pts, k) => {
    if (!pts.length) return null;
    let lo = Infinity, hi = -Infinity;
    for (const p of pts) { lo = Math.min(lo, p[k]); hi = Math.max(hi, p[k]); }
    return { min: lo, max: hi, width: hi - lo, count: pts.length };
  };
  // Head: verts above 0.84H. headHeight = top - 0.84H.
  const headPts = band(0.84, 1.5);
  let headUnits = null, headHeight = null, headTopY = null;
  if (headPts.length >= 10) {
    let top = -Infinity;
    for (const p of headPts) top = Math.max(top, p[1]);
    headTopY = top;
    headHeight = top - (feetY + 0.84 * height);
    if (headHeight > 0.02 * height) headUnits = height / headHeight;
  }
  // Arm span: farthest |x| in the arm band (both arms folded to one side).
  const armPts = band(0.45, 0.80, (p) => Math.abs(p[0] - cx) > 0.12 * height);
  let armSpan = null, armSpanRatio = null;
  if (armPts.length >= 10) {
    let mx = 0;
    for (const p of armPts) mx = Math.max(mx, Math.abs(p[0] - cx));
    armSpan = 2 * mx;
    armSpanRatio = armSpan / height;
  }
  const shoulder = extent(band(0.74, 0.82), 0);
  const hip = extent(band(0.48, 0.56), 0);
  const shoulderWidth = shoulder ? shoulder.width : null;
  const hipWidth = hip ? hip.width : null;
  const shoulderHip = shoulderWidth && hipWidth && hipWidth > 1e-6
    ? shoulderWidth / hipWidth : null;
  // Ankle band: lowest verts with |x-cx| > 0.03H near the ground.
  const anklePts = band(0.0, 0.10, (p) => Math.abs(p[0] - cx) > 0.03 * height);
  let legRatio = null;
  if (anklePts.length >= 10) {
    let ay = 0;
    for (const p of anklePts) ay += p[1];
    ay /= anklePts.length;
    legRatio = (0.52 * height - (ay - feetY)) / height;
  }
  return {
    height, headUnits, headHeight, headTopY, armSpan, armSpanRatio,
    shoulderWidth, hipWidth, shoulderHip, legRatio,
    torsoRatio: 0.26, // shoulder 0.78H - hip 0.52H (structural, from HEIGHT_RATIOS)
    counts: {
      head: headPts.length, arm: armPts.length,
      shoulder: shoulder ? shoulder.count : 0, hip: hip ? hip.count : 0,
      ankle: anklePts.length,
    },
  };
}

// Closest preset by weighted distance over the metrics that were measured.
export function suggestPreset(measured) {
  const metrics = [
    ['headUnits', 1.0], ['shoulderHip', 0.2], ['armSpanRatio', 0.1], ['legRatio', 0.1],
  ];
  let best = null;
  for (const p of Object.values(BODY_PRESETS)) {
    let d = 0, used = 0;
    const per = {};
    for (const [key, scale] of metrics) {
      if (measured[key] == null) continue;
      const dd = (measured[key] - p[key]) / scale;
      per[key] = +dd.toFixed(2);
      d += dd * dd;
      used++;
    }
    if (!used) continue;
    if (!best || d < best.distance) best = { preset: p, distance: +d.toFixed(3), perMetric: per, used };
  }
  return best;
}

// Move shoulder/arm joints + head joints toward the preset's ratios.
// The shoulder scale uses the MEASURED mesh widths when available
// (measured.shoulderWidth/hipWidth): the preset's shoulder/hip ratio is
// defined on the body silhouette, and the rig's clavicle/thigh joint
// distance is much wider than the silhouette ratio, so scaling from the
// rig landmarks alone would pull the arms far inward (x0.65 on NeckFix).
// Falls back to rig landmarks when no mesh measurement is available.
export function applyPresetToRig(joints, preset, height, measured = {}) {
  const byName = new Map(joints.map((j) => [j.name, j]));
  const find = (...names) => names.map((n) => byName.get(n)).find(Boolean);
  const shoulderL = find('Clavicle_L', 'LeftShoulder');
  const shoulderR = find('Clavicle_R', 'RightShoulder');
  const hipL = find('Thigh_L', 'LeftUpLeg');
  const hipR = find('Thigh_R', 'RightUpLeg');
  const changes = [];
  const out = joints.map((j) => ({ ...j, position: [...j.position] }));
  let shoulderScale = null, shoulderSource = null;
  if (measured.shoulderWidth && measured.hipWidth && measured.shoulderWidth > 1e-6) {
    // Mesh-based: target silhouette shoulder = preset ratio x measured hip.
    shoulderScale = (preset.shoulderHip * measured.hipWidth) / measured.shoulderWidth;
    shoulderSource = 'mesh';
  } else if (shoulderL && shoulderR && hipL && hipR) {
    const curShoulder = Math.abs(shoulderL.position[0] - shoulderR.position[0]);
    const curHip = Math.abs(hipL.position[0] - hipR.position[0]);
    if (curShoulder > 1e-6 && curHip > 1e-6) {
      shoulderScale = (preset.shoulderHip * curHip) / curShoulder;
      shoulderSource = 'rig';
    }
  }
  if (shoulderScale != null) {
    const armRe = /^(Clavicle|UpperArm|ForeArm|Hand|Thumb|Index|Middle|Ring|Pinky|Weapon|IKHand|Palm|Wrist|Elbow|ShoulderTwist|LeftArm|RightArm|LeftForeArm|RightForeArm|LeftHand|RightHand|LeftShoulder|RightShoulder)/;
    for (const j of out) {
      if (!armRe.test(j.name)) continue;
      const before = j.position[0];
      j.position[0] = before * shoulderScale;
      if (Math.abs(before - j.position[0]) > 1e-9) {
        changes.push({ joint: j.name, axis: 'x', before: +before.toFixed(4), after: +j.position[0].toFixed(4) });
      }
    }
  }
  // Head size: scale head joints toward the neck base (0, 0.80H, 0).
  let headScale = null, headCapped = false;
  if (measured.headUnits && preset.headUnits) {
    headScale = measured.headUnits / preset.headUnits;
    const base = [0, 0.80 * height, 0];
    const headRe = /^(Head|Neck0?[123]?|Jaw|Eye|Brow|Cheek|MouthCorner|Tongue|Eyelid)/;
    // Cap: never push a head joint above the measured top of the head —
    // the preset's bigger head is aspirational, the mesh head is fixed.
    if (measured.headTopY && headScale > 1) {
      let maxY = -Infinity;
      for (const j of out) if (headRe.test(j.name)) maxY = Math.max(maxY, j.position[1]);
      if (maxY > base[1]) {
        const cap = (measured.headTopY - base[1]) / (maxY - base[1]);
        if (cap < headScale) { headScale = Math.max(cap, 1); headCapped = true; }
      }
    }
    for (const j of out) {
      if (!headRe.test(j.name)) continue;
      const before = [...j.position];
      j.position = [
        base[0] + (before[0] - base[0]) * headScale,
        base[1] + (before[1] - base[1]) * headScale,
        base[2] + (before[2] - base[2]) * headScale,
      ];
      if (len(sub(j.position, before)) > 1e-9) {
        changes.push({ joint: j.name, axis: 'xyz', before: before.map((v) => +v.toFixed(3)), after: j.position.map((v) => +v.toFixed(3)) });
      }
    }
  }
  return { joints: out, changes, scaleFactors: { shoulder: shoulderScale, shoulderSource, head: headScale, headCapped } };
}

// Compare measured ratios with the average-human reference.
export function proportionReport(measured) {
  const rows = [
    { metric: 'Đầu (đơn vị đầu)', measured: measured.headUnits, average: HUMAN_AVERAGES.headUnits, tol: 0.5, unit: 'đầu' },
    { metric: 'Sải tay / chiều cao', measured: measured.armSpanRatio, average: HUMAN_AVERAGES.armSpanRatio, tol: 0.05, unit: '×' },
    { metric: 'Vai / hông', measured: measured.shoulderHip, average: HUMAN_AVERAGES.shoulderHip, tol: 0.15, unit: '×' },
    { metric: 'Chân / chiều cao', measured: measured.legRatio, average: HUMAN_AVERAGES.legRatio, tol: 0.04, unit: '×' },
    { metric: 'Thân / chiều cao', measured: measured.torsoRatio, average: HUMAN_AVERAGES.torsoRatio, tol: 0.04, unit: '×' },
  ];
  return rows.map((r) => ({
    ...r,
    verdict: r.measured == null ? 'không đo được'
      : Math.abs(r.measured - r.average) <= r.tol ? 'chuẩn' : 'lệch',
  }));
}

// ---------------- 2. Humanoid skeleton ----------------
const FINGER_GROUPS = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];
const STD_FINGER_RE = /^(Thumb|Index|Middle|Ring|Pinky)(01|02|03|Tip)_[LR]$/;
const BASIC_FINGER_RE = /^(Left|Right)Hand(Thumb|Index|Middle|Ring|Pinky)1$/;
const TOE_RE = /^(Toe(_L|_R)?|ToeTip_[LR]|LeftToeBase|RightToeBase)$/;
const TWIST_RE = /Twist/;
const FACE_RE = /^(Jaw|Eye|Brow|Cheek|MouthCorner|Tongue|Eyelid)/;

export function countSkeleton(joints) {
  return {
    total: joints.length,
    fingers: joints.filter((j) => STD_FINGER_RE.test(j.name) || BASIC_FINGER_RE.test(j.name)).length,
    toes: joints.filter((j) => TOE_RE.test(j.name) || /^Ball_[LR]$/.test(j.name)).length,
    twists: joints.filter((j) => TWIST_RE.test(j.name)).length,
    face: joints.filter((j) => FACE_RE.test(j.name)).length,
  };
}

// Keep only the requested finger count (0/3/5) on an EXISTING joint list
// (used by the page to change finger count without regenerating the rig).
export function filterFingerCount(joints, count) {
  const keepGroup = count === 0 ? new Set()
    : count === 3 ? new Set(['Thumb', 'Index', 'Middle'])
    : new Set(FINGER_GROUPS);
  const removed = [];
  const kept = joints.filter((j) => {
    let m = j.name.match(STD_FINGER_RE);
    if (m && !keepGroup.has(m[1])) { removed.push(j.name); return false; }
    m = j.name.match(BASIC_FINGER_RE);
    if (m && !keepGroup.has(m[2])) { removed.push(j.name); return false; }
    return true;
  });
  const keptNames = new Set(kept.map((j) => j.name));
  const finalJoints = kept.filter((j) => {
    if (j.parent && !keptNames.has(j.parent)) { removed.push(j.name); return false; }
    return true;
  });
  return { joints: finalJoints, counts: countSkeleton(finalJoints), removed };
}

// Generate a rig, then keep only the requested finger count (0/3/5) and
// optionally drop toe bones. Children of a dropped joint are dropped too
// because every finger/toe segment carries its own matching name.
export function humanSkeleton(profileId, height, opts = {}) {
  const fingers = opts.fingers ?? 5;
  const toes = opts.toes ?? true;
  const rig = generateRig(profileId, height);
  const filtered = filterFingerCount(rig.joints, fingers);
  const removed = [...filtered.removed];
  let finalJoints = filtered.joints;
  if (!toes) {
    finalJoints = finalJoints.filter((j) => {
      if (TOE_RE.test(j.name)) { removed.push(j.name); return false; }
      return true;
    });
    const keptNames = new Set(finalJoints.map((j) => j.name));
    finalJoints = finalJoints.filter((j) => {
      if (j.parent && !keptNames.has(j.parent)) { removed.push(j.name); return false; }
      return true;
    });
  }
  return { rig: { profileId, height, joints: finalJoints }, counts: countSkeleton(finalJoints), removed };
}

// Fraction of sampled mesh verts within 0.05*height of the nearest bone
// segment, plus the same at 0.10 / 0.15 * height and the median distance.
// A robe-covered chibi scores LOW on the strict 5 cm figure (NeckFix:
// ~19% — the robe flare is up to 0.37 m from the spine), so the report
// shows all three bands instead of pretending the robe is skin-tight.
export function humanSkeletonCoverage(joints, positions, height, cap = 1500) {
  const byName = new Map(joints.map((j) => [j.name, j]));
  const segs = [];
  for (const j of joints) {
    const a = j.parent && byName.get(j.parent) ? byName.get(j.parent).position : j.position;
    segs.push([a, j.position]);
  }
  const step = Math.max(1, Math.floor(positions.length / cap));
  const dists = [];
  const threshold = 0.05 * height;
  for (let i = 0; i < positions.length; i += step) {
    const p = positions[i];
    let best = Infinity;
    for (const [a, b] of segs) best = Math.min(best, distPointSegment(p, a, b));
    dists.push(best);
  }
  const sorted = [...dists].sort((a, b) => a - b);
  const frac = (t) => dists.length ? dists.filter((d) => d <= t).length / dists.length : 0;
  return {
    coverage: frac(threshold), coverage10: frac(0.10 * height), coverage15: frac(0.15 * height),
    medianDist: sorted.length ? +sorted[Math.floor(sorted.length / 2)].toFixed(4) : null,
    covered: dists.filter((d) => d <= threshold).length, total: dists.length, threshold,
  };
}

// ---------------- 3. Estimated facial rig ----------------
// Face bones come from the rig itself (Advanced 133 has them) or from
// measured head geometry (autogen-face.js, which takes FLAT positions —
// triples are flattened here). Either way the UI must say these are
// ESTIMATED bones, not blendshapes and not facial capture.
// autogen-face.js names the estimated bones EyeL/BrowL (no underscore);
// the rig's own face bones (advanced133) use Eye_L/Brow_L. Rename here
// so added face bones and the EXPRESSIONS offsets use one convention.
const FACE_NAME_MAP = { EyeL: 'Eye_L', EyeR: 'Eye_R', BrowL: 'Brow_L', BrowR: 'Brow_R' };
export function faceBonesForRig(positions, height, rigJoints = []) {
  const rigFace = rigJoints.filter((j) => FACE_RE.test(j.name));
  if (rigFace.length >= 3) {
    return { bones: rigFace.map((j) => ({ name: j.name, parent: j.parent, position: [...j.position] })),
      source: 'rig', confidence: 'rig', head: null, eyes: null };
  }
  const flat = Array.isArray(positions[0]) ? positions.flat() : positions;
  const fb = faceBones(flat, height);
  const bones = fb.bones.map((b) => ({ ...b, name: FACE_NAME_MAP[b.name] || b.name }));
  return { bones, source: 'estimated', confidence: fb.confidence, head: fb.head, eyes: fb.eyes };
}

// Offsets in degrees, applied to the face bones (relative to bind pose).
// Convention: jaw open = rotate +x (chin moves down); brow raise = -x
// (brow moves up, toward +y); squint = +x on the eyes.
export const EXPRESSIONS = {
  vui: { label: 'Vui', offsets: { Jaw: [10, 0, 0], Brow_L: [-6, 0, 0], Brow_R: [-6, 0, 0], Eye_L: [-3, 0, 0], Eye_R: [-3, 0, 0], MouthCorner_L: [-8, 0, 0], MouthCorner_R: [-8, 0, 0] } },
  gian: { label: 'Giận', offsets: { Jaw: [3, 0, 0], Brow_L: [8, 0, 0], Brow_R: [8, 0, 0], Eye_L: [4, 0, 0], Eye_R: [4, 0, 0], MouthCorner_L: [5, 0, 0], MouthCorner_R: [5, 0, 0] } },
  buon: { label: 'Buồn', offsets: { Jaw: [5, 0, 0], Brow_L: [-8, 0, 0], Brow_R: [-8, 0, 0], Eye_L: [2, 0, 0], Eye_R: [2, 0, 0], MouthCorner_L: [6, 0, 0], MouthCorner_R: [6, 0, 0] } },
  ngacnhien: { label: 'Ngạc nhiên', offsets: { Jaw: [20, 0, 0], Brow_L: [-12, 0, 0], Brow_R: [-12, 0, 0], Eye_L: [-6, 0, 0], Eye_R: [-6, 0, 0], MouthCorner_L: [0, 0, 0], MouthCorner_R: [0, 0, 0] } },
  dau: { label: 'Đau', offsets: { Jaw: [12, 0, 0], Brow_L: [10, 0, 0], Brow_R: [-4, 0, 0], Eye_L: [5, 0, 0], Eye_R: [1, 0, 0], MouthCorner_L: [7, 0, 0], MouthCorner_R: [2, 0, 0] } },
};
export function expressionPose(id) {
  const e = EXPRESSIONS[id];
  if (!e) return null;
  return { id, label: e.label, offsets: JSON.parse(JSON.stringify(e.offsets)) };
}
export function blendExpressions(a, b, t) {
  const out = {};
  const keys = new Set([...Object.keys(a.offsets), ...Object.keys(b.offsets)]);
  for (const k of keys) {
    const va = a.offsets[k] || [0, 0, 0], vb = b.offsets[k] || [0, 0, 0];
    out[k] = [0, 1, 2].map((i) => +(va[i] + (vb[i] - va[i]) * t).toFixed(2));
  }
  return { id: `${a.id}->${b.id}`, label: `${a.label} → ${b.label} (${Math.round(t * 100)}%)`, offsets: out };
}

// ---------------- 4. Muscle bulge + corrective shape keys ----------------
// Cylinder bend model: a limb segment of length L and radius r bent by
// angle theta at its middle. In the joint zone (length 2r) the cross
// section collapses by cos(theta/2) — the classic LBS "candy wrapper".
// Muscle bulge = a radial bump in the same zone chosen so the segment
// volume is restored to 100% (solved exactly from the integral).
export function bendVolume(length, radius, bendDeg) {
  const theta = bendDeg * D2R;
  const zone = Math.min(2 * radius, length);
  const x0 = length / 2 - zone / 2;
  const collapse = 1 - Math.cos(theta / 2);
  const N = 64;
  const dx = length / N;
  let v = 0, i1 = 0;
  for (let i = 0; i < N; i++) {
    const x = (i + 0.5) * dx;
    const u = (x - x0) / zone;
    const inside = u >= 0 && u <= 1;
    const s = inside ? 1 - collapse * Math.sin(Math.PI * u) : 1;
    v += Math.PI * (radius * s) * (radius * s) * dx;
    if (inside) i1 += radius * s * Math.sin(Math.PI * u) * dx;
  }
  const v0 = Math.PI * radius * radius * length;
  // Solve pi*B^2*(zone/2) + 2*pi*B*i1 + (v - v0) = 0 for B >= 0.
  const A = Math.PI * zone / 2;
  const B1 = 2 * Math.PI * i1;
  const C = v - v0;
  const disc = B1 * B1 - 4 * A * C;
  const bulge = A > 1e-12 && disc >= 0 ? (-B1 + Math.sqrt(disc)) / (2 * A) : 0;
  return {
    retainedPct: +(100 * v / v0).toFixed(2),
    bulgeMm: +(bulge * 1000).toFixed(2),
    retainedWithBulgePct: 100,
    collapseFactor: +collapse.toFixed(4),
    zoneLen: +zone.toFixed(4),
  };
}

const CORRECTIVE_JOINTS = {
  elbow: { radiusFrac: 0.035, lengthFrac: 0.13 },
  knee: { radiusFrac: 0.045, lengthFrac: 0.22 },
  shoulder: { radiusFrac: 0.055, lengthFrac: 0.16 },
  hip: { radiusFrac: 0.065, lengthFrac: 0.22 },
};
// Corrective shape key for one joint at a bend angle: measures the LBS
// collapse before, and the bulge that restores volume after.
export function correctiveShapeKey(joint, bendDeg, height) {
  const spec = CORRECTIVE_JOINTS[joint];
  if (!spec) return null;
  const v = bendVolume(spec.lengthFrac * height, spec.radiusFrac * height, bendDeg);
  return {
    joint, bendDeg, radiusMm: +(spec.radiusFrac * height * 1000).toFixed(1),
    collapseBeforePct: +(100 - v.retainedPct).toFixed(2),
    bulgeMm: v.bulgeMm,
    collapseAfterPct: 0, // by construction: the bulge restores 100% in the model
  };
}

// ---------------- 5. Accessory bones: hair / skirt / cape ----------------
// Detected from vertex regions (counts only — the chain itself is built
// with rig-spring.js). A kind is "found" only with >= 20 verts.
export function detectAccessoryRegions(positions, height, bbox) {
  const feetY = bbox.min[1];
  const cx = (bbox.min[0] + bbox.max[0]) / 2;
  const cz = (bbox.min[2] + bbox.max[2]) / 2;
  const count = (test) => {
    let n = 0;
    for (const p of positions) if (test(p)) n++;
    return n;
  };
  const hair = count((p) => (p[1] - feetY) / height > 0.84 && p[2] < cz - 0.01 * height);
  const skirt = count((p) => {
    const y = (p[1] - feetY) / height;
    return y >= 0.25 && y <= 0.55 && Math.abs(p[0] - cx) > 0.12 * height;
  });
  const cape = count((p) => {
    const y = (p[1] - feetY) / height;
    return y >= 0.45 && y <= 0.85 && p[2] < cz - 0.08 * height;
  });
  return {
    hair: { found: hair >= 20, vertCount: hair, anchor: 'Head', direction: [0, -0.9, -0.35] },
    skirt: { found: skirt >= 20, vertCount: skirt, anchor: 'Pelvis', direction: [0, -1, 0] },
    cape: { found: cape >= 20, vertCount: cape, anchor: 'UpperChest', direction: [0, -0.95, -0.3] },
  };
}

const ACCESSORY_DEFS = {
  hair: { anchor: 'Head', count: 3, direction: [0, -0.9, -0.35], fallbacks: ['Neck01', 'Chest'] },
  skirt: { anchor: 'Pelvis', count: 4, direction: [0, -1, 0], fallbacks: ['Spine02', 'Spine01'] },
  cape: { anchor: 'UpperChest', count: 4, direction: [0, -0.95, -0.3], fallbacks: ['Chest', 'Spine02'] },
};
export function addAccessoryChain(joints, kind, height, opts = {}) {
  const def = ACCESSORY_DEFS[kind];
  if (!def) return null;
  const names = new Set(joints.map((j) => j.name));
  const anchor = [def.anchor, ...def.fallbacks].find((n) => names.has(n));
  if (!anchor) return null;
  const res = addSpringChain(joints, anchor, {
    count: opts.count ?? def.count,
    linkLength: opts.linkLength ?? 0.07 * height,
    direction: def.direction,
    stiffness: opts.stiffness ?? 0.6,
    damping: opts.damping ?? 0.2,
  });
  if (res.error) return null;
  return { joints: res.joints, spring: res.spring, kind, anchor };
}
export function previewAccessorySwing(spring, amplitude = 0.1, freqHz = 2, duration = 2) {
  return estimateSwing(spring, amplitude, freqHz, duration);
}

// ---------------- 6. Full-body IK ----------------
// FABRIK for the spine chain (root fixed, end pulled to target).
export function solveSpineFabrik(joints, target, opts = {}) {
  const iterations = opts.iterations ?? 12;
  const tol = opts.tol ?? 0.001;
  const byName = new Map(joints.map((j) => [j.name, j]));
  const stdChain = ['Spine01', 'Spine02', 'Chest', 'UpperChest', 'Neck01'];
  const basicChain = ['Spine', 'Spine1', 'Spine2', 'Neck'];
  const chain = stdChain.every((n) => byName.has(n)) ? stdChain
    : basicChain.every((n) => byName.has(n)) ? basicChain : null;
  if (!chain) return null;
  const pts = chain.map((n) => [...byName.get(n).position]);
  const lens = [];
  for (let i = 0; i < pts.length - 1; i++) lens.push(len(sub(pts[i + 1], pts[i])));
  const root = [...pts[0]];
  let endError = len(sub(pts[pts.length - 1], target));
  let used = 0;
  for (let it = 0; it < iterations; it++) {
    used = it + 1;
    // Forward: pin the end to the target, pull each joint toward the next.
    pts[pts.length - 1] = [...target];
    for (let i = pts.length - 2; i >= 0; i--) {
      const d = sub(pts[i + 1], pts[i]);
      const l = len(d);
      if (l < 1e-12) continue;
      pts[i] = add(pts[i + 1], scale(d, -lens[i] / l));
    }
    // Backward: pin the root, push each joint away from the previous.
    pts[0] = [...root];
    for (let i = 0; i < pts.length - 1; i++) {
      const d = sub(pts[i + 1], pts[i]);
      const l = len(d);
      if (l < 1e-12) continue;
      pts[i + 1] = add(pts[i], scale(d, lens[i] / l));
    }
    endError = len(sub(pts[pts.length - 1], target));
    if (endError <= tol) break;
  }
  // Pole alignment (P5): plain FABRIK keeps whatever bend plane the rest
  // chain had, so a sideways lean can leave the spine twisted out of the
  // lean plane. Rotate the middles about the root->end axis so the bend
  // plane contains the lean direction (opts.pole, or the horizontal
  // component of root->target by default). The rotation keeps the root
  // and the end fixed, so endError does not change.
  let poleBefore = 0, poleAfter = 0;
  let pole = opts.pole || null;
  if (!pole) {
    const lean = [target[0] - root[0], 0, target[2] - root[2]];
    if (len(lean) > 1e-6) pole = add(root, norm(lean));
  }
  let finalPts = pts;
  if (pole) {
    poleBefore = poleDeviationDeg(pts, pole);
    finalPts = alignChainToPole(pts, pole);
    poleAfter = poleDeviationDeg(finalPts, pole);
    endError = len(sub(finalPts[finalPts.length - 1], target));
  }
  const positions = {};
  chain.forEach((n, i) => { positions[n] = finalPts[i]; });
  return { positions, chain, endError, endErrorMm: +(endError * 1000).toFixed(2),
    iterations: used, converged: endError <= tol,
    poleDeviationDeg: +poleAfter.toFixed(2), poleDeviationBeforeDeg: +poleBefore.toFixed(2) };
}

// Foot roll: heel strike -> flat -> toe push-off (degrees, clamped 0..60).
export function footRollAngles(heelDeg = 0, ballDeg = 0, toeDeg = 0) {
  const c = (v) => clamp(v, 0, 60);
  return { Heel: [c(heelDeg), 0, 0], Ball: [c(ballDeg), 0, 0], Toe: [c(toeDeg), 0, 0],
    total: c(heelDeg) + c(ballDeg) + c(toeDeg) };
}

// Head look-at: yaw/pitch (degrees) from the head to a target point.
export function headLookAt(headPos, targetPos) {
  const d = sub(targetPos, headPos);
  const yaw = Math.atan2(d[0], d[2]) / D2R;
  const pitch = Math.atan2(d[1], Math.hypot(d[0], d[2])) / D2R;
  return { yawDeg: +yaw.toFixed(2), pitchDeg: +pitch.toFixed(2), distance: +len(d).toFixed(3) };
}

// Per-chain two-bone IK report: end error in mm (0 when the target is
// inside the limb's reach, the overshoot distance when it is not).
export function ikChainReport(joints, targets = {}) {
  const style = detectChainStyle(joints);
  if (!style || !CHAINS[style]) return { style, chains: [] };
  const byName = new Map(joints.map((j) => [j.name, j]));
  const chains = [];
  for (const [key, def] of Object.entries(CHAINS[style])) {
    const { root: r, mid: m, end: e, pole } = def;
    if (!byName.has(r) || !byName.has(m) || !byName.has(e)) continue;
    const target = targets[key] || byName.get(e).position;
    const res = solveTwoBoneIK(byName.get(r).position, byName.get(m).position,
      byName.get(e).position, target, pole);
    chains.push({ chain: key, reachable: res.reachable, bendDeg: +res.bendDeg.toFixed(1),
      endErrorMm: +(len(sub(res.end, target)) * 1000).toFixed(2) });
  }
  return { style, chains };
}
export { applyIKToJoints };

// ---------------- 7. Human pose library ----------------
// Rotations in degrees [rx, ry, rz], standard64 joint names.
// x = swing forward (-90 = arm/leg pointing forward), z = abduction
// (+z = left arm out, -z = right arm out). rootY lowers the hips (sit /
// squat / crouch) and is applied as a Pelvis position offset.
export const HUMAN_POSES = [
  { id: 'tpose', name: 'T-pose', joints: { UpperArm_L: [0, 0, 80], UpperArm_R: [0, 0, -80] } },
  { id: 'apose', name: 'A-pose', joints: { UpperArm_L: [0, 0, 40], UpperArm_R: [0, 0, -40] } },
  { id: 'attention', name: 'Nghiêm', joints: {} },
  { id: 'salute', name: 'Chào (tay lên trán)', joints: { UpperArm_R: [0, 0, -110], ForeArm_R: [-110, 0, 0] } },
  { id: 'sit', name: 'Ngồi', rootY: -0.35, joints: { Thigh_L: [80, 0, 0], Thigh_R: [80, 0, 0], Calf_L: [-80, 0, 0], Calf_R: [-80, 0, 0], Spine01: [8, 0, 0], Spine02: [8, 0, 0] } },
  { id: 'squat', name: 'Ngồi xổm', rootY: -0.45, joints: { Thigh_L: [100, 0, 0], Thigh_R: [100, 0, 0], Calf_L: [-100, 0, 0], Calf_R: [-100, 0, 0], Spine01: [15, 0, 0], Spine02: [15, 0, 0] } },
  { id: 'aim', name: 'Ngắm bắn', joints: { UpperArm_R: [-85, 0, 0], ForeArm_R: [-10, 0, 0], UpperArm_L: [-70, 0, 20], Head: [0, -15, 0], Spine02: [0, 10, 0] } },
  { id: 'wave', name: 'Vẫy tay', joints: { UpperArm_R: [0, 0, -115], ForeArm_R: [-25, 0, 0] } },
  { id: 'bow', name: 'Cúi chào', joints: { Spine01: [12, 0, 0], Spine02: [12, 0, 0], Head: [8, 0, 0], UpperArm_L: [10, 0, 10], UpperArm_R: [10, 0, -10] } },
  { id: 'walk', name: 'Đi (giữa bước)', joints: { Thigh_L: [28, 0, 0], Thigh_R: [-28, 0, 0], Calf_L: [-10, 0, 0], Calf_R: [-5, 0, 0], UpperArm_L: [-22, 0, 0], UpperArm_R: [22, 0, 0], Spine02: [3, 0, 0] } },
  { id: 'run', name: 'Chạy (giữa bước)', joints: { Thigh_L: [45, 0, 0], Thigh_R: [-45, 0, 0], Calf_L: [-40, 0, 0], Calf_R: [-15, 0, 0], UpperArm_L: [-38, 0, 0], UpperArm_R: [38, 0, 0], Spine01: [5, 0, 0], Spine02: [5, 0, 0] } },
  { id: 'jump', name: 'Nhảy', rootY: 0.15, joints: { Thigh_L: [40, 0, 0], Thigh_R: [40, 0, 0], Calf_L: [-50, 0, 0], Calf_R: [-50, 0, 0], UpperArm_L: [0, 0, 120], UpperArm_R: [0, 0, -120], Spine02: [-5, 0, 0] } },
  { id: 'point', name: 'Chỉ tay', joints: { UpperArm_R: [-90, 0, 0], ForeArm_R: [-5, 0, 0], Head: [0, -10, 0] } },
  { id: 'crossarms', name: 'Khoanh tay', joints: { UpperArm_L: [-30, 0, 25], UpperArm_R: [-30, 0, -25], ForeArm_L: [-100, 0, 0], ForeArm_R: [-100, 0, 0] } },
  { id: 'handsonhips', name: 'Chống hông', joints: { UpperArm_L: [0, 0, 45], UpperArm_R: [0, 0, -45], ForeArm_L: [-95, 0, 0], ForeArm_R: [-95, 0, 0] } },
  { id: 'pray', name: 'Chắp tay', joints: { UpperArm_L: [-45, 0, 15], UpperArm_R: [-45, 0, -15], ForeArm_L: [-90, 0, 0], ForeArm_R: [-90, 0, 0] } },
  { id: 'clap', name: 'Vỗ tay', joints: { UpperArm_L: [-80, 0, 10], UpperArm_R: [-80, 0, -10], ForeArm_L: [-20, 0, 0], ForeArm_R: [-20, 0, 0] } },
  { id: 'dance', name: 'Nhảy múa', joints: { UpperArm_L: [0, 0, 120], UpperArm_R: [-60, 0, -30], Thigh_L: [20, 0, 0], Calf_L: [-30, 0, 0], Spine02: [0, 0, 8] } },
  { id: 'push', name: 'Đẩy', joints: { UpperArm_L: [-85, 0, 0], UpperArm_R: [-85, 0, 0], ForeArm_L: [-5, 0, 0], ForeArm_R: [-5, 0, 0], Spine02: [5, 0, 0] } },
  { id: 'pull', name: 'Kéo', joints: { UpperArm_L: [-60, 0, 0], UpperArm_R: [-60, 0, 0], ForeArm_L: [-30, 0, 0], ForeArm_R: [-30, 0, 0], Spine02: [-8, 0, 0] } },
  { id: 'crouch', name: 'Lén lút', rootY: -0.25, joints: { Thigh_L: [60, 0, 0], Thigh_R: [60, 0, 0], Calf_L: [-60, 0, 0], Calf_R: [-60, 0, 0], Spine01: [12, 0, 0], Spine02: [12, 0, 0] } },
];
export function getPose(id) { return HUMAN_POSES.find((p) => p.id === id) || null; }
export function validatePose(pose, jointNames) {
  const missing = Object.keys(pose.joints).filter((n) => !jointNames.includes(n));
  const outOfRange = Object.entries(pose.joints)
    .filter(([, v]) => v.some((a) => Math.abs(a) > 180)).map(([n]) => n);
  return { ok: missing.length === 0 && outOfRange.length === 0, missing, outOfRange };
}
// Pose -> poseTracks shape used by the page (samplePose / applyPoseAt).
export function poseToTracks(pose, t = 0) {
  const tracks = {};
  for (const [bone, v] of Object.entries(pose.joints)) {
    tracks[bone] = { rot: [{ t, v: [...v], ease: 'linear' }] };
  }
  if (pose.rootY) {
    tracks.Pelvis = tracks.Pelvis || {};
    tracks.Pelvis.pos = [{ t, v: [0, pose.rootY, 0], ease: 'linear' }];
  }
  return tracks;
}
export function serializePose(name, tracks) {
  return JSON.stringify({ name, kind: 'basicrig-human-pose', tracks }, null, 2);
}
export function parsePoseJson(text) {
  let obj;
  try { obj = JSON.parse(text); } catch (e) { return { ok: false, error: 'JSON không hợp lệ: ' + e.message }; }
  if (!obj || typeof obj !== 'object' || !obj.tracks || typeof obj.tracks !== 'object') {
    return { ok: false, error: 'File pose phải có trường tracks' };
  }
  for (const [bone, tr] of Object.entries(obj.tracks)) {
    for (const kind of ['rot', 'pos']) {
      if (!tr[kind]) continue;
      if (!Array.isArray(tr[kind]) || tr[kind].some((k) => !Array.isArray(k.v) || typeof k.t !== 'number')) {
        return { ok: false, error: `Track ${bone}.${kind} không hợp lệ` };
      }
    }
  }
  return { ok: true, name: obj.name || 'pose', tracks: obj.tracks };
}

// ---------------- 8. Human locomotion ----------------
// Walk/run reuse the analytic foot-planting generator; the foot-slide
// number is measured from the generated track VALUES, not the formula.
export function humanLocomotion(kind, speed, height) {
  if (kind === 'jump') {
    const clip = generateProceduralClip({ id: 'jump', name: 'Jump', kind: 'jump', duration: 1.0 });
    const hips = clip.tracks.find((tr) => tr.bone === 'hips' && tr.unit === 'm');
    const hipsAmpM = hips ? Math.max(...hips.values.map((v) => Math.abs(v))) : null;
    return { clip, kind, speed, measure: { hipsAmpM, note: 'nhảy: chân rời đất, không đo trượt chân' }, params: null };
  }
  const clip = generateLocomotionClip({ kind, speed, height });
  const measure = measureFootSlide(clip, { speed, strideLength: clip.params.strideLength, height, kind });
  return { clip, kind, speed, measure, params: clip.params };
}

// ---------------- 9. Mixamo retarget ----------------
// Map the 23 roles on source and target rigs, then report which roles
// retarget cleanly, which are missing, and which lose twist bones.
export function retargetReport(sourceJointNames, targetJointNames) {
  const mapA = autoMap(sourceJointNames);
  const mapB = autoMap(targetJointNames);
  const roles = [];
  const twistLoss = [];
  const twistFor = {
    upperArmL: ['UpperArmTwist_L', 'ForeArmTwist_L'],
    upperArmR: ['UpperArmTwist_R', 'ForeArmTwist_R'],
    thighL: ['ThighTwist_L', 'CalfTwist_L'],
    thighR: ['ThighTwist_R', 'CalfTwist_R'],
  };
  for (const role of Object.keys(mapA.map)) {
    const s = mapA.map[role], t = mapB.map[role];
    const status = !s ? 'missing-source' : !t ? 'missing-target' : 'ok';
    roles.push({ role, source: s || null, target: t || null, status });
    if (status === 'ok' && twistFor[role]) {
      const hasTwist = twistFor[role].some((n) => targetJointNames.includes(n));
      if (!hasTwist) twistLoss.push(role);
    }
  }
  const mapped = roles.filter((r) => r.status === 'ok').length;
  const ambiguousOf = (m) => m.warnings.filter((w) => /ambiguous/.test(w.text)).map((w) => w.role);
  return { mapped, total: roles.length, roles, twistLoss,
    sourceAmbiguous: ambiguousOf(mapA), targetAmbiguous: ambiguousOf(mapB) };
}

const STD_TO_BASIC = {
  UpperArm_L: 'LeftArm', ForeArm_L: 'LeftForeArm', Hand_L: 'LeftHand',
  UpperArm_R: 'RightArm', ForeArm_R: 'RightForeArm', Hand_R: 'RightHand',
  Thigh_L: 'LeftUpLeg', Calf_L: 'LeftLeg', Foot_L: 'LeftFoot',
  Thigh_R: 'RightUpLeg', Calf_R: 'RightLeg', Foot_R: 'RightFoot',
  Spine01: 'Spine', Spine02: 'Spine1', Chest: 'Spine2', Head: 'Head',
};
// FK deviation: apply the same sample rotations to the source and target
// rigs (mapping joint names), then measure the angle between the limb
// end directions (hand vs shoulder, foot vs hip). Same rest pose -> ~0.
// NOTE: the sample rotations are written in standard64 names. Each side
// must be mapped to ITS OWN names — passing them raw to a basic35 source
// silently skips every rotation (no such joint) and the deviation reads
// ~90° even though both rigs would do the same pose.
export function retargetDeviation(sourceJoints, targetJoints, samplePoses) {
  const mapToRig = (rotations, rigJoints) => {
    const out = {};
    for (const [k, v] of Object.entries(rotations)) {
      if (rigJoints.some((j) => j.name === k)) { out[k] = v; continue; }
      const alt = STD_TO_BASIC[k];
      if (alt && rigJoints.some((j) => j.name === alt)) out[alt] = v;
    }
    return out;
  };
  const samples = [];
  for (const sample of samplePoses) {
    const fkS = fkWorldPositions(sourceJoints, mapToRig(sample.rotations, sourceJoints));
    const fkT = fkWorldPositions(targetJoints, mapToRig(sample.rotations, targetJoints));
    const limbDir = (fk, shoulder, end) =>
      (fk.positions[shoulder] && fk.positions[end]) ? sub(fk.positions[end], fk.positions[shoulder]) : null;
    const devs = [];
    const sHand = limbDir(fkS, 'UpperArm_R', 'Hand_R') || limbDir(fkS, 'RightArm', 'RightHand');
    const tHand = limbDir(fkT, 'UpperArm_R', 'Hand_R') || limbDir(fkT, 'RightArm', 'RightHand');
    if (sHand && tHand) devs.push(angleBetween(sHand, tHand));
    const sFoot = limbDir(fkS, 'Thigh_R', 'Foot_R') || limbDir(fkS, 'RightUpLeg', 'RightFoot');
    const tFoot = limbDir(fkT, 'Thigh_R', 'Foot_R') || limbDir(fkT, 'RightUpLeg', 'RightFoot');
    if (sFoot && tFoot) devs.push(angleBetween(sFoot, tFoot));
    samples.push({ name: sample.name, deviationDeg: devs.length ? +Math.max(...devs).toFixed(3) : null });
  }
  const vals = samples.map((s) => s.deviationDeg).filter((v) => v != null);
  return { samples, maxDeviationDeg: vals.length ? +Math.max(...vals).toFixed(3) : null };
}
export const RETARGET_SAMPLE_POSES = [
  { name: 'tay phải giơ ngang', rotations: { UpperArm_R: [0, 0, -90] } },
  { name: 'chân phải bước', rotations: { Thigh_R: [45, 0, 0], Calf_R: [-30, 0, 0] } },
  { name: 'cúi người', rotations: { Spine01: [15, 0, 0], Spine02: [15, 0, 0], Head: [8, 0, 0] } },
];

// ---------------- 10. Advanced weight paint ----------------
// Weight representation (same as js/basicrig-weights.js): weights =
// [[{bone, w}], ...] where bone is the SEGMENT index (0..N-1), weights
// sum to 1 per vertex. boneNames[i] is that segment's bone name.
function addDelta(list, bone, delta) {
  const cur = list.map((e) => ({ ...e }));
  const e = cur.find((x) => x.bone === bone);
  if (e) e.w = clamp(e.w + delta, 0, 1);
  else if (delta > 0) cur.push({ bone, w: clamp(delta, 0, 1) });
  return normalizeVertexWeights(cur);
}
// Brush with falloff: delta * falloff(1 - d/radius). 'smooth' is the
// smoothstep falloff (soft edge), 'linear' is a straight cone.
export function paintWeightsFalloff(weights, positions, hitPoint, bone, delta, radius, falloff = 'smooth') {
  const out = weights.map((w) => w.map((e) => ({ ...e })));
  for (let i = 0; i < positions.length; i++) {
    const d = len(sub(positions[i], hitPoint));
    if (d >= radius) continue;
    const u = 1 - d / radius;
    const f = falloff === 'linear' ? u : u * u * (3 - 2 * u);
    out[i] = addDelta(out[i], bone, delta * f);
  }
  return out;
}
// Per-vertex deltas (used by the page's chunked stroke flow, which scans
// touched verts itself and applies the selected falloff).
export function paintWeightsDeltaMap(weights, vertDeltas, bone) {
  const out = weights.map((w) => w.map((e) => ({ ...e })));
  for (const { vi, delta } of vertDeltas) {
    if (vi < 0 || vi >= out.length) continue;
    out[vi] = addDelta(out[vi], bone, delta);
  }
  return out;
}
export function blurWeights(weights, adjacency, passes = 1) {
  let out = weights;
  for (let i = 0; i < passes; i++) out = smoothWeightsOnce(out, adjacency);
  return out;
}
export function neighbourVarianceBeforeAfter(before, after, indices) {
  return {
    before: +neighbourWeightVariance(before, indices).toFixed(4),
    after: +neighbourWeightVariance(after, indices).toFixed(4),
  };
}

// Mirror L<->R: copy each vertex's weights from its mirrored twin (spatial
// hash, 27-cell neighbourhood), remapping bone indices L<->R / Left<->Right.
// A bone with no mirrored counterpart keeps its original index.
export function mirrorBoneName(name) {
  if (/_L$/.test(name)) return name.replace(/_L$/, '_R');
  if (/_R$/.test(name)) return name.replace(/_R$/, '_L');
  if (/^Left/.test(name)) return name.replace(/^Left/, 'Right');
  if (/^Right/.test(name)) return name.replace(/^Right/, 'Left');
  return name;
}
export function mirrorWeights(weights, positions, boneNames, cx) {
  const cell = 0.01;
  const key = (p) => `${Math.round(p[0] / cell)},${Math.round(p[1] / cell)},${Math.round(p[2] / cell)}`;
  const byKey = new Map();
  for (let i = 0; i < positions.length; i++) {
    const k = key(positions[i]);
    if (!byKey.has(k)) byKey.set(k, i);
  }
  const idx = new Map(boneNames.map((n, i) => [n, i]));
  const out = weights.map((w) => w.map((e) => ({ ...e })));
  let mirrored = 0, unmatched = 0;
  for (let i = 0; i < positions.length; i++) {
    const p = positions[i];
    const mirror = [2 * cx - p[0], p[1], p[2]];
    let best = -1, bestD = Infinity;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const k = `${Math.round(mirror[0] / cell) + dx},${Math.round(mirror[1] / cell) + dy},${Math.round(mirror[2] / cell) + dz}`;
      const j = byKey.get(k);
      if (j == null || j === i) continue;
      const d = len(sub(positions[j], mirror));
      if (d < bestD) { bestD = d; best = j; }
    }
    if (best < 0 || bestD > 0.02) { unmatched++; continue; }
    const dst = [];
    for (const e of weights[best]) {
      const mName = mirrorBoneName(boneNames[e.bone] ?? '');
      const mi = idx.get(mName);
      dst.push({ bone: mi != null ? mi : e.bone, w: e.w });
    }
    out[i] = normalizeVertexWeights(dst);
    mirrored++;
  }
  return { weights: out, mirroredCount: mirrored, unmatchedCount: unmatched };
}

// ---------------- 12. Breathing / idle layer ----------------
// One breath cycle = chest expands (spine x), hips bob a few mm, arms
// lift slightly. The clip is ADDITIVE: the page adds its values on top
// of whatever clip is playing (additiveBlend / applyBreathAt).
export function breathingLayer({ ratePerMin = 12, chestAmpDeg = 2, hipsAmpM = 0.004, duration = 4, fps = 24 } = {}) {
  const period = 60 / ratePerMin;
  const cycles = duration / period;
  const frames = Math.max(2, Math.round(duration * fps));
  const times = [], spine = [], hips = [], armL = [], armR = [];
  for (let f = 0; f <= frames; f++) {
    const u = f / frames;
    const v = Math.sin(2 * Math.PI * cycles * u);
    times.push(u * duration);
    spine.push(chestAmpDeg * v);
    hips.push(hipsAmpM * v);
    armL.push(1 * v);
    armR.push(-1 * v);
  }
  spine[spine.length - 1] = spine[0];
  hips[hips.length - 1] = hips[0];
  armL[armL.length - 1] = armL[0];
  armR[armR.length - 1] = armR[0];
  return {
    id: 'breath', name: 'Breathing', duration, fps, frames, procedural: true,
    tracks: [
      { bone: 'spine', axis: 'x', unit: 'deg', times, values: spine },
      { bone: 'hips', axis: 'y', unit: 'm', times, values: hips },
      { bone: 'armL', axis: 'z', unit: 'deg', times, values: armL },
      { bone: 'armR', axis: 'z', unit: 'deg', times, values: armR },
    ],
  };
}
// Linear sample of one proc track with loop wrap.
export function sampleProcTrack(track, t) {
  const { times, values } = track;
  if (!times.length) return 0;
  const dur = times[times.length - 1] || 1;
  let tt = ((t % dur) + dur) % dur;
  if (tt <= times[0]) return values[0];
  let i = 0;
  while (i < times.length - 2 && times[i + 1] < tt) i++;
  const u = (tt - times[i]) / (times[i + 1] - times[i] || 1);
  return values[i] + (values[i + 1] - values[i]) * u;
}
// Additive blend: base + weight * layer, sampled on the union of times.
// Last value is forced = first value so the loop seams exactly.
export function additiveBlend(base, layer, weight = 1) {
  const byKey = new Map();
  const keyOf = (tr) => tr.bone + '|' + tr.axis;
  for (const tr of base.tracks) byKey.set(keyOf(tr), { base: tr, layer: null });
  for (const tr of layer.tracks) {
    const k = keyOf(tr);
    if (!byKey.has(k)) byKey.set(k, { base: null, layer: tr });
    else byKey.get(k).layer = tr;
  }
  const tracks = [];
  for (const [key, { base: bt, layer: lt }] of byKey) {
    const allTimes = [...new Set([...(bt ? bt.times : []), ...(lt ? lt.times : [])])].sort((a, b) => a - b);
    const values = allTimes.map((t) => (bt ? sampleProcTrack(bt, t) : 0) + weight * (lt ? sampleProcTrack(lt, t) : 0));
    values[values.length - 1] = values[0];
    const [bone, axis] = key.split('|');
    tracks.push({ bone, axis, unit: (bt || lt).unit || 'deg', times: allTimes, values });
  }
  return { id: base.id + '+breath', name: base.name + ' + Breathing', duration: base.duration,
    fps: base.fps, frames: base.frames, procedural: true, tracks };
}

// ---------------- 13. Detailed hands ----------------
// Finger curl = rotate +x per segment (fingertips toward the palm).
// Naming: 'standard64' (Thumb01_L ...) or 'basic35' (LeftHandThumb1 ...).
const FINGER_SEG = ['01', '02'];
export const HAND_POSES = {
  fist: { label: 'Nắm đấm', finger: 80, thumb: 50, thumbSpread: 25 },
  point: { label: 'Chỉ tay', finger: 80, thumb: 30, thumbSpread: 10, straight: ['Index'] },
  peace: { label: 'Peace', finger: 80, thumb: 30, thumbSpread: 10, straight: ['Index', 'Middle'] },
  grip: { label: 'Cầm nắm', finger: 55, thumb: 35, thumbSpread: 15 },
};
export function handPoseAngles(poseId, side, naming = 'standard64') {
  const spec = HAND_POSES[poseId];
  if (!spec) return null;
  const S = side === 'R' ? 'R' : 'L';
  const straight = new Set(spec.straight || []);
  const out = {};
  for (const g of FINGER_GROUPS) {
    const curl = straight.has(g) ? 0 : spec.finger;
    for (const seg of FINGER_SEG) {
      const name = naming === 'basic35'
        ? `${S === 'L' ? 'Left' : 'Right'}Hand${g}${seg === '01' ? '1' : '2'}`
        : `${g}${seg}_${S}`;
      out[name] = [curl, 0, 0];
    }
  }
  const thumbName = naming === 'basic35'
    ? `${S === 'L' ? 'Left' : 'Right'}HandThumb1`
    : `Thumb01_${S}`;
  out[thumbName] = [spec.thumb, 0, spec.thumbSpread];
  return out;
}
// Two-bone IK for one finger: positions {base, mid, tip}, target point.
// pole is optional (solver default [0,0,-1] = curl backward toward the palm).
export function fingerIK(fingerPositions, target, pole) {
  const res = solveTwoBoneIK(fingerPositions.base, fingerPositions.mid, fingerPositions.tip, target, pole);
  return { positions: { base: res.root, mid: res.mid, tip: res.end },
    endErrorMm: +(len(sub(res.end, target)) * 1000).toFixed(2),
    reachable: res.reachable, bendDeg: +res.bendDeg.toFixed(1) };
}

// ---------------- 14. Multi-segment spine ----------------
// Bend/twist split evenly over the 4 spine segments (standard64) or the
// 3 segments (basic35). The page applies only the names that exist.
export function spineBendAngles(bendDeg, twistDeg) {
  const per = bendDeg / 4, tw = twistDeg / 4;
  return {
    Spine01: [per, tw, 0], Spine02: [per, tw, 0], Chest: [per, tw, 0], UpperChest: [per, tw, 0],
    Spine: [bendDeg / 3, twistDeg / 3, 0], Spine1: [bendDeg / 3, twistDeg / 3, 0],
    Spine2: [bendDeg / 3, twistDeg / 3, 0],
  };
}

// ---------------- 16. Export bone-name presets ----------------
// Mixamo and Unity Humanoid names for the standard64 rig. null = that
// joint has no counterpart in the preset (kept under its original name
// in the export and listed as unmapped in the report).
export const EXPORT_NAME_MAPS = {
  mixamo: {
    Pelvis: 'Hips', Spine01: 'Spine', Spine02: 'Spine1', Chest: 'Spine2',
    Neck01: 'Neck', Head: 'Head',
    Clavicle_L: 'LeftShoulder', UpperArm_L: 'LeftArm', ForeArm_L: 'LeftForeArm', Hand_L: 'LeftHand',
    Thumb01_L: 'LeftHandThumb1', Thumb02_L: 'LeftHandThumb2', Thumb03_L: 'LeftHandThumb3',
    Index01_L: 'LeftHandIndex1', Index02_L: 'LeftHandIndex2', Index03_L: 'LeftHandIndex3',
    Middle01_L: 'LeftHandMiddle1', Middle02_L: 'LeftHandMiddle2', Middle03_L: 'LeftHandMiddle3',
    Ring01_L: 'LeftHandRing1', Ring02_L: 'LeftHandRing2', Ring03_L: 'LeftHandRing3',
    Pinky01_L: 'LeftHandPinky1', Pinky02_L: 'LeftHandPinky2', Pinky03_L: 'LeftHandPinky3',
    Clavicle_R: 'RightShoulder', UpperArm_R: 'RightArm', ForeArm_R: 'RightForeArm', Hand_R: 'RightHand',
    Thumb01_R: 'RightHandThumb1', Thumb02_R: 'RightHandThumb2', Thumb03_R: 'RightHandThumb3',
    Index01_R: 'RightHandIndex1', Index02_R: 'RightHandIndex2', Index03_R: 'RightHandIndex3',
    Middle01_R: 'RightHandMiddle1', Middle02_R: 'RightHandMiddle2', Middle03_R: 'RightHandMiddle3',
    Ring01_R: 'RightHandRing1', Ring02_R: 'RightHandRing2', Ring03_R: 'RightHandRing3',
    Pinky01_R: 'RightHandPinky1', Pinky02_R: 'RightHandPinky2', Pinky03_R: 'RightHandPinky3',
    Thigh_L: 'LeftUpLeg', Calf_L: 'LeftLeg', Foot_L: 'LeftFoot', Toe_L: 'LeftToeBase',
    Thigh_R: 'RightUpLeg', Calf_R: 'RightLeg', Foot_R: 'RightFoot', Toe_R: 'RightToeBase',
  },
  unity: {
    Pelvis: 'Hips', Spine01: 'Spine', Spine02: 'Chest', Chest: 'UpperChest',
    Neck01: 'Neck', Head: 'Head',
    Clavicle_L: 'LeftShoulder', UpperArm_L: 'LeftUpperArm', ForeArm_L: 'LeftLowerArm', Hand_L: 'LeftHand',
    Clavicle_R: 'RightShoulder', UpperArm_R: 'RightUpperArm', ForeArm_R: 'RightLowerArm', Hand_R: 'RightHand',
    Thigh_L: 'LeftUpperLeg', Calf_L: 'LeftLowerLeg', Foot_L: 'LeftFoot', Toe_L: 'LeftToes',
    Thigh_R: 'RightUpperLeg', Calf_R: 'RightLowerLeg', Foot_R: 'RightFoot', Toe_R: 'RightToes',
  },
};
// Rename joints per preset. Returns renamed joints + mapping report.
export function renameJoints(joints, preset) {
  const map = EXPORT_NAME_MAPS[preset];
  if (!map) return null;
  const mapping = [], unmapped = [], seen = new Map(), duplicates = [];
  const renamed = joints.map((j) => {
    const to = map[j.name];
    if (!to) { unmapped.push(j.name); return { ...j }; }
    if (seen.has(to)) duplicates.push({ name: to, from: [seen.get(to), j.name] });
    else seen.set(to, j.name);
    mapping.push({ from: j.name, to });
    return { ...j, name: to };
  });
  return { joints: renamed, mapping, unmapped, duplicates };
}
