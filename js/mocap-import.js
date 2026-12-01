// mocap-import.js — import real mocap clips (FBX/GLB) into the Animation
// tool's procedural-clip shape. Pure: no THREE, no DOM — works in Node +
// browser, like js/testrig-measure.js.
//
// Input (already-parsed animation data, plain objects — the browser wrapper
// builds this from THREE.AnimationClip objects via js/import.js loaders):
//   {
//     fileName,                       // e.g. "XBot-Mixamo.fbx"
//     animations: [{                  // one entry per take / GLB animation
//       name, duration,              // duration in seconds (may be omitted)
//       tracks: [{                   // THREE track shape, either form:
//         name,                      //   "mixamorig:Hips.quaternion"
//         // ...or nodeName + property:
//         nodeName, property,         //   "Hips" + "quaternion"
//         times: [...], values: [...] // flat arrays
//       }],
//     }],
//     restPose: { boneName: { quaternion: [x,y,z,w], position: [x,y,z] } },
//     sourceBones: [names],           // bones of the source skeleton
//   }
//
// Output: { fileName, totalAnimations, imported, failed, clips } with one
// clip record per animation:
//   { id, name, duration, kind: 'mocap', fps, frames, procedural: false,
//     mocap: true, sourceFile, sourceBones, sourceJointCount,
//     sourceMapping,            // autoMap(sourceBones): how well the SOURCE
//                              // skeleton covers the 23 roles
//     mappedRoles, unmappedRoles, unmappedSourceBones,
//     rootMotion, rootMotionDisp,
//     tracks: [{bone, axis, unit, times, values}],  // role-key shape, the
//                              // SAME shape as js/packs.js procedural clips,
//     targetBones,              // {hips, spine, armL, armR, legL, legR, head}
//                              // -> target bone names (or null), resolved
//                              // with the target mapping when given
//     mappable, warnings: [{code, detail}], stats }
//
// Conversion rules (the clone's playback/export model only moves 7 role
// keys — hips/spine/armL/armR/legL/legR/head — exactly like the built-in
// procedural clips):
// - Each source quaternion track is converted to a rotation RELATIVE to the
//   bone's rest pose (q_rel = q * rest^-1), then to Euler XYZ degrees — the
//   viewer sets bone.rotation[axis] per axis track, so the relative Euler
//   is the right quantity (it assumes source and target share a T-pose rest
//   orientation, true for Mixamo -> Mixamo and for the clone's generated rigs).
// - The spine chain (spine/spine2/chest/upperChest roles) is COMPOSED into
//   the single 'spine' key: the world quaternions of the chain are
//   multiplied parent->child, then made relative to the chain's rest world
//   orientation. Dropping the extra spine bones would lose the bow/bend.
// - Elbow/knee/hand/foot bones have no key in the 7-key model, so their
//   motion is not played (same as procedural clips, which never move them).
//   The limitation is stated in UI + docs; a later phase may add full-chain
//   playback. The converted tracks ARE the clip — BUT the original parsed
//   channels are also kept on the record as `sourceChannels` (bone, type,
//   keyframes, amplitude, converted/dropped + reason) and counted as
//   `sourceChannelCount`, so the UI shows the true channel count (boss1
//   Walk: 66 channels, not the 10 converted tracks) and no dropped
//   channel is ever silent again. See docs/BOSS1-WALK-TRACK-COUNT.md.
// - The Hips position track becomes a 'hips' y-translation track (unit 'm',
//   values relative to the rest Y) — the viewer only applies 'm' to
//   position.y, and the exporter skips 'm' tracks (same as procedural).
//   Horizontal root motion (x/z) is recorded in rootMotionDisp + a warning,
//   not played.
// - Nothing here loosens the retarget gate: validation still runs on the
//   TARGET mapping via js/retarget.js (kind 'mocap' is not 'attack', so no
//   automatic REVIEW for kind — coverage / High-warning rules apply).
import { ROLES, autoMap } from './mapping.js';
import {
  quatMultiply, quatInverse, quatNormalize, quatToEulerXYZ, resampleTrackValues,
} from './clip-tracks.js';

