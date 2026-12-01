// test-fbx-video-mocap.js — test js/fbx-video-mocap-app.js +
// tools/fbx-video-mocap.html.
// 1) solvedToStudioClip từ solveClip thật trên frame synthetic (tái dùng
//    pipeline video-mocap, không viết lại).
// 2) suggestVideoState trên clip tổng hợp (Idle/Walk/Attack).
// 3) videoClipToLibraryEntry, serialize/parse transfer, tên file xuất.
// 4) VIDEO_LIMITS_TEXT + BLENDER_BVH_TO_FBX_STEPS (giới hạn thật).
// 5) Static checks: đủ id, script Blender 5.1, Hủy thật, không secret.
// Writes test/test-fbx-video-mocap.json. Run: node test/test-fbx-video-mocap.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  solvedToStudioClip, suggestVideoState, videoClipToLibraryEntry,
  serializeClipForTransfer, parseClipTransfer, fbxVideoExportNames,
  VIDEO_LIMITS_TEXT, BLENDER_BVH_TO_FBX_STEPS, FBX_VIDEO_TRANSFER_KEY,
  solveClip, syntheticTPoseLandmarks, validateVideoFile, summarizeSolved,
} from '../js/fbx-video-mocap-app.js';
import { clipStats, auditClip } from '../js/fbx-mocap-studio-app.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const OUT = path.resolve(HERE, 'test-fbx-video-mocap.json');
const APP = path.resolve(REPO, 'js/fbx-video-mocap-app.js');
const HTML = path.resolve(REPO, 'tools/fbx-video-mocap.html');
const appSrc = fs.readFileSync(APP, 'utf8');
const htmlSrc = fs.readFileSync(HTML, 'utf8');

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
function syntheticFrames(n = 48, fps = 24, elbowMax = 60) {
  const frames = [];
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    const lm = syntheticTPoseLandmarks({ elbowFlexDegL: u * elbowMax });
    frames.push({ time: i / fps, world: lm, image: null });
  }
  return frames;
}
function makeClip(name, fps = 30, frames = 60, armAmp = 25, rootDrift = 0, legAmp = 20) {
  const times = [];
  for (let i = 0; i < frames; i++) times.push(i / fps);
  const tracks = [
    { bone: 'armL', axis: 'y', unit: 'deg', times: [...times], values: times.map((t) => armAmp * Math.sin(2 * Math.PI * t)) },
    { bone: 'armR', axis: 'y', unit: 'deg', times: [...times], values: times.map((t) => armAmp * Math.sin(2 * Math.PI * t + Math.PI)) },
    { bone: 'foreArmL', axis: 'z', unit: 'deg', times: [...times], values: times.map((t) => -(20 + 10 * Math.sin(2 * Math.PI * t))) },
    { bone: 'thighL', axis: 'x', unit: 'deg', times: [...times], values: times.map((t) => legAmp * Math.sin(2 * Math.PI * t)) },
    { bone: 'thighR', axis: 'x', unit: 'deg', times: [...times], values: times.map((t) => legAmp * Math.sin(2 * Math.PI * t + Math.PI)) },
    { bone: 'hips', axis: 'y', unit: 'm', times: [...times], values: times.map((t) => 0.95 + 0.02 * Math.sin(4 * Math.PI * t)) },
    { bone: 'hips', axis: 'x', unit: 'm', times: [...times], values: times.map((t) => rootDrift * t) },
    { bone: 'hips', axis: 'z', unit: 'm', times: [...times], values: times.map(() => 0) },
  ];
  return { name, fps, duration: times[times.length - 1], tracks, rootPositionMode: 'absolute' };
}

