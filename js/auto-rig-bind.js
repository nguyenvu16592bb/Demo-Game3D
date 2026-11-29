// auto-rig-bind.js — bind plan for real THREE bones (pure, no THREE/DOM).
// Converts generateRig joints + skin weights into the data a THREE
// SkinnedMesh bind needs, plus CPU linear-blend-skinning (LBS) helpers to
// VERIFY the bind numerically — the same math three.js runs on the GPU
// (skinned = sum(w * boneMatrix * boneInverse * bindMatrix * position)),
// so a Node test can prove "da dính xương" without a browser.
//
// Conventions:
//   joints: [{name, parent|null, position:[x,y,z]}] (generateRig output,
//   model space: feet y~0, centred x=0). offset [ox,oy,oz] shifts the rig
//   into the mesh's world frame (bbox centre x/z, feet min y).
//   skin weights: [[{bone: <joint index>, w}...]] (<= 4 entries, sum = 1).
//   skinIndex/skinWeight: flat arrays, 4 slots per vertex (THREE layout).

// ---------- bind plan: bone local positions ----------
export function computeBindPlan(joints, offset = [0, 0, 0]) {
  const byName = new Map();
  for (const j of joints) byName.set(j.name, j);
  const bones = joints.map((j) => {
    const world = [j.position[0] + offset[0], j.position[1] + offset[1], j.position[2] + offset[2]];
    let local = [...world];
    if (j.parent && byName.has(j.parent)) {
      const p = byName.get(j.parent).position;
      local = [world[0] - (p[0] + offset[0]), world[1] - (p[1] + offset[1]), world[2] - (p[2] + offset[2])];
    }
    return { name: j.name, parent: j.parent || null, world, local };
  });
  const rootCount = bones.filter((b) => !b.parent).length;
  return { bones, rootCount, offset: [...offset] };
}

// ---------- finger count (AccuRIG-style hand rig choice) ----------
// fingerCount 5 = all fingers (Standard 64 default), 3 = Thumb/Index/Middle
// only, 0 = no finger chains (chibi characters without clear fingers).
// Finger joints are leaves, so removing them never dangles a parent.
const FINGER_RE = /^(Thumb|Index|Middle|Ring|Pinky)/;
const FINGER_BASIC_RE = /^(Left|Right)Hand(Thumb|Index|Middle|Ring|Pinky)/;
function fingerOf(name) {
  let m = name.match(FINGER_RE);
  if (m) return m[1];
  m = name.match(FINGER_BASIC_RE);
  if (m) return m[2];
  return null;
}
export function filterFingerJoints(joints, fingerCount = 5) {
  if (fingerCount >= 5) return { joints: joints.map((j) => ({ ...j, position: [...j.position] })), removed: [] };
  const keep = fingerCount === 3 ? new Set(['Thumb', 'Index', 'Middle']) : new Set();
  const removed = [];
  const kept = joints.filter((j) => {
    const f = fingerOf(j.name);
    if (f && !keep.has(f)) { removed.push(j.name); return false; }
    return true;
  });
  return { joints: kept, removed };
}

// ---------- joint editing (AccuRIG-style drag markers, pure) ----------
// Mirror map: _L <-> _R suffix, or Left/Right prefix (basic35 names).
export function mirrorName(name) {
  const m = name.match(/^(.*)_(L|R)$/);
  if (m) return `${m[1]}_${m[2] === 'L' ? 'R' : 'L'}`;
  if (name.startsWith('Left')) return 'Right' + name.slice(4);
  if (name.startsWith('Right')) return 'Left' + name.slice(5);
  return null;
}

// Move one joint to an absolute position; with mirror on, the counterpart
// joint mirrors across the sagittal plane x = centerX (the rig's centre
// line — the mesh bbox centre, NOT x=0, because the rig is offset onto
// the mesh). Returns a NEW list.
export function moveJoint(joints, name, newPos, opts = {}) {
  const mirror = opts.mirror !== false;
  const centerX = opts.centerX ?? 0;
  const out = joints.map((j) => ({ ...j, position: [...j.position] }));
  const target = out.find((j) => j.name === name);
  if (!target) return { joints: out, moved: null, mirrored: null };
  target.position = [...newPos];
  let mirrored = null;
  if (mirror) {
    const other = mirrorName(name);
    const twin = other ? out.find((j) => j.name === other) : null;
    if (twin) {
      twin.position = [2 * centerX - newPos[0], newPos[1], newPos[2]];
      mirrored = other;
    }
  }
  return { joints: out, moved: name, mirrored };
}

// Nudge one joint by a delta (Calibrate offset). No mirroring here — the
// caller mirrors explicitly when it wants symmetry.
export function applyJointOffset(joints, name, delta) {
  const out = joints.map((j) => ({ ...j, position: [...j.position] }));
  const target = out.find((j) => j.name === name);
  if (!target) return { joints: out, moved: null };
  target.position = [target.position[0] + delta[0], target.position[1] + delta[1], target.position[2] + delta[2]];
  return { joints: out, moved: name };
}

