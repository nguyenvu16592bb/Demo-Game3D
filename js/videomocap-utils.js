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

// ---- real-person gate ("ảo giác im lặng") ----
// VIDEOMOCAP-ALLPAGES 2026-12-01: MediaPipe trả landmark trên video VẼ mà
// KHÔNG báo NO_POSE — c226 (chibi vẽ đứng nghiêng) audit 0 cờ nhưng xương
// ảo (chân khỏi khung, tay chìm trong áo). Cổng này kết hợp 4 tín hiệu đo
// được trên landmark (presence + độ dài đường hông + nghiêng hông + nghiêng
// vai) và, khi caller có audit khớp, thêm tỉ lệ frame cờ khớp. Ngưỡng hiệu
// chuẩn từ số đo thật (extract/summary.json + hip_tilt.json, 8 video):
//   presence (full): thật 0,996–0,999 · c226 0,884 · 0d62 0,914;
//     lite trình duyệt: walk thật 0,830 · c226 0,531.
//   đường hông (m, world thô): thật 0,206–0,234 · c226 0,168 · 0d62 0,223.
//     NHƯNG model lite trong trình duyệt đo THẤP HƠN NHIỀU trên cùng video:
//     múa gậy 4e8b: full 0,234 · Python lite 0,215 · trình duyệt lite
//     (probe 20 frame) 0,200 · chạy đủ trang 101 frame @10fps 0,140 (!).
//     Chênh lệch full-trang tới 0,094 m trên CÙNG video/model — xem
//     REPORT fix2: số 0,140 chưa tái hiện được bằng probe độc lập
//     (Python lite 0,215; trình duyệt lite 0,199–0,200), có thể do
//     delegate GPU/SwiftShader hoặc lấy mẫu; ngưỡng mới phải chứa cả
//     0,140 để không chặn nhầm video thật.
//   hipRatio = đường hông / chiều cao (mũi–giữa 2 mắt cá): thật 0,169–0,171
//     · c226 0,138 · 0d62 0,198 (chibi lùn nên tỉ lệ này CAO — không bắt
//     được 0d62, nó bị bắt bằng presence + tỉ lệ cờ khớp).
//     Múa gậy 4e8b: full 0,171 · Python lite 0,159 · trình duyệt lite
//     0,137–0,139 · chạy đủ trang 0,115 — THẤP HƠN c226 (0,138):
//     hipRatio KHÔNG phân biệt được video này với chibi; chỉ giữ làm
//     tín hiệu chặn trường hợp cực đoan (xem ngưỡng mới).
//   nghiêng hông: thật 1,3–4,0° · c226 18,2°. Nghiêng vai: thật 1,5–3,7°
//     · c226 28,0°. (Video quay ngang KHÔNG làm nghiêng hông ~40° — xem
//     hip_tilt.json: góc quay hiện ở thành phần sâu hip_line_z, không ở đây.)
//   tỉ lệ frame cờ khớp: thật 0–0,067 · 0d62 27/96 = 0,28.
// HIỆU CHỈNH fix2 (team1, 2026-12-03): hạ ngưỡng hông vì (1) lite đo thấp
// hơn full tới ~0,09 m trên cùng video thật, (2) đường hông và hipRatio
// là CÙNG một phép đo (ratio = line/height) nên đếm thành 2 fail riêng
// là đếm trùng — video thật chỉ vì 1 phép đo thấp mà thành not-real.
// Ngưỡng mới chứa cả 2 video thật ở MỌI cách đo (thấp nhất: múa gậy
// chạy đủ trang 0,140 m / 0,115); c226 VẪN not-real nhờ 2 fail nghiêng
// (hông 18,2° + vai 28,0°), không nhờ hông nữa — xem test gate.
// Verdict: 'not-real' khi ≥2 fail, hoặc 1 fail + ≥2 warn; 'suspect' khi
// 1 fail hoặc ≥2 warn; còn lại 'real'. 'not-real' CHẶN xuất (xem
// landmarksToClip + trang studio); 'suspect' chỉ cảnh báo + ghi cờ.
// Không dùng 1 tín hiệu đơn lẻ: presence lite của video thật (0,830) thấp
// hơn presence full của c226 (0,884) — chỉ tổ hợp mới phân biệt được.
export const REAL_PERSON_GATE = {
  presenceFail: 0.70, presenceWarn: 0.95,
  hipLineLenFailM: 0.120, hipLineLenWarnM: 0.135,
  hipRatioFail: 0.100, hipRatioWarn: 0.110,
  hipTiltFailDeg: 12, hipTiltWarnDeg: 8,
  shoulderTiltFailDeg: 15, shoulderTiltWarnDeg: 10,
  jointFlagRateFail: 0.35, jointFlagRateWarn: 0.15,
};

