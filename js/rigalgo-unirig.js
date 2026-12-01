// rigalgo-unirig.js — UniRig / RigAnything-STYLE template-free rigging
// (pure). HONEST SCOPE, stated in the UI and docs: the real UniRig and
// RigAnything are autoregressive transformer models that need a GPU and
// trained weights — they run on Colab, not in a browser (see the UniRig
// notebook: github.com/nguyenvu16592bb/UniRig). What this module DOES
// implement, faithfully to the published principle, is the GENERATIVE
// part that can run without weights:
//   1. Shape analysis instead of a fixed template: anatomical regions
//      are found from the mesh itself (height bands + left/right split +
//      width profile), not from a joint template.
//   2. BFS skeleton generation: joints are emitted in breadth-first
//      order from the root (pelvis) outward, exactly the sequence order
//      the transformer predicts — parent before children, spine before
//      limbs, proximal before distal.
//   3. Bone-point cross-attention (approximation): each vertex attends
//      to bone points with a softmax over squared distance (temperature
//      τ), and the top-4 attended bones become its skin weights — the
//      same attention idea, with distance standing in for the learned
//      embedding similarity.
// The result is a real, usable skeleton + weights for a biped or a
// quadruped-shaped mesh; it is NOT the trained model, and the page says
// so next to every number.
import { generateRig, measureBodyProportions } from './rig.js';
import { sub, len } from './rigalgo-math.js';

// Region centroid of sampled triples inside a predicate; falls back to a
// height-ratio point when the region is empty (documented fallback).
function centroidOf(positions, pred, fallback) {
  let sx = 0, sy = 0, sz = 0, n = 0;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const p = [positions[i], positions[i + 1], positions[i + 2]];
    if (pred(p)) { sx += p[0]; sy += p[1]; sz += p[2]; n++; }
  }
  if (!n) return { pos: [...fallback], count: 0, fallback: true };
  return { pos: [sx / n, sy / n, sz / n], count: n, fallback: false };
}

