// cleanup-filters.js — Rokoko-Studio-style clip cleanup (pure, no THREE/DOM).
// Applied to a clip AFTER retarget, BEFORE export (BVH export here). Each
// filter takes a procedural clip ({id, name, duration, fps, frames, tracks:
// [{bone, axis, unit, times, values}]}) and returns a NEW clip — the input
// is never mutated. Every filter reports {changed, maxDelta} so the test
// (and the UI) can measure before/after.
//   Root Lock        — lock the root (hips) so the character does not drift:
//                      every hips position track is held at its first value.
//   Foot Lock        — reuse js/clip-edit.js zeroHipsBob (hips bob zeroed).
//   Knee-Pop Smoothing — moving-average over the leg (thigh/calf) rotation
//                      tracks: knee pops are sudden direction changes, and
//                      smoothing the leg tracks removes them.
//   Smoothing        — moving-average over ALL rotation tracks, strength
//                      selects the window (0 -> window 3, 1 -> window 9).
import { zeroHipsBob } from './clip-edit.js';

function movingAverage(values, window) {
  const n = values.length;
  if (window <= 1 || n < 3) return [...values];
  const half = Math.floor(window / 2);
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0, cnt = 0;
    for (let j = i - half; j <= i + half; j++) {
      if (j < 0 || j >= n) continue;
      sum += values[j]; cnt++;
    }
    out[i] = sum / cnt;
  }
  return out;
}

function cloneClip(clip) {
  return {
    ...clip,
    tracks: clip.tracks.map((tr) => ({ ...tr, times: [...tr.times], values: [...tr.values] })),
  };
}

function trackStats(before, after) {
  let changed = 0, maxDelta = 0;
  for (let i = 0; i < before.tracks.length; i++) {
    const a = before.tracks[i].values, b = after.tracks[i].values;
    for (let j = 0; j < a.length; j++) {
      const d = Math.abs(a[j] - b[j]);
      if (d > 1e-9) changed++;
      if (d > maxDelta) maxDelta = d;
    }
  }
  return { changed, maxDelta };
}

export function applyRootLock(procClip) {
  const out = cloneClip(procClip);
  for (const tr of out.tracks) {
    if (tr.bone === 'hips' && tr.unit === 'm') tr.values = tr.values.map(() => tr.values[0]);
  }
  return { clip: out, ...trackStats(procClip, out) };
}

export function applyFootLock(procClip) {
  const out = zeroHipsBob(procClip);
  return { clip: out, ...trackStats(procClip, out) };
}

export function applyKneePopSmoothing(procClip, strength = 0.5) {
  const window = 3 + Math.round(Math.max(0, Math.min(1, strength)) * 4) * 2; // 3..11
  const out = cloneClip(procClip);
  for (const tr of out.tracks) {
    if ((tr.bone === 'legL' || tr.bone === 'legR') && tr.unit !== 'm') {
      tr.values = movingAverage(tr.values, window);
    }
  }
  return { clip: out, window, ...trackStats(procClip, out) };
}

export function applySmoothing(procClip, strength = 0.5) {
  const window = 3 + Math.round(Math.max(0, Math.min(1, strength)) * 3) * 2; // 3..9
  const out = cloneClip(procClip);
  for (const tr of out.tracks) {
    if (tr.unit !== 'm') tr.values = movingAverage(tr.values, window);
  }
  return { clip: out, window, ...trackStats(procClip, out) };
}

// Apply the selected filters in order. opts: {rootLock, footLock, kneePop,
// kneePopStrength, smoothing, smoothingStrength}. Returns the cleaned clip
// (id suffixed '-cleaned', name suffixed ' [cleanup]') + per-filter stats.
export function applyCleanupFilters(procClip, opts = {}) {
  let cur = procClip;
  const applied = [];
  if (opts.rootLock) {
    const r = applyRootLock(cur); cur = r.clip;
    applied.push({ filter: 'rootLock', changed: r.changed, maxDelta: r.maxDelta });
  }
  if (opts.footLock) {
    const r = applyFootLock(cur); cur = r.clip;
    applied.push({ filter: 'footLock', changed: r.changed, maxDelta: r.maxDelta });
  }
  if (opts.kneePop) {
    const r = applyKneePopSmoothing(cur, opts.kneePopStrength ?? 0.5); cur = r.clip;
    applied.push({ filter: 'kneePop', window: r.window, changed: r.changed, maxDelta: r.maxDelta });
  }
  if (opts.smoothing) {
    const r = applySmoothing(cur, opts.smoothingStrength ?? 0.5); cur = r.clip;
    applied.push({ filter: 'smoothing', window: r.window, changed: r.changed, maxDelta: r.maxDelta });
  }
  const cleaned = { ...cur, id: `${procClip.id}-cleaned`, name: `${procClip.name} [cleanup]`, cleanedFrom: procClip.id, filters: applied.map((a) => a.filter) };
  return { clip: cleaned, applied };
}
