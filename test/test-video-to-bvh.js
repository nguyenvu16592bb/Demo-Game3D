// test-video-to-bvh.js — pure-logic tests for Video to BVH Converter.
// Covers js/video-to-bvh-core.js (file validation, extraction %, solved
// receipt, file names) + integration:
//   solveClip (js/video-to-bvh-solve.js, CMU 31 joints, same LIMITS as
//     ~/workspace/monster-mocap/solve_clip.py) on synthetic frames
//   -> solvedToBVH (js/bvh-export.js) -> parseBVH (js/mocap-bvh.js)
//   round-trip (31 bones, N frames), auditFlagRows (shared with the live
//   page, js/live-camera-mocap-core.js), error classification
//   (MODEL_LOAD / WASM_LOAD, js/videomocap-utils.js) and the Studio
//   transfer payload.
// No DOM, no THREE, no network, no video file. Run:
//   node test/test-video-to-bvh.js
// (writes test-video-to-bvh.json). Browser extraction of a real video /
// cancel-mid-run / downloads are verified by the headless Chromium probe
// — see ~/workspace/video-mocap-pages-test/video-to-bvh/DOCS.md.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  validateVideoFile, extractionProgress, summarizeSolved, videoFileNames,
  ACCEPTED_VIDEO_TYPES,
} from '../js/video-to-bvh-core.js';
import { auditFlagRows } from '../js/live-camera-mocap-core.js';
import {
  solveClip, solvedToBVH, syntheticTPoseLandmarks,
  buildStudioTransfer, VIDEOMOCAP_CLIP_KEY,
} from '../js/video-to-bvh-solve.js';
import { classifyVideoError, estimateEta } from '../js/videomocap-utils.js';
import { parseBVH } from '../js/mocap-bvh.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-video-to-bvh.json');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// ---------- synthetic frames: gentle walk-like sway (gradual, no jumps) ----------
function syntheticFrames(n = 48, fps = 24) {
  const frames = [];
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    // Gradual elbow bend 0 -> 60 deg + slight whole-body sway via nose x.
    const lm = syntheticTPoseLandmarks({ elbowFlexDegL: u * 60 });
    lm[0] = { ...lm[0], x: 0.02 * Math.sin(u * Math.PI * 2) };
    frames.push({ time: i / fps, world: lm, image: null });
  }
  return frames;
}

// ---------- 1. validateVideoFile ----------
check('file: mp4 hợp lệ', validateVideoFile({ name: 'mua-quyen.mp4', type: 'video/mp4', size: 123456 }).ok === true);
check('file: webm hợp lệ', validateVideoFile({ name: 'clip.webm', type: 'video/webm', size: 999 }).ok === true);
check('file: mov bị từ chối rõ', validateVideoFile({ name: 'clip.mov', type: 'video/quicktime', size: 999 }).ok === false);
check('file: txt bị từ chối rõ', validateVideoFile({ name: 'notes.txt', type: 'text/plain', size: 10 }).ok === false);
check('file: file rỗng bị từ chối', validateVideoFile({ name: 'empty.mp4', type: 'video/mp4', size: 0 }).ok === false);
check('file: chưa chọn file thì báo rõ', validateVideoFile(null).ok === false);
check('file: chỉ nhận mp4/webm', ACCEPTED_VIDEO_TYPES.includes('video/mp4') && ACCEPTED_VIDEO_TYPES.includes('video/webm') && !ACCEPTED_VIDEO_TYPES.includes('video/quicktime'));

// ---------- 2. extractionProgress ----------
check('progress: 120/240 = 50%', extractionProgress(120, 240) === 50);
check('progress: 241/241 = 100%', extractionProgress(241, 241) === 100);
check('progress: tổng chưa biết thì 0 (không NaN)', extractionProgress(5, 0) === 0);
check('progress: vượt tổng thì kẹp 100%', extractionProgress(300, 240) === 100);
check('progress: 0 khung thì 0%', extractionProgress(0, 240) === 0);

// ---------- 3. videoFileNames ----------
{
  const f = videoFileNames('múa quyền 10s');
  check('filename: đủ 3 tên file', f.bvh === 'múa_quyền_10s.bvh' && f.glb === 'múa_quyền_10s.glb' && f.json === 'múa_quyền_10s.landmarks.json', JSON.stringify(f));
  check('filename: base rỗng -> clip', videoFileNames('').base === 'clip');
}

// ---------- 4. solveClip on synthetic frames (mimics a 2 s / 24 fps clip) ----------
const frames = syntheticFrames(48, 24);
const solved = solveClip(frames, { name: 'mua-quyen', fps: 24 });
check('solve: 31 khớp CMU', solved.joints.length === 31, `got ${solved.joints.length}`);
check('solve: đủ 48 khung', solved.frames.length === 48);
check('solve: duration ~1.96 s', Math.abs(solved.duration - 47 / 24) < 1e-9, `dur=${solved.duration}`);
check('solve: audit đủ 12 khóa', Object.keys(solved.audit.summary).length === 12);
check('solve: không cờ khi chuyển động nhẹ trong giới hạn', solved.audit.flagCount === 0, `flags=${solved.audit.flagCount}`);
check('solve: không spike khi chuyển động dần', solved.audit.spikeCount === 0, `spikes=${solved.audit.spikeCount}`);
check('solve: presence TB = 1 (landmark synthetic đầy đủ)', solved.stats.mean_presence === 1);
check('solve: cần ít nhất 2 khung', (() => { try { solveClip([frames[0]], { name: 'x' }); return false; } catch (_) { return true; } })());

