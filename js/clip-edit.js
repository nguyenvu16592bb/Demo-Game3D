// clip-edit.js — edit imported mocap clips (phase M2).
// Pure module (no THREE, no DOM): works in Node and in the browser.
// Operates on clip records in the procedural 7-key shape produced by
// js/mocap-import.js: { id, name, duration, fps, frames, tracks:
// [{ bone, axis, unit, times, values }], mappedRoles, ... }.
// Every function returns a NEW clip record (the original is never mutated);
// validation failures return { ok: false, reason } instead of throwing,
// so the UI can toast the reason. (trimClip/mirrorClip/reverseClip/
// blendClips return { ok, clip, reason }.)
//
// Mirror convention: reflection across the sagittal (YZ) plane. A rotation
// about X stays, rotations about Y and Z flip sign — (x, y, z) -> (x, -y, -z)
// — the standard mirror for XYZ Euler angles (exact for single-axis
// rotations, the usual approximation when axes are combined). The hips
// vertical-bob track ('m') is unchanged by the mirror.

const MIRROR_BONE = { armL: 'armR', armR: 'armL', legL: 'legR', legR: 'legL' };

export function mirrorBoneName(bone) {
  return MIRROR_BONE[bone] || bone;
}

// Linear interpolation of one track's values at time t (clamped: outside
// the track's range it holds the first/last value).
export function sampleTrackAt(track, t) {
  const { times, values } = track;
  if (!times.length) return null;
  if (t <= times[0]) return values[0];
  if (t >= times[times.length - 1]) return values[values.length - 1];
  let lo = 0, hi = times.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid; else hi = mid;
  }
  const a = (t - times[lo]) / (times[hi] - times[lo]);
  return values[lo] + a * (values[hi] - values[lo]);
}

// Sample every track of a clip at time t -> Map "bone|axis|unit" -> value.
export function sampleClipAt(clip, t) {
  const out = new Map();
  for (const tr of clip.tracks) {
    out.set(`${tr.bone}|${tr.axis}|${tr.unit}`, sampleTrackAt(tr, t));
  }
  return out;
}

function cloneClip(clip, patch) {
  return { ...clip, ...patch };
}

function recomputeFrames(clip) {
  if (!clip.fps) return clip.frames ?? null;
  return Math.max(1, Math.round(clip.duration * clip.fps) + 1);
}

// ---------- trim ----------
export function trimClip(clip, inTime, outTime) {
  const dur = clip.duration;
  if (!Number.isFinite(inTime) || !Number.isFinite(outTime)
    || inTime < 0 || outTime > dur || inTime >= outTime) {
    return { ok: false, reason: 'trim-invalid', clip: null };
  }
  const tracks = clip.tracks.map((tr) => {
    const times = [inTime];
    for (const t of tr.times) if (t > inTime && t < outTime) times.push(t);
    times.push(outTime);
    return {
      ...tr,
      times: times.map((t) => t - inTime),
      values: times.map((t) => sampleTrackAt(tr, t)),
    };
  });
  const next = cloneClip(clip, { duration: outTime - inTime, tracks });
  next.frames = recomputeFrames(next);
  return { ok: true, clip: next, reason: null };
}

// ---------- mirror ----------
export function mirrorClip(clip) {
  const tracks = clip.tracks.map((tr) => {
    const bone = mirrorBoneName(tr.bone);
    // Rotation tracks: (x, y, z) -> (x, -y, -z). The hips vertical bob
    // ('m') and any x-axis rotation are unchanged.
    const negate = tr.unit === 'deg' && (tr.axis === 'y' || tr.axis === 'z');
    return { ...tr, bone, values: negate ? tr.values.map((v) => -v) : [...tr.values] };
  });
  return { ok: true, clip: cloneClip(clip, { tracks }), reason: null };
}

// ---------- reverse ----------
export function reverseClip(clip) {
  const dur = clip.duration;
  const tracks = clip.tracks.map((tr) => ({
    ...tr,
    times: tr.times.map((t) => dur - t).reverse(),
    values: [...tr.values].reverse(),
  }));
  return { ok: true, clip: cloneClip(clip, { tracks }), reason: null };
}

// ---------- per-clip loop / speed (read by previewClip) ----------
export function setClipLoop(clip, loop) {
  return { ok: true, clip: cloneClip(clip, { loop: !!loop }), reason: null };
}

export function setClipSpeed(clip, speed) {
  if (!Number.isFinite(speed) || speed < 0.25 || speed > 2) {
    return { ok: false, reason: 'speed-range', clip: null };
  }
  return { ok: true, clip: cloneClip(clip, { speed }), reason: null };
}

// ---------- root motion on/off ----------
// Off: the hips vertical-bob ('m') track is zeroed so Hips stays in place;
// the original values are kept on clip.rootMotionOriginal so turning it back
// on restores the exact original motion. The horizontal root-motion data is
// only recorded, never played, so it is untouched either way.
export function setRootMotion(clip, enabled) {
  const bobIdx = clip.tracks.findIndex((tr) => tr.bone === 'hips' && tr.unit === 'm');
  if (enabled) {
    if (bobIdx < 0 || !clip.rootMotionOriginal) {
      return { ok: true, clip: cloneClip(clip, { rootMotionEnabled: true }), reason: null };
    }
    const tracks = clip.tracks.map((tr, i) => (i === bobIdx ? { ...tr, values: [...clip.rootMotionOriginal] } : tr));
    const next = cloneClip(clip, { tracks, rootMotionEnabled: true });
    delete next.rootMotionOriginal;
    return { ok: true, clip: next, reason: null };
  }
  if (bobIdx < 0) {
    return { ok: true, clip: cloneClip(clip, { rootMotionEnabled: false }), reason: null };
  }
  const tracks = clip.tracks.map((tr, i) => (i === bobIdx ? { ...tr, values: tr.values.map(() => 0) } : tr));
  const next = cloneClip(clip, {
    tracks,
    rootMotionEnabled: false,
    rootMotionOriginal: [...clip.tracks[bobIdx].values],
  });
  return { ok: true, clip: next, reason: null };
}

