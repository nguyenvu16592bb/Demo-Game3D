// mediapipe-capture.js — browser-only MediaPipe Pose Landmarker capture
// (phase M3, expanded in the M6 video-mocap expansion). Loads
// @mediapipe/tasks-vision from the CDN at runtime via a dynamic import, so
// a failed CDN/model load is a catchable error, not a broken page.
// Everything runs LOCAL in the browser: the camera stream and the video
// file never leave the device, nothing is uploaded.
// Version + model URLs come from js/mediapipe-map.js (single source of
// truth: tasks-vision 1.2.3, pose_landmarker lite/full/heavy).
// This module cannot run in Node (needs getUserMedia + WebGL + DOM) — the
// pure mapping it feeds (landmarks -> clip) is in js/mediapipe-map.js and
// the pure pipeline helpers (error codes, model choice, frame diff, ETA)
// are in js/videomocap-utils.js; both are tested in Node.
//
// What the expansion fixed (real-browser retest 2026-11-29: headless
// Chromium + SwiftShader, local mirror — extraction WORKED but took
// ~1 frame / 7 s at 15 fps, i.e. ~17 min for a 10 s video, while the UI
// showed only a bare %, no ETA, no cancel, GPU delegate hard-coded with
// no CPU fallback, and a seek that could hang forever):
//   - GPU -> CPU delegate fallback (the delegate actually used is reported).
//   - Model download with % progress + up to 3 retries + Cache Storage
//     (re-runs skip the ~9 MB download; falls back to plain fetch when
//     Cache Storage is unavailable).
//   - Early decode check: the video must prove it can seek its first
//     frame BEFORE the model is downloaded.
//   - Auto model: probe the first frame with lite; under 120 ms the GPU
//     is strong enough for full, otherwise lite stays (see
//     chooseModelByProbeMs in js/videomocap-utils.js).
//   - Seek timeout (10 s) + 1 retry, then the frame is skipped and counted
//     instead of hanging the whole run.
//   - Static-frame skipping: a 64x36 pixel diff; a barely-changed frame
//     reuses the previous landmarks instead of a ~7 s detect call.
//   - Cancel via AbortSignal: the run stops, partial frames are kept and
//     can be saved as a draft clip.
//   - Detailed progress: frame x/y, real rate, ETA, model + delegate.

import { TASKS_VISION_CDN, POSE_MODEL_URLS, POSE_MODEL_URL, mediapipeToCharacterSpace } from './mediapipe-map.js';
import { DEFAULT_VIDEO_FPS, MAX_MODEL_RETRIES, MODEL_CACHE_NAME, MODEL_PROBE_MS_THRESHOLD, SEEK_TIMEOUT_MS, SEEK_RETRIES, chooseModelByProbeMs, frameDifference, shouldSkipFrame, estimateEta, promiseWithTimeout, nextDetectTimestamp } from './videomocap-utils.js';

const CAPTURE_FPS = 15;

// Per-model landmarker cache: model -> { promise, info }.
// info: { model, delegate, fromCache, bytes } — read via getLandmarkerInfo.
const landmarkerByModel = new Map();

