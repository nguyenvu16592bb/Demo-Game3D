// static-export.js — strip skin/skeleton data from a THREE object graph
// so the exported GLB is STATIC. Browser only (imports three).
// Used by the LOD Generator and Texture Optimizer export paths: both
// tools ACCEPT rigged files (per user decision 2026-11-29) and process
// their geometry / UV / texture, but the exported file must NOT keep
// skin weights or the skeleton binding — the UI warns about exactly
// that, and this helper is what makes the warning true.
//
// Behaviour:
// - Returns a NEW object graph; the input is never mutated (geometries
//   that lose skin attributes are cloned first; surviving geometry and
//   materials are shared).
// - Every SkinnedMesh becomes a plain Mesh with the same transform,
//   material and name, its geometry cloned minus skinIndex/skinWeight.
// - Every Bone node is removed (meshes in glTF output are not parented
//   under bones, so removing bones cannot orphan a mesh).
// - The result contains no skin or skeleton, so GLTFExporter writes a
//   static GLB (no `skins` array, no joints).
import * as THREE from 'three';

function skinnedToStaticMesh(o) {
  const g = o.geometry.clone();
  g.deleteAttribute('skinIndex');
  g.deleteAttribute('skinWeight');
  const m = new THREE.Mesh(g, o.material);
  m.name = o.name;
  m.position.copy(o.position);
  m.quaternion.copy(o.quaternion);
  m.scale.copy(o.scale);
  m.castShadow = o.castShadow;
  m.receiveShadow = o.receiveShadow;
  m.userData = { ...o.userData };
  return m;
}

export function stripSkinToStatic(src) {
  if (!src) return src;
  if (src.isSkinnedMesh) return skinnedToStaticMesh(src);
  const clone = src.clone(true);
  const skinned = [];
  const bones = [];
  clone.traverse((o) => {
    if (o.isSkinnedMesh) skinned.push(o);
    else if (o.isBone) bones.push(o);
  });
  for (const o of skinned) {
    const m = skinnedToStaticMesh(o);
    if (o.parent) { o.parent.add(m); o.parent.remove(o); }
  }
  // Removing a parent bone also removes its child bones from the graph;
  // those report parent === null here and are skipped.
  for (const b of bones) {
    if (b.parent) b.parent.remove(b);
  }
  return clone;
}

// True when the graph still contains any skinned mesh or bone — i.e.
// the strip above was not applied. Export paths use it to assert the
// file they are about to write is really static.
export function hasSkinOrBones(root) {
  let found = false;
  root.traverse((o) => { if (o.isSkinnedMesh || o.isBone) found = true; });
  return found;
}
