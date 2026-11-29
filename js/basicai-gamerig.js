// basicai-gamerig.js — Control Rig / Deform Rig split + hierarchy cleanup
// (SuperHive Game Rig Tools lesson: a game export wants a small DEFORM rig
// — only the bones that actually move skin — while the CONTROL rig with
// its IK handles, poles and helpers stays in the authoring file). Pure.
//
// Deform = bones that carry skin weights, minus helper bones (IK handles,
// poles, targets, control widgets, interaction bones). Control = every
// other bone of the authoring rig. The split never drops a bone that a
// clip track needs: splitRig reports which track bones are missing from
// the deform set so the caller can keep them (or the bakery can skip
// them) — it never silently loses animation.

const HELPER_RE = /(^|_)(IK|Control|Pole|Target|Widget|Handle|Root$|CenterOfMass|Interaction)/;
const HELPER_PREFIX = /^(IK|Control|Pole|Target)/;

// Split a joint list into {deformJoints, controlJoints}.
// skinBoneNames: bone names that carry skin weights (Set or array).
// controlExtra: extra control bones (e.g. buildControlRig output) to add
// to the control side even if they are not in the joint list.
export function splitRig(joints, { skinBoneNames = [], controlExtra = [] } = {}) {
  const skin = new Set(skinBoneNames);
  const deformJoints = [];
  const controlJoints = [];
  const removedHelpers = [];
  for (const j of joints || []) {
    const isHelper = HELPER_RE.test(j.name) || HELPER_PREFIX.test(j.name);
    if (skin.has(j.name) && !isHelper) deformJoints.push(j);
    else {
      controlJoints.push(j);
      if (isHelper) removedHelpers.push(j.name);
    }
  }
  for (const c of controlExtra || []) {
    if (!controlJoints.some((j) => j.name === c.name)) controlJoints.push(c);
  }
  return {
    deformJoints, controlJoints, removedHelpers,
    deformCount: deformJoints.length, controlCount: controlJoints.length,
    // Deform bones that were requested but are not in the joint list.
    missingSkinBones: [...skin].filter((n) => !(joints || []).some((j) => j.name === n)),
  };
}

// Check which bones a clip needs are missing from a deform set.
// procClip tracks use role keys (hips/spine/armL/...); roleBoneMap maps
// role -> bone name. Returns {missing: [boneNames], covered: n, total: n}.
export function clipBonesMissingFromDeform(procClip, roleBoneMap, deformNames) {
  const keyToRole = { hips: 'hips', spine: 'spine', armL: 'upperArmL', armR: 'upperArmR', legL: 'thighL', legR: 'thighR', head: 'head' };
  const deform = new Set(deformNames || []);
  const needed = new Set();
  for (const tr of procClip.tracks || []) {
    const role = keyToRole[tr.bone];
    const bone = role ? roleBoneMap[role] : null;
    if (bone) needed.add(bone);
  }
  const missing = [...needed].filter((b) => !deform.has(b));
  return { missing, covered: needed.size - missing.length, total: needed.size };
}

// Clean a joint hierarchy: orphans (parent name not in the list) are
// reparented to the root joint; zero-length segments (joint at its parent's
// exact position) are dropped and their children reparented to the
// grandparent. Returns {joints, report: {orphans, droppedZero, kept}}.
export function cleanHierarchy(joints) {
  const byName = new Map((joints || []).map((j) => [j.name, j]));
  const roots = (joints || []).filter((j) => !j.parent || !byName.has(j.parent));
  const rootName = roots.length ? roots[0].name : null;
  const orphans = [];
  const droppedZero = [];
  const kept = [];
  const posOf = (name) => byName.get(name)?.position;
  for (const j of joints || []) {
    let parent = j.parent;
    if (parent && !byName.has(parent)) {
      orphans.push({ joint: j.name, missingParent: parent });
      parent = rootName === j.name ? null : rootName;
    }
    if (parent) {
      const pp = posOf(parent);
      if (pp && Math.hypot(j.position[0] - pp[0], j.position[1] - pp[1], j.position[2] - pp[2]) < 1e-6) {
        droppedZero.push(j.name);
        continue; // drop; children are reparented below
      }
    }
    kept.push({ ...j, parent });
  }
  // Reparent children of dropped joints to the dropped joint's parent.
  const keptNames = new Set(kept.map((j) => j.name));
  const droppedParents = new Map();
  for (const j of joints || []) {
    if (droppedZero.includes(j.name)) droppedParents.set(j.name, j.parent);
  }
  for (const j of kept) {
    if (j.parent && !keptNames.has(j.parent)) {
      j.parent = droppedParents.get(j.parent) || rootName;
    }
  }
  return { joints: kept, report: { orphans, droppedZero, kept: kept.length } };
}
