// test-live-camera-mocap.js — pure-logic tests for Live Camera Mocap.
// Covers js/live-camera-mocap-core.js (record start/stop, progress %,
// audit table rows, clip file names) + integration:
//   solveClip (js/video-to-bvh-solve.js, CMU 31 joints, same LIMITS as
//     ~/workspace/monster-mocap/solve_clip.py) on synthetic T-pose frames
//   -> solvedToBVH (js/bvh-export.js) -> parseBVH (js/mocap-bvh.js)
//   round-trip, and describeCameraError (denied / not-found / busy) +
//   buildStudioTransfer (sessionStorage payload shape).
// No DOM, no THREE, no network, no camera. Run:
//   node test/test-live-camera-mocap.js
// (writes test-live-camera-mocap.json). Browser camera / overlay /
// record-3s / review / export are verified by the headless Chromium
// probe — see ~/workspace/video-mocap-pages-test/live/DOCS.md.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createRecordSession, recordingProgress, auditFlagRows,
  safeClipName, clipFileNames,
} from '../js/live-camera-mocap-core.js';
import {
  solveClip, solvedToBVH, syntheticTPoseLandmarks,
  describeCameraError, buildStudioTransfer, VIDEOMOCAP_CLIP_KEY, LIMITS,
} from '../js/video-to-bvh-solve.js';
import { buildBVH } from '../js/bvh-export.js';
import { parseBVH } from '../js/mocap-bvh.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-live-camera-mocap.json');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// ---------- synthetic frames: gradual left-elbow bend (no abrupt jump) ----------
function syntheticFrames(n = 24, fps = 5) {
  const frames = [];
  for (let i = 0; i < n; i++) {
    const flex = (i / (n - 1)) * 120; // 0 -> 120 deg, gradual
    frames.push({ time: i / fps, world: syntheticTPoseLandmarks({ elbowFlexDegL: flex }), image: null });
  }
  return frames;
}

// ---------- 1. RecordSession: ghi / dừng ----------
{
  const s = createRecordSession();
  check('record: chưa ghi thì frameCount=0, duration=0', s.frameCount === 0 && s.duration === 0);
  let threw = false;
  try { s.stop(); } catch (_) { threw = true; }
  check('record: dừng khi chưa ghi thì báo lỗi rõ', threw);
  s.start();
  check('record: start xong recording=true', s.recording === true);
  let threw2 = false;
  try { s.start(); } catch (_) { threw2 = true; }
  check('record: start 2 lần thì báo lỗi (không ghi đè clip đang ghi)', threw2);
  const frames = syntheticFrames(10, 5);
  let added = 0;
  for (const f of frames) if (s.addFrame(f)) added++;
  check('record: thêm đủ 10 khung hợp lệ', added === 10 && s.frameCount === 10);
  check('record: khung thiếu landmarks bị từ chối, không vỡ clip', s.addFrame({ time: 9, world: [{ x: 0, y: 0, z: 0 }] }) === false && s.frameCount === 10);
  check('record: khung thiếu time bị từ chối', s.addFrame({ world: frames[0].world }) === false);
  const done = s.stop();
  check('record: stop trả đủ khung + thời lượng', done.frameCount === 10 && Math.abs(done.duration - 1.8) < 1e-9, `duration=${done.duration}`);
  check('record: sau stop, thêm khung không còn nhận', s.addFrame(frames[0]) === false);
  check('record: duration sau stop vẫn đúng (không reset)', Math.abs(s.duration - 1.8) < 1e-9);
  s.reset();
  check('record: reset về 0 khung', s.frameCount === 0 && s.recording === false);
}

// ---------- 2. recordingProgress ----------
check('progress: 1.5/3 s = 50%', recordingProgress(1.5, 3) === 50);
check('progress: vượt target thì kẹp 100%', recordingProgress(5, 3) === 100);
check('progress: target 0 thì 0 (không NaN)', recordingProgress(1, 0) === 0);
check('progress: chưa ghi thì 0%', recordingProgress(0, 3) === 0);

// ---------- 3. safeClipName / clipFileNames ----------
check('filename: khoảng trắng -> gạch dưới', safeClipName('clip đi bộ') === 'clip_đi_bộ');
check('filename: tên rỗng -> clip', safeClipName('   ') === 'clip');
check('filename: ký tự lạ bị bỏ', safeClipName('a/b:c*d') === 'abcd');
{
  const f = clipFileNames('đi bộ 6s');
  check('filename: đủ 3 tên file', f.bvh === 'đi_bộ_6s.bvh' && f.glb === 'đi_bộ_6s.glb' && f.json === 'đi_bộ_6s.landmarks.json', JSON.stringify(f));
}

