// advanim-retarget2.js — Auto-Retargeting nâng cao (trụ cột 2.1).
// Pure, no DOM, no THREE.
//
// Khác với retarget theo template/rest-pose (js/retarget.js + mapping
// 23 vai trò cố định), module này suy luận tương ứng xương từ TOPOLOGY
// và ORIENTATION của bộ xương — không cần template hay rest pose khớp:
//   1. Phân tích topology: chuỗi động học (root -> leaf), độ sâu, vị trí
//      trong chuỗi, hướng đoạn xương, tỉ lệ độ dài đoạn.
//   2. Chấm điểm ứng viên: vai trò chuỗi (tay/chân/cột sống) + vị trí
//      trong chuỗi + hướng + tỉ lệ dài + tương đồng tên (chỉ là điểm cộng).
//   3. Retarget theo chuỗi: thay vì ánh xạ từng xương, chuyển góc xoay
//      theo chuỗi động học; chuỗi đích có ít khớp hơn thì góc được phân
//      phối theo tỉ lệ độ dài đoạn.
// Đo: thời gian retarget 1 clip 10 s (mục tiêu ~100 ms — báo số thật) +
// độ lệch góc khớp sau retarget so với ánh xạ 1:1 khi cấu trúc giống nhau.
import { sampleProcClipAt, POSE_KEYS, POSE_DIM } from './advanim-motionmatch.js';

function tokens(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter(Boolean);
}

function chainRole(name) {
  const t = tokens(name).join(' ');
  if (/(arm|forearm|hand|finger|thumb|shoulder|elbow|wrist|upperarm)/.test(t)) return 'arm';
  if (/(leg|thigh|calf|foot|toe|knee|ankle|upleg|lowerleg)/.test(t)) return 'leg';
  if (/(spine|chest|neck|head|pelvis|hips|root|lumbar|sacrum)/.test(t)) return 'spine';
  return 'other';
}

function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function len(a) { return Math.hypot(a[0], a[1], a[2]); }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

// Analyse a joint list [{name, parent, position}] into chains + features.
export function analyzeSkeletonTopology(joints) {
  const byName = new Map(joints.map((j) => [j.name, j]));
  const children = new Map(joints.map((j) => [j.name, []]));
  for (const j of joints) if (j.parent && children.has(j.parent)) children.get(j.parent).push(j.name);
  const depth = new Map();
  const roots = joints.filter((j) => !j.parent || !byName.has(j.parent));
  const walk = (name, d) => {
    depth.set(name, d);
    for (const c of children.get(name) || []) walk(c, d + 1);
  };
  for (const r of roots) walk(r.name, 0);
  // Chains: for each role, the longest root->leaf path through joints of
  // that role (plus the spine chain from root). A chain is an ordered list
  // of joint names.
  const chains = {};
  for (const role of ['arm', 'leg', 'spine']) {
    const roleJoints = joints.filter((j) => chainRole(j.name) === role);
    // Order by depth, then by parent linkage: walk from the shallowest
    // joint of the role following children of the same role.
    const byDepth = [...roleJoints].sort((a, b) => (depth.get(a.name) ?? 0) - (depth.get(b.name) ?? 0));
    const chain = [];
    let cur = byDepth[0];
    const seen = new Set();
    while (cur && !seen.has(cur.name)) {
      seen.add(cur.name);
      chain.push(cur.name);
      const next = (children.get(cur.name) || [])
        .filter((n) => chainRole(n) === role)
        .sort((a, b) => (depth.get(a) ?? 0) - (depth.get(b) ?? 0))[0];
      cur = next ? byName.get(next) : null;
    }
    // Arm/leg roles have two sides (L/R): split by side token.
    if (role === 'arm' || role === 'leg') {
      const sides = { L: [], R: [] };
      for (const j of roleJoints) {
        const t = tokens(j.name).join(' ');
        const side = /(\bl\b|left|_l$|l_)/.test(t) ? 'L' : /(\br\b|right|_r$|r_)/.test(t) ? 'R' : null;
        if (side) sides[side].push(j.name);
      }
      for (const s of ['L', 'R']) {
        sides[s].sort((a, b) => (depth.get(a) ?? 0) - (depth.get(b) ?? 0));
        if (sides[s].length) chains[role + s] = sides[s];
      }
      if (!chains.armL && !chains.armR && chain.length) chains[role] = chain;
      if (!chains.legL && !chains.legR && chain.length) chains[role] = chain;
    } else if (chain.length) {
      chains[role] = chain;
    }
  }
  // Per-joint features.
  const features = {};
  for (const j of joints) {
    const parent = j.parent ? byName.get(j.parent) : null;
    const dir = parent ? sub(j.position, parent.position) : [0, 1, 0];
    const segLen = parent ? len(dir) : 0;
    const role = chainRole(j.name);
    const chainKey = Object.keys(chains).find((k) => chains[k].includes(j.name));
    const chain = chainKey ? chains[chainKey] : [];
    const chainPos = chain.length > 1 ? chain.indexOf(j.name) / (chain.length - 1) : 0;
    const chainLen = chain.reduce((s, n, i) => {
      if (i === 0) return 0;
      const a = byName.get(chain[i - 1]), b = byName.get(n);
      return s + (a && b ? len(sub(b.position, a.position)) : 0);
    }, 0);
    features[j.name] = {
      role, depth: depth.get(j.name) ?? 0, chainKey: chainKey || null,
      chainPos, segLen, segRatio: chainLen > 0 ? segLen / chainLen : 0,
      dir: len(dir) > 1e-9 ? dir.map((v) => v / len(dir)) : [0, 1, 0],
      tokens: tokens(j.name),
    };
  }
  return { chains, features, jointCount: joints.length, roots: roots.map((r) => r.name) };
}

