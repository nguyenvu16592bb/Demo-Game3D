// bvh-export.js — export a retargeted/applied clip as .BVH (pure, no THREE/DOM).
// Rokoko Studio exports FBX/BVH/CSV; FBX export cannot be done in a browser
// (no FBX writer — already documented), but BVH is plain text and works.
// Format (Biovision Hierarchy, the form every mocap tool reads):
//   HIERARCHY: ROOT <name> { OFFSET x y z  CHANNELS 6 Xposition Yposition
//   Zposition Zrotation Xrotation Yrotation  JOINT ... { ... }  End Site { OFFSET ... } }
//   MOTION: Frames: N  Frame Time: <dt>  <channel values per frame...>
// Channel order per joint: Zrotation Xrotation Yrotation (BVH convention).
// Root position comes from the hips 'm' track (vertical bob) added to the
// root joint's rest position; rotations come from the clip tracks sampled
// per frame. Units are metres (BVH itself is unit-less; most tools read it
// as centimetres — the docs say to scale x100 on import if the tool expects
// cm). The clip is never mutated.

export function procClipToBVHFrames(procClip, roleBoneMap, joints) {
  // roleBoneMap: {role: boneName} (state.mapping.map). Track bone keys are
  // generic (hips/spine/armL/armR/legL/legR/head); keyToRole mirrors
  // js/export.js so the same clip maps the same way in both exporters.
  const keyToRole = { hips: 'hips', spine: 'spine', armL: 'upperArmL', armR: 'upperArmR',
    legL: 'thighL', legR: 'thighR', head: 'head' };
  const byBone = new Map(); // boneName -> {axis: {times, values}}
  for (const tr of procClip.tracks) {
    const role = keyToRole[tr.bone];
    const boneName = role ? roleBoneMap[role] : null;
    if (!boneName) continue;
    if (!byBone.has(boneName)) byBone.set(boneName, {});
    byBone.get(boneName)[tr.axis] = tr;
  }
  const sample = (tr, t) => {
    if (!tr) return 0;
    const { times, values } = tr;
    if (t <= times[0]) return values[0];
    if (t >= times[times.length - 1]) return values[values.length - 1];
    let i = 0;
    while (i < times.length - 2 && times[i + 1] < t) i++;
    const u = (t - times[i]) / (times[i + 1] - times[i] || 1);
    return values[i] + (values[i + 1] - values[i]) * u;
  };
  const frames = [];
  const n = Math.max(2, procClip.frames || 24);
  const dt = procClip.duration / n;
  const rootJoint = joints.find((j) => !j.parent) || joints[0];
  const hipsBob = procClip.tracks.find((tr) => tr.bone === 'hips' && tr.unit === 'm');
  for (let f = 0; f < n; f++) {
    const t = f * dt;
    const rootPos = [...(rootJoint ? rootJoint.position : [0, 0, 0])];
    if (hipsBob) rootPos[1] += sample(hipsBob, t);
    const rotations = {};
    for (const j of joints) {
      const trs = byBone.get(j.name) || {};
      rotations[j.name] = [sample(trs.x, t), sample(trs.y, t), sample(trs.z, t)];
    }
    frames.push({ time: t, rootPos, rotations });
  }
  return { frames, dt, rootJoint: rootJoint ? rootJoint.name : null };
}

// joints: [{name, parent|null, position:[x,y,z]}] (already in export names —
// the caller renames via a skeleton preset first). frames: from
// procClipToBVHFrames. Returns {text, frames, joints, channels}.
export function buildBVH(joints, frames, opts = {}) {
  const dt = opts.dt || (frames.length > 1 ? (frames[1].time - frames[0].time) : 1 / 24);
  const byName = new Map(joints.map((j) => [j.name, j]));
  const children = new Map();
  for (const j of joints) {
    if (j.parent && byName.has(j.parent)) {
      if (!children.has(j.parent)) children.set(j.parent, []);
      children.get(j.parent).push(j);
    }
  }
  const roots = joints.filter((j) => !j.parent || !byName.has(j.parent));
  const root = roots[0];
  if (!root) throw new Error('buildBVH: no root joint');
  const fmt = (v) => (Math.round(v * 10000) / 10000).toFixed(4);
  const lines = ['HIERARCHY'];
  const emitJoint = (joint, depth, isRoot) => {
    const pad = '  '.repeat(depth);
    const off = joint.parent && byName.has(joint.parent)
      ? [joint.position[0] - byName.get(joint.parent).position[0],
         joint.position[1] - byName.get(joint.parent).position[1],
         joint.position[2] - byName.get(joint.parent).position[2]]
      : joint.position;
    lines.push(`${pad}${isRoot ? 'ROOT' : 'JOINT'} ${joint.name}`);
    lines.push(`${pad}{`);
    lines.push(`${pad}  OFFSET ${fmt(off[0])} ${fmt(off[1])} ${fmt(off[2])}`);
    lines.push(isRoot
      ? `${pad}  CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation`
      : `${pad}  CHANNELS 3 Zrotation Xrotation Yrotation`);
    const kids = children.get(joint.name) || [];
    for (const k of kids) emitJoint(k, depth + 1, false);
    if (!kids.length) {
      // End Site: a short forward offset so viewers draw the limb tip.
      lines.push(`${pad}  End Site`);
      lines.push(`${pad}  {`);
      lines.push(`${pad}    OFFSET 0.0000 0.0500 0.0000`);
      lines.push(`${pad}  }`);
    }
    lines.push(`${pad}}`);
  };
  emitJoint(root, 0, true);
  lines.push('MOTION');
  lines.push(`Frames: ${frames.length}`);
  lines.push(`Frame Time: ${dt.toFixed(6)}`);
  // Channel order: root position + root rotation, then each joint's rotation
  // in hierarchy order (pre-order traversal).
  const order = [];
  const walk = (j) => { order.push(j); for (const k of children.get(j.name) || []) walk(k); };
  walk(root);
  for (const fr of frames) {
    const vals = [];
    vals.push(fmt(fr.rootPos[0]), fmt(fr.rootPos[1]), fmt(fr.rootPos[2]));
    for (const j of order) {
      const r = fr.rotations[j.name] || [0, 0, 0];
      vals.push(fmt(r[2]), fmt(r[0]), fmt(r[1])); // Z X Y
    }
    lines.push(vals.join(' '));
  }
  const channels = 6 + (order.length - 1) * 3;
  return { text: lines.join('\n') + '\n', frames: frames.length, joints: order.length, channels, root: root.name };
}