// Download the .task model with progress + retries + Cache Storage.
// Returns { blobUrl, fromCache, bytes }. The blob URL is passed to
// createFromOptions (the WASM fetches it same-origin), so a cached model
// costs no network on later runs. Throws with code 'MODEL_LOAD'.
async function fetchModelBytes(url, onProgress) {
  try {
    const cache = await caches.open(MODEL_CACHE_NAME);
    const hit = await cache.match(url);
    if (hit) {
      const buf = await hit.arrayBuffer();
      if (buf.byteLength > 0) {
        return { blobUrl: URL.createObjectURL(new Blob([buf])), fromCache: true, bytes: buf.byteLength };
      }
    }
  } catch (_) {
    // Cache Storage unavailable (private mode, non-secure context) — plain
    // fetch below; the run still works, it just re-downloads each time.
  }
  let lastErr = null;
  for (let attempt = 1; attempt <= MAX_MODEL_RETRIES; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`model download HTTP ${res.status}`);
      const total = Number(res.headers.get('content-length')) || 0;
      let buf;
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const chunks = [];
        let received = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          received += value.length;
          if (onProgress) onProgress(total ? received / total : null, received);
        }
        const all = new Uint8Array(received);
        let off = 0;
        for (const c of chunks) { all.set(c, off); off += c.length; }
        buf = all.buffer;
      } else {
        buf = await res.arrayBuffer();
        if (onProgress) onProgress(1, buf.byteLength);
      }
      try {
        const cache = await caches.open(MODEL_CACHE_NAME);
        await cache.put(url, new Response(buf.slice(0)));
      } catch (_) { /* quota / private mode — next run re-downloads */ }
      return { blobUrl: URL.createObjectURL(new Blob([buf])), fromCache: false, bytes: buf.byteLength };
    } catch (err) {
      lastErr = err;
      if (attempt < MAX_MODEL_RETRIES) await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
  const err = new Error(`model download failed after ${MAX_MODEL_RETRIES} attempts: ${lastErr ? lastErr.message : 'unknown'}`);
  err.code = 'MODEL_LOAD';
  throw err;
}

// Create one landmarker, GPU first, CPU as fallback. Each attempt gets a
// 60 s creation timeout (a stuck WebGL context used to hang the load
// forever). Throws with code 'WEBGL_UNAVAILABLE' when both fail.
async function createLandmarker(vision, fileset, modelUrl, onModelProgress) {
  const { blobUrl, fromCache, bytes } = await fetchModelBytes(modelUrl, onModelProgress);
  let lastErr = null;
  for (const delegate of ['GPU', 'CPU']) {
    try {
      const landmarker = await promiseWithTimeout(
        vision.PoseLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: blobUrl, delegate },
          runningMode: 'VIDEO',
          numPoses: 1,
        }),
        60000,
        'WEBGL_UNAVAILABLE',
      );
      return { landmarker, delegate, fromCache, bytes };
    } catch (err) {
      lastErr = err;
    }
  }
  const err = new Error(`cannot create Pose Landmarker (GPU + CPU delegates failed): ${lastErr ? lastErr.message : 'unknown'}`);
  err.code = 'WEBGL_UNAVAILABLE';
  throw err;
}

// Load (once per model) the Pose Landmarker. Options: { model: 'lite' |
// 'full' | 'heavy' (default 'full'), onModelProgress(frac|null, bytes) }.
// Rejects with a classified error (code MODEL_LOAD / WASM_LOAD /
// WEBGL_UNAVAILABLE — see classifyVideoError in js/videomocap-utils.js).
// The returned landmarker carries __videomocapInfo { model, delegate,
// fromCache, bytes }.
export function loadPoseLandmarker({ model = 'full', onModelProgress = null } = {}) {
  const key = POSE_MODEL_URLS[model] ? model : 'full';
  if (!landmarkerByModel.has(key)) {
    const entry = { info: null };
    entry.promise = (async () => {
      let vision;
      try {
        vision = await import(`${TASKS_VISION_CDN}/vision_bundle.mjs`);
      } catch (err) {
        const e = new Error(`cannot load tasks-vision runtime: ${err.message}`);
        e.code = 'WASM_LOAD';
        throw e;
      }
      let fileset;
      try {
        fileset = await vision.FilesetResolver.forVisionTasks(`${TASKS_VISION_CDN}/wasm`);
      } catch (err) {
        const e = new Error(`cannot load tasks-vision wasm: ${err.message}`);
        e.code = 'WASM_LOAD';
        throw e;
      }
      const modelUrl = POSE_MODEL_URLS[key] || POSE_MODEL_URL;
      const created = await createLandmarker(vision, fileset, modelUrl, onModelProgress);
      entry.info = { model: key, delegate: created.delegate, fromCache: created.fromCache, bytes: created.bytes };
      created.landmarker.__videomocapInfo = entry.info;
      return created.landmarker;
    })().catch((err) => { landmarkerByModel.delete(key); throw err; });
    landmarkerByModel.set(key, entry);
  }
  return landmarkerByModel.get(key).promise;
}

