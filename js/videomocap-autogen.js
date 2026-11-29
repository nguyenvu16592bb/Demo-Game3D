// videomocap-autogen.js — "Auto Gen — Video → Animation": one button that
// turns a chosen mocap video into a finished animation clip.
//
// The video-mocap pipeline already had every step (MediaPipe extraction in
// js/mediapipe-capture.js, landmark -> clip in js/mediapipe-map.js, the M6
// similarity check in js/video-similarity.js, Auto Gen rig in
// js/rig-autogen.js, Rokoko-style cleanup in js/cleanup-filters.js, trim /
// blend in js/clip-edit.js) — but the user had to run each step by hand:
// extract -> check similarity -> retarget -> foot lock -> trim -> ... This
// module is the ONE button that runs the whole pipeline in order, reports
// a real measurement for every step, and saves the finished clip with a
// full receipt. Nothing here re-implements those steps; it only wires them.
//
// The module is split in two halves on purpose:
//   - Pure helpers (no DOM, no THREE, no network): auto settings, motion
//     energy / auto-trim, loop crossfade, receipt building. Node-tested in
//     test/test-videomocap-autogen.js.
//   - runVideoMocapAutoGen(deps, onStep): the async orchestrator. Every
//     browser-only capability (video probing, MediaPipe extraction, rig
//     creation, deformation measurement, similarity) arrives through `deps`
//     injected by js/app.js, so the orchestrator itself is also testable in
//     Node with fake deps — including the cancel path.
//
// Honest limits (also in the docs + UI): the clip is built from 33 body
// landmarks, so there are no fingers and no limb twist; a chibi character
// has different proportions from the real performer, so the similarity
// score can be low even when the pipeline worked — that is a mesh limit,
// not a failure, and the score is reported as measured, never rounded up.
import { landmarksToClip } from './mediapipe-map.js';
import { applyCleanupFilters } from './cleanup-filters.js';
import { trimClip } from './clip-edit.js';

// ---------- step 1: auto settings ----------
// Extraction fps follows the video length (a long video at high fps costs
// far more detect calls than the motion needs): short (<= 8 s) 15 fps,
// medium (<= 20 s) 10 fps, long (> 20 s) 5 fps. The model stays 'auto' —
// the extractor probes the first frame with lite and upgrades to full
// only when the GPU is fast (chooseModelByProbeMs in
// js/videomocap-utils.js). `durationSec` unknown / invalid -> 10 fps.
export function chooseAutoSettings(durationSec) {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return { fps: 10, model: 'auto', reason: 'unknown-duration' };
  }
  if (durationSec <= 8) return { fps: 15, model: 'auto', reason: 'short' };
  if (durationSec <= 20) return { fps: 10, model: 'auto', reason: 'medium' };
  return { fps: 5, model: 'auto', reason: 'long' };
}

// Cleanup defaults for the Auto Gen run (Rokoko-style, all four on): the
// clip came from a video, so root drift, hips bob, knee pops and detector
// jitter are all expected. Strength 0.5 (the UI default). The receipt
// records exactly which filters ran + their measured effect.
export const AUTOGEN_CLEANUP_DEFAULTS = {
  rootLock: true, footLock: true,
  kneePop: true, kneePopStrength: 0.5,
  smoothing: true, smoothingStrength: 0.5,
};

// ---------- step 6: motion energy / auto-trim ----------
// Per-frame-interval motion energy of a clip: the LARGEST absolute
// rotation change (degrees) across all rotation tracks (unit 'deg') in
// that interval. Max, not mean: a single waving arm must count as motion
// even when the other keys stand still. A standing-still frame after One
// Euro smoothing scores ~0.1-0.5 deg/frame on its noisiest track; a real
// move scores 3+ deg/frame on at least one track. Returns an array of
// length (frames - 1); empty when the clip has fewer than 2 frames.
export function clipMotionEnergy(clip) {
  if (!clip || !clip.tracks || !clip.tracks.length) return [];
  const rot = clip.tracks.filter((tr) => tr.unit === 'deg' && tr.values && tr.values.length >= 2);
  if (!rot.length) return [];
  const n = Math.min(...rot.map((tr) => tr.values.length));
  const out = [];
  for (let i = 0; i < n - 1; i++) {
    let worst = 0;
    for (const tr of rot) {
      const d = Math.abs(tr.values[i + 1] - tr.values[i]);
      if (d > worst) worst = d;
    }
    out.push(worst);
  }
  return out;
}

