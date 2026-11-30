// secondary-motion.js — spring-based secondary motion (follow-through /
// overlap) applied to a baked procClip. Pure, no THREE/DOM.
//
// Model: each secondary part (head, hands, feet) is driven by a primary
// bone and follows it through a damped spring fed with a DELAYED copy of
// the driver. The secondary offset is
//   o(t) = spring(d(t - lag)) - d(t)
// where d(t) is the driver angle. At rest o -> 0 (the spring catches up);
// while the driver moves, o lags behind and overshoots, which is exactly
// the follow-through / overlap look. The offset is added to the part's
// own track on the same axis as the driver.
//
// Driver map (driver bone -> secondary part -> target track):
//   head  <- spine (axes x and y)      -> head x / head y
//   handL <- armL (axis x)             -> handL x (created if absent)
//   handR <- armR (axis x)             -> handR x (created if absent)
//   footL <- legL (axis x)             -> legL x (the thigh carries the
//   foot; there is no separate foot bone key in procClips)
//   footR <- legR (axis x)             -> legR x
//
// FOOT-PLANT LOCK (how it works, stated plainly): a planted foot must not
// slide. For each foot we compute a stance weight w(t) in [0, 1] from the
// ORIGINAL clip with a 2-link leg model (thigh + calf, same forward
// convention as clip-tracks.js sampleLimbTravel: forward =
// -(L1*sin a1 + L2*sin(a1+a2))):
//   - height factor: 1 while the foot is in the lowest 60% of its vertical
//     range, ramping linearly to 0 at the lowest 75%. Why so wide, when
//     the core stance is only the lowest ~5-10% (also what measureFootSlide
//     measures)? Because the offset itself moves the foot VERTICALLY: a
//     13 deg leg offset near vertical drops the foot by ~0.05 m, about
//     half the whole vertical range (0.105 m on the walk clip). Measured:
//     with a 10% lock band the slide GREW 188 -> 201 mm, and with a 25%
//     band it still grew 188 -> 196 mm — samples at 18% and 47% of the
//     height range were pulled down into the measured stance band carrying
//     their changed forward position. So the full-lock band must cover
//     the measurement band (10%) PLUS the offset's vertical reach (~50%),
//     i.e. ~60%, with the ramp to 75%. Cost, stated plainly: foot
//     secondary motion only acts while the foot is high (mid-swing); near
//     the ground the foot is locked, which is exactly what a planted foot
//     should do.
//   - NO horizontal-velocity multiplier. The brief's sketch ("lowest 5%
//     AND low horizontal velocity") was evaluated and rejected with
//     measurements, because in this hip-fixed 2-link frame it is
//     INVERTED: the stance foot passes under the hip at MAXIMUM horizontal
//     speed (walk clip: |v| = 2.26 m/s at mid-stance vs 0.11 m/s at the
//     swing extremes), so a |v| gate locks the swing extremes and leaves
//     stance unlocked (measured: slide 188 -> 201 mm, worse than no
//     lock). The acceleration gate was tried next and also rejected: |a|
//     is already 92% of its peak two samples away from mid-stance, so any
//     accel threshold either gates nothing or breaks the stance lock.
//     Height alone identifies stance in this frame, because the foot is
//     lowest only while it is on the ground. If a future version adds hip
//     forward translation (world frame), the velocity gate becomes valid
//     again and should be re-added there.
// The foot offset is then multiplied by (1 - w): full offset in swing
// (w = 0), zero offset in stance (w = 1), smooth blend between. Because
// the offset is exactly 0 through stance, the foot position in stance is
// identical to the original clip, so measured foot slide cannot grow.
//
// Spring integration is semi-implicit Euler (update velocity, then
// position). Stability limit: dt <= 1/60 s with stiffness k <= ~400; the
// defaults below stay well inside it, and bake rates are 24-60 fps.
//
// DEFAULTS (starting points only — the page exposes them as sliders):
//   head:  stiff-ish (k~120, c~14, lag 0.05 s) — a head follows quickly.
//   hands: softer   (k~80,  c~10, lag 0.08 s) — hands trail and flop.
//   feet:  stiffest (k~180, c~20, lag 0.03 s) — feet must stay planted.
import { sampleTrackAt } from './clip-tracks.js';