// ---------- 1) solved thật -> clip chuẩn ----------
const frames = syntheticFrames(48, 24, 60);
const solved = solveClip(frames, { name: 'mua-quyen', fps: 24 });
check('solveClip thật: 31 khớp, 48 frame, presence 1', solved.joints.length === 31 && solved.frames.length === 48 && solved.stats.mean_presence === 1);
check('solveClip thật: không cờ khi chuyển động nhẹ', solved.audit.flagCount === 0, `flags=${solved.audit.flagCount}`);
{
  const clip = solvedToStudioClip(solved);
  check('solvedToStudioClip: 96 track (31 khớp x3 + 3 vị trí hông)', clip.tracks.length === 96, `tracks=${clip.tracks.length}`);
  check('solvedToStudioClip: 48 frame, fps 24, source video', clipStats(clip).frames === 48 && clip.fps === 24 && clip.source === 'video');
  const hy = clip.tracks.find((t) => t.bone === 'Hips' && t.axis === 'y' && t.unit === 'm');
  check('solvedToStudioClip: track vị trí hông bằng mét (>= ~0,4 m — SG làm mượt có thể hạ nhẹ dưới sàn 0,45 m của solveClip, < 1,5 m)', hy && hy.values.every((v) => v >= 0.4 && v < 1.5), `y[0]=${hy.values[0].toFixed(2)}`);
  const a = auditClip(clip);
  check('solvedToStudioClip: audit được, score 0-100', a.score >= 0 && a.score <= 100, `score=${a.score}`);
  const s = summarizeSolved(solved);
  check('summarizeSolved: đủ trường, height 1.4-1.9 m', s && s.frames === 48 && s.heightM > 1.4 && s.heightM < 1.9, `h=${s.heightM}`);
  check('solvedToStudioClip: solved < 2 frame -> throw rõ', (() => { try { solvedToStudioClip({ frames: [frames[0]] }); return false; } catch (e) { return /2 frame/i.test(e.message); } })());
  check('validateVideoFile (tái dùng): mp4 ok, mov/txt/rỗng bị chặn', validateVideoFile({ name: 'a.mp4', type: 'video/mp4', size: 100 }).ok === true && validateVideoFile({ name: 'a.mov', type: 'video/quicktime', size: 100 }).ok === false && validateVideoFile({ name: 'a.txt', type: 'text/plain', size: 10 }).ok === false && validateVideoFile({ name: 'a.mp4', type: 'video/mp4', size: 0 }).ok === false);
}

// ---------- 2) suggestVideoState ----------
{
  const idle = makeClip('idle', 30, 60, 0, 0);
  idle.tracks = idle.tracks.filter((t) => t.unit === 'm'); // đông cứng hoàn toàn
  const sIdle = suggestVideoState(idle);
  check('suggestVideoState: đông cứng -> Idle', sIdle.state === 'Idle', JSON.stringify(sIdle));
  const walk = makeClip('walk', 30, 60, 25, 0.4); // trôi 0.4 m/s * 2s = 0.8 m
  const sWalk = suggestVideoState(walk);
  check('suggestVideoState: trôi >= 0.5 m -> Walk', sWalk.state === 'Walk', JSON.stringify(sWalk));
  const attack = makeClip('attack', 30, 60, 25, 0, 0); // chân đứng yên (legAmp 0), chỉ tay vung
  const a = auditClip(attack);
  const swing = Math.max(a.handSwing.L.rangeM, a.handSwing.R.rangeM);
  const sAttack = suggestVideoState(attack);
  check('suggestVideoState: tay vung >= 0.4 m, chân đứng yên -> Attack', swing >= 0.4 && sAttack.state === 'Attack', `swing=${swing} state=${sAttack.state}`);
  check('suggestVideoState: không clip -> Unknown', suggestVideoState(null).state === 'Unknown');
}

// ---------- 3) entry library + transfer ----------
{
  const clip = makeClip('mua-quyen', 30, 60, 25, 0, 0); // chân đứng yên, chỉ tay vung
  const e = videoClipToLibraryEntry(clip, { videoName: 'mua-quyen.mp4' });
  check('videoClipToLibraryEntry: source video, joints 31', e.source === 'video' && e.joints === 31);
  check('videoClipToLibraryEntry: confidence + auditScore số', typeof e.confidence === 'number' && typeof e.auditScore === 'number', `conf=${e.confidence}`);
  check('videoClipToLibraryEntry: state gợi ý + lý do', e.state === 'Attack' && typeof e.stateReason === 'string' && e.stateReason.length > 0, `state=${e.state}`);
  check('videoClipToLibraryEntry: ghi tên video gốc', e.videoName === 'mua-quyen.mp4' && e.file === 'mua-quyen.mp4');
  const json = serializeClipForTransfer(clip);
  const back = parseClipTransfer(json);
  check('serialize/parse transfer: round-trip đủ track', back.name === 'mua-quyen' && back.tracks.length === clip.tracks.length);
  check('parseClipTransfer: dữ liệu hỏng -> throw rõ', (() => { try { parseClipTransfer('{}'); return false; } catch (e) { return /không hợp lệ/i.test(e.message); } })());
  check('FBX_VIDEO_TRANSFER_KEY: đúng key đã chốt', FBX_VIDEO_TRANSFER_KEY === 'fbx-video-mocap.clip.v1');
  const names = fbxVideoExportNames('mua-quyen', 'clip');
  check('fbxVideoExportNames: đủ bvh + glb skeleton + glb char + manifest', /\.bvh$/.test(names.bvh) && /skeleton\.glb$/.test(names.glbSkeleton) && /on-character\.glb$/.test(names.glbCharacter) && /manifest\.json$/.test(names.manifest), JSON.stringify(names));
}

