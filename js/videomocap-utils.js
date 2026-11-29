// videomocap-utils.js — pure helpers for the video-mocap pipeline
// (phase M6 expansion). No DOM, no THREE, no network: works in Node +
// the browser, and is unit-tested in test/test-videomocap-expanded.js.
//
// Why this file exists: the real-browser retest on 2026-11-29 (headless
// Chromium + SwiftShader, local mirror of three.js + tasks-vision 1.2.3 +
// pose_landmarker_full) showed the video extraction WORKS but is brutally
// slow on weak GPUs — 0% -> 57% in ~317 s (~1 frame / 7 s at 15 fps, so a
// 10 s video needs ~17 min) — while the UI showed only a bare percentage,
// no ETA, no cancel, no fps/model choice, GPU delegate hard-coded with no
// CPU fallback, and a seek that could hang forever. The user reads that as
// "MediaPipe không load được video". The helpers here (error
// classification, model choice by probe timing, static-frame skipping,
// ETA math, seek timeout) are the pure core of the fix; the browser glue
// lives in js/mediapipe-capture.js and the clip-quality filters in
// js/mediapipe-map.js.

// ---- extraction fps / model options ----
export const FPS_OPTIONS = [5, 10, 15, 24];
export const DEFAULT_VIDEO_FPS = 10; // was 15: on a weak GPU 15 fps costs
// ~50% more detect calls for motion a 10 fps clip already captures; 24 fps
// is only worth it on a fast GPU (the probe below decides the model, the
// user picks the fps — the UI defaults to 10 and says why).
export const MODEL_OPTIONS = ['auto', 'lite', 'full', 'heavy'];
export const DEFAULT_VIDEO_MODEL = 'auto';
// Probe threshold: one detectForVideo call on the first video frame. Under
// 120 ms the GPU is strong enough that the full model is still usable
// (full costs ~1.6x lite per frame); at/above it, lite stays. Measured on
// SwiftShader (software GL): ~7,000 ms -> lite. A mid-range phone GPU
// does a lite frame in ~30-60 ms and a full frame in ~60-120 ms.
export const MODEL_PROBE_MS_THRESHOLD = 120;
export const SEEK_TIMEOUT_MS = 10000; // one seek may not fire 'seeked'
export const SEEK_RETRIES = 1; // retry a timed-out seek once, then skip
export const MAX_MODEL_RETRIES = 3; // model download attempts
export const MODEL_CACHE_NAME = 'mediapipe-pose-models';

// Pick the model from a probe timing (ms for one detectForVideo call).
// Returns 'lite' when the probe is slow, missing or not finite — never
// crash the choice on a bad measurement.
export function chooseModelByProbeMs(ms) {
  if (!Number.isFinite(ms)) return 'lite';
  return ms < MODEL_PROBE_MS_THRESHOLD ? 'full' : 'lite';
}

// ---- detectForVideo timestamps ----
// MediaPipe detectForVideo requires STRICTLY increasing timestamps for
// the LIFETIME of a landmarker instance. The landmarker is cached per
// model, so a counter that restarts at 0 on every extraction makes the
// SECOND extraction in the same page fail with "Packet timestamp mismatch
// on a calculator receiving from stream "norm_rect". Current minimum
// expected timestamp is 37001 but received 1000" (the runtime scales ms
// to µs internally — 37 calls became 37001). Found by the real-browser
// repro 2026-11-29: phase 1 extracted fine, phase 2 died on its first
// probe frame. One module-level counter, shared by video extraction and
// camera capture, never reset.
let detectTs = 0;
export function nextDetectTimestamp() {
  return ++detectTs;
}