export const KEY_TO_ROLE = {
  hips: 'hips', spine: 'spine', armL: 'upperArmL', armR: 'upperArmR',
  legL: 'thighL', legR: 'thighR', head: 'head',
};
export const ROLE_TO_KEY = {
  hips: 'hips', spine: 'spine', upperArmL: 'armL', upperArmR: 'armR',
  thighL: 'legL', thighR: 'legR', head: 'head',
};
// Spine-chain roles, in parent -> child order. Their rotations are composed
// into the single 'spine' playback key.
export const SPINE_CHAIN_ROLES = ['spine', 'spine2', 'chest', 'upperChest'];

// Roles whose quaternion tracks reach the 7-key playback output: the six
// single-bone keys (hips/armL/armR/legL/legR/head) + the spine chain
// (composed into one 'spine' key). Any other role (neck, shoulder, foreArm,
// hand, calf, foot, toe) has no playback key by design — its tracks are
// listed in `sourceChannels` as dropped/'no-playback-key' with their
// amplitude, never silently lost.
export const PLAYBACK_ROLES = new Set([
  'hips', 'spine', 'spine2', 'chest', 'upperChest',
  'upperArmL', 'upperArmR', 'thighL', 'thighR', 'head',
]);

const IDENTITY_QUAT = [0, 0, 0, 1];
const ROUND = (v, d = 3) => Math.round(v * 10 ** d) / 10 ** d;

export function slugify(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'clip';
}

// Split a THREE track name ("mixamorig:Hips.quaternion") at the last dot.
export function parseTrackName(name) {
  const i = String(name).lastIndexOf('.');
  if (i < 0) return { nodeName: String(name), property: '' };
  return { nodeName: String(name).slice(0, i), property: String(name).slice(i + 1) };
}