// Starting-point defaults per part. The page may override any field.
export const DEFAULT_PART_PARAMS = {
  head: { stiffness: 120, damping: 14, lagSec: 0.05 },
  handL: { stiffness: 80, damping: 10, lagSec: 0.08 },
  handR: { stiffness: 80, damping: 10, lagSec: 0.08 },
  footL: { stiffness: 180, damping: 20, lagSec: 0.03 },
  footR: { stiffness: 180, damping: 20, lagSec: 0.03 },
};

export const DEFAULT_SEGMENT_LENGTHS = { thighLen: 0.45, calfLen: 0.45 };

const PARTS = ['head', 'handL', 'handR', 'footL', 'footR'];
const DRIVER = {
  head: { bone: 'spine', axes: ['x', 'y'] },
  handL: { bone: 'armL', axes: ['x'] },
  handR: { bone: 'armR', axes: ['x'] },
  footL: { bone: 'legL', axes: ['x'] },
  footR: { bone: 'legR', axes: ['x'] },
};
const TARGET_BONE = { head: 'head', handL: 'handL', handR: 'handR', footL: 'legL', footR: 'legR' };
const FOOT_SIDE = { footL: 'L', footR: 'R' };

// ---------------------------------------------------------------------------
// Spring
// ---------------------------------------------------------------------------

// New spring state at rest. stiffness k and damping c are stored on the
// state so stepSpring can use them when no per-call override is given.
export function createSpring({ stiffness, damping }) {
  return { x: 0, v: 0, stiffness, damping };
}

// One semi-implicit Euler step toward target. Returns the new position.
// Stability: keep dt <= 1/60 s and stiffness <= ~400 (see header).
export function stepSpring(state, target, dt, opts = {}) {
  const k = opts.stiffness !== undefined ? opts.stiffness : state.stiffness;
  const c = opts.damping !== undefined ? opts.damping : state.damping;
  const a = k * (target - state.x) - c * state.v;
  state.v += a * dt;
  state.x += state.v * dt;
  return state.x;
}

// ---------------------------------------------------------------------------
// Foot slide measurement (2-link sagittal-plane leg model)
// ---------------------------------------------------------------------------

// Foot (fwd, vert) position per sample from upper/lower joint angles (deg).
// Same forward convention as sampleLimbTravel in clip-tracks.js: a
// positive angle moves the end backward, so forward =
// -(L1*sin a1 + L2*sin(a1+a2)); vert = -(L1*cos a1 + L2*cos(a1+a2)).
function _footPositions(upperDeg, lowerDeg, L1, L2) {
  const fwd = [];
  const vert = [];
  for (let i = 0; i < upperDeg.length; i++) {
    const a1 = (upperDeg[i] * Math.PI) / 180;
    const a2 = ((lowerDeg[i] || 0) * Math.PI) / 180;
    fwd.push(-(L1 * Math.sin(a1) + L2 * Math.sin(a1 + a2)));
    vert.push(-(L1 * Math.cos(a1) + L2 * Math.cos(a1 + a2)));
  }
  return { fwd, vert };
}

function _findTrack(tracks, bone, axis, unit) {
  return (tracks || []).find((t) => t.bone === bone && t.axis === axis && t.unit === unit);
}

function _sampleSeries(track, times) {
  if (!track) return null;
  return times.map((t) => sampleTrackAt(track, t));
}