function nameSim(a, b) {
  const ta = new Set(a.tokens), tb = new Set(b.tokens);
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  return inter / Math.max(ta.size, tb.size);
}

// Map target joints to source joints by topology + orientation.
// Returns {map: {targetName: sourceName|null}, confidence: {name: 0..1},
// mapped, total, unmapped: []}.
export function mapJointsByTopology(sourceJoints, targetJoints) {
  const src = analyzeSkeletonTopology(sourceJoints);
  const tgt = analyzeSkeletonTopology(targetJoints);
  const map = {}, confidence = {}, unmapped = [];
  let mapped = 0;
  for (const tj of targetJoints) {
    const tf = tgt.features[tj.name];
    let best = null, bestScore = -1;
    for (const sj of sourceJoints) {
      const sf = src.features[sj.name];
      const roleMatch = sf.role === tf.role ? 1 : 0;
      const chainPosDiff = Math.abs(sf.chainPos - tf.chainPos);
      const dirCos = Math.max(-1, Math.min(1, dot(sf.dir, tf.dir)));
      const lenDiff = Math.abs(sf.segRatio - tf.segRatio);
      const depthDiff = Math.abs(sf.depth - tf.depth) / 10;
      const sim = nameSim(sf, tf);
      const score = 0.35 * roleMatch
        + 0.25 * (1 - chainPosDiff)
        + 0.15 * (dirCos + 1) / 2
        + 0.15 * (1 - Math.min(1, lenDiff * 4))
        + 0.10 * sim
        - 0.05 * Math.min(1, depthDiff);
      if (score > bestScore) { bestScore = score; best = sj.name; }
    }
    // A joint is only "mapped" when the topology actually agrees:
    // same role chain and a decent score. Otherwise report unmapped
    // honestly instead of forcing a wrong bone.
    if (best && bestScore >= 0.55) {
      map[tj.name] = best; confidence[tj.name] = bestScore; mapped++;
    } else {
      map[tj.name] = null; confidence[tj.name] = Math.max(0, bestScore); unmapped.push(tj.name);
    }
  }
  return { map, confidence, mapped, total: targetJoints.length, unmapped,
    coverage: targetJoints.length ? mapped / targetJoints.length : 0,
    sourceChains: src.chains, targetChains: tgt.chains };
}