export function getLandmarkerInfo(model = 'full') {
  const e = landmarkerByModel.get(model);
  return e ? e.info : null;
}

// Dispose a cached landmarker (used when the auto probe upgrades lite ->
// full). The next load re-creates it (the model bytes come from cache).
export function closeLandmarker(model) {
  const e = landmarkerByModel.get(model);
  if (!e) return;
  landmarkerByModel.delete(model);
  e.promise.then((lm) => { try { lm.close(); } catch (_) { /* already closed */ } }).catch(() => {});
}

// Seek with a timeout + retries. Resolves immediately when already at
// the target (setting currentTime to the same value fires no 'seeked').
// Throws SEEK_TIMEOUT (after retries) or VIDEO_DECODE (error event).
async function seekTo(video, target, duration, timeoutMs = SEEK_TIMEOUT_MS, retries = SEEK_RETRIES) {
  const t = Math.min(target, Math.max(0, duration - 0.01));
  if (Math.abs(video.currentTime - t) < 0.001) return;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      await promiseWithTimeout(new Promise((res, rej) => {
        const onSeeked = () => { video.removeEventListener('seeked', onSeeked); video.removeEventListener('error', onErr); res(); };
        const onErr = () => {
          video.removeEventListener('seeked', onSeeked); video.removeEventListener('error', onErr);
          rej(Object.assign(new Error('video seek error'), { code: 'VIDEO_DECODE' }));
        };
        video.addEventListener('seeked', onSeeked);
        video.addEventListener('error', onErr);
        video.currentTime = t;
      }), timeoutMs, 'SEEK_TIMEOUT');
      return;
    } catch (err) {
      if (attempt === retries) throw err;
    }
  }
}

// Record from the camera into videoEl. onFrame({ time, world, image }) is
// called ~15x per second while a pose is detected; time is seconds since
// the recording started. Returns a controller with stop() (stops the
// camera tracks and the detection loop).
export async function startCameraCapture(videoEl, onFrame, { fps = CAPTURE_FPS } = {}) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 1280 }, height: { ideal: 720 } },
    audio: false,
  });
  videoEl.srcObject = stream;
  await videoEl.play();
  const landmarker = await loadPoseLandmarker();
  const startTime = performance.now();
  let stopped = false;
  let lastTs = 0;
  const interval = 1000 / fps;
  let rafId = 0;
  const loop = () => {
    if (stopped) return;
    rafId = requestAnimationFrame(loop);
    const now = performance.now();
    if (now - lastTs < interval) return;
    lastTs = now;
    if (videoEl.readyState < 2) return;
    // Shared monotonic counter (js/videomocap-utils.js): the landmarker is
    // cached, so timestamps must keep increasing across runs, not restart.
    const res = landmarker.detectForVideo(videoEl, nextDetectTimestamp());
    if (res.worldLandmarks && res.worldLandmarks.length && res.landmarks && res.landmarks.length) {
      // World landmarks are converted to character space (y-up, facing +Z);
      // image landmarks stay in image space (used as-is by the M6 check).
      onFrame({ time: (now - startTime) / 1000, world: mediapipeToCharacterSpace(res.worldLandmarks[0]), image: res.landmarks[0] });
    }
  };
  rafId = requestAnimationFrame(loop);
  return {
    stop() {
      stopped = true;
      cancelAnimationFrame(rafId);
      stream.getTracks().forEach((t) => t.stop());
      videoEl.srcObject = null;
    },
  };
}

