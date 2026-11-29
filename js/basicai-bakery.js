// basicai-bakery.js — Action Bakery (SuperHive Game Rig Tools lesson:
// bake a control-rig action down onto the deform rig: sample the clip
// every frame and write one quaternion track per deform bone, so the
// exported file plays without any constraint or IK solver). Pure.
//
// Input clips use the repo's procClip shape (axis tracks in degrees, bone
// keys hips/spine/armL/armR/legL/legR/head). The baked clip carries
// THREE-ready tracks {bone, times, quats} — one per deform bone that the
// source clip actually moves. Bones with no source track are reported
// (they stay in their rest pose) rather than baked as identity noise.

import { eulerToQuatXYZ } from './clip-tracks.js';

function sampleTrack(track, t) {
  const { times, values } = track;
  if (!times || !times.length) return 0;
  if (t <= times[0]) return values[0];
  if (t >= times[times.length - 1]) return values[values.length - 1];
  let i = 0;
  while (i < times.length - 2 && times[i + 1] < t) i++;
  const span = times[i + 1] - times[i] || 1;
  const u = (t - times[i]) / span;
  return values[i] + (values[i + 1] - values[i]) * u;
}

// Bake procClip onto deform bones. roleBoneMap: {role: boneName}.
// Returns {clip, bones, frames, skipped} — clip.tracks are
// {bone, times, quats} (quats = flat [x,y,z,w] per frame).
export function bakeClipToDeform(procClip, deformBoneNames, roleBoneMap, fps = 24) {
  if (!procClip || !procClip.tracks) throw new Error('bakeClipToDeform needs a clip with tracks');
  const keyToRole = { hips: 'hips', spine: 'spine', armL: 'upperArmL', armR: 'upperArmR', legL: 'thighL', legR: 'thighR', head: 'head' };
  const duration = procClip.duration || 0;
  const frames = Math.max(2, Math.round(duration * fps) + 1);
  const times = [];
  for (let f = 0; f < frames; f++) times.push((f / (frames - 1)) * duration);
  // Group source axis tracks by target bone name.
  const byBone = new Map();
  for (const tr of procClip.tracks) {
    if (tr.unit === 'm') continue; // root translation is not a bone rotation
    const role = keyToRole[tr.bone];
    const bone = role ? roleBoneMap[role] : null;
    if (!bone) continue;
    if (!byBone.has(bone)) byBone.set(bone, {});
    byBone.get(bone)[tr.axis] = tr;
  }
  const deform = new Set(deformBoneNames || []);
  const tracks = [];
  const skipped = [];
  for (const bone of deform) {
    const axes = byBone.get(bone);
    if (!axes) { skipped.push(bone); continue; }
    const quats = [];
    for (const t of times) {
      const ex = sampleTrack(axes.x || { times: [0], values: [0] }, t);
      const ey = sampleTrack(axes.y || { times: [0], values: [0] }, t);
      const ez = sampleTrack(axes.z || { times: [0], values: [0] }, t);
      const q = eulerToQuatXYZ([ex, ey, ez]);
      quats.push(q[0], q[1], q[2], q[3]);
    }
    tracks.push({ bone, times: [...times], quats });
  }
  const clip = {
    id: `baked-${procClip.id}-${Date.now()}`,
    name: `${procClip.name || procClip.id} (baked)`,
    duration, fps, frames,
    procedural: true, baked: true,
    tracks,
  };
  return { clip, bones: tracks.length, frames, skipped };
}

// How many deform bones a clip actually moves (for the receipt, before
// baking — the bakery never invents motion for a still bone).
export function bakeCoverage(procClip, deformBoneNames, roleBoneMap) {
  const keyToRole = { hips: 'hips', spine: 'spine', armL: 'upperArmL', armR: 'upperArmR', legL: 'thighL', legR: 'thighR', head: 'head' };
  const moved = new Set();
  for (const tr of procClip.tracks || []) {
    if (tr.unit === 'm') continue;
    const role = keyToRole[tr.bone];
    const bone = role ? roleBoneMap[role] : null;
    if (bone && (deformBoneNames || []).includes(bone)) moved.add(bone);
  }
  return { moved: [...moved], movedCount: moved.size, deformCount: (deformBoneNames || []).length };
}
