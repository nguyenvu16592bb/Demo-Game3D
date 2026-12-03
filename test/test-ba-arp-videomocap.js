// test-ba-arp-videomocap.js — Node tests for js/ba-arp-videomocap.js
// (Video Mocap ARP, tools/blender-addons.html mục 1.11).
// Run: node test/test-ba-arp-videomocap.js
// Writes test/test-ba-arp-videomocap.json.
// Frame tổng hợp qua syntheticTPoseLandmarks, bọc đúng dạng
// { time, world: lm, image: lm } — KHÔNG truyền mảng landmark trần
// (landmarksToClip sẽ throw). Clip tổng hợp bị gate 'not-real' đúng
// luật CŨ (hip-line 0,18 m < 0,185 m) — từ fix2 (ngưỡng hông hạ xuống
// fail 0,120 m, xem js/videomocap-utils.js) clip này ra 'real' ĐÚNG
// LUẬT MỚI (0,18 m là hông người thật bình thường); 'not-real' chỉ đo
// được trên video người thật/chibi ở trình duyệt (xem
// ~/workspace/arp-videomocap-test/). Các check chặn xuất dưới đây giữ
// nguyên ý nghĩa bằng cách gắn gate not-real giả lập vào bản sao clip.
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ARPVM_STAGES, extractVideoMocap, buildVideoProcClip, auditVideoClip,
  solveVideoToBVH, summarizeVideoClip, isExportBlocked,
} from '../js/ba-arp-videomocap.js';
import { syntheticTPoseLandmarks } from '../js/video-to-bvh-solve.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
const failed = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failed.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// 5 frame T-pose, khuỷu trái gập dần 0→60° (đủ biến thiên để clip có
// duration 0,4 s và track không toàn 0 ở mọi trục).
function syntheticFrames(n = 5, fps = 10) {
  const frames = [];
  for (let i = 0; i < n; i++) {
    const lm = syntheticTPoseLandmarks({ elbowFlexDegL: i * 15 });
    frames.push({ time: i / fps, world: lm, image: lm });
  }
  return frames;
}

const frames = syntheticFrames();
const clip = buildVideoProcClip(frames, { id: 'vm-test', name: 'vm-test', fps: 10 });
const audit = auditVideoClip(frames, clip);
const summary = summarizeVideoClip(clip, audit);

// ---------- 1. ARPVM_STAGES: đủ 8 bước, đúng thứ tự ----------
check('stages: đủ 8 bước', ARPVM_STAGES.length === 8, ARPVM_STAGES.join(','));
check('stages: đúng thứ tự validate→model→extract→smooth→audit→retarget→deform→done',
  ARPVM_STAGES.join(',') === 'validate,model,extract,smooth,audit,retarget,deform,done');
check('stages: không trùng id', new Set(ARPVM_STAGES).size === ARPVM_STAGES.length);

// ---------- 2. buildVideoProcClip: 22 track từ frame tổng hợp ----------
check('clip: 22 track (7 key x3 trục + hips bob m)', clip.tracks.length === 22, `tracks=${clip.tracks.length}`);
check('clip: đủ 7 key hips/spine/armL/armR/legL/legR/head',
  [...new Set(clip.tracks.map((t) => t.bone))].sort().join(',') === 'armL,armR,head,hips,legL,legR,spine');
check('clip: có track hips bob đơn vị m', clip.tracks.some((t) => t.bone === 'hips' && t.axis === 'y' && t.unit === 'm'));
check('clip: source video + fps 10 + 5 frame + duration 0,4 s',
  clip.sourceFile === 'video' && clip.fps === 10 && clip.frames === 5 && Math.abs(clip.duration - 0.4) < 1e-9,
  `source=${clip.sourceFile} fps=${clip.fps} frames=${clip.frames} dur=${clip.duration}`);
check('clip: provenance gắn fileName', clip.provenance && clip.provenance.source === 'video' && clip.provenance.fileName === 'vm-test');
check('clip: gate real đúng luật fix2 (hip-line 0,18 m > fail 0,120 m)',
  clip.realPersonGate && clip.realPersonGate.verdict === 'real' && clip.realPersonGate.blockExport === false,
  JSON.stringify(clip.realPersonGate && clip.realPersonGate.reasons));
check('clip: truyền mảng landmark trần thì throw (không im lặng ra clip sai)',
  (() => { try { buildVideoProcClip(syntheticTPoseLandmarks(), { id: 'bad', name: 'bad' }); return false; } catch (e) { return e instanceof Error; } })());
// GHI CHÚ: thông điệp throw thực tế là TypeError cryptic
// "Cannot read properties of undefined (reading '11')", KHÔNG phải
// 'expected 33 landmarks' như kỳ vọng ban đầu — chỉ là chất lượng
// thông điệp lỗi, không phải lỗi chức năng (đã báo coordinator).

// ---------- 3. auditVideoClip ----------
check('audit: T-pose 0 cờ khớp', audit.flagCount === 0, `flags=${audit.flagCount}`);
check('audit: 0 spike', audit.spikeCount === 0, `spikes=${audit.spikeCount}`);
check('audit: cao ước tính 1,4–1,9 m', audit.heightM > 1.4 && audit.heightM < 1.9, `h=${audit.heightM}`);
check('audit: report 5 frame, presence 1', audit.report.frames_total === 5 && audit.report.mean_presence === 1,
  `total=${audit.report.frames_total} presence=${audit.report.mean_presence}`);