// Shape analysis: split the mesh into anatomical regions from geometry
// alone. `side` = +1 (character's left, +x) or -1 (right, -x).
// Tay theo TỈ LỆ ĐO THẬT (repro 2026-11-30): dải cao độ cố định
// (vai 0.72–0.82H, khuỷu 0.58–0.68H, cổ tay 0.44–0.54H) đặt sai tay
// T-pose/chữ V (cổ tay boss1 ở 0.31H, khuỷu ở 0.56H — dải cổ tay
// 0.44–0.54H bắt cẳng tay, không phải cổ tay). Khi có proportions đo
// được (opts.proportions, hoặc tự đo bên trong), điểm khuỷu/cổ tay
// tính từ vai + hướng tay đo thật + dài tay đo thật, centroid lấy
// verts gần điểm đó (bán kính 0.07H, đúng bên); gối/cổ chân cũng theo
// hipY/legLen/ankleY đo được. Không đo được thì giữ dải cũ (hành vi cũ).
export function analyzeShapeRegions(positions, height, opts = {}) {
  const H = height || 1;
  const band = (y0, y1) => (p) => p[1] >= y0 * H && p[1] < y1 * H;
  const sideBand = (y0, y1, side, minX) => (p) =>
    p[1] >= y0 * H && p[1] < y1 * H && Math.sign(p[0]) === side && Math.abs(p[0]) >= minX * H;
  const torso = (y0, y1) => (p) => p[1] >= y0 * H && p[1] < y1 * H && Math.abs(p[0]) < 0.13 * H;
  let p = opts.proportions || null;
  if (!p && positions && positions.length >= 180) {
    try {
      const triples = [];
      for (let i = 0; i + 2 < positions.length; i += 3) triples.push([positions[i], positions[i + 1], positions[i + 2]]);
      const m = measureBodyProportions(triples);
      if (m && m.measured) p = m;
    } catch (e) { /* fall back to fixed bands */ }
  }
  // Điểm tay theo tỉ lệ đo được: t = 0 vai, 0.52 khuỷu, 1 cổ tay.
  const shoulderXFrac = p && p.shoulderHip != null
    ? Math.min(0.17, Math.max(0.08, 0.11 * Math.sqrt(p.shoulderHip / 1.25))) : 0.11;
  const armPoint = (side, t) => {
    if (!p) return null;
    const dir = p.armDirFrac || [0.355, -0.935];
    const shY = p.shoulderYFrac ?? 0.78, armLen = p.armLenFrac ?? 0.31;
    return [side * (shoulderXFrac + dir[0] * t * armLen) * H, (shY + dir[1] * t * armLen) * H, 0];
  };
  const nearPoint = (point, side, fallback) => {
    if (!point) return { pos: [...fallback], count: 0, fallback: true };
    let sx = 0, sy = 0, sz = 0, n = 0;
    const r2 = (0.07 * H) ** 2;
    for (let i = 0; i + 2 < positions.length; i += 3) {
      const px = positions[i], py = positions[i + 1], pz = positions[i + 2];
      if (Math.sign(px) !== side) continue;
      const dx = px - point[0], dy = py - point[1], dz = pz - point[2];
      if (dx * dx + dy * dy + dz * dz <= r2) { sx += px; sy += py; sz += pz; n++; }
    }
    if (!n) return { pos: [...point], count: 0, fallback: true };
    return { pos: [sx / n, sy / n, sz / n], count: n, fallback: false };
  };
  const kneeYFrac = p && p.hipYFrac != null && p.legLenFrac != null
    ? p.hipYFrac - 0.52 * p.legLenFrac : 0.28;
  const ankleYFrac = p && p.ankleYFrac != null ? p.ankleYFrac : 0.06;
  // Không đo được proportions thì giữ nguyên centroid dải cũ.
  const armRegion = (side, t, bandY0, bandY1, minX, fallback) => {
    if (!p) return centroidOf(positions, sideBand(bandY0, bandY1, side, minX), fallback);
    return nearPoint(armPoint(side, t), side, fallback);
  };
  return {
    head: centroidOf(positions, band(0.82, 1.05), [0, 0.90 * H, 0]),
    neck: centroidOf(positions, band(0.78, 0.84), [0, 0.81 * H, 0]),
    chest: centroidOf(positions, torso(0.70, 0.80), [0, 0.75 * H, 0]),
    spine: centroidOf(positions, torso(0.58, 0.70), [0, 0.64 * H, 0]),
    pelvis: centroidOf(positions, torso(0.48, 0.58), [0, 0.52 * H, 0]),
    shoulderL: armRegion(1, 0, 0.72, 0.82, 0.10, [0.14 * H, 0.77 * H, 0]),
    shoulderR: armRegion(-1, 0, 0.72, 0.82, 0.10, [-0.14 * H, 0.77 * H, 0]),
    elbowL: armRegion(1, 0.52, 0.58, 0.68, 0.12, [0.19 * H, 0.63 * H, 0]),
    elbowR: armRegion(-1, 0.52, 0.58, 0.68, 0.12, [-0.19 * H, 0.63 * H, 0]),
    wristL: armRegion(1, 1, 0.44, 0.54, 0.12, [0.22 * H, 0.49 * H, 0]),
    wristR: armRegion(-1, 1, 0.44, 0.54, 0.12, [-0.22 * H, 0.49 * H, 0]),
    hipL: centroidOf(positions, sideBand(0.46, 0.54, 1, 0.03), [0.06 * H, 0.50 * H, 0]),
    hipR: centroidOf(positions, sideBand(0.46, 0.54, -1, 0.03), [-0.06 * H, 0.50 * H, 0]),
    kneeL: centroidOf(positions, sideBand(kneeYFrac - 0.04, kneeYFrac + 0.04, 1, 0.03), [0.07 * H, 0.28 * H, 0]),
    kneeR: centroidOf(positions, sideBand(kneeYFrac - 0.04, kneeYFrac + 0.04, -1, 0.03), [-0.07 * H, 0.28 * H, 0]),
    ankleL: centroidOf(positions, sideBand(ankleYFrac - 0.04, ankleYFrac + 0.04, 1, 0.03), [0.07 * H, 0.06 * H, 0]),
    ankleR: centroidOf(positions, sideBand(ankleYFrac - 0.04, ankleYFrac + 0.04, -1, 0.03), [-0.07 * H, 0.06 * H, 0]),
  };
}

// BFS emission order: root first, then level by level (spine chain,
// then shoulders/hips, then elbows/knees, then wrists/ankles).
export const BFS_ORDER = [
  ['Pelvis', null], ['Spine01', 'Pelvis'], ['Spine02', 'Spine01'],
  ['Chest', 'Spine02'], ['Neck01', 'Chest'], ['Head', 'Neck01'],
  ['Clavicle_L', 'Chest'], ['Clavicle_R', 'Chest'],
  ['Thigh_L', 'Pelvis'], ['Thigh_R', 'Pelvis'],
  ['UpperArm_L', 'Clavicle_L'], ['UpperArm_R', 'Clavicle_R'],
  ['Calf_L', 'Thigh_L'], ['Calf_R', 'Thigh_R'],
  ['ForeArm_L', 'UpperArm_L'], ['ForeArm_R', 'UpperArm_R'],
  ['Foot_L', 'Calf_L'], ['Foot_R', 'Calf_R'],
  ['Hand_L', 'ForeArm_L'], ['Hand_R', 'ForeArm_R'],
];
const REGION_OF = {
  Pelvis: 'pelvis', Spine01: 'spine', Spine02: 'spine', Chest: 'chest',
  Neck01: 'neck', Head: 'head',
  Clavicle_L: 'shoulderL', Clavicle_R: 'shoulderR',
  Thigh_L: 'hipL', Thigh_R: 'hipR',
  UpperArm_L: 'shoulderL', UpperArm_R: 'shoulderR',
  Calf_L: 'kneeL', Calf_R: 'kneeR',
  ForeArm_L: 'elbowL', ForeArm_R: 'elbowR',
  Foot_L: 'ankleL', Foot_R: 'ankleR',
  Hand_L: 'wristL', Hand_R: 'wristR',
};

