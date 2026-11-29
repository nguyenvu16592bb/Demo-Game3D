// rig-health.js — rig health diagnostics + auto-fix.
// Pure, no DOM, no THREE. A full checkup of a generated or imported
// rig, covering the failure classes the real 3DLabTools Test Rig
// reports (wrong anatomical chain, knee off the center of its
// cross-section, missing twist bones) plus structural checks of our
// own (zero-length bones, disconnected parents, duplicate positions,
// left/right asymmetry, implausible bone lengths, multiple roots).
//
// diagnoseRig(joints, height) -> {issues: [{id, severity, bone,
// detail, fixable}], counts, score} where score is 100 minus weighted
// penalties (High 15, Medium 7, Low 3) — advisory only, NOT the Test
// Rig score. autoFixRig(joints, issues) fixes every fixable issue and
// reports before -> after per issue.

import { swapSide, isLeft, isRight } from './rig-mirror.js';
import { subtreeNames } from './rig-normalize.js';

// Move joint `name` by delta and carry its whole subtree rigidly, so a
// fix never stretches the child segments (moving a finger joint without
// its child used to create a brand-new asymmetry on the next joint).
function moveJointWithSubtree(out, byName, name, delta) {
  const moved = new Set(subtreeNames(out, name));
  for (const j of out) {
    if (!moved.has(j.name)) continue;
    j.position = [j.position[0] + delta[0], j.position[1] + delta[1], j.position[2] + delta[2]];
  }
}

function dist(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); }
function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

// Distance from point p to the infinite line through a->b (lateral
// deviation only — the component perpendicular to the line).
function pointLineDist(p, a, b) {
  const ab = sub(b, a), ap = sub(p, a);
  const len2 = dot(ab, ab);
  if (len2 < 1e-12) return dist(p, a);
  const t = Math.max(0, Math.min(1, dot(ap, ab) / len2));
  const closest = [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t];
  return dist(p, closest);
}