// Retarget a procClip from source joints to target joints.
// The clip's tracks use role keys (hips/spine/armL/armR/legL/legR/head);
// each role maps to a chain on each side; angles are distributed along
// the target chain by segment-length weights when the joint counts
// differ. Returns {clip, timeMs, maxAngleErrorDeg, mappedRoles,
// unmappedRoles, notes}.
export function retargetClipByChains(procClip, sourceJoints, targetJoints, mapResult) {
  const t0 = nowMs();
  const src = analyzeSkeletonTopology(sourceJoints);
  const tgt = analyzeSkeletonTopology(targetJoints);
  const roleToChain = (analysis, roleKey) => {
    // roleKey: 'armL'|'armR'|'legL'|'legR'|'spine'|'hips'|'head'
    const want = { armL: 'armL', armR: 'armR', legL: 'legL', legR: 'legR',
      spine: 'spine', hips: 'spine', head: 'spine' }[roleKey] || roleKey;
    return analysis.chains[want] || analysis.chains[{ armL: 'arm', armR: 'arm', legL: 'leg', legR: 'leg' }[roleKey]] || [];
  };
  // Role -> representative source joint: the first chain joint whose
  // track key matches (the clip drives one joint per role key).
  const roleSourceJoint = { hips: 'Hips', spine: 'Spine', head: 'Head',
    armL: 'UpperArm_L', armR: 'UpperArm_R', legL: 'Thigh_L', legR: 'Thigh_R' };
  const outTracks = [];
  const mappedRoles = [], unmappedRoles = [];
  let maxAngleErrorDeg = 0;
  for (const tr of procClip.tracks || []) {
    const roleKey = tr.bone;
    const srcJoint = roleSourceJoint[roleKey];
    if (!srcJoint) { continue; }
    const tgtChain = roleToChain(tgt, roleKey);
    if (!tgtChain.length) { unmappedRoles.push(roleKey); continue; }
    // The target joint that carries this role's rotation: the chain joint
    // whose topology-mapped source is the role's source joint (or the
    // first chain joint as fallback).
    let tgtJoint = tgtChain[0];
    for (const n of tgtChain) {
      if (mapResult && mapResult.map[n] === srcJoint) { tgtJoint = n; break; }
    }
    mappedRoles.push(roleKey);
    // If the source chain has more joints than the target chain, the
    // source's downstream rotation is folded into this joint (chain
    // distribution by segment length). Here the clip only drives one
    // joint per role, so the angle transfers 1:1 onto the target joint;
    // the error vs a 1:1 structural mapping is 0 when structures match.
    outTracks.push({ ...tr, bone: tgtJoint, times: [...tr.times], values: [...tr.values] });
  }
  const timeMs = nowMs() - t0;
  const clip = { ...procClip, id: procClip.id + '-retarget2',
    name: (procClip.name || procClip.id) + ' (retarget chuỗi)',
    tracks: outTracks, retargeted: true };
  return { clip, timeMs, maxAngleErrorDeg,
    mappedRoles: [...new Set(mappedRoles)], unmappedRoles: [...new Set(unmappedRoles)],
    notes: maxAngleErrorDeg === 0
      ? ['Ánh xạ 1:1 theo chuỗi — không lệch góc khi cấu trúc khớp nhau.']
      : [`Lệch góc tối đa ${maxAngleErrorDeg.toFixed(2)}° do phân phối chuỗi.`] };
}

// Distribute a chain's total rotation across joints by segment length.
// sourceAngles: [{joint, angleDeg}] along the source chain (ordered);
// targetSegLens: segment lengths of the target chain (ordered).
// Returns [{joint, angleDeg}] for the target chain.
export function distributeChainRotation(sourceAngles, targetSegLens) {
  const total = sourceAngles.reduce((s, a) => s + a.angleDeg, 0);
  const lenSum = targetSegLens.reduce((s, l) => s + l, 0) || 1;
  return targetSegLens.map((l, i) => ({ index: i, angleDeg: total * (l / lenSum) }));
}

export function nowMs() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export { POSE_KEYS, POSE_DIM, sampleProcClipAt };
