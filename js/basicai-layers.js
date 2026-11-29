// basicai-layers.js — Animation Layers (SuperHive Animation Layers
// lesson: stack a base clip with additive/override layers, each with its
// own weight, instead of editing one flat clip). Pure, no DOM/THREE.
//
// Clips use the repo's procClip shape: {id, name, duration, fps, frames,
// tracks: [{bone, axis, unit ('deg'|'m'), times, values}]}.
//   additive: out = base + weight * layer   (layer values are deltas
//             around 0 — true for every procedural clip in data/packs.json,
//             whose sine tracks rest at 0).
//   override: out = (1 - weight) * base + weight * layer.
// Layer tracks are resampled (linear) onto the base clip's times. A layer
// longer than the base is clamped; a shorter one holds its last value.
// weight 0 = the base clip untouched (verified in tests).

function sampleAt(times, values, t) {
  if (!times || !times.length) return 0;
  if (t <= times[0]) return values[0];
  if (t >= times[times.length - 1]) return values[values.length - 1];
  let i = 0;
  while (i < times.length - 2 && times[i + 1] < t) i++;
  const span = times[i + 1] - times[i] || 1;
  const u = (t - times[i]) / span;
  return values[i] + (values[i + 1] - values[i]) * u;
}

function trackKey(tr) {
  return `${tr.bone}|${tr.axis}|${tr.unit || 'deg'}`;
}

// Blend one base clip with layers [{clip, weight, mode}]. Returns a new
// clip (the inputs are never mutated) plus a report of what was blended.
export function blendLayers(baseClip, layers = []) {
  if (!baseClip || !baseClip.tracks) throw new Error('blendLayers needs a base clip with tracks');
  const baseTimes = baseClip.tracks.length && baseClip.tracks[0].times
    ? [...baseClip.tracks[0].times] : [0, baseClip.duration || 0];
  const byKey = new Map();
  for (const tr of baseClip.tracks) {
    byKey.set(trackKey(tr), { bone: tr.bone, axis: tr.axis, unit: tr.unit || 'deg', times: [...tr.times], values: [...tr.values] });
  }
  const report = { base: baseClip.name || baseClip.id, layers: [], tracks: 0 };
  for (const layer of layers || []) {
    const w = Math.max(0, Math.min(1, layer.weight == null ? 1 : layer.weight));
    const mode = layer.mode === 'override' ? 'override' : 'additive';
    if (!layer.clip || !layer.clip.tracks) continue;
    let touched = 0;
    const layerByKey = new Map();
    for (const tr of layer.clip.tracks) layerByKey.set(trackKey(tr), tr);
    for (const [key, baseTr] of byKey.entries()) {
      const ltr = layerByKey.get(key);
      if (!ltr) continue;
      for (let i = 0; i < baseTr.times.length; i++) {
        const t = baseTr.times[i];
        const lv = sampleAt(ltr.times, ltr.values, t);
        baseTr.values[i] = mode === 'additive'
          ? baseTr.values[i] + w * lv
          : baseTr.values[i] * (1 - w) + lv * w;
      }
      touched++;
    }
    // Layer tracks with no base counterpart: an additive layer ADDS a new
    // track (weighted); an override layer with no base track is ignored
    // (there is nothing to override — the base stays silent there).
    if (mode === 'additive') {
      for (const [key, ltr] of layerByKey.entries()) {
        if (byKey.has(key)) continue;
        const values = baseTimes.map((t) => w * sampleAt(ltr.times, ltr.values, t));
        byKey.set(key, { bone: ltr.bone, axis: ltr.axis, unit: ltr.unit || 'deg', times: [...baseTimes], values });
        touched++;
      }
    }
    report.layers.push({ name: layer.clip.name || layer.clip.id, weight: w, mode, tracksTouched: touched });
  }
  const tracks = [...byKey.values()];
  report.tracks = tracks.length;
  const clip = {
    id: `layered-${baseClip.id}-${Date.now()}`,
    name: `${baseClip.name || baseClip.id} + ${report.layers.length} lớp`,
    duration: baseClip.duration, fps: baseClip.fps, frames: baseClip.frames,
    procedural: true, layered: true, tracks,
  };
  return { clip, report };
}

// One-line summary of a blended clip for the receipt.
export function layerSummary(blended) {
  if (!blended || !blended.report) return 'no layers';
  const parts = blended.report.layers.map((l) => `${l.name} ${l.mode} ${Math.round(l.weight * 100)}%`);
  return `${blended.report.base} + [${parts.join(' · ')}] — ${blended.report.tracks} track`;
}
