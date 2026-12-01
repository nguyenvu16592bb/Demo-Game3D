// virtual-playback.js — play a clip on a VIRTUAL rig (generated rig with
// no THREE bones, e.g. after "Tạo bộ xương & Skin" on a mesh-only file).
//
// BOSS1-AUTOGEN89 (lỗi 9): a mocap clip's tracks use role keys
// (hips/spine/armL/armR/legL/legR/head), and boneMapForPlayback() only
// resolves them against the THREE skeleton — a virtual rig has none, so
// every track resolved to null and Viewer.applyClipPose skipped the whole
// clip (diagnosePlayback coverage 0/22 on the real monkform clip) while
// the timeline still ran: the character stood still in its rest pose.
// The mesh itself cannot deform without skin (it is a static mesh until
// Bind), so what CAN move is the rig overlay — the dots + segments the
// viewer already draws for a generated rig (viewer.setRigOverlay).
// This module is the pure half of that fix (no DOM, no THREE, Node-tested
// in test/test-autogen-mocap-fix.js):
//   - virtualBoneMap(joints, mapping): role -> virtual joint record
//     (same 15 keys + same candidate fallbacks as boneMapForPlayback, so
//     a track resolves exactly when the THREE path would resolve it on a
//     bound rig with the same names). The records are plain joint data
//     {name, parent, position}; they are NEVER passed to viewer.play()
//     (which would dereference .userData/.rotation on them) — they only
//     feed diagnosePlayback (coverage) and poseVirtualJoints.
//   - poseVirtualJoints(joints, clip, mapping, t): the joints re-posed at
//     clip time t, via poseJointsAtTime (js/video-similarity.js) — the
//     same FK + rest-offset convention the Test Rig pose measurement and
//     the M6 similarity check use, so the overlay pose IS the pose the
//     clip commands. Joints the clip does not move keep their rest
//     position; the input array is never mutated.
//   - virtualPlaybackDiag(clip, joints, mapping): diagnosePlayback on the
//     virtual map — the coverage number the page shows while playing.
// The browser half lives in js/app.js (BOSS1-AUTOGEN89 markers): on a
// virtual rig previewClip() starts a virtual playback instead of
// viewer.play(), the viewer.onTick chain re-poses the overlay through
// the existing setRigOverlay() API (throttled ~15 fps — a full rebuild
// per frame would churn), and Stop / scrub / speed / loop all go through
// the same virtual state. js/viewer.js is NOT touched: the skip at
// viewer.js:441 stays exactly as it is (it guards the THREE path).
import { poseJointsAtTime } from './video-similarity.js';
import { diagnosePlayback } from './playback.js';

// Clip key -> mapping role (same wiring as boneMapForPlayback in
// js/app.js: the clip's armL IS the mapping's upperArmL, legL IS thighL).
export const VIRTUAL_KEY_ROLES = {
  hips: 'hips', spine: 'spine',
  armL: 'upperArmL', armR: 'upperArmR',
  foreArmL: 'foreArmL', foreArmR: 'foreArmR',
  legL: 'thighL', legR: 'thighR',
  calfL: 'calfL', calfR: 'calfR',
  handL: 'handL', handR: 'handR',
  shoulderL: 'shoulderL', shoulderR: 'shoulderR',
  head: 'head',
};

// Normalised-name fallbacks, same candidates as boneMapForPlayback
// (js/app.js) — a mapped role can still resolve when the stored name
// does not match the live joint name byte-for-byte.
const ROLE_CANDIDATES = {
  hips: ['Hips', 'Pelvis'],
  spine: ['Spine', 'Spine1'],
  armL: ['UpperArm.L', 'UpperArmL', 'LeftArm'],
  armR: ['UpperArm.R', 'UpperArmR', 'RightArm'],
  foreArmL: ['LowerArm.L', 'LowerArmL', 'LeftForeArm', 'ForeArm.L'],
  foreArmR: ['LowerArm.R', 'LowerArmR', 'RightForeArm', 'ForeArm.R'],
  legL: ['UpperLeg.L', 'UpperLegL', 'LeftUpLeg', 'Thigh.L'],
  legR: ['UpperLeg.R', 'UpperLegR', 'RightUpLeg', 'Thigh.R'],
  calfL: ['LowerLeg.L', 'LowerLegL', 'LeftLeg', 'Calf.L'],
  calfR: ['LowerLeg.R', 'LowerLegR', 'RightLeg', 'Calf.R'],
  handL: ['Hand.L', 'HandL', 'LeftHand'],
  handR: ['Hand.R', 'HandR', 'RightHand'],
  shoulderL: ['Shoulder.L', 'ShoulderL', 'LeftShoulder'],
  shoulderR: ['Shoulder.R', 'ShoulderR', 'RightShoulder'],
  head: ['Head'],
};

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Role -> virtual joint record ({name, parent, position}) or null.
// joints: [{name, parent, position}]; mapping: role -> bone name (or null).
export function virtualBoneMap(joints, mapping) {
  const out = {};
  if (!joints || !joints.length) {
    for (const k of Object.keys(VIRTUAL_KEY_ROLES)) out[k] = null;
    return out;
  }
  const byName = new Map(joints.map((j) => [j.name, j]));
  const normIndex = new Map();
  for (const j of joints) { const k = norm(j.name); if (!normIndex.has(k)) normIndex.set(k, j); }
  const m = mapping || {};
  for (const [key, role] of Object.entries(VIRTUAL_KEY_ROLES)) {
    const mapped = m[role];
    if (mapped && byName.has(mapped)) { out[key] = byName.get(mapped); continue; }
    let hit = null;
    for (const cand of ROLE_CANDIDATES[key] || []) {
      hit = normIndex.get(norm(cand));
      if (hit) break;
    }
    out[key] = hit || null;
  }
  return out;
}

// Re-pose the virtual joints at clip time t (seconds). Returns a NEW
// joints array (same order/names/parents, positions replaced by the
// posed ones). The clip's rotations are T-pose-relative; poseJointsAtTime
// subtracts each rig's rest offset, so the overlay pose matches what the
// clip commands on this rig — not the raw clip angles.
export function poseVirtualJoints(joints, clip, mapping, t) {
  if (!joints || !joints.length || !clip) return joints ? joints.map((j) => ({ ...j, position: [...j.position] })) : [];
  const posed = poseJointsAtTime(joints, clip, mapping || {}, t);
  return joints.map((j) => {
    const p = posed[j.name];
    return p ? { name: j.name, parent: j.parent || null, position: [...p] } : { name: j.name, parent: j.parent || null, position: [...j.position] };
  });
}

// {total, played, skipped, skippedTracks, coverage} for a clip on a
// virtual rig — the same diagnosePlayback the THREE path reports, so the
// two paths are comparable number-for-number (0 before the fix, 22/22
// on the real monkform clip after it).
export function virtualPlaybackDiag(clip, joints, mapping) {
  return diagnosePlayback(clip, virtualBoneMap(joints, mapping));
}