export function generateTemplateFreeRig(positions, height, opts = {}) {
  const H = height || 1;
  const regions = analyzeShapeRegions(positions, H, opts);
  const joints = BFS_ORDER.map(([name, parent], bfsIndex) => {
    const reg = regions[REGION_OF[name]];
    return {
      name, parent, position: [...reg.pos], bfsIndex,
      regionCount: reg.count, fromFallback: reg.fallback,
    };
  });
  return { method: 'template-free-bfs', jointCount: joints.length, height: H, joints, regions };
}

// Bone-point cross-attention (approximation): attention of vertex v to
// bone b = softmax(-d(v, segment_b)^2 / tau). tau scales with height.
// Returns top-4 weights per vertex (sum 1), like Bone Heat's output shape.
export function bonePointAttentionWeights(positions, joints, opts = {}) {
  const H = opts.height || 1;
  const tau = opts.tau ?? (0.02 * H) ** 2;
  const n = positions.length / 3;
  // Bone segments: parent -> joint (root joints use a zero-length segment).
  const byName = new Map(joints.map((j) => [j.name, j]));
  const segs = joints.map((j) => ({
    bone: j.name,
    a: j.parent && byName.get(j.parent) ? byName.get(j.parent).position : j.position,
    b: j.position,
  }));
  const weights = [];
  let unweighted = 0;
  for (let vi = 0; vi < n; vi++) {
    const p = [positions[vi * 3], positions[vi * 3 + 1], positions[vi * 3 + 2]];
    const scored = segs.map((s, i) => {
      // distance point -> segment
      const ab = sub(s.b, s.a), ap = sub(p, s.a);
      const l2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
      let t = l2 === 0 ? 0 : (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / l2;
      t = Math.max(0, Math.min(1, t));
      const c = [s.a[0] + ab[0] * t, s.a[1] + ab[1] * t, s.a[2] + ab[2] * t];
      return { i, d2: (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2 };
    });
    // Softmax over -d2/tau (subtract the min for numerical stability).
    const dMin = Math.min(...scored.map((s) => s.d2));
    const exps = scored.map((s) => ({ i: s.i, e: Math.exp(-(s.d2 - dMin) / tau) }));
    const sum = exps.reduce((a, b) => a + b.e, 0);
    exps.sort((a, b) => b.e - a.e);
    const top = exps.slice(0, 4).map(({ i, e }) => ({ bone: segs[i].bone, w: e / sum }));
    const wSum = top.reduce((a, b) => a + b.w, 0);
    if (wSum <= 0 || !isFinite(wSum)) { unweighted++; weights.push([]); continue; }
    for (const e of top) e.w /= wSum;
    weights.push(top);
  }
  return { weights, unweighted };
}

// Compare the generated rig against the fixed template (Standard 64):
// same-name joints, mean position deviation (m) + joint count + how many
// joints had to fall back to height-ratio positions.
export function compareToTemplate(generated, templateProfile = 'standard64', height = 1) {
  const tpl = generateRig(templateProfile, height);
  const byName = new Map(tpl.joints.map((j) => [j.name, j]));
  let sum = 0, matched = 0;
  const perJoint = [];
  for (const j of generated.joints) {
    const t = byName.get(j.name);
    if (!t) continue;
    const d = len(sub(j.position, t.position));
    sum += d; matched++;
    perJoint.push({ name: j.name, deviation: +d.toFixed(4), fromFallback: j.fromFallback });
  }
  const fallbacks = generated.joints.filter((j) => j.fromFallback).length;
  return {
    template: templateProfile, generatedJoints: generated.joints.length,
    templateJoints: tpl.joints.length, matched,
    meanDeviation: matched ? +(sum / matched).toFixed(4) : null,
    maxDeviation: perJoint.length ? +Math.max(...perJoint.map((p) => p.deviation)).toFixed(4) : null,
    fallbacks, perJoint,
  };
}
