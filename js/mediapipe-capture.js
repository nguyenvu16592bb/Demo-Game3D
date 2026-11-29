// mediapipe-capture.js — browser-only MediaPipe Pose Landmarker capture
// (phase M3). Loads @mediapipe/tasks-vision from the CDN at runtime via a
// dynamic import, so a failed CDN/model load is a catchable error, not a
// broken page. Everything runs LOCAL in the browser: the camera stream and
// the video file never leave the device, nothing is uploaded.
// Version + model URL come from js/mediapipe-map.js (single source of
// truth: tasks-vision 1.2.3, pose_landmarker_full).
// This module cannot run in Node (needs getUserMedia + WebGL + DOM) — the
// pure mapping it feeds (landmarks -> clip) is in js/mediapipe-map.js and
// is tested in Node with synthetic landmarks (test-mocap-expanded.js, M3).

import { TASKS_VISION_CDN, POSE_MODEL_URL, mediapipeToCharacterSpace } from './mediapipe-map.js';

const CAPTURE_FPS = 15;

let landmarkerPromise = null;

// Load (once) the Pose Landmarker. Rejects with the real error when the
// CDN or the model cannot be reached, or when WebGL is unavailable.
export function loadPoseLandmarker() {
  if (!landmarkerPromise) {
    landmarkerPromise = (async () => {
      const vision = await import(`${TASKS_VISION_CDN}/vision_bundle.mjs`);
      const fileset = await vision.FilesetResolver.forVisionTasks(`${TASKS_VISION_CDN}/wasm`);
      return vision.PoseLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: POSE_MODEL_URL, delegate: 'GPU' },
        runningMode: 'VIDEO',
        numPoses: 1,
      });
    })().catch((err) => { landmarkerPromise = null; throw err; });
  }
  return landmarkerPromise;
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
  let ts = 0; // detectForVideo needs a strictly increasing timestamp
  const interval = 1000 / fps;
  let rafId = 0;
  const loop = () => {
    if (stopped) return;
    rafId = requestAnimationFrame(loop);
    const now = performance.now();
    if (now - lastTs < interval) return;
    lastTs = now;
    if (videoEl.readyState < 2) return;
    const res = landmarker.detectForVideo(videoEl, ++ts);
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
// second and run the landmarker on each sampled frame. onProgress(frac)
// reports 0..1. Returns [{ time, world, image }] (frames where no pose was
// detected are skipped, so the returned times may have gaps).
// Extract pose frames from a video file, at ~fps frames per second.
// Options (M6/Viggle "Trim video"): startTime / endTime (seconds) limit
// the extracted segment — the clip's times start at 0 at startTime. The
// video is never uploaded: it is decoded locally in a <video> element and
// the landmarker runs on each sampled frame.
export async function extractFromVideoFile(file, onProgress, { fps = CAPTURE_FPS, startTime = 0, endTime = null } = {}) {
  const landmarker = await loadPoseLandmarker();
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  try {
    await new Promise((res, rej) => {
      video.onloadedmetadata = res;
      video.onerror = () => rej(new Error('cannot load video file'));
    });
    const duration = video.duration;
    const t0 = Math.max(0, Math.min(startTime || 0, duration));
    const t1 = endTime == null ? duration : Math.max(t0, Math.min(endTime, duration));
    const frames = [];
    const step = 1 / fps;
    let ts = 0;
    for (let t = t0; t < t1; t += step) {
      await new Promise((res) => {
        const onSeeked = () => { video.removeEventListener('seeked', onSeeked); res(); };
        video.addEventListener('seeked', onSeeked);
        video.currentTime = Math.min(t, Math.max(0, duration - 0.01));
      });
      const res = landmarker.detectForVideo(video, ++ts);
      if (res.worldLandmarks && res.worldLandmarks.length && res.landmarks && res.landmarks.length) {
        // World landmarks are converted to character space (y-up, facing +Z);
        // image landmarks stay in image space (used as-is by the M6 check).
        // Frame time is relative to the trim start (clip times start at 0).
        frames.push({ time: t - t0, world: mediapipeToCharacterSpace(res.worldLandmarks[0]), image: res.landmarks[0] });
      }
      if (onProgress) onProgress(Math.min(1, (t - t0) / Math.max(1e-6, t1 - t0)));
    }
    return frames;
  } finally {
    URL.revokeObjectURL(url);
  }
}
