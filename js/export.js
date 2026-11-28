// export.js — download the animated character as ONE GLB + manifest JSON.
// Export contains mesh + materials + skin + skeleton + ONLY the selected,
// applied and accepted clips (FAIL / unaccepted clips are excluded).
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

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
  const clips = [];
  for (const pc of procClips) {
    const tracks = [];
    for (const tr of pc.tracks) {
      const role = keyToRole[tr.bone];
      const boneName = role ? roleBoneMap[role] : null;
      if (!boneName || tr.unit === 'm') continue;
      const node = scene.getObjectByName(boneName);
      if (!node) continue;
      const values = tr.values.map((deg) => THREE.MathUtils.degToRad(deg));
      const times = tr.times;
      // rotation tracks: write the animated axis, keep others 0 (quaternion
      // track built from Euler per keyframe — simplified: rotate on one axis).
      const quat = [];
      for (const v of values) {
        const e = new THREE.Euler(
          tr.axis === 'x' ? v : 0, tr.axis === 'y' ? v : 0, tr.axis === 'z' ? v : 0);
        const q = new THREE.Quaternion().setFromEuler(e);
        quat.push(q.x, q.y, q.z, q.w);
      }
      tracks.push(new THREE.QuaternionKeyframeTrack(`${boneName}.quaternion`, times, quat));
    }
    if (tracks.length) clips.push(new THREE.AnimationClip(pc.name, pc.duration, tracks));
  }
  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(scene, { binary: true, animations: clips });
  return new Blob([result], { type: 'model/gltf-binary' });
}