// ---------- 4. solveClip + audit (LIMITS Python) ----------
check('limits: khớp LIMITS solve_clip.py', LIMITS.elbow_L[0] === -5 && LIMITS.elbow_L[1] === 155 && LIMITS.knee_L[1] === 150 && LIMITS.ankle_L[0] === 55 && LIMITS.hip_L[1] === 180);
const frames = syntheticFrames(24, 5);
const solved = solveClip(frames, { name: 'live-test', fps: 5 });
check('solve: 31 khớp CMU', solved.joints.length === 31, `got ${solved.joints.length}`);
check('solve: đủ 24 khung', solved.frames.length === 24);
check('solve: audit có đủ 12 khóa giới hạn', Object.keys(solved.audit.summary).length === 12);
check('solve: khuỷu trái gập dần tới ~120° vẫn trong giới hạn (không cờ sai)', solved.audit.summary.elbow_L.max <= 155, `max=${solved.audit.summary.elbow_L.max}`);
check('solve: chiều cao ước tính hợp lý (~1.6 m)', solved.stats.estimated_height_m > 1.4 && solved.stats.estimated_height_m < 1.9, `h=${solved.stats.estimated_height_m}`);
// Deep bend: 170 deg flex must flag elbow_L (limit 155).
const bentFrames = [];
for (let i = 0; i < 12; i++) bentFrames.push({ time: i / 5, world: syntheticTPoseLandmarks({ elbowFlexDegL: 170 }), image: null });
const bent = solveClip(bentFrames, { name: 'bent-test', fps: 5 });
check('audit: khuỷu gập 170° bị cờ (vượt 155°)', bent.audit.summary.elbow_L.max > 155 && bent.audit.flagCount > 0, `max=${bent.audit.summary.elbow_L.max} flags=${bent.audit.flagCount}`);
{
  const rows = auditFlagRows(bent.audit);
  check('audit rows: 12 dòng, 1 dòng/khóa', rows.length === 12);
  const elbow = rows.find((r) => r.joint === 'elbow_L');
  check('audit rows: dòng elbow_L có cờ + khung tệ nhất', elbow && elbow.flagCount > 0 && elbow.worstFrame != null && elbow.limit[1] === 155, JSON.stringify(elbow));
  const knee = rows.find((r) => r.joint === 'knee_L');
  check('audit rows: dòng knee_L không cờ khi chân thẳng', knee && knee.flagCount === 0);
}
check('audit rows: audit rỗng -> []', auditFlagRows(null).length === 0);

// ---------- 5. BVH round-trip ----------
{
  const out = solvedToBVH(solved);
  check('bvh: 31 khớp · 24 khung · 96 kênh', out.joints === 31 && out.frames === 24 && out.channels === 96, `${out.joints}/${out.frames}/${out.channels}`);
  const { parsed } = parseBVH(out.text, 'live-test.bvh');
  check('bvh: parseBVH đọc lại 31 bones', parsed.sourceBones.length === 31, `got ${parsed.sourceBones.length}`);
  check('bvh: parseBVH đọc lại 24 khung', parsed.animations[0].tracks[0].times.length === 24);
  check('bvh: duration khớp', Math.abs(parsed.animations[0].duration - solved.duration) < 0.01, `dur=${parsed.animations[0].duration} vs ${solved.duration}`);
  let threw3 = false;
  try { buildBVH([], []); } catch (_) { threw3 = true; }
  check('bvh: joints rỗng thì báo lỗi rõ (không crash khó hiểu)', threw3);
}

// ---------- 6. describeCameraError: từ chối / không có camera ----------
{
  const denied = describeCameraError({ name: 'NotAllowedError', message: 'denied' });
  check('camera: từ chối quyền -> CAMERA_DENIED + hướng dẫn mở khóa', denied.code === 'CAMERA_DENIED' && /từ chối quyền camera/.test(denied.message) && /ổ khóa/.test(denied.message));
  const missing = describeCameraError({ name: 'NotFoundError', message: 'no device' });
  check('camera: không có camera -> CAMERA_NOT_FOUND + gợi ý video giả', missing.code === 'CAMERA_NOT_FOUND' && /Video giả làm camera/.test(missing.message));
  const busy = describeCameraError({ name: 'NotReadableError', message: 'busy' });
  check('camera: camera bận -> CAMERA_BUSY', busy.code === 'CAMERA_BUSY');
  const insecure = describeCameraError({ name: 'SecurityError', message: 'insecure' });
  check('camera: không HTTPS -> CAMERA_INSECURE', insecure.code === 'CAMERA_INSECURE');
}

// ---------- 7. buildStudioTransfer ----------
{
  check('studio key: videomocap.clip.v1', VIDEOMOCAP_CLIP_KEY === 'videomocap.clip.v1');
  const payload = buildStudioTransfer({ name: 'live-clip', fps: 5, landmarkFrames: frames, solved });
  check('studio transfer: đủ trường version/kind/name/fps/frames', payload.version === 1 && payload.kind === 'videomocap-clip' && payload.name === 'live-clip' && payload.fps === 5 && payload.frames.length === 24);
  check('studio transfer: frame world là mảng số [x,y,z,vis]', Array.isArray(payload.frames[0].world) && payload.frames[0].world.length === 33 && payload.frames[0].world[0].length === 4);
  check('studio transfer: kèm solved receipt', payload.solved && payload.solved.name === 'live-test');
}

fs.writeFileSync(OUT, JSON.stringify({ pass, fail, total: pass + fail, at: new Date().toISOString() }, null, 2));
console.log(`\n${pass} passed, ${fail} failed — ${OUT}`);
process.exit(fail ? 1 : 0);