// Extract poses from a video file: seek through it at `fps` frames per
// second and run the landmarker on each sampled frame. The video is never
// uploaded: it is decoded locally in a <video> element and the landmarker
// runs on each sampled frame. Returns { frames, report } — frames are
// [{ time, world, image }] (frames where no pose was detected are skipped,
// so the returned times may have gaps); report is the extraction receipt
// (model, delegate, probeMs, fromCache, sampled, withPose, skippedStatic,
// seekFailed, noPose, durationSec, wallMs, avgDetectMs).
// Options:
//   fps (default 10 — was 15; 15 fps costs ~50% more detect calls for
//     motion a 10 fps clip already captures),
//   model 'auto' | 'lite' | 'full' | 'heavy' (default 'auto': probe the
//     first frame with lite, upgrade to full when the GPU is fast),
//   startTime / endTime (seconds; M6/Viggle "Trim video" — clip times
//     start at 0 at startTime),
//   seekTimeoutMs / seekRetries, skipStatic / staticThreshold (reuse the
//     previous landmarks when the 64x36 frame barely changed),
//   signal (AbortSignal — cancel; the error carries .partialFrames),
//   onProgress(frac, detail) — detail: { stage, model, delegate, sampled,
//     total, withPose, skippedStatic, seekFailed, noPose, elapsedMs,
//     etaSec, ratePerSec, modelFrac }.
export async function extractFromVideoFile(file, onProgress, {
  fps = DEFAULT_VIDEO_FPS, model = 'auto', startTime = 0, endTime = null,
  seekTimeoutMs = SEEK_TIMEOUT_MS, seekRetries = SEEK_RETRIES,
  skipStatic = true, staticThreshold = 2.0, signal = null, onFrame = null,
} = {}) {
  const tStart = performance.now();
  const report = {
    model: null, delegate: null, probeMs: null, fromCache: null,
    fps, sampled: 0, withPose: 0, skippedStatic: 0, seekFailed: 0, noPose: 0,
    durationSec: 0, wallMs: 0, avgDetectMs: null,
  };
  const frames = [];
  const throwCancelled = () => {
    const err = new Error('extraction cancelled by user');
    err.code = 'CANCELLED';
    err.partialFrames = frames;
    throw err;
  };
  const progress = (frac, detail) => { if (onProgress) onProgress(frac, detail); };
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  // Static-frame skip: a 64x36 downscale is enough to tell "the person
  // barely moved" from "a limb moved", and costs ~0.1 ms per frame.
  const diffCanvas = document.createElement('canvas');
  diffCanvas.width = 64;
  diffCanvas.height = 36;
  const diffCtx = diffCanvas.getContext('2d', { willReadFrequently: true });
  try {
    // ---- early decode check: the video must prove it can be read BEFORE
    // the ~9 MB model is downloaded (a bad codec used to fail only after
    // the download, looking like a MediaPipe failure). ----
    await promiseWithTimeout(new Promise((res, rej) => {
      video.onloadedmetadata = res;
      video.onerror = () => rej(Object.assign(new Error('cannot load video file'), { code: 'VIDEO_DECODE' }));
    }), 15000, 'VIDEO_DECODE');
    const duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0 || !video.videoWidth) {
      const err = new Error('video has no playable duration/size');
      err.code = 'VIDEO_DECODE';
      throw err;
    }
    const t0 = Math.max(0, Math.min(startTime || 0, duration));
    const t1 = endTime == null ? duration : Math.max(t0, Math.min(endTime, duration));
    report.durationSec = t1 - t0;
    const step = 1 / fps;
    const total = Math.max(1, Math.floor((t1 - t0) * fps) + 1);
    // Probe seek: the first sampled frame must be seekable before we
    // spend time on the model. A failure here means the video cannot be
    // read at all (not a MediaPipe problem).
    await seekTo(video, t0, duration, seekTimeoutMs, seekRetries);

    // ---- model ----
    let landmarker;
    let probeRes = null; // probe detection is reused as the first frame
    const modelProgress = (frac) => progress(0, { stage: 'model', model: model === 'auto' ? 'lite' : model, modelFrac: frac });
    if (model === 'auto') {
      const lite = await loadPoseLandmarker({ model: 'lite', onModelProgress: (f) => modelProgress(f) });
      if (signal && signal.aborted) throwCancelled();
      const p0 = performance.now();
      probeRes = lite.detectForVideo(video, nextDetectTimestamp());
      const probeMs = performance.now() - p0;
      report.probeMs = probeMs;
      if (chooseModelByProbeMs(probeMs) === 'full') {
        closeLandmarker('lite');
        landmarker = await loadPoseLandmarker({ model: 'full', onModelProgress: (f) => progress(0, { stage: 'model', model: 'full', modelFrac: f }) });
        report.model = 'full';
      } else {
        landmarker = lite;
        report.model = 'lite';
      }
    } else {
      landmarker = await loadPoseLandmarker({ model, onModelProgress: (f) => modelProgress(f) });
      report.model = POSE_MODEL_URLS[model] ? model : 'full';
    }
    const info = getLandmarkerInfo(report.model);
    report.delegate = info ? info.delegate : null;
    report.fromCache = info ? info.fromCache : null;

    // ---- sample loop ----
    let prevPixels = null;
    let prevFrame = null;
    let detectMsTotal = 0, detectCount = 0;
    for (let t = t0; t < t1; t += step) {
      if (signal && signal.aborted) throwCancelled();
      const sampleTime = t - t0;
      try {
        await seekTo(video, t, duration, seekTimeoutMs, seekRetries);
      } catch (err) {
        // A stuck frame is skipped and counted — the run continues.
        report.seekFailed++;
        report.sampled++;
        continue;
      }
      if (signal && signal.aborted) throwCancelled();
      report.sampled++;
      // Static skip: same pixels as the previous sample -> reuse its
      // landmarks (the time base stays intact, no ~7 s detect call).
      let pixels = null;
      if (skipStatic && diffCtx) {
        try {
          diffCtx.drawImage(video, 0, 0, 64, 36);
          pixels = diffCtx.getImageData(0, 0, 64, 36).data;
        } catch (_) { pixels = null; }
      }
      const diff = pixels && prevPixels ? frameDifference(pixels, prevPixels) : Infinity;
      if (pixels) prevPixels = pixels;
      let pushed = null;
      if (skipStatic && prevFrame && shouldSkipFrame(diff, staticThreshold)) {
        pushed = { time: sampleTime, world: prevFrame.world, image: prevFrame.image };
        frames.push(pushed);
        report.skippedStatic++;
        report.withPose++;
      } else {
        let res = null;
        if (probeRes && report.sampled === 1) {
          res = probeRes; // the auto-probe detection IS the first frame
          probeRes = null;
        } else {
          const d0 = performance.now();
          res = landmarker.detectForVideo(video, nextDetectTimestamp());
          detectMsTotal += performance.now() - d0;
          detectCount++;
        }
        if (res.worldLandmarks && res.worldLandmarks.length && res.landmarks && res.landmarks.length) {
          pushed = {
            time: sampleTime,
            world: mediapipeToCharacterSpace(res.worldLandmarks[0]),
            image: res.landmarks[0],
          };
          frames.push(pushed);
          prevFrame = pushed;
          report.withPose++;
        } else {
          report.noPose++;
        }
      }
      if (onFrame) onFrame(pushed, report);
      const elapsedMs = performance.now() - tStart;
      const { ratePerSec, etaSec } = estimateEta(report.sampled, total, elapsedMs);
      progress(Math.min(1, (t - t0) / Math.max(1e-6, t1 - t0)), {
        stage: 'extract', model: report.model, delegate: report.delegate,
        sampled: report.sampled, total, withPose: report.withPose,
        skippedStatic: report.skippedStatic, seekFailed: report.seekFailed,
        noPose: report.noPose, elapsedMs, etaSec, ratePerSec,
      });
    }
    report.wallMs = performance.now() - tStart;
    report.avgDetectMs = detectCount ? detectMsTotal / detectCount : null;
    return { frames, report };
  } finally {
    try { video.pause(); } catch (_) { /* already stopped */ }
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}