function medianOf(values) {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return NaN;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

// Median các chỉ số cổng trên dãy frame landmark.
// frames: [{ world: [{x,y,z,visibility} x33] }] — không gian nào cũng được:
// độ dài và |nghiêng| bất biến dưới phép lật (x,-y,-z) của
// mediapipeToCharacterSpace. Trả null khi < 2 frame hoặc thiếu landmark.
// heightM = |mũi − giữa 2 mắt cá| (trung vị) — ngắn hơn chiều cao thật
// (~x0,88) vì mũi không phải đỉnh đầu, mắt cá không phải lòng bàn chân;
// ngưỡng hipRatio hiệu chuẩn theo đúng định nghĩa này, đừng đổi nghĩa.
export function computeRealPersonStats(frames) {
  if (!Array.isArray(frames) || frames.length < 2) return null;
  const presence = [], hipLen = [], height = [], hipTilt = [], shoulderTilt = [];
  for (const f of frames) {
    const lm = f && (f.world || f.landmarks || f);
    if (!Array.isArray(lm) || lm.length < 33) continue;
    const p = (i) => [lm[i].x, lm[i].y, lm[i].z];
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const tiltDeg = (a, b) => {
      const d = dist(a, b);
      return d < 1e-9 ? 0 : Math.asin(Math.min(1, Math.abs(a[1] - b[1]) / d)) * 180 / Math.PI;
    };
    let vis = 0;
    for (const l of lm) vis += (l.visibility == null ? 1 : l.visibility);
    presence.push(vis / lm.length);
    hipLen.push(dist(p(23), p(24)));
    const ankleMid = [(p(27)[0] + p(28)[0]) / 2, (p(27)[1] + p(28)[1]) / 2, (p(27)[2] + p(28)[2]) / 2];
    height.push(dist(p(0), ankleMid));
    hipTilt.push(tiltDeg(p(23), p(24)));
    shoulderTilt.push(tiltDeg(p(11), p(12)));
  }
  if (presence.length < 2) return null;
  const hipLineLenM = medianOf(hipLen);
  const heightM = medianOf(height);
  return {
    frames: presence.length,
    // presence = TRUNG BÌNH (không phải trung vị) của mean-visibility từng
    // frame — khớp định nghĩa của builder 1 (mean_presence): 0d62 trung vị
    // là 0,989 nhưng trung bình chỉ 0,914 (một số frame visibility sụt
    // mạnh); dùng trung vị sẽ bỏ qua đúng tín hiệu đó.
    presence: presence.reduce((a, b) => a + b, 0) / presence.length,
    hipLineLenM,
    heightM,
    hipRatio: Number.isFinite(hipLineLenM) && Number.isFinite(heightM) && heightM > 0
      ? hipLineLenM / heightM : NaN,
    hipTiltDeg: medianOf(hipTilt),
    shoulderTiltDeg: medianOf(shoulderTilt),
  };
}

// Chấm verdict từ stats (kết quả computeRealPersonStats, hoặc object tay
// với cùng các trường — test dùng dạng này cho video không còn landmark thô).
// jointFlagRate: tỉ lệ frame có ≥1 cờ khớp (từ auditFrames), 0–1; null/NaN
// thì bỏ phiếu này (cổng vẫn chạy với 4 tín hiệu landmark).
export function assessRealPerson(stats, { jointFlagRate = null } = {}) {
  const G = REAL_PERSON_GATE;
  if (!stats || typeof stats !== 'object') {
    return { verdict: 'unknown', blockExport: false, warnExport: false, fails: 0, warns: 0, reasons: ['no-stats'], stats: null };
  }
  const votes = [];
  const vote = (signal, value, fail, warn, worseWhenHigh) => {
    if (!Number.isFinite(value)) return;
    if (worseWhenHigh ? value > fail : value < fail) votes.push({ signal, level: 'fail', value });
    else if (worseWhenHigh ? value > warn : value < warn) votes.push({ signal, level: 'warn', value });
  };
  vote('low-presence', stats.presence, G.presenceFail, G.presenceWarn, false);
  vote('short-hip-line', stats.hipLineLenM, G.hipLineLenFailM, G.hipLineLenWarnM, false);
  vote('narrow-hip-ratio', stats.hipRatio, G.hipRatioFail, G.hipRatioWarn, false);
  vote('hip-tilt', stats.hipTiltDeg, G.hipTiltFailDeg, G.hipTiltWarnDeg, true);
  vote('shoulder-tilt', stats.shoulderTiltDeg, G.shoulderTiltFailDeg, G.shoulderTiltWarnDeg, true);
  if (Number.isFinite(jointFlagRate)) {
    vote('joint-flags', jointFlagRate, G.jointFlagRateFail, G.jointFlagRateWarn, true);
  }
  const fails = votes.filter((v) => v.level === 'fail').length;
  const warns = votes.filter((v) => v.level === 'warn').length;
  const verdict = (fails >= 2 || (fails >= 1 && warns >= 2)) ? 'not-real'
    : (fails === 1 || warns >= 2) ? 'suspect' : 'real';
  return {
    verdict,
    blockExport: verdict === 'not-real',
    warnExport: verdict === 'suspect',
    fails, warns,
    reasons: votes.map((v) => `${v.level}:${v.signal}`),
    stats,
    jointFlagRate: Number.isFinite(jointFlagRate) ? jointFlagRate : null,
  };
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