// Foot slide per side in mm: stance = foot in the lowest 10% of its
// vertical range; slide = max - min forward position inside stance.
// A planted foot should not move, so slide measures how much it slides.
export function measureFootSlide(clip, opts = {}) {
  const L1 = opts.thighLen !== undefined ? opts.thighLen : DEFAULT_SEGMENT_LENGTHS.thighLen;
  const L2 = opts.calfLen !== undefined ? opts.calfLen : DEFAULT_SEGMENT_LENGTHS.calfLen;
  const out = { leftMm: 0, rightMm: 0 };
  for (const [side, key] of [['leftMm', 'L'], ['rightMm', 'R']]) {
    const leg = _findTrack(clip.tracks, `leg${key}`, 'x', 'deg');
    if (!leg || !leg.times.length) continue;
    const calf = _findTrack(clip.tracks, `calf${key}`, 'x', 'deg');
    const upper = _sampleSeries(leg, leg.times);
    const lower = calf ? _sampleSeries(calf, leg.times) : leg.times.map(() => 0);
    const { fwd, vert } = _footPositions(upper, lower, L1, L2);
    let vMin = Infinity;
    let vMax = -Infinity;
    for (const v of vert) {
      if (v < vMin) vMin = v;
      if (v > vMax) vMax = v;
    }
    const range = vMax - vMin;
    const thresh = vMin + 0.10 * range;
    let fMin = Infinity;
    let fMax = -Infinity;
    let n = 0;
    for (let i = 0; i < fwd.length; i++) {
      if (vert[i] > thresh) continue;
      n++;
      if (fwd[i] < fMin) fMin = fwd[i];
      if (fwd[i] > fMax) fMax = fwd[i];
    }
    out[side] = n ? (fMax - fMin) * 1000 : 0;
  }
  return out;
}

// Stance weights w(t) in [0, 1] for one foot, from the ORIGINAL clip
// (see the foot-plant lock description in the header). Needs the leg +
// calf tracks and the sample times.
function _stanceWeights(clip, side, times, segmentLengths) {
  const L1 = segmentLengths.thighLen;
  const L2 = segmentLengths.calfLen;
  const leg = _findTrack(clip.tracks, `leg${side}`, 'x', 'deg');
  if (!leg) return times.map(() => 0);
  const calf = _findTrack(clip.tracks, `calf${side}`, 'x', 'deg');
  const upper = _sampleSeries(leg, times);
  const lower = calf ? _sampleSeries(calf, times) : times.map(() => 0);
  const { fwd, vert } = _footPositions(upper, lower, L1, L2);
  let vMin = Infinity;
  let vMax = -Infinity;
  for (const v of vert) {
    if (v < vMin) vMin = v;
    if (v > vMax) vMax = v;
  }
  const vRange = vMax - vMin || 1;
  const ramp = (x, lo, hi) => (x <= lo ? 1 : x >= hi ? 0 : (hi - x) / (hi - lo));
  // Height only (see the header note for why the velocity multiplier was
  // measured and rejected). w = 1 in the lowest 60% of vertical range,
  // ramping to 0 at 75% — wide enough that the offset's own vertical
  // reach cannot pull a sample into the measured stance band.
  return times.map((_, i) => ramp((vert[i] - vMin) / vRange, 0.60, 0.75));
}

// ---------------------------------------------------------------------------
// Settle check
// ---------------------------------------------------------------------------

// offsets: secondary-offset series; times: matching sample times.
// thresholdPct: percent of the peak |offset| that counts as settled.
// Returns { settled, settleTimeS }: settleTimeS is the time from times[0]
// after which |offset| never again reaches the threshold (null when it
// never settles inside the series).
export function settleCheck(offsets, times, thresholdPct = 5) {
  let peak = 0;
  for (const o of offsets) peak = Math.max(peak, Math.abs(o));
  if (peak <= 0) return { settled: true, settleTimeS: 0 };
  const thresh = (peak * thresholdPct) / 100;
  let lastAbove = -1;
  for (let i = 0; i < offsets.length; i++) {
    if (Math.abs(offsets[i]) >= thresh) lastAbove = i;
  }
  if (lastAbove < 0) return { settled: true, settleTimeS: 0 };
  if (lastAbove >= offsets.length - 1) return { settled: false, settleTimeS: null };
  return { settled: true, settleTimeS: times[lastAbove + 1] - times[0] };
}

// ---------------------------------------------------------------------------
// Apply secondary motion
// ---------------------------------------------------------------------------

function _cloneClip(clip) {
  return {
    ...clip,
    tracks: (clip.tracks || []).map((t) => ({ ...t, times: [...t.times], values: [...t.values] })),
  };
}

function _firstPeakIndex(series) {
  let peak = 0;
  let idx = 0;
  for (let i = 0; i < series.length; i++) {
    if (Math.abs(series[i]) > peak) {
      peak = Math.abs(series[i]);
      idx = i;
    }
  }
  return { peak, idx };
}

