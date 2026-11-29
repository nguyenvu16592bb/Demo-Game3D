// basicai-parent.js — Parent / ChildOf Switcher (SuperHive Rig UI lesson:
// change a bone/prop's parent AND snap it so it does not jump, then
// auto-key the switch so the animation keeps it). Pure, no DOM/THREE.
//
// Transforms are plain {position:[x,y,z], quaternion:[x,y,z,w]} in WORLD
// space unless noted. Local = parentWorld^-1 * world (THREE convention:
// quatMultiply(a, b) rotates by b first, then by a).
import { quatMultiply, quatInverse, quatApply } from './clip-tracks.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

// Compose a local transform into its parent's world frame.
export function composeWorld(parentWorld, local) {
  if (!parentWorld) return { position: [...local.position], quaternion: [...local.quaternion] };
  return {
    position: add(parentWorld.position, quatApply(parentWorld.quaternion, local.position)),
    quaternion: quatMultiply(parentWorld.quaternion, local.quaternion),
  };
}

// Decompose a world transform into a new parent's local frame (the snap:
// the world transform is preserved exactly, only the parent changes).
export function decomposeLocal(world, newParentWorld) {
  if (!newParentWorld) return { position: [...world.position], quaternion: [...world.quaternion] };
  const invQ = quatInverse(newParentWorld.quaternion);
  return {
    position: quatApply(invQ, sub(world.position, newParentWorld.position)),
    quaternion: quatMultiply(invQ, world.quaternion),
  };
}

// Switch a child's parent, keeping its world transform (snap).
// child: {name, position, quaternion, parent} (LOCAL to its current parent,
// plus worldPosition/worldQuaternion when the caller knows them).
// parents: {name: {position, quaternion}} — WORLD transforms of every
// candidate parent. newParentName null = reparent to the scene root.
// Returns {name, position, quaternion, parent} in the NEW parent's frame
// plus the preserved {worldPosition, worldQuaternion} for verification.
export function switchParent(child, newParentName, parents) {
  const worldPosition = child.worldPosition || child.position;
  const worldQuaternion = child.worldQuaternion || child.quaternion;
  const newParentWorld = newParentName ? parents[newParentName] || null : null;
  if (newParentName && !newParentWorld) {
    return { ok: false, reason: `unknown parent "${newParentName}"`, name: child.name };
  }
  const local = decomposeLocal(
    { position: worldPosition, quaternion: worldQuaternion }, newParentWorld);
  return {
    ok: true,
    name: child.name,
    position: local.position,
    quaternion: local.quaternion,
    parent: newParentName,
    worldPosition: [...worldPosition],
    worldQuaternion: [...worldQuaternion],
  };
}

// ---------- switch keyframes (auto-key the switch) ----------
// A switch track is a list of {time, child, from, to} sorted by time.
// The parent of `child` at time t is the `to` of the last switch <= t,
// or `defaultParent` when no switch has happened yet.
export function recordSwitch(track, entry) {
  const next = [...(track || []), { time: entry.time, child: entry.child, from: entry.from || null, to: entry.to || null }];
  next.sort((a, b) => a.time - b.time);
  return next;
}

export function parentAtTime(track, child, time, defaultParent = null) {
  let parent = defaultParent;
  for (const e of track || []) {
    if (e.child !== child) continue;
    if (e.time <= time) parent = e.to;
    else break;
  }
  return parent;
}

// World position of a child at time t, given its local transform per
// parent and the parents' world transforms. Used by the page to verify a
// switch does not jump mid-animation.
export function childWorldAtTime(childLocalByParent, track, child, time, parents) {
  const parent = parentAtTime(track, child, time, childLocalByParent.defaultParent || null);
  const local = childLocalByParent[parent] || childLocalByParent[null];
  if (!local) return null;
  return composeWorld(parent ? parents[parent] : null, local);
}