// ---------- 4. summarizeVideoClip ----------
check('summary: đủ frames/presence/flags', summary.frames === 5 && summary.presence === 1 && summary.flagCount === 0,
  JSON.stringify(summary));
check('summary: duration 0,4 s, fps 10, height 1,64 m',
  summary.durationSec === 0.4 && summary.fps === 10 && Math.abs(summary.heightM - 1.64) < 0.01,
  `dur=${summary.durationSec} h=${summary.heightM}`);
check('summary: verdict khớp gate (real trên frame tổng hợp, fix2)', summary.verdict === 'real');
check('summary: thiếu clip thì throw rõ', (() => { try { summarizeVideoClip(null, null); return false; } catch (e) { return /thiếu clip/i.test(e.message); } })());
check('summary: audit null vẫn trả presence từ clip', (() => { const s = summarizeVideoClip(clip, null); return s.presence === 1 && s.verdict === 'real'; })());
// Bản sao clip gắn gate not-real giả lập — giữ kiểm đường chặn xuất
// (frame tổng hợp thật từ fix2 ra 'real' nên không dùng nó để test chặn).
const blockedClip = {
  ...clip,
  realPersonGate: {
    verdict: 'not-real', blockExport: true, warnExport: false,
    fails: 2, warns: 0, reasons: ['fail:short-hip-line', 'fail:narrow-hip-ratio'],
  },
};
check('summary: verdict khớp gate not-real giả lập', summarizeVideoClip(blockedClip, audit).verdict === 'not-real');

// ---------- 5. isExportBlocked ----------
check('gate: clip not-real giả lập → chặn xuất', isExportBlocked(blockedClip).blocked === true
  && /not-real/.test(isExportBlocked(blockedClip).reason), isExportBlocked(blockedClip).reason);
check('gate: clip tổng hợp real (fix2) → cho xuất', isExportBlocked(clip).blocked === false
  && /real/.test(isExportBlocked(clip).reason), isExportBlocked(clip).reason);
check('gate: clip real giả lập → cho xuất',
  (() => { const r = isExportBlocked({ realPersonGate: { verdict: 'real', blockExport: false, reasons: [] } }); return r.blocked === false && /real/.test(r.reason); })());
check('gate: suspect → cho xuất nhưng cảnh báo',
  (() => { const r = isExportBlocked({ realPersonGate: { verdict: 'suspect', blockExport: false, reasons: ['warn:hip-tilt'] } }); return r.blocked === false && /suspect/.test(r.reason); })());
check('gate: clip không có gate → không chặn (unknown)',
  (() => { const r = isExportBlocked({}); return r.blocked === false && /unknown/.test(r.reason); })());
check('gate: clip null → không chặn (unknown)', isExportBlocked(null).blocked === false);

// ---------- 6. solveVideoToBVH ----------
{
  const { solved, bvhText } = solveVideoToBVH(frames, 'vm-test');
  check('bvh: text bắt đầu HIERARCHY', bvhText.startsWith('HIERARCHY'), bvhText.slice(0, 20).replace(/\n/g, '\\n'));
  check('bvh: có ROOT Hips + 31 khớp', /ROOT Hips/.test(bvhText) && solved.joints.length === 31, `joints=${solved.joints.length}`);
  check('bvh: 5 frame, dài > 1000 ký tự', solved.frames.length === 5 && bvhText.length > 1000, `len=${bvhText.length}`);
  check('bvh: có MOTION + Frame Time', /MOTION/.test(bvhText) && /Frame Time/.test(bvhText));
}

// ---------- 7. extractVideoMocap KHÔNG chạy được trong Node ----------
// Hàm cần DOM (<video>, URL.createObjectURL, MediaPipe) — chỉ kiểm nó
// throw rõ ràng thay vì treo im lặng, và file sai thì bị validate chặn
// trước khi chạm tới DOM.
check('extract: file sai định dạng bị chặn rõ (mp4/webm)',
  await (async () => { try { await extractVideoMocap({ name: 'x.txt', type: 'text/plain', size: 10 }); return false; } catch (e) { return /mp4\/webm/.test(e.message); } })());
check('extract: file rỗng bị chặn rõ',
  await (async () => { try { await extractVideoMocap({ name: 'a.mp4', type: 'video/mp4', size: 0 }); return false; } catch (e) { return e.message.length > 0; } })());
check('extract: file mp4 hợp lệ trong Node throw rõ (cần Blob/DOM, không treo)',
  await (async () => {
    try {
      await Promise.race([
        extractVideoMocap({ name: 'a.mp4', type: 'video/mp4', size: 100 }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('TIMEOUT: extract treo quá 5 s trong Node')), 5000)),
      ]);
      return false; // resolve trong Node là sai — phải throw vì thiếu DOM
    } catch (e) { return !/TIMEOUT/.test(e.message) && e.message.length > 0; }
  })());

console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (failed.length) console.log('FAILED:', failed.join(', '));
writeFileSync(join(__dirname, 'test-ba-arp-videomocap.json'),
  JSON.stringify({ pass, fail, failed, at: new Date().toISOString() }, null, 2));
process.exit(fail ? 1 : 0);