// Bone name -> 23-role id (many bones may map to one role, e.g. Spine and
// Spine1 both -> 'spine'). Prefers the role where the name appears earliest
// in the alias list; ties keep the first role in ROLES order. Returns null
// for bones with no role (armature root, twist/finger bones, ...).
export function sourceBoneToRole(boneName) {
  const base = String(boneName).replace(/^mixamorig:?/, '');
  let best = null, bestIdx = Infinity;
  for (const r of ROLES) {
    const idx = r.aliases.map((a) => a.replace(/^mixamorig:?/, '')).indexOf(base);
    if (idx < 0 || idx >= bestIdx) continue;
    bestIdx = idx;
    best = r.id;
  }
  if (best) return best;
  // Fallback (BOSS1-WALK-FIX): Blender/Rigify dot names ('UpperArm.L',
  // 'LowerLeg.R', 'Shoulder.L'). Exact aliases are Mixamo/Standard64 style
  // ('LeftArm', 'upper_arm.L'), so a Blender export matched NOTHING and
  // boss1 Walk lost 28 deg of arm swing + 44 deg of thigh swing at import
  // (22 bones -> only 5 roles -> 10 converted tracks). Normalising
  // (lowercase, separators stripped) matches 'UpperArm.L' to alias
  // 'upper_arm.L', 'Shoulder.L' to 'shoulder.L', 'Foot.L' to 'foot.L';
  // the two Rigify prefixes below cover names with no alias at all
  // ('UpperLeg.L' IS the thigh, 'LowerLeg.L' the calf). Exact matches
  // above always win, so Mixamo behaviour is unchanged. NOTE (cập nhật
  // 2026-12-01, sau fix builder 1): autoMap() trong js/mapping.js giờ cũng
  // chuẩn hóa tên 2 tầng (exact trước, normalizeBoneName sau) + alias
  // Blender, nên `sourceMapping` không còn under-report Blender skeletons
  // (boss1 strict 21/23) — fallback ở đây giữ lại cho nhất quán.
  const norm = (s) => String(s).replace(/^mixamorig:?/, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const nBase = norm(base);
  let nBest = null, nBestIdx = Infinity;
  for (const r of ROLES) {
    const idx = r.aliases.map((a) => norm(a)).indexOf(nBase);
    if (idx < 0 || idx >= nBestIdx) continue;
    nBestIdx = idx;
    nBest = r.id;
  }
  if (nBest) return nBest;
  const m = /^(upperleg|lowerleg)([lr])$/.exec(nBase);
  if (m) return (m[1] === 'upperleg' ? 'thigh' : 'calf') + (m[2] === 'l' ? 'L' : 'R');
  return null;
}

function lookupRest(restPose, boneName) {
  // Rest pose may be keyed by the plain bone name ('Hips', as in a GLB) or
  // by the prefixed name ('mixamorig:Hips', as FBXLoader leaves it). Try
  // the exact name first, then the stripped one.
  if (!restPose) return null;
  return restPose[boneName] || restPose[String(boneName).replace(/^mixamorig:?/, '')] || null;
}

function restQuat(restPose, boneName, warnings) {
  const entry = lookupRest(restPose, boneName);
  if (entry && Array.isArray(entry.quaternion) && entry.quaternion.length === 4) {
    return entry.quaternion;
  }
  if (!warnings.some((w) => w.code === 'rest-missing' && w.detail === boneName)) {
    warnings.push({ code: 'rest-missing', detail: boneName });
  }
  return IDENTITY_QUAT;
}

function restPos(restPose, boneName) {
  const entry = lookupRest(restPose, boneName);
  if (entry && Array.isArray(entry.position) && entry.position.length === 3) return entry.position;
  return [0, 0, 0];
}

// Relative Euler (degrees) of a quaternion track vs the rest orientation.
function relativeEulerTracks(track, rest, t0) {
  const times = track.times.map((t) => ROUND(t - t0, 4));
  const xs = [], ys = [], zs = [];
  const inv = quatInverse(rest);
  for (let i = 0; i < track.times.length; i++) {
    const q = [track.values[i * 4], track.values[i * 4 + 1], track.values[i * 4 + 2], track.values[i * 4 + 3]];
    const [ex, ey, ez] = quatToEulerXYZ(quatMultiply(q, inv));
    xs.push(ROUND(ex)); ys.push(ROUND(ey)); zs.push(ROUND(ez));
  }
  return { times, xs, ys, zs };
}

// Amplitude of one source channel, measured against its FIRST keyframe:
// rotation -> max angular deviation in degrees; translation -> max
// displacement in mm; scale -> max |s - 1| (unitless). Used for the
// `sourceChannels` listing so a dropped channel's real motion is visible.
function trackAmplitude(t) {
  if (t.property === 'quaternion' && t.values.length >= 4) {
    const q0 = quatNormalize([t.values[0], t.values[1], t.values[2], t.values[3]]);
    let max = 0;
    for (let i = 0; i + 3 < t.values.length; i += 4) {
      const q = quatNormalize([t.values[i], t.values[i + 1], t.values[i + 2], t.values[i + 3]]);
      const d = Math.min(1, Math.abs(q[0] * q0[0] + q[1] * q0[1] + q[2] * q0[2] + q[3] * q0[3]));
      max = Math.max(max, (2 * Math.acos(d) * 180) / Math.PI);
    }
    return { value: ROUND(max, 1), unit: 'deg' };
  }
  if (t.property === 'position' && t.values.length >= 3) {
    const p0 = [t.values[0], t.values[1], t.values[2]];
    let max = 0;
    for (let i = 0; i + 2 < t.values.length; i += 3) {
      max = Math.max(max, Math.hypot(t.values[i] - p0[0], t.values[i + 1] - p0[1], t.values[i + 2] - p0[2]));
    }
    return { value: ROUND(max * 1000, 1), unit: 'mm' };
  }
  if (t.property === 'scale' && t.values.length) {
    let max = 0;
    for (const v of t.values) max = Math.max(max, Math.abs(v - 1));
    return { value: ROUND(max, 3), unit: '' };
  }
  return { value: null, unit: '' };
}

function pushAxisTracks(out, key, rel) {
  out.push({ bone: key, axis: 'x', unit: 'deg', times: rel.times, values: rel.xs });
  out.push({ bone: key, axis: 'y', unit: 'deg', times: rel.times, values: rel.ys });
  out.push({ bone: key, axis: 'z', unit: 'deg', times: rel.times, values: rel.zs });
}

function dominantQuatAxis(values) {
  // Dominant rotation axis of a quaternion track (max |component| over
  // keyframes). Used to order duplicate tracks of one bone: the old
  // exporter wrote one quaternion track per Euler axis, so the product
  // must be x * y * z to reconstruct the XYZ Euler they came from.
  let mx = 0, my = 0, mz = 0;
  for (let i = 0; i + 3 < values.length; i += 4) {
    mx = Math.max(mx, Math.abs(values[i]));
    my = Math.max(my, Math.abs(values[i + 1]));
    mz = Math.max(mz, Math.abs(values[i + 2]));
  }
  if (mx >= my && mx >= mz) return 'x';
  if (my >= mz) return 'y';
  return 'z';
}

// Merge 2+ quaternion tracks of the SAME bone into one (e.g. a GLB written
// by the old exporter, which emitted one rotation channel per Euler axis).
// Quaternions are multiplied per keyframe on the union of times, ordered by
// dominant axis (x, then y, then z). Real mocap files have one track per
// bone, so this is normally a no-op.
function mergeDuplicateBoneTracks(tracks, warnings) {
  const byBone = new Map();
  for (const t of tracks) {
    if (t.property !== 'quaternion') continue;
    if (!byBone.has(t.nodeName)) byBone.set(t.nodeName, []);
    byBone.get(t.nodeName).push(t);
  }
  const merged = [];
  const replaced = new Set();
  for (const [bone, list] of byBone) {
    if (list.length < 2) continue;
    const all = [];
    for (const tr of list) for (const t of tr.times) all.push(t);
    all.sort((a, b) => a - b);
    const times = [];
    for (const t of all) {
      if (!times.length || Math.abs(t - times[times.length - 1]) > 1e-9) times.push(t);
    }
    const order = { x: 0, y: 1, z: 2 };
    const sorted = list.slice().sort((a, b) => order[dominantQuatAxis(a.values)] - order[dominantQuatAxis(b.values)]);
    const values = [];
    for (const t of times) {
      let q = IDENTITY_QUAT;
      for (const tr of sorted) {
        const v = resampleTrackValues(tr.times, tr.values, [t], 4);
        q = quatMultiply(q, [v[0], v[1], v[2], v[3]]);
      }
      values.push(q[0], q[1], q[2], q[3]);
    }
    merged.push({ nodeName: bone, property: 'quaternion', times, values });
    warnings.push({ code: 'duplicate-bone-track', detail: `${bone}: ${list.length} quaternion tracks merged` });
    for (const tr of list) replaced.add(tr);
  }
  if (!merged.length) return tracks;
  return tracks.filter((t) => !replaced.has(t)).concat(merged);
}

function normalizeTracks(anim) {
  const out = [];
  for (const t of anim.tracks || []) {
    const parsed = t.name ? parseTrackName(t.name)
      : { nodeName: t.nodeName || '', property: t.property || '' };
    const times = Array.from(t.times || []);
    const values = Array.from(t.values || []);
    if (!parsed.nodeName || !parsed.property || times.length === 0) continue;
    out.push({ nodeName: parsed.nodeName, property: parsed.property, times, values });
  }
  return out;
}

function convertAnimation(anim, ai, ctx) {
  const { fileName, restPose, sourceBones, sourceMapping, targetMapping, usedIds, boneToRole } = ctx;
  const warnings = [];
  const tracks = mergeDuplicateBoneTracks(normalizeTracks(anim), warnings);
  // Source-channel inventory (BOSS1-WALK-FIX): one record per channel in
  // the file, BEFORE conversion — bone, type, keyframes, amplitude, and
  // whether it reached the converted tracks + why not. The converted
  // tracks below are unchanged; this only records what conversion did
  // with every input channel.
  const channelInfo = new Map();
  for (const t of tracks) {
    const amp = trackAmplitude(t);
    channelInfo.set(t, {
      bone: t.nodeName,
      type: t.property === 'quaternion' ? 'rotation'
        : t.property === 'position' ? 'translation'
        : t.property === 'scale' ? 'scale' : t.property,
      keyframes: t.times.length,
      amplitude: amp.value,
      amplitudeUnit: amp.unit,
      status: 'dropped',
      reason: 'unmapped-bone',
    });
  }
  const setStatus = (t, status, reason) => {
    const c = channelInfo.get(t);
    if (c) { c.status = status; c.reason = reason; }
  };
  const fileBase = fileName.replace(/\.(fbx|glb|gltf|bvh)$/i, '');
  const animName = (anim.name && String(anim.name).trim()) || `${fileBase} #${ai + 1}`;
  let baseId = `mocap-${slugify(fileBase)}-${slugify(animName)}`;
  let id = baseId, n = 2;
  while (usedIds.has(id)) { id = `${baseId}-${n++}`; }
  usedIds.add(id);

  // Group quaternion tracks by role; position tracks only count for Hips.
  const byRole = new Map(); // role -> [{bone, times, values}]
  const trackBones = new Set();
  let posTrack = null, posBone = null;
  let usedTracks = 0, ignoredTracks = 0, maxFrames = 0, densest = null;
  for (const t of tracks) {
    trackBones.add(t.nodeName);
    const role = boneToRole(t.nodeName);
    if (t.property === 'quaternion') {
      if (!role) { ignoredTracks++; setStatus(t, 'dropped', 'unmapped-bone'); continue; }
      if (t.values.length % 4 !== 0) { ignoredTracks++; setStatus(t, 'dropped', 'invalid-track'); continue; }
      if (t.times.length < 2) {
        ignoredTracks++;
        setStatus(t, 'dropped', 'track-single-keyframe');
        warnings.push({ code: 'track-single-keyframe', detail: t.nodeName });
        continue;
      }
      usedTracks++;
      setStatus(t, PLAYBACK_ROLES.has(role) ? 'converted' : 'dropped',
        PLAYBACK_ROLES.has(role) ? 'playback-key' : 'no-playback-key');
      maxFrames = Math.max(maxFrames, t.times.length);
      const span = t.times[t.times.length - 1] - t.times[0];
      if (span > 0 && (!densest || (t.times.length - 1) / span > densest.rate)) {
        densest = { rate: (t.times.length - 1) / span };
      }
      if (!byRole.has(role)) byRole.set(role, []);
      byRole.get(role).push({ bone: t.nodeName, times: t.times, values: t.values });
    } else if (t.property === 'position') {
      if (role === 'hips' && !posTrack) {
        posTrack = t; posBone = t.nodeName; usedTracks++;
        setStatus(t, 'converted', 'playback-key');
        maxFrames = Math.max(maxFrames, t.times.length);
      } else {
        ignoredTracks++;
        setStatus(t, 'dropped', role === 'hips' ? 'duplicate-hips-position' : 'only-hips-position-played');
      }
    } else {
      ignoredTracks++; // scale tracks and anything else: not animated here
      setStatus(t, 'dropped', t.property === 'scale' ? 'scale-not-animated' : 'unsupported-property');
    }
  }
  if (!tracks.length) warnings.push({ code: 'no-tracks', detail: animName });
  else if (!usedTracks) warnings.push({ code: 'no-mappable-bones', detail: animName });

  // Roles the source skeleton actually has a bone for (independent of the
  // ambiguous autoMap: Spine + Spine1 both count for the 'spine' role).
  const rolesWithBone = new Set();
  for (const b of sourceBones) {
    const r = boneToRole(b);
    if (r) rolesWithBone.add(r);
  }
  const unmappedRoles = ROLES.map((r) => r.id).filter((id) => !rolesWithBone.has(id));
  const unmappedSourceBones = [...trackBones]
    .filter((b) => !boneToRole(b))
    .map((b) => b.replace(/^mixamorig:?/, ''));

  // Time base: shift so the first keyframe is t = 0.
  let t0 = Infinity, maxTime = 0;
  for (const t of tracks) {
    if (t.times.length) { t0 = Math.min(t0, t.times[0]); maxTime = Math.max(maxTime, t.times[t.times.length - 1]); }
  }
  if (!Number.isFinite(t0)) t0 = 0;
  const duration = anim.duration != null && anim.duration > 0
    ? ROUND(anim.duration - t0, 4) : ROUND(maxTime - t0, 4);

  const outTracks = [];
  const clipRoles = [];
  const noteRole = (r) => { if (!clipRoles.includes(r)) clipRoles.push(r); };

  // Single-bone keys: hips rotation, arms, legs, head.
  for (const key of ['hips', 'armL', 'armR', 'legL', 'legR', 'head']) {
    const role = KEY_TO_ROLE[key];
    const list = (byRole.get(role) || []).slice().sort((a, b) => (a.bone < b.bone ? -1 : 1));
    if (!list.length) continue;
    if (list.length > 1) {
      warnings.push({ code: 'duplicate-role-bone', detail: `${role}: ${list.map((x) => x.bone).join(', ')} — used ${list[0].bone}` });
      // Only the first bone's track reaches playback; the rest are dropped.
      for (const extra of list.slice(1)) {
        const tr = tracks.find((x) => x.nodeName === extra.bone && x.property === 'quaternion');
        if (tr) setStatus(tr, 'dropped', 'duplicate-role-bone');
      }
    }
    const tr = list[0];
    pushAxisTracks(outTracks, key, relativeEulerTracks(tr, restQuat(restPose, tr.bone, warnings), t0));
    noteRole(role);
  }

  // Spine chain: compose parent -> child into the single 'spine' key.
  const chain = [];
  for (const role of SPINE_CHAIN_ROLES) {
    const list = (byRole.get(role) || []).slice().sort((a, b) => (a.bone < b.bone ? -1 : 1));
    for (const tr of list) chain.push({ role, ...tr });
  }
  if (chain.length) {
    // Base times = the longest chain track; the others are resampled to it.
    let base = chain[0];
    for (const c of chain) if (c.times.length > base.times.length) base = c;
    const baseTimes = base.times;
    const restWorld = chain.reduce((acc, c) => quatMultiply(acc, restQuat(restPose, c.bone, warnings)), IDENTITY_QUAT);
    const invRestWorld = quatInverse(restWorld);
    const times = baseTimes.map((t) => ROUND(t - t0, 4));
    const xs = [], ys = [], zs = [];
    for (let i = 0; i < baseTimes.length; i++) {
      let qWorld = IDENTITY_QUAT;
      for (const c of chain) {
        const vals = resampleTrackValues(c.times, c.values, [baseTimes[i]], 4);
        qWorld = quatMultiply(qWorld, [vals[0], vals[1], vals[2], vals[3]]);
      }
      const [ex, ey, ez] = quatToEulerXYZ(quatMultiply(qWorld, invRestWorld));
      xs.push(ROUND(ex)); ys.push(ROUND(ey)); zs.push(ROUND(ez));
    }
    outTracks.push({ bone: 'spine', axis: 'x', unit: 'deg', times, values: xs });
    outTracks.push({ bone: 'spine', axis: 'y', unit: 'deg', times, values: ys });
    outTracks.push({ bone: 'spine', axis: 'z', unit: 'deg', times, values: zs });
    for (const c of chain) noteRole(c.role);
    // Warn when a spine-chain bone exists in the source but has no track.
    const chainBones = new Set(chain.map((c) => c.bone));
    const missing = sourceBones.filter((b) => SPINE_CHAIN_ROLES.includes(boneToRole(b)) && !chainBones.has(b));
    if (missing.length) {
      warnings.push({ code: 'spine-chain-incomplete', detail: missing.join(', ') });
    }
  }

  // Root motion: Hips position track -> 'hips' y-translation (unit 'm'),
  // relative to the rest Y. Horizontal motion is recorded, not played.
  let rootMotion = false;
  let rootMotionDisp = { x: 0, y: 0, z: 0 };
  if (posTrack && posTrack.values.length % 3 === 0 && posTrack.times.length >= 2) {
    const rest = restPos(restPose, posBone);
    let dx = 0, dy = 0, dz = 0;
    const ys = [];
    for (let i = 0; i < posTrack.times.length; i++) {
      const px = posTrack.values[i * 3], py = posTrack.values[i * 3 + 1], pz = posTrack.values[i * 3 + 2];
      dx = Math.max(dx, Math.abs(px - rest[0]));
      dy = Math.max(dy, Math.abs(py - rest[1]));
      dz = Math.max(dz, Math.abs(pz - rest[2]));
      ys.push(ROUND(py - rest[1]));
    }
    rootMotionDisp = { x: ROUND(dx), y: ROUND(dy), z: ROUND(dz) };
    rootMotion = dx > 0.01 || dy > 0.01 || dz > 0.01;
    outTracks.push({ bone: 'hips', axis: 'y', unit: 'm', times: posTrack.times.map((t) => ROUND(t - t0, 4)), values: ys });
    noteRole('hips');
    if (dx > 0.05 || dz > 0.05) {
      warnings.push({ code: 'root-motion-xz', detail: `x ${ROUND(dx)} m, z ${ROUND(dz)} m — not played (viewer only moves hips in Y)` });
    }
  }

  const targetBones = {};
  for (const [key, role] of Object.entries(KEY_TO_ROLE)) {
    targetBones[key] = (targetMapping && targetMapping[role]) || null;
  }

  return {
    id, name: animName, duration, kind: 'mocap',
    fps: densest ? Math.max(1, Math.round(densest.rate)) : null,
    frames: maxFrames,
    procedural: false, mocap: true,
    sourceFile: fileName,
    sourceBones: [...sourceBones],
    sourceJointCount: sourceBones.length,
    sourceMapping,
    mappedRoles: ROLES.map((r) => r.id).filter((id) => clipRoles.includes(id)),
    unmappedRoles,
    unmappedSourceBones,
    rootMotion, rootMotionDisp,
    tracks: outTracks,
    // True channel count of the file (BOSS1-WALK-FIX): the UI counts THIS,
    // not the converted tracks. `sourceChannels` lists every input channel
    // with its amplitude + converted/dropped status (see channelInfo above).
    sourceChannelCount: tracks.length,
    sourceChannels: tracks.map((t) => channelInfo.get(t)),
    targetBones,
    mappable: outTracks.length > 0,
    warnings,
    stats: { sourceTracks: tracks.length, usedTracks, ignoredTracks, keyframes: maxFrames, convertedTracks: outTracks.length },
  };
}

// Import all animations of one parsed file. Returns one clip record per
// animation (non-mappable ones included with mappable: false so the UI can
// list them greyed-out with their warning instead of silently dropping them).
// Options: targetMapping (role->boneName, for targetBones), existingIds
// (dedup clip ids), boneToRole (role lookup — default sourceBoneToRole;
// the BVH path passes its fuzzy matcher, FBX/GLB keep exact matching).
export function importMocap(parsed, { targetMapping = null, existingIds = [], boneToRole = null } = {}) {
  const fileName = parsed.fileName || 'mocap';
  const sourceBones = [...(parsed.sourceBones || [])];
  const restPose = parsed.restPose || {};
  const sourceMapping = autoMap(sourceBones);
  const usedIds = new Set(existingIds);
  const ctx = { fileName, restPose, sourceBones, sourceMapping, targetMapping, usedIds, boneToRole: boneToRole || sourceBoneToRole };
  const clips = [];
  const failed = [];
  const animations = parsed.animations || [];
  for (let ai = 0; ai < animations.length; ai++) {
    const rec = convertAnimation(animations[ai], ai, ctx);
    clips.push(rec);
    if (!rec.mappable) failed.push({ name: rec.name, reason: rec.warnings.map((w) => w.code).join(', ') || 'no-mappable-bones' });
  }
  return {
    fileName,
    totalAnimations: animations.length,
    imported: clips.filter((c) => c.mappable).length,
    failed,
    clips,
  };
}

// ---------- imported-clip library (M1: rename / delete / duplicate / search) ----------
// All pure (they return new arrays; the app replaces state.mocapClips).
// A duplicated clip shares the (immutable) track arrays with the original —
// the tracks are never mutated after import, so sharing is safe.
export function renameMocapClip(clips, id, newName) {
  const name = String(newName || '').trim();
  if (!name) return { clips, ok: false, reason: 'empty-name' };
  const found = clips.some((c) => c.id === id);
  if (!found) return { clips, ok: false, reason: 'not-found' };
  return { clips: clips.map((c) => (c.id === id ? { ...c, name } : c)), ok: true, reason: null };
}

export function deleteMocapClip(clips, id) {
  if (!clips.some((c) => c.id === id)) return { clips, ok: false };
  return { clips: clips.filter((c) => c.id !== id), ok: true };
}

export function duplicateMocapClip(clips, id, { nameSuffix = ' (copy)', existingIds = [] } = {}) {
  const src = clips.find((c) => c.id === id);
  if (!src) return { clips, ok: false, clip: null };
  const used = new Set([...existingIds, ...clips.map((c) => c.id)]);
  let newId = `${src.id}-copy`, n = 2;
  while (used.has(newId)) newId = `${src.id}-copy-${n++}`;
  const copy = { ...src, id: newId, name: `${src.name}${nameSuffix}` };
  return { clips: [...clips, copy], ok: true, clip: copy };
}

export function searchMocapClips(clips, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [...clips];
  return clips.filter((c) => c.name.toLowerCase().includes(q) || (c.sourceFile || '').toLowerCase().includes(q));
}