// ---------- skin arrays (THREE layout, 4 slots per vertex) ----------
export function buildSkinArrays(weights, jointCount) {
  const n = weights.length;
  const skinIndex = new Array(n * 4).fill(0);
  const skinWeight = new Array(n * 4).fill(0);
  let unweighted = 0, maxDev = 0;
  for (let vi = 0; vi < n; vi++) {
    const w = weights[vi] || [];
    if (!w.length) { unweighted++; continue; }
    const sum = w.reduce((a, b) => a + b.w, 0);
    if (sum <= 0 || !isFinite(sum)) { unweighted++; continue; }
    maxDev = Math.max(maxDev, Math.abs(sum - 1));
    const sorted = [...w].sort((a, b) => b.w - a.w).slice(0, 4);
    sorted.forEach((e, k) => {
      skinIndex[vi * 4 + k] = Math.max(0, Math.min(jointCount - 1, e.bone | 0));
      skinWeight[vi * 4 + k] = e.w / sum;
    });
  }
  return { skinIndex, skinWeight, unweighted, maxDev };
}

export function skinArraysToWeights(skinIndex, skinWeight) {
  const n = Math.floor(skinIndex.length / 4);
  const out = [];
  for (let vi = 0; vi < n; vi++) {
    const w = [];
    for (let k = 0; k < 4; k++) {
      const wt = skinWeight[vi * 4 + k];
      if (wt > 0) w.push({ bone: skinIndex[vi * 4 + k], w: wt });
    }
    out.push(w);
  }
  return out;
}

export function verifySkinArrays(skinIndex, skinWeight, vertCount, jointCount) {
  const issues = [];
  let maxDev = 0, unweighted = 0, maxInf = 0;
  for (let vi = 0; vi < vertCount; vi++) {
    let sum = 0, inf = 0;
    for (let k = 0; k < 4; k++) {
      const w = skinWeight[vi * 4 + k];
      const bi = skinIndex[vi * 4 + k];
      if (w > 0) {
        inf++;
        sum += w;
        if (bi < 0 || bi >= jointCount) issues.push(`vert ${vi}: bone index ${bi} out of range`);
      }
    }
    maxInf = Math.max(maxInf, inf);
    if (inf === 0) unweighted++;
    else maxDev = Math.max(maxDev, Math.abs(sum - 1));
  }
  if (unweighted) issues.push(`${unweighted} vertices with no weight`);
  if (maxDev > 0.001) issues.push(`weights deviate from 1.0 by ${maxDev.toFixed(4)}`);
  return { ok: issues.length === 0, issues: issues.slice(0, 5), maxDev, unweighted, maxInfluences: maxInf };
}

// ---------- CPU linear-blend skinning (same math as the GPU) ----------
// Rotate ONE bone by angleDeg around `axis` (unit, through jointPos); all
// other bones stay identity. newP = sum(w_i * T_i(p)).
// Returns displaced flat positions + displacement stats.
export function rotateBoneDisplace(positions, skinIndex, skinWeight, boneIndex, jointPos, axis, angleDeg) {
  const n = Math.floor(positions.length / 3);
  const rad = (angleDeg * Math.PI) / 180;
  const [ax, ay, az] = axis;
  const c = Math.cos(rad), s = Math.sin(rad), t = 1 - c;
  // Rotation matrix (Rodrigues), row-major.
  const R = [
    t * ax * ax + c, t * ax * ay - s * az, t * ax * az + s * ay,
    t * ax * ay + s * az, t * ay * ay + c, t * ay * az - s * ax,
    t * ax * az - s * ay, t * ay * az + s * ax, t * az * az + c,
  ];
  const out = new Array(positions.length);
  let maxDisp = 0, sumDisp = 0, affected = 0;
  for (let vi = 0; vi < n; vi++) {
    const px = positions[vi * 3], py = positions[vi * 3 + 1], pz = positions[vi * 3 + 2];
    let nx = 0, ny = 0, nz = 0;
    for (let k = 0; k < 4; k++) {
      const w = skinWeight[vi * 4 + k];
      if (w <= 0) continue;
      if (skinIndex[vi * 4 + k] === boneIndex) {
        // R * (p - joint) + joint
        const dx = px - jointPos[0], dy = py - jointPos[1], dz = pz - jointPos[2];
        nx += w * (R[0] * dx + R[1] * dy + R[2] * dz + jointPos[0]);
        ny += w * (R[3] * dx + R[4] * dy + R[5] * dz + jointPos[1]);
        nz += w * (R[6] * dx + R[7] * dy + R[8] * dz + jointPos[2]);
      } else {
        nx += w * px; ny += w * py; nz += w * pz;
      }
    }
    out[vi * 3] = nx; out[vi * 3 + 1] = ny; out[vi * 3 + 2] = nz;
    const d = Math.hypot(nx - px, ny - py, nz - pz);
    sumDisp += d;
    if (d > maxDisp) maxDisp = d;
    if (d > 1e-4) affected++;
  }
  return { positions: out, maxDisp, meanDisp: n ? sumDisp / n : 0, affected };
}