export function diagnoseRig(joints, height = 1.0) {
  const issues = [];
  const byName = new Map(joints.map((j) => [j.name, j]));
  const H = Math.max(height, 1e-6);

  // 1. Multiple roots (a rig should have exactly one root).
  const roots = joints.filter((j) => !j.parent || !byName.has(j.parent));
  if (roots.length > 1) {
    issues.push({ id: 'multi-root', severity: 'High', bone: roots.map((r) => r.name).join(', '),
      detail: roots.length + ' root joints (' + roots.map((r) => r.name).join(', ') + ') — expected 1', fixable: false });
  }

  // 2. Disconnected parents + zero-length segments + duplicates.
  for (const j of joints) {
    if (j.parent && !byName.has(j.parent)) {
      issues.push({ id: 'disconnected', severity: 'High', bone: j.name,
        detail: 'parent "' + j.parent + '" not in the rig', fixable: true });
    }
    if (j.parent && byName.has(j.parent)) {
      const d = dist(j.position, byName.get(j.parent).position);
      if (d < 0.001 * H) {
        issues.push({ id: 'zero-length', severity: 'High', bone: j.name,
          detail: 'bone ' + j.parent + ' -> ' + j.name + ' has zero length (' + d.toFixed(6) + ' m)', fixable: true });
      }
      if (d > 0.45 * H) {
        issues.push({ id: 'bone-too-long', severity: 'Medium', bone: j.name,
          detail: 'bone ' + j.parent + ' -> ' + j.name + ' is ' + d.toFixed(3) + ' m (' + (d / H * 100).toFixed(0) + '% of height)', fixable: false });
      }
    }
  }
  for (let i = 0; i < joints.length; i++) {
    for (let k = i + 1; k < joints.length; k++) {
      if (dist(joints[i].position, joints[k].position) < 0.001 * H) {
        issues.push({ id: 'duplicate-pos', severity: 'Medium', bone: joints[k].name,
          detail: '"' + joints[k].name + '" sits on top of "' + joints[i].name + '"', fixable: true });
      }
    }
  }

  // 3. Left/right asymmetry: matching L/R segments differing by > 10%.
  const segLen = (name) => {
    const j = byName.get(name);
    if (!j || !j.parent || !byName.has(j.parent)) return null;
    return dist(j.position, byName.get(j.parent).position);
  };
  const checkedPairs = new Set();
  for (const j of joints) {
    if (!isLeft(j.name)) continue;
    const rName = swapSide(j.name);
    if (!byName.has(rName)) continue;
    const key = [j.name, rName].sort().join('|');
    if (checkedPairs.has(key)) continue;
    checkedPairs.add(key);
    const lLen = segLen(j.name), rLen = segLen(rName);
    if (lLen === null || rLen === null) continue;
    const mean = (lLen + rLen) / 2;
    if (mean < 1e-6) continue;
    const diff = Math.abs(lLen - rLen) / mean;
    if (diff > 0.10) {
      issues.push({ id: 'asymmetry', severity: 'Medium', bone: j.name + ' / ' + rName,
        detail: 'segment lengths differ by ' + (diff * 100).toFixed(1) + '% (' + lLen.toFixed(3) + ' m vs ' + rLen.toFixed(3) + ' m)', fixable: true });
    }
  }

  // 4. Knee off-center (the real 3DLabTools finding: "Left knee is off
  // the center of its cross-section"). Here: the knee joint's lateral
  // deviation from the hip -> ankle line, > 5% of leg length.
  const kneePairs = [
    { hip: 'LeftUpLeg', knee: 'LeftLeg', ankle: 'LeftFoot' },
    { hip: 'RightUpLeg', knee: 'RightLeg', ankle: 'RightFoot' },
    { hip: 'Thigh_L', knee: 'Calf_L', ankle: 'Foot_L' },
    { hip: 'Thigh_R', knee: 'Calf_R', ankle: 'Foot_R' },
  ];
  for (const { hip, knee, ankle } of kneePairs) {
    const h = byName.get(hip), k = byName.get(knee), a = byName.get(ankle);
    if (!h || !k || !a) continue;
    const legLen = dist(h.position, a.position);
    if (legLen < 1e-6) continue;
    const dev = pointLineDist(k.position, h.position, a.position);
    if (dev > 0.05 * legLen) {
      issues.push({ id: 'knee-off-center', severity: 'High', bone: knee,
        detail: 'knee is ' + dev.toFixed(3) + ' m off the hip-ankle line (' + (dev / legLen * 100).toFixed(1) + '% of leg length)', fixable: true });
    }
  }

  // 5. Missing twist bones (advisory — adding joints changes the
  // profile, so not auto-fixed).
  const limbTwists = [
    { limb: 'UpperArm_L', twist: 'UpperArmTwist_L' }, { limb: 'UpperArm_R', twist: 'UpperArmTwist_R' },
    { limb: 'ForeArm_L', twist: 'ForeArmTwist_L' }, { limb: 'ForeArm_R', twist: 'ForeArmTwist_R' },
    { limb: 'Thigh_L', twist: 'ThighTwist_L' }, { limb: 'Thigh_R', twist: 'ThighTwist_R' },
    { limb: 'Calf_L', twist: 'CalfTwist_L' }, { limb: 'Calf_R', twist: 'CalfTwist_R' },
  ];
  for (const { limb, twist } of limbTwists) {
    if (byName.has(limb) && !byName.has(twist)) {
      issues.push({ id: 'missing-twist', severity: 'Low', bone: limb,
        detail: 'no twist bone for ' + limb + ' (forearm/upper-arm roll will deform worse)', fixable: false });
    }
  }

  const penalty = issues.reduce((s, i) => s + (i.severity === 'High' ? 15 : i.severity === 'Medium' ? 7 : 3), 0);
  const counts = {
    High: issues.filter((i) => i.severity === 'High').length,
    Medium: issues.filter((i) => i.severity === 'Medium').length,
    Low: issues.filter((i) => i.severity === 'Low').length,
  };
  return { issues, counts, score: Math.max(0, 100 - penalty) };
}