// ---------- 5. summarizeSolved ----------
{
  const s = summarizeSolved(solved);
  check('receipt: đủ trường', s && s.frames === 48 && s.fps === 24 && s.flagCount === 0 && s.spikeCount === 0 && s.heightM > 1.4 && s.heightM < 1.9, JSON.stringify(s));
  check('receipt: chưa solve thì null', summarizeSolved(null) === null);
}

// ---------- 6. auditFlagRows (shared with live page) ----------
{
  const rows = auditFlagRows(solved.audit);
  check('audit rows: 12 dòng', rows.length === 12);
  check('audit rows: không cờ khi trong giới hạn', rows.every((r) => r.flagCount === 0));
  check('audit rows: giới hạn Python hiện luôn, kể cả khi không cờ', rows.find((r) => r.joint === 'elbow_L').limit[0] === -5 && rows.find((r) => r.joint === 'elbow_L').limit[1] === 155);
}

// ---------- 7. BVH round-trip (31 bones, 48 frames) ----------
{
  const out = solvedToBVH(solved);
  check('bvh: 31 khớp · 48 khung · 96 kênh', out.joints === 31 && out.frames === 48 && out.channels === 96, `${out.joints}/${out.frames}/${out.channels}`);
  check('bvh: có HIERARCHY + MOTION + Frames: 48', out.text.startsWith('HIERARCHY') && out.text.includes('MOTION') && out.text.includes('Frames: 48'));
  const { parsed } = parseBVH(out.text, 'mua-quyen.bvh');
  check('bvh: parseBVH đọc lại 31 bones', parsed.sourceBones.length === 31, `got ${parsed.sourceBones.length}`);
  check('bvh: parseBVH đọc lại 48 khung', parsed.animations[0].tracks[0].times.length === 48);
  check('bvh: mỗi dòng motion đủ 96 số', (() => {
    const motion = out.text.split('MOTION')[1].trim().split('\n').slice(2);
    return motion.length === 48 && motion.every((ln) => ln.trim().split(/\s+/).length === 96);
  })());
}

// ---------- 8. classifyVideoError: MODEL_LOAD / WASM_LOAD ----------
{
  const e1 = new Error('model download failed after 3 attempts: fetch failed');
  e1.code = 'MODEL_LOAD';
  check('error: MODEL_LOAD phân loại đúng', classifyVideoError(e1).code === 'MODEL_LOAD');
  const e2 = new Error('cannot load tasks-vision runtime: vision_bundle failed');
  e2.code = 'WASM_LOAD';
  check('error: WASM_LOAD phân loại đúng', classifyVideoError(e2).code === 'WASM_LOAD');
  const e3 = new Error('extraction cancelled by user');
  e3.code = 'CANCELLED';
  check('error: CANCELLED phân loại đúng (không phải lỗi)', classifyVideoError(e3).code === 'CANCELLED');
  const e4 = new Error('cannot load video file');
  e4.code = 'VIDEO_DECODE';
  check('error: VIDEO_DECODE phân loại đúng', classifyVideoError(e4).code === 'VIDEO_DECODE');
}

// ---------- 9. estimateEta (progress % + ETA) ----------
{
  const eta0 = estimateEta(0, 240, 0);
  check('eta: chưa xong khung nào thì eta null (không bịa)', eta0.etaSec === null && eta0.ratePerSec === 0);
  const eta1 = estimateEta(120, 240, 60000);
  check('eta: 120/240 sau 60 s -> còn ~60 s', eta1.etaSec !== null && Math.abs(eta1.etaSec - 60) < 1, `eta=${eta1.etaSec}`);
}

// ---------- 10. Studio transfer ----------
{
  const payload = buildStudioTransfer({ name: 'mua-quyen', fps: 24, landmarkFrames: frames, solved });
  check('studio key: videomocap.clip.v1', VIDEOMOCAP_CLIP_KEY === 'videomocap.clip.v1');
  check('studio transfer: 48 khung + solved receipt', payload.frames.length === 48 && payload.solved && payload.solved.name === 'mua-quyen');
  const json = JSON.stringify(payload);
  check('studio transfer: JSON được (qua được sessionStorage)', json.length > 1000 && JSON.parse(json).frames.length === 48);
}

fs.writeFileSync(OUT, JSON.stringify({ pass, fail, total: pass + fail, at: new Date().toISOString() }, null, 2));
console.log(`\n${pass} passed, ${fail} failed — ${OUT}`);
process.exit(fail ? 1 : 0);
