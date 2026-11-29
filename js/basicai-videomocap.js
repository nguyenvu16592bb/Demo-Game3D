// basicai-videomocap.js — "Auto Gen — Video → Animation" for the Basic AI
// Studio page: one button turns a chosen mocap video into a finished
// animation clip. Own orchestrator for this page (the Animation tool has
// its own in js/videomocap-autogen.js — this page must not import it).
//
// Same 9-step pipeline, same honest contract: every step reports a real
// measurement; the bar only moves on real progress; the ONLY ETA is the
// extractor's (extraction is the only long step); cancel stops cleanly
// between steps and keeps extracted frames as a draft clip.
//
// deps (injected by js/basicai.js — this module never touches the DOM,
// THREE, or the network itself):
//   source: { videoFile } (extract it) or { landmarkFrames, extraction, name }.
//   probeVideo(file) -> { durationSec, width, height }.
//   extractVideo(file, settings, onProgress, signal) -> { frames, report }.
//   buildClip(frames, { extraction }) -> clip (landmarks -> clip + smoothing).
//   ensureRig() -> { created, neckFixed, profile, joints }.
//   measureDeformation(clip) -> { p95, max, passed } | null.
//   autoGenFix(clip) -> { rounds, before, after, applied }.
//   checkSimilarity(clip) -> scoreVideoSimilarity result | null.
//   signal: AbortSignal.
// onStep({ id, stepIndex, stepCount, detail, progress, stepFrac,
// elapsedMs, stepEtaSec, totalEtaSec }) fires at the START of every step
// (progress = the step's start %) and at its END (progress = the step's
// end %, detail = the step's measured numbers), plus live during
// extraction. Returns { clip, receipt }; throws with code 'CANCELLED' on
// cancel (the error carries partialFrames + extraction when the video was
// already extracted, so the caller can save a draft clip).
import { applyCleanupFilters } from './cleanup-filters.js';
import { trimClip } from './clip-edit.js';

// ---------- step 1: auto settings ----------
// Short video -> high fps (more detail per second matters); long video ->
// low fps (the motion does not need 15 samples/sec and each detect costs
// ~100+ ms on a weak machine). Model stays 'auto' — the extractor probes
// the first frame with lite and upgrades only on a fast GPU.
export function chooseAutoSettings(durationSec) {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return { fps: 10, model: 'auto', reason: 'unknown-duration' };
  }
  if (durationSec <= 8) return { fps: 15, model: 'auto', reason: 'short' };
  if (durationSec <= 20) return { fps: 10, model: 'auto', reason: 'medium' };
  return { fps: 5, model: 'auto', reason: 'long' };
}

// Cleanup defaults (Rokoko-style, all four on): a video clip is expected
// to have root drift, hips bob, knee pops and detector jitter. The
// receipt records exactly which filters ran.
export const BASICAI_CLEANUP_DEFAULTS = {
  rootLock: true, footLock: true,
  kneePop: true, kneePopStrength: 0.5,
  smoothing: true, smoothingStrength: 0.5,
};

// ---------- step 6: motion energy / auto-trim ----------
// Largest absolute rotation change (degrees) across all rotation tracks
// in one frame interval. Max, not mean: one waving arm must count as
// motion even when the rest of the body stands still.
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

export const ACTIVE_ENERGY_THRESHOLD_DEG = 1.0;

function firstTrackTimes(clip) {
  const tr = (clip.tracks || []).find((t) => t.times && t.times.length);
  return tr ? [...tr.times] : [];
}

// First/last "moving" frame. Returns the active range plus how many
// seconds would be cut at each end. Nothing is cut when the clip never
// moves, moves everywhere, or the active range would leave < 1 s.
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
  if (first < 0) return none;
  const startTime = times[first] ?? 0;
  const endTime = times[Math.min(last + 1, times.length - 1)] ?? duration;
  if (endTime - startTime < 1) return none;
  const cutStartSec = Math.max(0, startTime);
  const cutEndSec = Math.max(0, duration - endTime);
  if (cutStartSec <= 0.001 && cutEndSec <= 0.001) return { ...none, startIndex: first, endIndex: last + 1, startTime, endTime };
  return { startIndex: first, endIndex: last + 1, startTime, endTime, cutStartSec, cutEndSec, trimmed: true, threshold, energies };
}

export function trimToActiveRange(clip, opts = {}) {
  const range = findActiveRange(clip, opts);
  if (!range.trimmed) return { clip, cutStartSec: 0, cutEndSec: 0, trimmed: false, range };
  const res = trimClip(clip, range.startTime, range.endTime);
  if (!res.ok) return { clip, cutStartSec: 0, cutEndSec: 0, trimmed: false, range, reason: res.reason };
  return { clip: res.clip, cutStartSec: range.cutStartSec, cutEndSec: range.cutEndSec, trimmed: true, range };
}

