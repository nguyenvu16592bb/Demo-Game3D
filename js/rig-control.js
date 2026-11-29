// rig-control.js — control rig (Master / COG / IK handles / foot roll).
// Pure, no DOM, no THREE. A control rig is a small set of handles that
// drive the real joints: moving a handle moves the joints it drives, so
// the user poses the character by dragging handles instead of individual
// bones (the way Rigify / AccuRIG control rigs work). IK handles drive
// their limb through js/rig-ik.js; Master/COG translate joint subtrees.
//
// Foot roll: one 0..1 control that bends the foot heel -> ball -> toe in
// sequence (heel lift, then ball pivot, then toe bend), the way a real
// walk cycle rolls the foot. Angles are in degrees, positive = lift.

// Chain tables live in js/rig-ik.js (imported here, never duplicated).
import { CHAINS, detectChainStyle, applyIKToJoints } from './rig-ik.js';

function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }

// All descendants of `rootName` (children, grandchildren, ...) in the
// joint tree, excluding any name in `exclude` (and their subtrees).
export function subtreeNames(joints, rootName, exclude = new Set()) {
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
    if (exclude.has(n)) continue;
    out.push(n);
    for (const c of children.get(n) || []) stack.push(c);
  }
  return out;
}

// Build the control set for a joint list. Each control:
// {id, label, kind: 'master'|'cog'|'ik'|'head', joint, position, chain?}
// Master sits at the root joint; COG at the pelvis; IK handles at the
// hand/foot end joints; Head at the head joint.
export function buildControlRig(joints) {
  const byName = new Map(joints.map((j) => [j.name, j]));
  const style = detectChainStyle(joints);
  const controls = [];
  const root = joints.find((j) => !j.parent);
  if (root) controls.push({ id: 'master', label: 'Master', kind: 'master', joint: root.name, position: [...root.position] });
  const pelvis = byName.get('Pelvis') || byName.get('Hips');
  if (pelvis) controls.push({ id: 'cog', label: 'COG (hông)', kind: 'cog', joint: pelvis.name, position: [...pelvis.position] });
  if (style) {
    for (const limb of ['armL', 'armR', 'legL', 'legR']) {
      const chain = CHAINS[style][limb];
      const end = byName.get(chain.end);
      if (end) controls.push({ id: 'ik-' + limb, label: 'IK ' + limb, kind: 'ik', joint: chain.end, chain, position: [...end.position] });
    }
  }
  const head = byName.get('Head');
  if (head) controls.push({ id: 'head', label: 'Đầu', kind: 'head', joint: 'Head', position: [...head.position] });
  return { style, controls };
}

// Foot roll: roll in [0,1] -> {heelDeg, ballDeg, toeDeg}.
// 0.00-0.35 heel lifts (0..30°), 0.35-0.70 ball pivots (0..45°),
// 0.70-1.00 toe bends (0..30°). At roll=0 the foot is flat.
export function footRollAngles(roll) {
  const r = Math.max(0, Math.min(1, roll));
  const heelDeg = r < 0.35 ? (r / 0.35) * 30 : 30;
  const ballDeg = r < 0.35 ? 0 : r < 0.70 ? ((r - 0.35) / 0.35) * 45 : 45;
  const toeDeg = r < 0.70 ? 0 : ((r - 0.70) / 0.30) * 30;
  const round6 = (v) => Math.round(v * 1e6) / 1e6;
  return { heelDeg: round6(heelDeg), ballDeg: round6(ballDeg), toeDeg: round6(toeDeg) };
}

// Move one control by `delta` [dx,dy,dz] and return a NEW joint list.
// - master: translates EVERYTHING (whole character).
// - cog: translates the pelvis subtree, but NOT the legs (feet stay
//   planted) — leg chains are excluded from the move.
// - ik: moves the end joint through the two-bone IK solver.
// - head: translates the head subtree (head + face bones).
// Returns {joints, moved: [names], note}.
export function applyControlMove(joints, control, delta) {
  const byName = new Map(joints.map((j) => [j.name, j]));
  if (!byName.has(control.joint)) return { joints, moved: [], note: 'control joint not found: ' + control.joint };
  if (control.kind === 'master') {
    const out = joints.map((j) => ({ ...j, position: add(j.position, delta) }));
    return { joints: out, moved: joints.map((j) => j.name), note: 'Master: moved all ' + joints.length + ' joints' };
  }
  if (control.kind === 'ik' && control.chain) {
    const end = byName.get(control.chain.end);
    const target = add(end.position, delta);
    const solved = applyIKToJoints(joints, control.chain, target);
    if (solved.error) return { joints, moved: [], note: solved.error };
    return { joints: solved.joints, moved: [control.chain.mid, control.chain.end], note: 'IK ' + control.id + ': end moved, reachable=' + solved.reachable + ', end error ' + solved.endError.toFixed(6) + ' m' };
  }
  // COG / head: translate a subtree.
  let exclude = new Set();
  if (control.kind === 'cog') {
    // Legs stay planted: exclude both leg chains (thigh subtree roots).
    const style = detectChainStyle(joints);
    if (style) {
      for (const limb of ['legL', 'legR']) exclude.add(CHAINS[style][limb].root);
    }
  }
  const moved = subtreeNames(joints, control.joint, exclude);
  const movedSet = new Set(moved);
  const out = joints.map((j) => (movedSet.has(j.name)
    ? { ...j, position: add(j.position, delta) } : { ...j, position: [...j.position] }));
  return { joints: out, moved, note: control.label + ': moved ' + moved.length + ' joints' };
}