// ---------- Foot Lock (M6/Viggle) — playback-time only ----------
// Returns a COPY of the clip with the hips vertical-bob ('m') track zeroed
// so the hips stay at rest height while the clip plays — the feet do not
// lift/bounce. The original clip is NOT mutated and no rootMotionOriginal
// is recorded (unlike setRootMotion, this is a playback flag, not an edit).
// Honest limit, stated in UI + docs: this is NOT true IK foot planting —
// the legs still rotate with the clip, only the vertical hips bounce is
// suppressed, so the feet can still slide horizontally. Real foot planting
// needs IK, which the 7-key clip model does not have.
export function zeroHipsBob(clip) {
  const bobIdx = clip.tracks.findIndex((tr) => tr.bone === 'hips' && tr.unit === 'm');
  if (bobIdx < 0) return clip;
  const tracks = clip.tracks.map((tr, i) => (i === bobIdx ? { ...tr, values: tr.values.map(() => 0) } : tr));
  return cloneClip(clip, { tracks });
}

// ---------- blend / crossfade ----------
// Join clipA then clipB into ONE clip. Output duration = durA + durB - cf.
//   t in [0, durA-cf]: A(t)
//   t in [durA-cf, durA]: lerp(A(t), B(t-(durA-cf)), (t-(durA-cf))/cf)
//   t in [durA, durA+durB-cf]: B(t-durA+cf)
// A key present in only one clip holds its first/last value outside that
// clip's range. Output keyframes are the union of both clips' keyframe times
// mapped onto the output timeline, plus the two transition boundaries.
export function blendClips(clipA, clipB, crossfade, { id, name } = {}) {
  const durA = clipA.duration, durB = clipB.duration;
  if (!Number.isFinite(crossfade) || crossfade <= 0 || crossfade >= Math.min(durA, durB)) {
    return { ok: false, reason: 'blend-invalid', clip: null };
  }
  const join = durA - crossfade; // output time where the transition starts
  const outDur = durA + durB - crossfade;
  const timeSet = new Set([0, join, durA, outDur]);
  for (const tr of clipA.tracks) for (const t of tr.times) if (t <= join) timeSet.add(t);
  for (const tr of clipB.tracks) for (const t of tr.times) timeSet.add(join + t);
  const times = [...timeSet].filter((t) => t >= 0 && t <= outDur).sort((a, b) => a - b);

  // Pose of one clip at output time t, with hold outside its own range.
  function poseAt(clip, t, offset) {
    const m = new Map();
    for (const tr of clip.tracks) {
      const key = `${tr.bone}|${tr.axis}|${tr.unit}`;
      m.set(key, sampleTrackAt(tr, t - offset));
    }
    return m;
  }
  function blendedPose(t) {
    if (t <= join) return poseAt(clipA, t, 0);
    if (t >= durA) return poseAt(clipB, t - join, 0);
    const a = (t - join) / crossfade;
    const pa = poseAt(clipA, t, 0);
    const pb = poseAt(clipB, t - join, 0);
    const out = new Map(pa);
    for (const [k, v] of pb) out.set(k, out.has(k) ? out.get(k) + a * (v - out.get(k)) : v);
    return out;
  }

  const keys = new Set();
  for (const tr of [...clipA.tracks, ...clipB.tracks]) keys.add(`${tr.bone}|${tr.axis}|${tr.unit}`);
  const tracks = [];
  for (const key of keys) {
    const [bone, axis, unit] = key.split('|');
    const values = times.map((t) => blendedPose(t).get(key));
    // A key only in one clip still has a value at every time (hold), so
    // no nulls are expected; drop the track defensively if one appears.
    if (values.some((v) => v == null)) continue;
    tracks.push({ bone, axis, unit, times: [...times], values });
  }
  const fps = Math.max(clipA.fps || 0, clipB.fps || 0) || null;
  const clip = {
    id: id || `mocap-blend-${Date.now()}`,
    name: name || `${clipA.name} + ${clipB.name}`,
    sourceFile: 'blend',
    duration: outDur,
    fps,
    frames: fps ? Math.max(1, Math.round(outDur * fps) + 1) : null,
    tracks,
    mappedRoles: [...new Set([...(clipA.mappedRoles || []), ...(clipB.mappedRoles || [])])],
    unmappedRoles: [],
    sourceJointCount: Math.max(clipA.sourceJointCount || 0, clipB.sourceJointCount || 0),
    rootMotion: !!(clipA.rootMotion || clipB.rootMotion),
    rootMotionDisp: clipA.rootMotionDisp || clipB.rootMotionDisp || null,
    mappable: true,
    targetBones: { ...(clipA.targetBones || {}), ...(clipB.targetBones || {}) },
    warnings: [],
  };
  return { ok: true, clip, reason: null };
}
