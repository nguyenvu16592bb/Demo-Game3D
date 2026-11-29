// rig-rootmotion.js — root motion extraction + bake in place.
// Pure, no DOM, no THREE. A clip's root motion is the horizontal
// travel of the Root/Hips joint (x/z translation tracks, unit 'm')
// plus the root yaw (hips y-rotation, degrees). Games use root motion
// to drive the character controller: the capsule follows the root
// instead of the animation sliding the feet.
//
// Clip format (js/packs.js procedural clips / js/clip-tracks.js):
// {tracks: [{key, axis, unit, times:[], values:[]}]} where key is a
// role name ('hips' | 'root'), axis 'x'|'y'|'z', unit 'm' for
// translation or 'deg' for rotation. When a clip has no root
// translation tracks, extraction reports measured:false with a reason
// (procedural idle/wave clips genuinely have no root travel — that is
// not an error, it is a measurement).

// Linear interpolation of a track at time t.
function sampleTrack(track, t) {
  const { times, values } = track;
  if (!times.length) return 0;
  if (t <= times[0]) return values[0];
  if (t >= times[times.length - 1]) return values[values.length - 1];
  let lo = 0, hi = times.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid; else hi = mid;
  }
  const f = (t - times[lo]) / (times[hi] - times[lo] || 1);
  return values[lo] + (values[hi] - values[lo]) * f;
}

function findTrack(tracks, key, axis, unit) {
  return tracks.find((t) => t.key === key && t.axis === axis && (!unit || t.unit === unit)) || null;
}

// Extract root motion from a clip. Returns:
// {measured, reason?, duration, totalDistance, netDisplacement,
// directionDeg, avgSpeed, path: [{t, x, z, yawDeg}], samples}.
// totalDistance = path length (sum of steps); netDisplacement = start
// -> end distance; directionDeg = heading of the net displacement
// (0 = +z forward, 90 = +x right).
export function extractRootMotion(procClip) {
  const tracks = (procClip && procClip.tracks) || [];
  const tx = findTrack(tracks, 'hips', 'x', 'm') || findTrack(tracks, 'root', 'x', 'm');
  const tz = findTrack(tracks, 'hips', 'z', 'm') || findTrack(tracks, 'root', 'z', 'm');
  const tyaw = findTrack(tracks, 'hips', 'y', 'deg') || findTrack(tracks, 'root', 'y', 'deg');
  if (!tx && !tz) {
    return { measured: false, reason: 'no root translation tracks (hips/root x/z, unit m) — this clip has no root travel', totalDistance: 0, netDisplacement: 0, path: [] };
  }
  const allTimes = [...new Set(tracks.flatMap((t) => t.times || []))].sort((a, b) => a - b);
  const duration = allTimes.length ? allTimes[allTimes.length - 1] - allTimes[0] : 0;
  const path = allTimes.map((t) => ({
    t,
    x: tx ? sampleTrack(tx, t) : 0,
    z: tz ? sampleTrack(tz, t) : 0,
    yawDeg: tyaw ? sampleTrack(tyaw, t) : 0,
  }));
  let totalDistance = 0;
  for (let i = 1; i < path.length; i++) {
    totalDistance += Math.hypot(path[i].x - path[i - 1].x, path[i].z - path[i - 1].z);
  }
  const net = path.length
    ? Math.hypot(path[path.length - 1].x - path[0].x, path[path.length - 1].z - path[0].z) : 0;
  const dx = path.length ? path[path.length - 1].x - path[0].x : 0;
  const dz = path.length ? path[path.length - 1].z - path[0].z : 0;
  const directionDeg = net > 1e-9 ? Math.atan2(dx, dz) * 180 / Math.PI : 0;
  return {
    measured: true,
    duration,
    totalDistance,
    netDisplacement: net,
    directionDeg,
    avgSpeed: duration > 0 ? totalDistance / duration : 0,
    path,
    samples: path.length,
  };
}

// Bake root motion OFF: zero the root x/z translation tracks so the
// character moves in place (feet slide instead of the root travelling).
// Returns {clip, distanceRemoved} — the new clip is a copy; the
// original is untouched.
export function bakeRootMotionOff(procClip) {
  const motion = extractRootMotion(procClip);
  const distanceRemoved = motion.measured ? motion.totalDistance : 0;
  const tracks = (procClip.tracks || []).map((t) => {
    const isRootTrans = (t.key === 'hips' || t.key === 'root')
      && (t.axis === 'x' || t.axis === 'z') && t.unit === 'm';
    if (!isRootTrans) return { ...t, times: [...t.times], values: [...t.values] };
    return { ...t, times: [...t.times], values: t.values.map(() => 0) };
  });
  return { clip: { ...procClip, tracks }, distanceRemoved };
}