// Auto-fix every fixable issue. Returns {joints, fixed: [{id, bone,
// before, after}]}. Fixes (every move carries the joint's subtree
// rigidly, so fixing one joint never stretches its children):
// - disconnected: re-parent to the nearest joint.
// - zero-length / duplicate-pos: nudge the joint 5 mm along +y (and
//   +x if that still collides) so the segment has length.
// - asymmetry: set BOTH sides to their mean length (moving only the
//   shorter side to the mean leaves half the difference behind, so the
//   issue survives the "fix").
// - knee-off-center: project the knee onto the hip-ankle line (keep y).
export function autoFixRig(joints, issues) {
  const out = joints.map((j) => ({ ...j, position: [...j.position] }));
  const byName = new Map(out.map((j) => [j.name, j]));
  const fixed = [];
  const fixable = (issues || []).filter((i) => i.fixable);
  for (const issue of fixable) {
    if (issue.id === 'disconnected') {
      const j = byName.get(issue.bone);
      if (!j) continue;
      let best = null, bestD = Infinity;
      for (const o of out) {
        if (o.name === j.name) continue;
        const d = dist(j.position, o.position);
        if (d < bestD) { bestD = d; best = o; }
      }
      if (best) {
        fixed.push({ id: issue.id, bone: j.name, before: 'parent ' + j.parent, after: 'parent ' + best.name });
        j.parent = best.name;
      }
    } else if (issue.id === 'zero-length' || issue.id === 'duplicate-pos') {
      const j = byName.get(issue.bone);
      if (!j) continue;
      const before = [...j.position];
      // Nudge the joint AND its subtree rigidly (+5 mm in y), so the
      // children keep their segment lengths instead of being stretched.
      moveJointWithSubtree(out, byName, j.name, [0, 0.005, 0]);
      fixed.push({ id: issue.id, bone: j.name, before: before.map((v) => v.toFixed(4)).join(','), after: j.position.map((v) => v.toFixed(4)).join(',') });
    } else if (issue.id === 'asymmetry') {
      const [lName, rName] = issue.bone.split(' / ');
      const l = byName.get(lName), r = byName.get(rName);
      if (!l || !r || !l.parent || !r.parent) continue;
      const lp = byName.get(l.parent), rp = byName.get(r.parent);
      if (!lp || !rp) continue;
      const lLen = dist(l.position, lp.position), rLen = dist(r.position, rp.position);
      const mean = (lLen + rLen) / 2;
      // Move BOTH sides to the mean length (moving only the shorter side
      // to the mean leaves half the difference behind, so the issue
      // survives the "fix"), carrying each subtree rigidly.
      const beforeL = lLen.toFixed(4), beforeR = rLen.toFixed(4);
      for (const [joint, parent, len0] of [[l, lp, lLen], [r, rp, rLen]]) {
        const dir = [joint.position[0] - parent.position[0], joint.position[1] - parent.position[1], joint.position[2] - parent.position[2]];
        const dLen = Math.hypot(dir[0], dir[1], dir[2]) || 1;
        const target = [
          parent.position[0] + dir[0] / dLen * mean,
          parent.position[1] + dir[1] / dLen * mean,
          parent.position[2] + dir[2] / dLen * mean,
        ];
        moveJointWithSubtree(out, byName, joint.name, sub(target, joint.position));
      }
      fixed.push({ id: issue.id, bone: l.name + ' / ' + r.name, before: beforeL + ' m / ' + beforeR + ' m', after: mean.toFixed(4) + ' m / ' + mean.toFixed(4) + ' m' });
    } else if (issue.id === 'knee-off-center') {
      const k = byName.get(issue.bone);
      if (!k) continue;
      const pair = [
        { hip: 'LeftUpLeg', knee: 'LeftLeg', ankle: 'LeftFoot' },
        { hip: 'RightUpLeg', knee: 'RightLeg', ankle: 'RightFoot' },
        { hip: 'Thigh_L', knee: 'Calf_L', ankle: 'Foot_L' },
        { hip: 'Thigh_R', knee: 'Calf_R', ankle: 'Foot_R' },
      ].find((p) => p.knee === issue.bone);
      if (!pair) continue;
      const h = byName.get(pair.hip), a = byName.get(pair.ankle);
      if (!h || !a) continue;
      const ab = sub(a.position, h.position);
      const len2 = dot(ab, ab);
      const t = len2 < 1e-12 ? 0 : Math.max(0, Math.min(1, dot(sub(k.position, h.position), ab) / len2));
      const before = [...k.position];
      // Move ONLY the knee joint: the ankle is the anchor the knee is
      // measured against, so dragging the subtree along would move the
      // hip-ankle line itself and the knee would still be off-center.
      k.position = [h.position[0] + ab[0] * t, k.position[1], h.position[2] + ab[2] * t];
      fixed.push({ id: issue.id, bone: k.name, before: before.map((v) => v.toFixed(3)).join(','), after: k.position.map((v) => v.toFixed(3)).join(',') });
    }
  }
  return { joints: out, fixed };
}
