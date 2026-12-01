// export.js — download the animated character as ONE GLB + manifest JSON.
// Export contains mesh + materials + skin + skeleton + ONLY the selected,
// applied and accepted clips (FAIL / unaccepted clips are excluded).
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { combineAxisTracksToQuats } from './clip-tracks.js';

export function buildManifest({ character, pack, clipIds, excluded, date, format }) {
  return {
    tool: 'Demo-Game3D Animation Tool (3DLabTools-style clone)',
    version: 1,
    sourcePack: pack ? pack.name : null,
    targetCharacter: character ? character.name : null,
    includedClips: clipIds,
    excludedClips: excluded,
    exportDate: date || new Date().toISOString(),
    // 2026-12-01 (xuất FBX): format là tham số tuỳ chọn — mặc định giữ đúng
    // chuỗi GLB cũ để mọi caller cũ không đổi hành vi.
    format: format || 'GLB (mesh + materials + skin + skeleton + animations)',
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
//
// Rotation tracks (unit 'deg') are combined per bone into ONE quaternion
// track (see combineAxisTracksToQuats). Metre tracks (unit 'm' — hips bob)
// are exported as ONE VectorKeyframeTrack `.position` per bone (A3-2,
// 2026-11-30): a 'm' value is a RELATIVE offset (preview plays it as
// bone.position.y = baseY + val), while a GLB position track is ABSOLUTE,
// so each keyframe is base position + offset on that axis. Before this fix
// the 'm' tracks were skipped here, so a hips bob visible in the preview
// silently vanished from the exported file.
export function sampleMetreTrack(track, t) {
  const { times, values } = track;
  if (!times.length) return 0;
  if (t <= times[0]) return values[0];
  if (t >= times[times.length - 1]) return values[values.length - 1];
  let lo = 0;
  while (lo < times.length - 2 && times[lo + 1] <= t) lo++;
  const t0 = times[lo], t1 = times[lo + 1];
  const f = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
  return values[lo] + (values[lo + 1] - values[lo]) * f;
}

// Pure (no THREE): convert relative 'm' tracks into absolute position
// tracks. Input: [{bone, axis, times, values}] with bone = real skeleton
// bone name, axis 'x'|'y'|'z'; basePositions: Map bone -> [x, y, z] rest
// position. Output: [{bone, times, values}] with flat [x, y, z] per
// keyframe (times = sorted union of the bone's track times, values
// linearly interpolated per axis, clamped outside the track range).
export function buildMetrePositionTracks(metreTracks, basePositions) {
  const byBone = new Map();
  for (const tr of metreTracks || []) {
    if (!tr || !tr.bone || !['x', 'y', 'z'].includes(tr.axis)) continue;
    if (!Array.isArray(tr.times) || !Array.isArray(tr.values) || !tr.times.length) continue;
    if (!byBone.has(tr.bone)) byBone.set(tr.bone, []);
    byBone.get(tr.bone).push(tr);
  }
  const out = [];
  for (const [bone, axisTracks] of byBone) {
    const base = basePositions.get(bone);
    if (!base) continue; // unknown bone: skip (same rule as rotation tracks)
    const all = [];
    for (const tr of axisTracks) for (const t of tr.times) all.push(t);
    all.sort((a, b) => a - b);
    const times = [];
    for (const t of all) {
      if (!times.length || Math.abs(t - times[times.length - 1]) > 1e-9) times.push(t);
    }
    const values = [];
    for (const t of times) {
      const p = [base[0], base[1], base[2]];
      for (const tr of axisTracks) {
        p[tr.axis === 'x' ? 0 : tr.axis === 'y' ? 1 : 2] =
          base[tr.axis === 'x' ? 0 : tr.axis === 'y' ? 1 : 2] + sampleMetreTrack(tr, t);
      }
      values.push(p[0], p[1], p[2]);
    }
    out.push({ bone, times, values });
  }
  return out;
}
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
    const namedMetre = [];
    for (const tr of pc.tracks) {
      const role = keyToRole[tr.bone];
      const boneName = role ? roleBoneMap[role] : null;
      if (!boneName) continue;
      // Rotation tracks -> quaternion track (below); metre tracks ->
      // position track (A3-2). Both keep the bone — never skip 'm'.
      if (tr.unit === 'm') {
        namedMetre.push({ bone: boneName, axis: tr.axis, unit: tr.unit, times: tr.times, values: tr.values });
      } else {
        named.push({ bone: boneName, axis: tr.axis, unit: tr.unit, times: tr.times, values: tr.values });
      }
    }
    const tracks = [];
    for (const c of combineAxisTracksToQuats(named)) {
      const node = skeletonBones.get(c.bone) || scene.getObjectByName(c.bone);
      if (!node) continue;
      tracks.push(new THREE.QuaternionKeyframeTrack(`${c.bone}.quaternion`, c.times, c.quats));
    }
    // Hips bob: absolute position track = rest position + relative offset.
    // Base = the bone's position at export time (the same rest pose the
    // GLTFExporter writes as the node's static transform).
    if (namedMetre.length) {
      const bases = new Map();
      for (const tr of namedMetre) {
        if (bases.has(tr.bone)) continue;
        const node = skeletonBones.get(tr.bone) || scene.getObjectByName(tr.bone);
        if (node) bases.set(tr.bone, [node.position.x, node.position.y, node.position.z]);
      }
      for (const p of buildMetrePositionTracks(namedMetre, bases)) {
        const node = skeletonBones.get(p.bone) || scene.getObjectByName(p.bone);
        if (!node) continue;
        tracks.push(new THREE.VectorKeyframeTrack(`${p.bone}.position`, p.times, p.values));
      }
    }
    if (tracks.length) clips.push(new THREE.AnimationClip(pc.name, pc.duration, tracks));
  }
  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(scene, { binary: true, animations: clips });
  return new Blob([result], { type: 'model/gltf-binary' });
}
