// live-camera-mocap-core.js — pure helpers for tools/live-camera-mocap.html.
// No DOM, no THREE, no network: works in Node + the browser, unit-tested
// in test/test-live-camera-mocap.js. The browser glue
// (js/live-camera-mocap.js) owns the camera, the MediaPipe loop, the
// overlay canvas and the downloads; this file owns only the logic that
// can be proven without a camera:
//   * RecordSession — ghi/dừng state machine for a recorded clip
//     (frames {time, world, image}, timestamps in seconds).
//   * auditFlagRows — compact audit table rows from a solved clip's audit
//     (js/video-to-bvh-solve.js solveClip, same LIMITS as
//     ~/workspace/monster-mocap/solve_clip.py — flags are REPORTED,
//     never silently "fixed"). The limit column ALWAYS shows the
//     Python limit (even with 0 flags), so the table reads the same
//     before/after any violation.
//   * safeClipName / clipFileNames — clip name -> BVH/GLB/JSON file names.

import { LIMITS } from './video-to-bvh-solve.js';

export function createRecordSession() {
  let recording = false;
  let frames = [];
  let startedAt = null;
  let stoppedAt = null;
  return {
    get recording() { return recording; },
    get frames() { return frames; },
    get frameCount() { return frames.length; },
    get duration() {
      if (!frames.length) return 0;
      return frames[frames.length - 1].time - frames[0].time;
    },
    start() {
      if (recording) throw new Error('đang ghi rồi — bấm Dừng ghi trước');
      recording = true;
      frames = [];
      startedAt = Date.now();
      stoppedAt = null;
    },
    addFrame(frame) {
      if (!recording) return false;
      if (!frame || !Array.isArray(frame.world) || frame.world.length < 33) return false;
      if (typeof frame.time !== 'number' || !Number.isFinite(frame.time)) return false;
      frames.push(frame);
      return true;
    },
    stop() {
      if (!recording) throw new Error('chưa ghi — bấm Bắt đầu ghi trước');
      recording = false;
      stoppedAt = Date.now();
      return {
        frames: [...frames],
        frameCount: frames.length,
        duration: this.duration,
        wallMs: startedAt != null ? stoppedAt - startedAt : 0,
      };
    },
    reset() {
      recording = false;
      frames = [];
      startedAt = null;
      stoppedAt = null;
    },
  };
}

// Percent of a recording target (0..100, clamped). Pure math for the
// "đã ghi X / Y s" bar; null target means "no target set".
export function recordingProgress(recordedSec, targetSec) {
  if (!targetSec || targetSec <= 0 || !Number.isFinite(recordedSec)) return 0;
  return Math.max(0, Math.min(100, (recordedSec / targetSec) * 100));
}

// Audit -> compact table rows, one per LIMITS key. A row is flagged when
// any frame fell outside [lo, hi]; `flags` lists the worst few
// (frame, value) so the table stays compact on a phone.
export function auditFlagRows(audit) {
  if (!audit || !audit.summary) return [];
  const rows = [];
  for (const [key, s] of Object.entries(audit.summary)) {
    const flagged = (audit.flags || []).filter((f) => f.joint === key);
    const worst = flagged.length
      ? flagged.reduce((a, b) => (Math.abs(b.value_deg - (b.limit[0] + b.limit[1]) / 2) > Math.abs(a.value_deg - (a.limit[0] + a.limit[1]) / 2) ? b : a))
      : null;
    rows.push({
      joint: key,
      min: s.min,
      max: s.max,
      mean: s.mean,
      limit: LIMITS[key] ? [...LIMITS[key]] : null,
      flagCount: flagged.length,
      worstFrame: worst ? worst.frame : null,
      worstValue: worst ? worst.value_deg : null,
    });
  }
  return rows;
}

// Clip name -> safe file base (no spaces/specials, keeps Vietnamese
// letters). Empty input falls back to 'clip'.
export function safeClipName(name) {
  const base = String(name || '').trim().replace(/\s+/g, '_').replace(/[^\p{L}\p{N}_-]+/gu, '').replace(/_+/g, '_') || 'clip';
  return base.slice(0, 60);
}

export function clipFileNames(base) {
  const b = safeClipName(base);
  return { base: b, bvh: `${b}.bvh`, glb: `${b}.glb`, json: `${b}.landmarks.json` };
}
