// meshy-blend.js — blend 2 procedural clips + measure joint deviation (pure).
// Clips are the packs.js procedural format: { id, name, duration, fps,
// tracks: [{ bone, axis, unit, times, values }] }. Blend resamples both clips
// to a common timeline (duration = max, fps = max) and mixes values with
// weight w: v = (1-w)*a + w*b. Deviation = max |angle| difference (deg)
// between the blended clip and each source at the same normalized time.

// Resample a track's values to N evenly spaced samples over [0, duration].
function resampleTrack(track, duration, n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = (i / (n - 1)) * duration;
    out.push(sampleTrack(track, t));
  }
  return out;
}

function sampleTrack(track, t) {
  const times = track.times, values = track.values;
  if (t <= times[0]) return values[0];
  if (t >= times[times.length - 1]) return values[values.length - 1];
  for (let i = 0; i < times.length - 1; i++) {
    if (t >= times[i] && t <= times[i + 1]) {
      const u = (t - times[i]) / (times[i + 1] - times[i] || 1);
      return values[i] + (values[i + 1] - values[i]) * u;
    }
  }
  return values[values.length - 1];
}

export function blendProceduralClips(clipA, clipB, weight) {
  const w = Math.max(0, Math.min(1, weight));
  const duration = Math.max(clipA.duration, clipB.duration);
  const fps = Math.max(clipA.fps || 24, clipB.fps || 24);
  const frames = Math.max(2, Math.round(duration * fps));
  const n = frames + 1;
  const keyOf = (t) => `${t.bone}|${t.axis}`;
  const mapA = new Map(clipA.tracks.map((t) => [keyOf(t), t]));
  const mapB = new Map(clipB.tracks.map((t) => [keyOf(t), t]));
  const keys = new Set([...mapA.keys(), ...mapB.keys()]);
  const tracks = [];
  for (const key of keys) {
    const ta = mapA.get(key), tb = mapB.get(key);
    const [bone, axis] = key.split('|');
    const va = ta ? resampleTrack(ta, duration, n) : new Array(n).fill(0);
    const vb = tb ? resampleTrack(tb, duration, n) : new Array(n).fill(0);
    const values = va.map((v, i) => (1 - w) * v + w * vb[i]);
    const times = [];
    for (let i = 0; i < n; i++) times.push((i / (n - 1)) * duration);
    tracks.push({ bone, axis, unit: (ta || tb).unit || 'deg', times, values });
  }
  return {
    id: `${clipA.id}+${clipB.id}@${Math.round(w * 100)}`,
    name: `${clipA.name} + ${clipB.name} (${Math.round(w * 100)}%)`,
    duration, fps, frames, procedural: true, blendOf: [clipA.id, clipB.id], weight: w, tracks,
  };
}

// Max joint-angle deviation (degrees) between blended and source A (and B).
// A rotation track in degrees counts directly; 'm' (translation) tracks are
// measured in metres and reported separately.
export function measureBlendDeviation(blended, clipA, clipB) {
  const dev = (src) => {
    let maxDeg = 0, maxM = 0;
    for (const tb of blended.tracks) {
      const ts = src.tracks.find((t) => t.bone === tb.bone && t.axis === tb.axis);
      if (!ts) continue;
      const n = Math.min(tb.values.length, 60);
      for (let i = 0; i < n; i++) {
        const idx = Math.floor(i * (tb.values.length - 1) / (n - 1));
        const d = Math.abs(tb.values[idx] - sampleTrack(ts, tb.times[idx]));
        if ((tb.unit || 'deg') === 'm') maxM = Math.max(maxM, d);
        else maxDeg = Math.max(maxDeg, d);
      }
    }
    return { maxDeg, maxM };
  };
  const dA = dev(clipA), dB = dev(clipB);
  return {
    vsA: dA, vsB: dB,
    maxDeg: Math.max(dA.maxDeg, dB.maxDeg),
    summary: `lệch tối đa ${Math.max(dA.maxDeg, dB.maxDeg).toFixed(1)}° so với 2 clip gốc`,
  };
}
