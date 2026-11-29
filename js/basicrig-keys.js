// basicrig-keys.js — keyframe interpolation (pure: no THREE, no DOM).
// Used by the Basic Rig page (tools/basicrig.html) for Step 5 (Animation)
// and Step 6 (Graph Editor). Blender-style: a keyframe holds a value at a
// time; between two keyframes the value is interpolated with the OUTGOING
// keyframe's easing (the Graph Editor edits this per keyframe).
//
// EASING (per keyframe, applied on the segment leaving that keyframe):
//   'linear' — straight lerp: value(u) = a + (b - a) * u.
//   'smooth' — smoothstep: u' = u*u*(3 - 2u); soft start AND soft end.
//   'step'   — hold: value stays at a until the next keyframe (constant).
//
// A keyframe is { t, v } where t is seconds and v is a number or a number
// array (e.g. Euler degrees [x, y, z]). A pose track is
// { boneName: { pos: [keys], rot: [keys] } } — pos/rot are keyframe arrays
// (may be empty for a bone with no keys on that channel).

export const EASINGS = ['linear', 'smooth', 'step'];

function lerp(a, b, u) { return a + (b - a) * u; }

function lerpValue(a, b, u) {
  if (Array.isArray(a)) return a.map((av, i) => lerp(av, b[i], u));
  return lerp(a, b, u);
}

function smoothstep(u) { return u * u * (3 - 2 * u); }

// Sample one keyframe track at time t. Keys must be sorted by t ascending
// (sortKeys() does that). Before the first key: first value; after the last
// key: last value. A single key returns its value. Empty track: null.
export function sampleTrack(keys, t) {
  if (!keys || !keys.length) return null;
  if (keys.length === 1) return keys[0].v;
  if (t <= keys[0].t) return keys[0].v;
  const last = keys[keys.length - 1];
  if (t >= last.t) return last.v;
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i], b = keys[i + 1];
    if (t >= a.t && t <= b.t) {
      const span = b.t - a.t;
      const u = span <= 0 ? 0 : (t - a.t) / span;
      const ease = a.ease || 'linear';
      if (ease === 'step') return a.v;
      if (ease === 'smooth') return lerpValue(a.v, b.v, smoothstep(u));
      return lerpValue(a.v, b.v, u);
    }
  }
  return last.v;
}

export function sortKeys(keys) {
  return [...keys].sort((x, y) => x.t - y.t);
}

// Sample a whole pose (all bones) at time t.
// poseTracks: { boneName: { pos: [keys], rot: [keys] } }.
// Returns { boneName: { pos, rot } } for bones that have at least one key.
export function samplePose(poseTracks, t) {
  const out = {};
  for (const [bone, chans] of Object.entries(poseTracks)) {
    const pos = chans.pos ? sampleTrack(sortKeys(chans.pos), t) : null;
    const rot = chans.rot ? sampleTrack(sortKeys(chans.rot), t) : null;
    if (pos !== null || rot !== null) out[bone] = { pos, rot };
  }
  return out;
}

// Duration of a pose = last keyframe time across all bones/channels.
export function poseDuration(poseTracks) {
  let max = 0;
  for (const chans of Object.values(poseTracks)) {
    for (const keys of [chans.pos, chans.rot]) {
      if (keys) for (const k of keys) max = Math.max(max, k.t);
    }
  }
  return max;
}

// Count keyframes in a pose (for the timeline UI).
export function poseKeyframeCount(poseTracks) {
  let n = 0;
  for (const chans of Object.values(poseTracks)) {
    n += (chans.pos ? chans.pos.length : 0) + (chans.rot ? chans.rot.length : 0);
  }
  return n;
}

// Build a two-keyframe pose from a start and an end rotation (degrees) for
// one bone — the "tư thế bắt đầu / tư thế kết thúc" Blender workflow:
// Blender interpolates the motion between them.
export function twoKeyframePose(bone, startRot, endRot, duration) {
  return { [bone]: {
    pos: [],
    rot: [
      { t: 0, v: [...startRot], ease: 'linear' },
      { t: duration, v: [...endRot], ease: 'linear' },
    ],
  } };
}
