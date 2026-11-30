// clip-bake.js — bake a Catmull-Rom pose curve into a dense procClip.
// Pure, no THREE/DOM. Output format is identical to generateProceduralClip
// in js/packs.js: { id, name, duration, kind, form, fps, frames,
// procedural, tracks: [{bone, axis, unit, times, values}] }, with
// frames = Math.round(duration * fps) and frames + 1 keys per track, so
// every consumer of procClips (player, combineAxisTracksToQuats, exporter)
// works on a baked clip unchanged.
import { samplePoseCurve } from './catmullrom.js';
import { sampleTrackAt } from './clip-tracks.js';

const AXIS_INDEX = { x: 0, y: 1, z: 2 };
const AXES = ['x', 'y', 'z'];

// Bake a pose curve into a dense per-axis clip.
//   fps: sample rate (default 30). frames = round(duration * fps).
//   kind is 'spline-baked', procedural is false, splineBaked is true.
// Rotation tracks: every bone key present in any pose, all three axes,
// unit 'deg'. Hips position tracks (bone 'hips', unit 'm'): axis 'y' is
// always present when any pose has hips; 'x'/'z' only when their amplitude
// exceeds 1e-9 m (a flat axis carries no information).
export function bakePoseCurve(curve, opts = {}) {
  const fps = opts.fps || 30;
  const duration = curve.duration;
  const frames = Math.round(duration * fps);
  const times = [];
  for (let f = 0; f <= frames; f++) times.push(f / fps);

  // Sample the whole curve once per frame; reuse for every track.
  const samples = times.map((t) => samplePoseCurve(curve, t));

  const boneKeys = new Set();
  let hasHips = false;
  for (const pose of curve.poses) {
    for (const k of Object.keys(pose.joints || {})) boneKeys.add(k);
    if (pose.hips) hasHips = true;
  }

  const tracks = [];
  for (const bone of [...boneKeys].sort()) {
    for (const axis of AXES) {
      const k = AXIS_INDEX[axis];
      tracks.push({
        bone,
        axis,
        unit: 'deg',
        times: [...times],
        values: samples.map((s) => (s.joints[bone] ? s.joints[bone][k] : 0)),
      });
    }
  }

  if (hasHips) {
    // Amplitude per axis decides whether x/z earn a track; y always does.
    const amp = { x: 0, y: 0, z: 0 };
    for (const s of samples) {
      for (const axis of AXES) amp[axis] = Math.max(amp[axis], Math.abs(s.hips[AXIS_INDEX[axis]]));
    }
    for (const axis of AXES) {
      if (axis !== 'y' && amp[axis] <= 1e-9) continue;
      const k = AXIS_INDEX[axis];
      tracks.push({
        bone: 'hips',
        axis,
        unit: 'm',
        times: [...times],
        values: samples.map((s) => s.hips[k]),
      });
    }
  }

  return {
    id: opts.id || 'spline_baked',
    name: opts.name || 'spline_baked',
    duration,
    kind: 'spline-baked',
    form: opts.form || 'human',
    fps,
    frames,
    procedural: false,
    splineBaked: true,
    tracks,
  };
}

// Smallest absolute difference between two angles in degrees (wrap-aware).
function _angDiffDeg(a, b) {
  let d = (a - b) % 360;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return Math.abs(d);
}

// Deviation between a baked clip (linearly interpolated between its dense
// keys) and the source curve: sample both at 200 evenly spaced times over
// [0, duration] and report the worst rotation / hips-position error.
// { maxRotDeg, maxPosMm }. Small values mean the bake rate captures the
// curve; raise fps if it does not.
export function bakeDeviation(bakedClip, curve) {
  const duration = curve.duration;
  const N = 200;
  let maxRotDeg = 0;
  let maxPosMm = 0;
  const byBoneAxis = new Map();
  for (const tr of bakedClip.tracks || []) {
    byBoneAxis.set(`${tr.bone}:${tr.axis}:${tr.unit}`, tr);
  }
  for (let i = 0; i < N; i++) {
    const t = (duration * i) / (N - 1);
    const ref = samplePoseCurve(curve, t);
    for (const [bone, euler] of Object.entries(ref.joints)) {
      for (const axis of AXES) {
        const tr = byBoneAxis.get(`${bone}:${axis}:deg`);
        if (!tr) continue;
        const v = sampleTrackAt(tr, t);
        maxRotDeg = Math.max(maxRotDeg, _angDiffDeg(v, euler[AXIS_INDEX[axis]]));
      }
    }
    const hy = byBoneAxis.get('hips:y:m');
    if (hy) {
      const hx = byBoneAxis.get('hips:x:m');
      const hz = byBoneAxis.get('hips:z:m');
      const got = [
        hx ? sampleTrackAt(hx, t) : 0,
        sampleTrackAt(hy, t),
        hz ? sampleTrackAt(hz, t) : 0,
      ];
      const d = Math.hypot(got[0] - ref.hips[0], got[1] - ref.hips[1], got[2] - ref.hips[2]);
      maxPosMm = Math.max(maxPosMm, d * 1000);
    }
  }
  return { maxRotDeg, maxPosMm };
}