// Energy at/above which a frame counts as "moving". Default 1.0 deg/frame:
// comfortably above post-smoothing standing jitter (~0.1-0.3), far below
// any real limb move (5+). A clip that never moves keeps its full range
// (nothing to trim); a clip that moves everywhere keeps its full range.
export const ACTIVE_ENERGY_THRESHOLD_DEG = 1.0;

// First/last "moving" frame of a clip, from its motion energy. Returns
// { startIndex, endIndex, startTime, endTime, cutStartSec, cutEndSec,
//   trimmed, threshold, energies }. Times come from the clip's own time
// base (first track's times); cut seconds are measured against
// clip.duration. `trimmed` is false when nothing was cut (all still, all
// moving, or the active range would leave < 1 s of clip — never trim a
// clip down to a sliver).
export function findActiveRange(clip, { threshold = ACTIVE_ENERGY_THRESHOLD_DEG } = {}) {
  const energies = clipMotionEnergy(clip);
  const times = firstTrackTimes(clip);
  const duration = Number.isFinite(clip.duration) ? clip.duration : (times.length ? times[times.length - 1] : 0);
  const none = { startIndex: 0, endIndex: Math.max(0, energies.length), startTime: 0, endTime: duration, cutStartSec: 0, cutEndSec: 0, trimmed: false, threshold, energies };
  if (!energies.length) return none;
  let first = -1, last = -1;
  for (let i = 0; i < energies.length; i++) {
    if (energies[i] >= threshold) { if (first < 0) first = i; last = i; }
  }
  if (first < 0) return none; // nothing ever moves: keep the whole clip
  // Energy index i is the interval [frame i, frame i+1]: the active range
  // starts at frame `first` and ends at frame `last + 1`.
  const startTime = times[first] ?? 0;
  const endTime = times[Math.min(last + 1, times.length - 1)] ?? duration;
  if (endTime - startTime < 1) return none; // would leave < 1 s: keep all
  const cutStartSec = Math.max(0, startTime);
  const cutEndSec = Math.max(0, duration - endTime);
  if (cutStartSec <= 0.001 && cutEndSec <= 0.001) return { ...none, startIndex: first, endIndex: last + 1, startTime, endTime };
  return { startIndex: first, endIndex: last + 1, startTime, endTime, cutStartSec, cutEndSec, trimmed: true, threshold, energies };
}

function firstTrackTimes(clip) {
  const tr = (clip.tracks || []).find((t) => t.times && t.times.length);
  return tr ? [...tr.times] : [];
}

// Trim a clip to its active range (step 6, first half). Returns
// { clip, cutStartSec, cutEndSec, trimmed }. The input clip is never
// mutated (trimClip returns a new clip).
export function trimToActiveRange(clip, opts = {}) {
  const range = findActiveRange(clip, opts);
  if (!range.trimmed) return { clip, cutStartSec: 0, cutEndSec: 0, trimmed: false, range };
  const res = trimClip(clip, range.startTime, range.endTime);
  if (!res.ok) return { clip, cutStartSec: 0, cutEndSec: 0, trimmed: false, range, reason: res.reason };
  return { clip: res.clip, cutStartSec: range.cutStartSec, cutEndSec: range.cutEndSec, trimmed: true, range };
}

// ---------- step 6: loop crossfade ----------
// Wrap an angular difference to [-180, 180]: a joint at +179 deg and the
// same joint at -179 deg are 2 deg apart, not 358. Without this the seam
// error (and the crossfade below) overstates the visible jump whenever a
// track crosses the +/-180 deg wrap — common on fast staff routines.
function wrapAngleDiff(d) {
  return ((d + 180) % 360 + 360) % 360 - 180;
}