// General LBS: boneMatrices[i] = {r: [9 row-major], t: [3]} — the per-bone
// (rotation, translation) in the SAME frame as the positions. Used to
// cross-check the browser's THREE-matrix measurement against pure math.
export function lbsDisplace(positions, skinIndex, skinWeight, boneMatrices) {
  const n = Math.floor(positions.length / 3);
  const out = new Array(positions.length);
  let maxDisp = 0, sumDisp = 0, affected = 0;
  for (let vi = 0; vi < n; vi++) {
    const px = positions[vi * 3], py = positions[vi * 3 + 1], pz = positions[vi * 3 + 2];
    let nx = 0, ny = 0, nz = 0;
    for (let k = 0; k < 4; k++) {
      const w = skinWeight[vi * 4 + k];
      if (w <= 0) continue;
      const bm = boneMatrices[skinIndex[vi * 4 + k]];
      if (!bm) { nx += w * px; ny += w * py; nz += w * pz; continue; }
      const [r, q] = [bm.r, bm.t];
      nx += w * (r[0] * px + r[1] * py + r[2] * pz + q[0]);
      ny += w * (r[3] * px + r[4] * py + r[5] * pz + q[1]);
      nz += w * (r[6] * px + r[7] * py + r[8] * pz + q[2]);
    }
    out[vi * 3] = nx; out[vi * 3 + 1] = ny; out[vi * 3 + 2] = nz;
    const d = Math.hypot(nx - px, ny - py, nz - pz);
    sumDisp += d;
    if (d > maxDisp) maxDisp = d;
    if (d > 1e-4) affected++;
  }
  return { positions: out, maxDisp, meanDisp: n ? sumDisp / n : 0, affected };
}

// ---------- Calibrate regions (AccuRIG-style, pure) ----------
// Pose Offset regions: which joints each slider group moves. Shared by
// the core Calibrate box and the AccuRIG wizard (same joints, same math).
export const CALIBRATE_REGIONS = {
  neck: { label: 'Cổ', joints: ['Neck01', 'Neck02', 'Head', 'Neck', 'Neck03'] },
  shoulder: { label: 'Vai', joints: ['Clavicle_L', 'Clavicle_R', 'LeftShoulder', 'RightShoulder'] },
  spine: { label: 'Cột sống', joints: ['Spine01', 'Spine02', 'Chest', 'UpperChest', 'Spine', 'Spine1', 'Spine2', 'Spine03', 'Spine04', 'Spine05'] },
  arms: { label: 'Tay', joints: ['UpperArm_L', 'UpperArm_R', 'ForeArm_L', 'ForeArm_R', 'LeftArm', 'RightArm', 'LeftForeArm', 'RightForeArm'] },
};

// Nudge a whole Calibrate region's joints by one offset. Returns the new
// joint list + which joints actually moved.
export function applyCalibrateOffset(joints, regionId, offset) {
  const region = CALIBRATE_REGIONS[regionId];
  if (!region) return { joints, moved: [] };
  let cur = joints;
  const moved = [];
  for (const name of region.joints) {
    const r = applyJointOffset(cur, name, offset);
    if (r.moved) { cur = r.joints; moved.push(name); }
  }
  return { joints: cur, moved };
}

// ---------- triangle stretch (deformation measurement) ----------
// Per-triangle max edge-length ratio (displaced / rest). Used to compare
// Bone Heat vs nearest-bone at a 90-degree elbow/knee bend: the smoother
// skin has the lower max/p95 stretch.
export function measureTriangleStretch(restPositions, indices, displacedPositions) {
  const ratios = [];
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const tri = [indices[i], indices[i + 1], indices[i + 2]];
    let worst = 0;
    for (let e = 0; e < 3; e++) {
      const a = tri[e], b = tri[(e + 1) % 3];
      const r0 = Math.hypot(
        restPositions[a * 3] - restPositions[b * 3],
        restPositions[a * 3 + 1] - restPositions[b * 3 + 1],
        restPositions[a * 3 + 2] - restPositions[b * 3 + 2]);
      const r1 = Math.hypot(
        displacedPositions[a * 3] - displacedPositions[b * 3],
        displacedPositions[a * 3 + 1] - displacedPositions[b * 3 + 1],
        displacedPositions[a * 3 + 2] - displacedPositions[b * 3 + 2]);
      if (r0 > 1e-9) worst = Math.max(worst, r1 / r0);
    }
    ratios.push(worst);
  }
  if (!ratios.length) return { p95: 0, max: 0, mean: 0, count: 0 };
  const sorted = [...ratios].sort((a, b) => a - b);
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  return { p95, max: sorted[sorted.length - 1], mean: sorted.reduce((a, b) => a + b, 0) / sorted.length, count: sorted.length };
}