// ---- error classification ----
// Errors thrown by the capture pipeline carry a machine-readable `code`
// (see below); anything else is classified from its name/message so the
// UI can show a specific Vietnamese message instead of "cannot load video
// file". Codes (also the i18n suffix under 'videomocap.err.*'):
//   VIDEO_DECODE — the <video> element cannot decode the file (bad codec /
//     corrupt file / browser cannot play this container).
//   SEEK_TIMEOUT — a seek never fired 'seeked' (stuck decoder); the frame
//     is skipped and the run continues — this code only escapes when the
//     FIRST probe seek fails, i.e. the video cannot be read at all.
//   TIMESTAMP — the landmarker got a non-increasing detectForVideo
//     timestamp (a reused landmarker with a restarted counter — fixed by
//     nextDetectTimestamp, this code is the safety net).
//   MODEL_LOAD — the pose model (.task) could not be downloaded (network /
//     CDN down) after retries.
//   WASM_LOAD — the tasks-vision runtime (vision_bundle.mjs / wasm) failed.
//   WEBGL_UNAVAILABLE — neither the GPU nor the CPU delegate could create
//     a landmarker (no WebGL, or the runtime is blocked).
//   NO_POSE — extraction finished but no frame contained a detectable
//     person (bad light, person out of frame, back turned).
//   NETWORK — a fetch failed before it could be classified further.
//   CANCELLED — the user pressed Cancel (not an error; partial frames kept).
//   UNKNOWN — anything else.
export function classifyVideoError(err) {
  const code = err && err.code ? String(err.code) : '';
  const name = err && err.name ? String(err.name) : '';
  const msg = err && err.message ? String(err.message) : String(err || '');
  const hay = `${code} ${name} ${msg}`;
  if (code === 'CANCELLED' || /abort|cancel/i.test(hay)) return { code: 'CANCELLED', detail: msg };
  if (/SEEK_TIMEOUT|seek timed out/i.test(hay)) return { code: 'SEEK_TIMEOUT', detail: msg };
  // Timestamp mismatch (landmarker reused across runs with a restarted
  // counter) — checked BEFORE the WASM pattern: MediaPipe's own stack
  // trace contains "pursuit/wasm/graph_utils.cc", which a bare /wasm/i
  // would misclassify as a runtime-load failure.
  if (/timestamp mismatch|Packet timestamp/i.test(hay)) return { code: 'TIMESTAMP', detail: msg };
  if (/VIDEO_DECODE|cannot load video|cannot decode|NotSupportedError|MEDIA_ERR|video.*(decod|play)/i.test(hay)) return { code: 'VIDEO_DECODE', detail: msg };
  if (/WEBGL|webgl|GPU delegate|delegate.*fail|Failed to create.*[Gg]l|createFromOptions/i.test(hay)) return { code: 'WEBGL_UNAVAILABLE', detail: msg };
  if (/MODEL_LOAD|model.*(load|download|fetch)|\.task/i.test(hay)) return { code: 'MODEL_LOAD', detail: msg };
  if (/vision_bundle|FilesetResolver|forVisionTasks|vision_wasm/i.test(hay)) return { code: 'WASM_LOAD', detail: msg };
  if (/NO_POSE|no pose|no frame.*pose/i.test(hay)) return { code: 'NO_POSE', detail: msg };
  if (/Failed to fetch|NetworkError|Network request failed|ERR_|ECONN|ENOTFOUND|ETIMEDOUT/i.test(hay)) return { code: 'NETWORK', detail: msg };
  return { code: 'UNKNOWN', detail: msg };
}

// ---- static-frame skipping ----
// Mean absolute per-channel difference between two downscaled frames
// (Uint8ClampedArray / Uint8Array / plain arrays of equal length, values
// 0-255). 0 = identical. A mostly-static camera shot of a person standing
// still scores ~0.5-1.5 (sensor noise); a real move scores 5+.
export function frameDifference(a, b) {
  if (!a || !b || a.length !== b.length || a.length === 0) return Infinity;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}
// Skip the Landmarker when the frame barely changed vs the previous
// sampled frame — reuse the previous landmarks (time base stays intact).
// Default threshold 2.0/255: comfortably above camera noise, far below
// any real limb move.
export function shouldSkipFrame(diff, threshold = 2.0) {
  return Number.isFinite(diff) && diff < threshold;
}

// ---- progress / ETA ----
// done/total sampled frames + elapsed ms -> { ratePerSec, etaSec }.
// etaSec is null until at least one frame is done (no division by zero,
// no fake ETA at 0%).
export function estimateEta(done, total, elapsedMs) {
  if (!done || done <= 0 || !Number.isFinite(elapsedMs) || elapsedMs <= 0) {
    return { ratePerSec: 0, etaSec: null };
  }
  const ratePerSec = (done / elapsedMs) * 1000;
  const remaining = Math.max(0, total - done);
  return { ratePerSec, etaSec: ratePerSec > 0 ? remaining / ratePerSec : null };
}

// Race a promise against a timeout. On timeout the error carries
// code 'SEEK_TIMEOUT' (the caller decides whether to retry or skip).
// The wrapped promise is left to settle on its own — it is never
// cancelled, only ignored.
export function promiseWithTimeout(promise, ms, code = 'SEEK_TIMEOUT') {
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`timed out after ${ms} ms`);
      err.code = code;
      reject(err);
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