// First LOCAL peak of |series| at or above 50% of the global peak.
// Returns -1 when the series is flat. (Global argmax is unusable here:
// for a cyclic driver the two |driver| lobes tie and float noise picks
// the later one.)
function _firstMajorLocalPeak(series) {
  let peak = 0;
  for (const v of series) peak = Math.max(peak, Math.abs(v));
  if (peak <= 0) return -1;
  const thresh = 0.5 * peak;
  for (let i = 0; i < series.length; i++) {
    const a = Math.abs(series[i]);
    if (a < thresh) continue;
    const prev = i > 0 ? Math.abs(series[i - 1]) : -1;
    const next = i < series.length - 1 ? Math.abs(series[i + 1]) : -1;
    if (a >= prev && a >= next) return i;
  }
  return -1;
}

// First local peak of |series| strictly after index `after`, at or above
// 50% of the global peak. -1 when there is none.
function _firstMajorLocalPeakAfter(series, after) {
  let peak = 0;
  for (const v of series) peak = Math.max(peak, Math.abs(v));
  if (peak <= 0) return -1;
  const thresh = 0.5 * peak;
  for (let i = after + 1; i < series.length; i++) {
    const a = Math.abs(series[i]);
    if (a < thresh) continue;
    const prev = i > 0 ? Math.abs(series[i - 1]) : -1;
    const next = i < series.length - 1 ? Math.abs(series[i + 1]) : -1;
    if (a >= prev && a >= next) return i;
  }
  return -1;
}