// ---------- step 6: loop seam ----------
// Angular difference wrapped to [-180, 180]: +179 deg and -179 deg are
// 2 deg apart, not 358 — without this a track crossing the wrap would
// overstate the visible loop jump.
function wrapAngleDiff(d) {
  return ((d + 180) % 360 + 360) % 360 - 180;
}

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

// Blend the tail toward the START pose over the last `crossfadeSec`
// seconds, so the last frame equals the first and the seam becomes ~0.
// Capped at 1 s and at a quarter of the duration (the tail motion is
// genuinely pulled toward the start pose — keep the cost small).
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
      return v + a * wrapAngleDiff(tr.values[0] - v);
    });
    return { ...tr, times: [...tr.times], values };
  });
  const out = { ...clip, tracks, loop: true };
  return { clip: out, seamBefore, seamAfter: seamError(out), crossfadeSec: x };
}

// ---------- progress ----------
// Each step owns a fixed share of the bar. Extraction owns almost half —
// it is the only step that takes minutes on a weak machine; the rest are
// seconds each. The bar only moves on REAL progress: extraction reports
// its measured frac; every other step reports its start when it begins
// and its end when it finishes.
export const BASICAI_VIDEOMOCAP_STEPS = [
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
export const BASICAI_VIDEOMOCAP_STEP_COUNT = BASICAI_VIDEOMOCAP_STEPS.length;

export function formatElapsed(totalSec) {
  const s = Math.max(0, Math.floor(totalSec || 0));
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s`;
}

// Compact landmark frames (stored on a clip) back to the {time, world,
// image} shape landmarksToClip takes, so an extracted clip can re-run the
// pipeline without re-extracting the video.
export function expandLandmarkFrames(compactFrames) {
  if (!compactFrames || !compactFrames.length) return [];
  return compactFrames.map((f) => ({
    time: f.time,
    world: (f.world || []).map((lm) => ({ x: lm[0], y: lm[1], z: lm[2], visibility: lm[3] == null ? 1 : lm[3] })),
    image: f.image ? f.image.map((lm) => ({ x: lm[0], y: lm[1], z: lm[2], visibility: lm[3] == null ? 1 : lm[3] })) : null,
  }));
}

const tick = () => new Promise((r) => setTimeout(r, 0));

// ---------- the orchestrator ----------
export async function runVideoMocapAutoGen(deps, onStep = () => {}) {
  const signal = deps.signal || null;
  const startedAt = Date.now();
  const elapsedMs = () => Date.now() - startedAt;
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
  const rangeOf = (id) => BASICAI_VIDEOMOCAP_STEPS.find((s) => s.id === id) || { start: 0, end: 0 };
  const indexOf = (id) => BASICAI_VIDEOMOCAP_STEPS.findIndex((s) => s.id === id) + 1;
  const beginStep = async (id) => {
    if (cancelled()) throwCancelledWithFrames();
    await tick();
    const r = rangeOf(id);
    onStep({ id, stepIndex: indexOf(id), stepCount: BASICAI_VIDEOMOCAP_STEP_COUNT, detail: {}, progress: r.start, stepFrac: 0, elapsedMs: elapsedMs(), stepEtaSec: null, totalEtaSec: null });
  };
  const endStep = async (id, detail) => {
    if (cancelled()) throwCancelledWithFrames();
    await tick();
    const r = rangeOf(id);
    onStep({ id, stepIndex: indexOf(id), stepCount: BASICAI_VIDEOMOCAP_STEP_COUNT, detail, progress: r.end, stepFrac: 1, elapsedMs: elapsedMs(), stepEtaSec: null, totalEtaSec: null });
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
      const eta = detail && detail.etaSec != null ? detail.etaSec : null;
      onStep({ id: 'extract', stepIndex: 2, stepCount: BASICAI_VIDEOMOCAP_STEP_COUNT, detail: { frac, ...detail }, progress: 0.02 + 0.48 * (frac || 0), stepFrac: frac || 0, elapsedMs: elapsedMs(), stepEtaSec: eta, totalEtaSec: eta });
    }, signal);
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
  const cleaned = applyCleanupFilters(clip, BASICAI_CLEANUP_DEFAULTS);
  let cur = cleaned.clip;
  receipt.cleanup = { applied: cleaned.applied.map((a) => ({ filter: a.filter, changed: a.changed, maxDelta: +a.maxDelta.toFixed(4), window: a.window || null })) };
  await endStep('cleanup', { filters: receipt.cleanup.applied.map((a) => a.filter), changed: receipt.cleanup.applied.reduce((s, a) => s + a.changed, 0) });

  // ---- step 6: auto-trim the still head/tail + seamless loop ----
  await beginStep('trim-loop');
  const trimmed = trimToActiveRange(cur);
  cur = trimmed.clip;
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
