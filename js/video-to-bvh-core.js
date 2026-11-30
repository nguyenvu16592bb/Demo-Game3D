// video-to-bvh-core.js — pure helpers for tools/video-to-bvh.html.
// No DOM, no THREE, no network: works in Node + the browser, unit-tested
// in test/test-video-to-bvh.js. The browser glue (js/video-to-bvh.js)
// owns the file input, the MediaPipe extraction, the progress bar and the
// downloads; this file owns only the logic that can be proven without a
// video file:
//   * validateVideoFile — mp4/webm + non-empty check (clear error, never
//     a silent refusal).
//   * extractionProgress — sampled/total -> % (clamped; 0 when total is
//     unknown yet).
//   * summarizeSolved — one-line receipt of a solved clip
//     (js/video-to-bvh-solve.js solveClip): frames, duration, height,
//     presence, audit flags, spikes, smoothness.
// Audit table rows are shared with the live page:
// js/live-camera-mocap-core.js auditFlagRows (same LIMITS, same shape).

export const ACCEPTED_VIDEO_TYPES = ['video/mp4', 'video/webm'];
export const ACCEPTED_VIDEO_EXTS = ['.mp4', '.webm'];
export const MAX_VIDEO_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB — sanity cap only

// file: {name, type, size}. Returns {ok:true} or {ok:false, error}.
export function validateVideoFile(file) {
  if (!file || typeof file.name !== 'string' || !file.name) {
    return { ok: false, error: 'Chưa chọn file video.' };
  }
  const name = file.name.toLowerCase();
  const extOk = ACCEPTED_VIDEO_EXTS.some((e) => name.endsWith(e));
  const typeOk = !file.type || ACCEPTED_VIDEO_TYPES.includes(file.type);
  if (!extOk && !typeOk) {
    return { ok: false, error: `File "${file.name}" không phải video mp4/webm — chỉ nhận .mp4 và .webm.` };
  }
  if (typeof file.size === 'number' && file.size <= 0) {
    return { ok: false, error: `File "${file.name}" rỗng (0 byte).` };
  }
  if (typeof file.size === 'number' && file.size > MAX_VIDEO_BYTES) {
    return { ok: false, error: `File "${file.name}" quá lớn (> 2 GB).` };
  }
  return { ok: true };
}

// sampled/total -> 0..100. total<=0 (not known yet) -> 0, never NaN.
export function extractionProgress(sampled, total) {
  if (!total || total <= 0 || !Number.isFinite(sampled)) return 0;
  return Math.max(0, Math.min(100, (sampled / total) * 100));
}

// One-line receipt of a solved clip (for the result panel + the probe).
// Returns null when there is no solved clip yet.
export function summarizeSolved(solved) {
  if (!solved || !Array.isArray(solved.frames)) return null;
  const audit = solved.audit || {};
  const stats = solved.stats || {};
  return {
    name: solved.name || 'clip',
    frames: solved.frames.length,
    durationSec: Math.round((solved.duration || 0) * 1000) / 1000,
    fps: solved.fps || null,
    heightM: stats.estimated_height_m ?? null,
    meanPresence: stats.mean_presence ?? null,
    lowPresenceFrames: stats.frames_low_presence ?? 0,
    outlierDropped: stats.outlier_frames_dropped ?? 0,
    flagCount: audit.flagCount ?? 0,
    spikeCount: audit.spikeCount ?? 0,
    meanStepDeg: stats.mean_abs_angular_step_all_deg ?? null,
  };
}

// File names for one clip base (shared spelling with the live page).
export function videoFileNames(base) {
  const b = String(base || 'clip').trim().replace(/\s+/g, '_').replace(/[^\p{L}\p{N}_-]+/gu, '').replace(/_+/g, '_') || 'clip';
  const safe = b.slice(0, 60);
  return { base: safe, bvh: `${safe}.bvh`, glb: `${safe}.glb`, json: `${safe}.landmarks.json` };
}