// ---------- 4) giới hạn thật ----------
{
  check('VIDEO_LIMITS_TEXT: đủ 5 giới hạn thật', VIDEO_LIMITS_TEXT.length === 5);
  check('VIDEO_LIMITS_TEXT: .task cần mạng lần đầu', VIDEO_LIMITS_TEXT.some((s) => s.includes('.task') && s.includes('mạng')));
  check('VIDEO_LIMITS_TEXT: quay nghiêng -> hông nghiêng (không phải lỗi rig)', VIDEO_LIMITS_TEXT.some((s) => s.includes('nghiêng') && s.includes('không phải lỗi rig')));
  check('VIDEO_LIMITS_TEXT: cờ cổ tay khi đấm nhanh không tin cậy', VIDEO_LIMITS_TEXT.some((s) => s.includes('cổ tay') && s.includes('không tin cậy')));
  check('VIDEO_LIMITS_TEXT: không xuất FBX trực tiếp', VIDEO_LIMITS_TEXT.some((s) => s.includes('không xuất trực tiếp ra FBX')));
  check('BLENDER_BVH_TO_FBX_STEPS: 4 bước Blender Import BVH -> Export FBX', BLENDER_BVH_TO_FBX_STEPS.length === 4 && BLENDER_BVH_TO_FBX_STEPS[0].includes('Import') && BLENDER_BVH_TO_FBX_STEPS[2].includes('Export'));
}

// ---------- 5) static checks ----------
check('html: đủ id (video/trích/xuất/gửi thư viện/overlay)', ['btn-import-video', 'btn-extract', 'btn-send-library', 'btn-export-bvh', 'btn-export-glb-skeleton', 'btn-export-glb-char', 'video-preview', 'overlay-canvas', 'extract-fps', 'extract-model', 'progress-box'].every((id) => htmlSrc.includes(`id="${id}"`)));
check('html: ghi rõ không xuất FBX + file .task cần mạng', htmlSrc.includes('không xuất được FBX trực tiếp') && htmlSrc.includes('.task'));
check('html: nút tải 2 script Blender 5.1', htmlSrc.includes('../scripts/bvh_to_fbx_blender51.py') && htmlSrc.includes('../scripts/autorig_genai_blender51.py'));
check('app: tái dùng extractFromVideoFile/solveClip (không viết lại pipeline)', appSrc.includes('extractFromVideoFile') && appSrc.includes('solveClip(') && appSrc.includes("from './video-to-bvh-core.js'"));
check('app: ProgressBar + onCancel + AbortController (Hủy thật; trích pose dùng callback % + ETA, không qua runSteps)', appSrc.includes('new ProgressBar') && appSrc.includes('onCancel') && appSrc.includes('AbortController') && appSrc.includes('bar.setProgress'));
check('app: gửi sang Motion Library qua sessionStorage key đã chốt', appSrc.includes('FBX_VIDEO_TRANSFER_KEY') && appSrc.includes('sessionStorage'));
check('app: không lọt secret', !/api[_-]?key\s*=\s*['"][^'"]{8,}|password\s*=\s*['"][^'"]+/i.test(appSrc));

// ---------- 6) hồi quy: initApp không chạy trên trang khác (builder 3b) ----------
// Lỗi console thật ở probe 2026-12-01: motion-library import video-app
// làm thư viện, initApp chạy vô điều kiện -> #btn-extract... không có
// trên trang đó -> 'Cannot read properties of null (reading
// addEventListener)'. Guard: chỉ init khi #file-video tồn tại.
{
  const guardIdx = appSrc.indexOf("document.getElementById('file-video')");
  const initIdx = appSrc.indexOf('initApp().catch');
  check('app: initApp có guard #file-video (chỉ chạy trên trang video)', guardIdx >= 0 && initIdx > guardIdx && initIdx - guardIdx < 200);
  check('app: chỉ 1 lần gọi initApp().catch (không init vô điều kiện)', (appSrc.match(/initApp\(\)\.catch/g) || []).length === 1);
  check('html: #file-video chỉ có ở trang video (guard có tác dụng)', ['fbx-clip-library', 'fbx-motion-library'].every((p) => !fs.readFileSync(path.resolve(REPO, `tools/${p}.html`), 'utf8').includes('id="file-video"')) && htmlSrc.includes('id="file-video"'));
}

const summary = { pass, fail, generatedAt: new Date().toISOString() };
fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
console.log(`\n${pass} PASS / ${fail} FAIL — wrote ${OUT}`);
process.exit(fail ? 1 : 0);