// Apply secondary motion to a baked clip. Returns { clip, report }.
// The input clip is never mutated. parts overrides DEFAULT_PART_PARAMS
// per part ({ enabled, stiffness, damping, lagSec }); a part with
// enabled: false leaves its tracks untouched. segmentLengths defaults to
// { thighLen: 0.45, calfLen: 0.45 } (metres).
// Report:
//   lagMs: ms from the first major driver peak to the first major offset
//     peak AFTER it, per part (0 when the part does not move or no later
//     offset peak exists). The "after" rule matters: for a cyclic driver
//     the offset is ~90 deg out of phase, so its first lobe peaks before
//     the driver peak and a naive global-argmax lag comes out negative.
//   overshootPct: (peak offset - peak driver) / |peak driver| * 100, per
//     part (negative when the offset peak stays below the driver peak).
//   footSlideBeforeMm / footSlideAfterMm: { leftMm, rightMm } from
//     measureFootSlide on the input / output clip.
//   settleTimeS: seconds after the main motion ends until |offset| stays
//     below 5% of its peak, measured on a 1 s rest tail appended during
//     analysis only (never written into the clip); null if unsettled.
//   maxSecondaryDeg: peak |offset| in degrees, per part.
export function applySecondaryMotion(bakedClip, opts = {}) {
  const parts = opts.parts || {};
  const segmentLengths = {
    thighLen: (opts.segmentLengths && opts.segmentLengths.thighLen) || DEFAULT_SEGMENT_LENGTHS.thighLen,
    calfLen: (opts.segmentLengths && opts.segmentLengths.calfLen) || DEFAULT_SEGMENT_LENGTHS.calfLen,
  };
  const out = _cloneClip(bakedClip);
  const slideBefore = measureFootSlide(bakedClip, segmentLengths);

  const report = {
    lagMs: {},
    overshootPct: {},
    footSlideBeforeMm: slideBefore,
    footSlideAfterMm: { leftMm: 0, rightMm: 0 },
    settleTimeS: 0,
    maxSecondaryDeg: {},
  };

  const tracks = out.tracks || [];
  if (!tracks.length) {
    report.footSlideAfterMm = measureFootSlide(out, segmentLengths);
    return { clip: out, report };
  }
  // Reference times: the first track's times (baked clips share one grid).
  const times = tracks[0].times;
  const dt0 = times.length > 1 ? times[1] - times[0] : 1 / 30;
  const duration = times[times.length - 1];

  let worstSettle = 0;
  let anyUnsettled = false;

  for (const part of PARTS) {
    const params = { ...DEFAULT_PART_PARAMS[part], ...(parts[part] || {}) };
    report.lagMs[part] = 0;
    report.overshootPct[part] = 0;
    report.maxSecondaryDeg[part] = 0;
    if (params.enabled === false) continue;
    const driver = DRIVER[part];
    const targetBone = TARGET_BONE[part];
    const isFoot = part === 'footL' || part === 'footR';
    const weights = isFoot
      ? _stanceWeights(bakedClip, FOOT_SIDE[part], times, segmentLengths)
      : null;

    let partPeakOff = 0;
    let partLagMs = 0;
    let partOvershoot = -Infinity;
    let partSettle = 0;
    let partMoved = false;

    for (const axis of driver.axes) {
      const driverTrack = _findTrack(bakedClip.tracks, driver.bone, axis, 'deg');
      if (!driverTrack) continue;
      const d = _sampleSeries(driverTrack, times);
      const delayed = times.map((t) => sampleTrackAt({ times, values: d }, t - params.lagSec));
      const spring = createSpring({ stiffness: params.stiffness, damping: params.damping });
      const offsets = [];
      for (let i = 0; i < times.length; i++) {
        const dt = i === 0 ? dt0 : times[i] - times[i - 1] || dt0;
        stepSpring(spring, delayed[i], dt, { stiffness: params.stiffness, damping: params.damping });
        let o = spring.x - d[i];
        if (weights) o *= 1 - weights[i];
        offsets.push(o);
      }
      // Add the offset to the part's own track (created when absent).
      let target = _findTrack(tracks, targetBone, axis, 'deg');
      if (!target) {
        target = { bone: targetBone, axis, unit: 'deg', times: [...times], values: times.map(() => 0) };
        tracks.push(target);
      }
      for (let i = 0; i < times.length; i++) {
        const j = target.times.indexOf(times[i]);
        const idx = j >= 0 ? j : i;
        target.values[idx] += offsets[i];
      }

      // Per-axis measurements. Lag: the offset is ~90 deg out of phase
      // with a cyclic driver (o ~ -tau * d'), so its first lobe peaks
      // BEFORE the driver peak; the meaningful positive lag is driver
      // peak -> first major offset peak AFTER it (next lobe).
      const drvIdx = _firstMajorLocalPeak(d);
      const offIdx = drvIdx >= 0 ? _firstMajorLocalPeakAfter(offsets, drvIdx) : -1;
      const drv = _firstPeakIndex(d);
      const off = _firstPeakIndex(offsets);
      if (drvIdx >= 0 && offIdx >= 0) {
        partMoved = true;
        partLagMs = Math.max(partLagMs, (times[offIdx] - times[drvIdx]) * 1000);
      } else if (drv.peak > 1e-9) {
        partMoved = true;
      }
      if (drv.peak > 1e-9) {
        // Raw spec value: negative when the offset peak stays below the
        // driver peak (no overshoot beyond the driver).
        partOvershoot = Math.max(
          partOvershoot,
          ((off.peak - drv.peak) / drv.peak) * 100,
        );
      }
      partPeakOff = Math.max(partPeakOff, off.peak);

      // Settle: 1 s rest tail (driver held at its final value), analysed
      // with the clip offsets prepended so the 5% threshold is relative
      // to the clip peak, not the tail peak. The tail never enters the clip.
      if (drv.peak > 1e-9) {
        const tailSteps = Math.max(1, Math.round(1 / dt0));
        const tailOffsets = [];
        const tailTimes = [];
        const dLast = d[d.length - 1];
        for (let s = 1; s <= tailSteps; s++) {
          stepSpring(spring, dLast, dt0, { stiffness: params.stiffness, damping: params.damping });
          tailOffsets.push(spring.x - dLast);
          tailTimes.push(duration + s * dt0);
        }
        const sc = settleCheck([...offsets, ...tailOffsets], [...times, ...tailTimes], 5);
        if (!sc.settled) {
          anyUnsettled = true;
        } else if (sc.settleTimeS !== null) {
          partSettle = Math.max(partSettle, sc.settleTimeS - duration);
        }
      }
    }

    report.lagMs[part] = partLagMs;
    report.overshootPct[part] = partMoved && partOvershoot !== -Infinity ? partOvershoot : 0;
    report.maxSecondaryDeg[part] = partPeakOff;
    worstSettle = Math.max(worstSettle, partSettle);
  }

  report.footSlideAfterMm = measureFootSlide(out, segmentLengths);
  report.settleTimeS = anyUnsettled ? null : worstSettle;
  return { clip: out, report };
}