// Seam error of a clip: the largest absolute (wrapped) difference between
// the first and last pose, over all rotation tracks (degrees). A clip that
// does not end where it started loops with a visible jump of this size.
export function seamError(clip) {
  if (!clip || !clip.tracks) return 0;
  let worst = 0;
  for (const tr of clip.tracks) {
    if (tr.unit !== 'deg' || !tr.values || !tr.values.length) continue;
    const d = Math.abs(wrapAngleDiff(tr.values[tr.values.length - 1] - tr.values[0]));
    if (d > worst) worst = d;
  }
  return worst;
}

// Make a clip loop seamlessly: over the last `crossfadeSec` seconds the
// tail is blended toward the START pose, so the last frame equals the
// first frame and the seam error becomes ~0 by construction. The cost is
// real: the last `crossfadeSec` of motion is pulled toward the start pose,
// so the crossfade stays short (default 0.5 s, at most 10% of the clip,
// never more than a quarter of the duration). Returns
// { clip, seamBefore, seamAfter, crossfadeSec }.
export function loopCrossfade(clip, crossfadeSec = 0.5) {
  const seamBefore = seamError(clip);
  const duration = Number.isFinite(clip.duration) ? clip.duration : 0;
  const none = { clip, seamBefore, seamAfter: seamBefore, crossfadeSec: 0 };
  if (!clip || !clip.tracks || !clip.tracks.length || duration <= 0) return none;
  const x = Math.max(0, Math.min(crossfadeSec, duration / 4, 1.0));
  if (x <= 0) return none;
  const start = duration - x;
  const tracks = clip.tracks.map((tr) => {
    const values = tr.values.map((v, i) => {
      const t = tr.times[i];
      if (t < start) return v;
      const a = Math.max(0, Math.min(1, (t - start) / x));
      // Blend along the wrapped (shortest) angular path, so a track near
      // +179 deg blends toward -179 deg through 180, not across 0.
      return v + a * wrapAngleDiff(tr.values[0] - v);
    });
    return { ...tr, times: [...tr.times], values };
  });
  const out = { ...clip, tracks, loop: true };
  return { clip: out, seamBefore, seamAfter: seamError(out), crossfadeSec: x };
}

// ---------- progress: one shared 0-100% bar for the whole pipeline ----------
// Each step owns a fixed share of the bar. Extraction owns almost half
// (it is the only long step — minutes on a weak machine); the rest are
// seconds each. The bar only ever moves by REAL progress: the extraction
// step reports its measured frac, every other step reports its start when
// it begins and its end when it finishes. Sync steps (clean, cleanup,
// trim, similarity, the fix loop) cannot report intra-step progress —
// the main thread is busy — so the bar sits at the step's start % while
// they run and the UI shows the ELAPSED time in that step instead of a
// fabricated ETA. See the docs for the full contract.
export const AUTOGEN_STEPS = [
  { id: 'check', start: 0, end: 0.02 },
  { id: 'extract', start: 0.02, end: 0.50 },
  { id: 'clean', start: 0.50, end: 0.58 },
  { id: 'rig', start: 0.58, end: 0.64 },
  { id: 'cleanup', start: 0.64, end: 0.72 },
  { id: 'trim-loop', start: 0.72, end: 0.80 },
  { id: 'deform', start: 0.80, end: 0.88 },
  { id: 'similarity', start: 0.88, end: 0.95 },
  { id: 'save', start: 0.95, end: 1 },
];
export const AUTOGEN_STEP_COUNT = AUTOGEN_STEPS.length;

