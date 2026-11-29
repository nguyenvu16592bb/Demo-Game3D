// export.js — download the animated character as ONE GLB + manifest JSON.
// Export contains mesh + materials + skin + skeleton + ONLY the selected,
// applied and accepted clips (FAIL / unaccepted clips are excluded).
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { combineAxisTracksToQuats } from './clip-tracks.js';

export function buildManifest({ character, pack, clipIds, excluded, date }) {
  return {
    tool: 'Demo-Game3D Animation Tool (3DLabTools-style clone)',
    version: 1,
    sourcePack: pack ? pack.name : null,
    targetCharacter: character ? character.name : null,
    includedClips: clipIds,
    excludedClips: excluded,
    exportDate: date || new Date().toISOString(),
    format: 'GLB (mesh + materials + skin + skeleton + animations)',
  };
}

export function downloadJson(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export function downloadBlob(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// Build THREE.AnimationClips from procedural clips + role->bone map, then
// export the whole scene as GLB (binary).
export async function exportCharacterGLB(scene, procClips, roleBoneMap) {
  const keyToRole = { hips: 'hips', spine: 'spine', armL: 'upperArmL', armR: 'upperArmR',
    legL: 'thighL', legR: 'thighR', head: 'head' };
  // Resolve bone names to REAL skeleton bones first (lesson 2026-11-27: a
  // display/canonical node with the same name would shadow the real bone
  // and freeze it in the export). Fall back to getObjectByName.
  const skeletonBones = new Map();
  scene.traverse((o) => {
    if (o.isSkinnedMesh && o.skeleton) {
      for (const b of o.skeleton.bones) if (!skeletonBones.has(b.name)) skeletonBones.set(b.name, b);
    }
  });
  const clips = [];
  for (const pc of procClips) {
    // Map role-key tracks to bone-name tracks, then combine the per-axis
    // tracks into ONE quaternion track per bone. The old code wrote one
    // QuaternionKeyframeTrack per (bone, axis): with 2-3 axis tracks on the
    // same bone (wave clip, and every mocap bone) the tracks conflicted and
    // only the last one survived in the exported GLB.
    const named = [];
    for (const tr of pc.tracks) {
      const role = keyToRole[tr.bone];
      const boneName = role ? roleBoneMap[role] : null;
      if (!boneName || tr.unit === 'm') continue;
      named.push({ bone: boneName, axis: tr.axis, unit: tr.unit, times: tr.times, values: tr.values });
    }
    const tracks = [];
    for (const c of combineAxisTracksToQuats(named)) {
      const node = skeletonBones.get(c.bone) || scene.getObjectByName(c.bone);
      if (!node) continue;
      tracks.push(new THREE.QuaternionKeyframeTrack(`${c.bone}.quaternion`, c.times, c.quats));
    }
    if (tracks.length) clips.push(new THREE.AnimationClip(pc.name, pc.duration, tracks));
  }
  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(scene, { binary: true, animations: clips });
  return new Blob([result], { type: 'model/gltf-binary' });
}