// "1m23s" / "45s" — for the elapsed / remaining readouts. No rounding of
// the underlying measurement, only of the display.
export function formatElapsed(totalSec) {
  const s = Math.max(0, Math.floor(totalSec || 0));
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s`;
}
// The clip record stores landmark frames compactly ([x, y, z, visibility]
// arrays). Expand them back to the {time, world, image} shape
// landmarksToClip takes, so an already-extracted clip can re-run the
// pipeline without re-extracting the video.
export function expandLandmarkFrames(compactFrames) {
  if (!compactFrames || !compactFrames.length) return [];
  return compactFrames.map((f) => ({
    time: f.time,
    world: (f.world || []).map((lm) => ({ x: lm[0], y: lm[1], z: lm[2], visibility: lm[3] == null ? 1 : lm[3] })),
    image: f.image ? f.image.map((lm) => ({ x: lm[0], y: lm[1], z: lm[2], visibility: lm[3] == null ? 1 : lm[3] })) : null,
  }));
}

function throwCancelled() {
  const err = new Error('Auto Gen cancelled by user');
  err.code = 'CANCELLED';
  throw err;
}
const tick = () => new Promise((r) => setTimeout(r, 0));

// ---------- the orchestrator ----------
// deps (all injected by js/app.js — this module never touches the DOM,
// THREE, or the network itself):
//   source: { videoFile } (extract it) or { landmarkFrames, extraction, name }
//     (reuse an already-extracted clip's landmarks, skip step 2).
//   probeVideo(file) -> { durationSec, width, height } (video files only).
//   extractVideo(file, settings, onProgress, signal) -> { frames, report }
//   buildClip(frames, { extraction }) -> clip (landmarksToClip + smoothing).
//   ensureRig() -> { created, neckFixed, profile, joints }.
//   measureDeformation(clip) -> { p95, max, passed } | null.
//   autoGenFix(clip) -> { rounds, before, after, applied } (autoGenRig ≤ 3).
//   checkSimilarity(clip) -> scoreVideoSimilarity result | null.
//   signal: AbortSignal (cancel stops cleanly between steps; extraction
//     aborts mid-run through the same signal).
// onStep({ id, stepIndex, stepCount, detail, progress, stepFrac,
// elapsedMs, stepEtaSec, totalEtaSec }) is called at the START of every
// step (progress = the step's start %, stepFrac = 0) and at its END
// (progress = the step's end %, stepFrac = 1, detail = the step's measured
// numbers), plus live during extraction (stepFrac = the measured extract
// frac, stepEtaSec/totalEtaSec = the extractor's ETA — the ONLY ETA in
// the whole pipeline, because extraction is the only long step; every
// other step reports elapsed time, never a fabricated ETA).
// Returns { clip, receipt } on success; throws with code 'CANCELLED' on
// cancel — the error carries partialFrames + extraction when the video was
// already extracted, so the caller can save a draft clip — or the original
// error on failure (the caller classifies it).
export async function runVideoMocapAutoGen(deps, onStep = () => {}) {
  const signal = deps.signal || null;
  const startedAt = Date.now();
  const elapsedMs = () => Date.now() - startedAt;
  // Frames extracted so far (step 2). A cancel AFTER extraction keeps
  // them: the CANCELLED error carries them so the caller can save a draft
  // clip instead of throwing the work away.
  let extractedFrames = null;
  let extractedReport = null;
  const cancelled = () => signal && signal.aborted;
  const throwCancelledWithFrames = () => {
    const err = new Error('Auto Gen cancelled by user');
    err.code = 'CANCELLED';
    if (extractedFrames && extractedFrames.length >= 2) {
      err.partialFrames = extractedFrames;
      err.extraction = extractedReport;
    }
    throw err;
  };
  const rangeOf = (id) => AUTOGEN_STEPS.find((s) => s.id === id) || { start: 0, end: 0 };
  const indexOf = (id) => AUTOGEN_STEPS.findIndex((s) => s.id === id) + 1;
  // Begin event: the bar moves to the step's start %, step % 0. End event:
  // the bar moves to the step's end %, step % 100, with the step's measured
  // detail. Both check cancel first (cancel stops cleanly BETWEEN steps)
  // and yield so the bar paints before the (possibly synchronous) step
  // work blocks the main thread.
  const beginStep = async (id) => {
    if (cancelled()) throwCancelledWithFrames();
    await tick();
    const r = rangeOf(id);
    onStep({ id, stepIndex: indexOf(id), stepCount: AUTOGEN_STEP_COUNT, detail: {}, progress: r.start, stepFrac: 0, elapsedMs: elapsedMs(), stepEtaSec: null, totalEtaSec: null });
  };
  const endStep = async (id, detail) => {
    if (cancelled()) throwCancelledWithFrames();
    await tick();
    const r = rangeOf(id);
    onStep({ id, stepIndex: indexOf(id), stepCount: AUTOGEN_STEP_COUNT, detail, progress: r.end, stepFrac: 1, elapsedMs: elapsedMs(), stepEtaSec: null, totalEtaSec: null });
  };
  const receipt = {
    source: deps.source && deps.source.videoFile ? 'video-file' : 'reused-landmarks',
    videoName: null, durationSec: null,
    autoSettings: null, extraction: null, reusedFrames: 0,
    outlierDropped: 0, meanConfidence: null,
    rig: null, cleanup: null, trim: null, loop: null,
    deformation: null, fix: null, similarity: null,
  };

  // ---- step 1: check the video + pick the best settings ----
  await beginStep('check');
  let frames = null, extractionReport = null;
  let autoSettings = { fps: 10, model: 'auto', reason: 'unknown-duration' };
  if (deps.source && deps.source.videoFile) {
    const file = deps.source.videoFile;
    receipt.videoName = file.name;
    const info = await deps.probeVideo(file);
    if (cancelled()) throwCancelledWithFrames();
    receipt.durationSec = info.durationSec;
    autoSettings = chooseAutoSettings(info.durationSec);
    receipt.autoSettings = { ...autoSettings };
  } else if (deps.source && deps.source.landmarkFrames) {
    const lf = deps.source.landmarkFrames;
    receipt.videoName = deps.source.name || null;
    frames = expandLandmarkFrames(lf);
    extractedFrames = frames;
    extractionReport = deps.source.extraction || null;
    extractedReport = extractionReport;
    receipt.reusedFrames = frames.length;
    receipt.extraction = extractionReport;
    receipt.autoSettings = { fps: extractionReport ? extractionReport.fps : null, model: 'reused', reason: 'reused-landmarks' };
    if (frames.length >= 2) receipt.durationSec = frames[frames.length - 1].time - frames[0].time;
  } else {
    throw new Error('Auto Gen needs a video file or extracted landmarks');
  }
  await endStep('check', { durationSec: receipt.durationSec, reused: !!receipt.reusedFrames });

  // ---- step 2: extract landmarks (skipped when reusing) ----
  await beginStep('extract');
  if (!frames) {
    const file = deps.source.videoFile;
    const settings = {
      fps: autoSettings.fps, model: autoSettings.model,
      smoothMode: 'one-euro', skipStatic: true,
    };
    const res = await deps.extractVideo(file, settings, (frac, detail) => {
      // Live extraction progress, wired straight into the total bar:
      // the extractor's measured frac + ETA (the only ETA in the run).
      const eta = detail && detail.etaSec != null ? detail.etaSec : null;
      onStep({ id: 'extract', stepIndex: 2, stepCount: AUTOGEN_STEP_COUNT, detail: { frac, ...detail }, progress: 0.02 + 0.48 * (frac || 0), stepFrac: frac || 0, elapsedMs: elapsedMs(), stepEtaSec: eta, totalEtaSec: eta });
    }, signal);
    // Assign BEFORE the cancel check: an abort landing in this window
    // still keeps the extracted frames for the draft clip.
    frames = res.frames;
    extractedFrames = frames;
    extractionReport = res.report;
    extractedReport = extractionReport;
    if (cancelled()) throwCancelledWithFrames();
    receipt.extraction = extractionReport;
    receipt.durationSec = extractionReport ? extractionReport.durationSec : receipt.durationSec;
    if (!frames || frames.length < 2) {
      const err = new Error('no pose frames extracted from the video');
      err.code = 'NO_POSE';
      throw err;
    }
  }
  await endStep('extract', { frames: frames.length, reused: !!receipt.reusedFrames });

  // ---- step 3: clean — outlier rejection + One Euro smoothing ----
  await beginStep('clean');
  const clip = deps.buildClip(frames, { extraction: extractionReport });
  receipt.outlierDropped = (clip.outlierDropped || []).length;
  receipt.meanConfidence = clip.meanConfidence != null ? +clip.meanConfidence.toFixed(3) : null;
  await endStep('clean', { frames: clip.frames, outlierDropped: receipt.outlierDropped, meanConfidence: receipt.meanConfidence });

  // ---- step 4: rig (create Standard 64 + neck fix when there is none) ----
  await beginStep('rig');
  const rigInfo = await deps.ensureRig();
  if (cancelled()) throwCancelledWithFrames();
  receipt.rig = rigInfo;
  await endStep('rig', rigInfo);

  // ---- step 5: Rokoko-style cleanup ----
  await beginStep('cleanup');
  const cleaned = applyCleanupFilters(clip, AUTOGEN_CLEANUP_DEFAULTS);
  let cur = cleaned.clip;
  receipt.cleanup = { applied: cleaned.applied.map((a) => ({ filter: a.filter, changed: a.changed, maxDelta: +a.maxDelta.toFixed(4), window: a.window || null })) };
  await endStep('cleanup', { filters: receipt.cleanup.applied.map((a) => a.filter), changed: receipt.cleanup.applied.reduce((s, a) => s + a.changed, 0) });

  // ---- step 6: auto-trim the still head/tail + seamless loop ----
  await beginStep('trim-loop');
  const trimmed = trimToActiveRange(cur);
  cur = trimmed.clip;
  // The trim re-bases the clip's times to 0, but landmarkFrames still run
  // on the ORIGINAL time base. The similarity check (step 8) poses the
  // clip at landmark times, so it needs the trim range to re-base the
  // landmarks too — record it on the clip (the caller slices/shifts the
  // frames with it; see js/app.js simClipFor).
  if (trimmed.trimmed) {
    cur = { ...cur, autogenTrim: { startSec: trimmed.range.startTime, endSec: trimmed.range.endTime, trimmed: true } };
  }
  const looped = loopCrossfade(cur, 0.5);
  cur = looped.clip;
  receipt.trim = { cutStartSec: +trimmed.cutStartSec.toFixed(2), cutEndSec: +trimmed.cutEndSec.toFixed(2), trimmed: trimmed.trimmed };
  receipt.loop = { crossfadeSec: looped.crossfadeSec, seamBefore: +looped.seamBefore.toFixed(2), seamAfter: +looped.seamAfter.toFixed(2) };
  await endStep('trim-loop', { cutStartSec: receipt.trim.cutStartSec, cutEndSec: receipt.trim.cutEndSec, seamBefore: receipt.loop.seamBefore, seamAfter: receipt.loop.seamAfter });

  // ---- step 7: deformation check, Auto Gen fix loop when it FAILs ----
  await beginStep('deform');
  let deform = await deps.measureDeformation(cur);
  receipt.deformation = deform ? { ...deform, beforeFix: true } : null;
  let fixInfo = null;
  if (deform && !deform.passed) {
    fixInfo = await deps.autoGenFix(cur);
    if (cancelled()) throwCancelledWithFrames();
    deform = await deps.measureDeformation(cur);
    receipt.deformation = deform ? { ...deform, beforeFix: false } : receipt.deformation;
    receipt.fix = fixInfo ? {
      rounds: (fixInfo.rounds || []).map((r) => ({ round: r.round, score: r.score, poses: r.poses, kept: !!r.kept })),
      before: fixInfo.before || null, after: fixInfo.after || null, applied: !!fixInfo.applied,
    } : null;
  }
  await endStep('deform', { p95: deform ? deform.p95 : null, max: deform ? deform.max : null, passed: deform ? deform.passed : null, fixRounds: receipt.fix ? receipt.fix.rounds.length : 0 });

  // ---- step 8: similarity vs the video (reported as measured) ----
  await beginStep('similarity');
  const sim = await deps.checkSimilarity(cur);
  receipt.similarity = sim ? { score: sim.score, status: sim.status, meanErr: sim.meanErr != null ? +sim.meanErr.toFixed(4) : null, p95: sim.p95 != null ? +sim.p95.toFixed(4) : null, reason: sim.reason || null } : null;
  await endStep('similarity', receipt.similarity || {});

  // ---- step 9: receipt + return (the caller saves the clip) ----
  await beginStep('save');
  receipt.finalClip = { frames: cur.frames, duration: +cur.duration.toFixed(2), fps: cur.fps, tracks: cur.tracks.length };
  await endStep('save', { frames: cur.frames });
  return { clip: cur, receipt };
}
