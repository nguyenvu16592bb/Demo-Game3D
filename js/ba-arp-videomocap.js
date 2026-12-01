// ba-arp-videomocap.js — module pipeline video-mocap cho ARP
// (tools/blender-addons.html). Lõi: video file -> trích pose 3D
// (MediaPipe) -> clip 7-key -> kiểm khớp -> BVH.
//
// Chỉ extractVideoMocap cần DOM/trình duyệt (nó gọi
// js/mediapipe-capture.js: <video>, URL.createObjectURL, MediaPipe
// Landmarker qua CDN + WebGL). Các hàm còn lại là pure (không DOM,
// không THREE, không mạng) và test được bằng Node.
//
// Cổng real-person (video vẽ/AI — chibi — phải bị chặn xuất) KHÔNG được
// lén cho qua ở đây: landmarksToClip đã gắn clip.realPersonGate
// (verdict 'real' | 'suspect' | 'not-real', blockExport khi 'not-real');
// isExportBlocked chỉ ĐỌC cổng đó, không bao giờ ghi đè.

import { extractFromVideoFile } from './mediapipe-capture.js';
import { landmarksToClip } from './mediapipe-map.js';
import { auditFrames, buildClipReport, estimateHeightM } from './videomocap-studio.js';
import { solveClip, solvedToBVH } from './video-to-bvh-solve.js';
import { validateVideoFile } from './video-to-bvh-core.js';

// Các bước của thanh tiến độ ARP video-mocap (id, theo thứ tự chạy).
// 'validate' + 'model' do extractVideoMocap phát ra (validate trước khi
// tải model; model/extract do extractFromVideoFile phát ra); 'smooth' +
// 'audit' do buildVideoProcClip/auditVideoClip; 'retarget' do
// solveVideoToBVH; 'deform' + 'done' thuộc về builder UI (ARP deform
// check + hoàn tất) — module này không tự phát 2 bước cuối.
export const ARPVM_STAGES = ['validate', 'model', 'extract', 'smooth', 'audit', 'retarget', 'deform', 'done'];

// Trích pose 3D từ file video. Validate trước bằng validateVideoFile —
// lỗi thì throw Error với thông điệp rõ (không im lặng). Sau đó gọi
// extractFromVideoFile, truyền signal qua để hủy được (lỗi hủy có
// err.code 'CANCELLED', kèm err.partialFrames).
// Trả { frames, report } — frames là [{ time, world, image }] (world đã
// ở character space), report là biên nhận trích xuất (model, delegate,
// probeMs, fromCache, fps, sampled, withPose, skippedStatic, seekFailed,
// noPose, durationSec, wallMs, avgDetectMs). report được gắn thêm
// fileName để buildVideoProcClip dùng làm provenance.
// onProgress(frac, detail): detail.stage là 'validate' | 'model' |
// 'extract' (xem js/mediapipe-capture.js).
export async function extractVideoMocap(file, { onProgress, signal, fps = 10, model = 'auto' } = {}) {
  if (onProgress) onProgress(0, { stage: 'validate' });
  const check = validateVideoFile(file);
  if (!check.ok) {
    throw new Error(check.error || 'File video không hợp lệ.');
  }
  const { frames, report } = await extractFromVideoFile(file, onProgress, { fps, model, signal });
  if (report && file && typeof file.name === 'string') report.fileName = file.name;
  return { frames, report };
}

// Xây clip 7-key (procedural) từ dãy frame landmark: hips/spine/
// armL/armR/legL/legR/head (Euler deg) + track hips 'm' (bob) — xem
// js/mediapipe-map.js landmarksToClip. Luôn dùng source 'video',
// smoothMode 'one-euro', outlierThreshold 0.25 (chuẩn cho video).
// extraction: report trả về từ extractVideoMocap (được truyền qua để
// clip.extraction + skippedFrames ghi đúng số frame tĩnh tái dùng).
// Gắn thêm clip.provenance = { source: 'video', fileName }.
export function buildVideoProcClip(frames, { id, name, fps = 10, extraction = null } = {}) {
  const procClip = landmarksToClip(frames, {
    id,
    name,
    fps,
    source: 'video',
    smoothMode: 'one-euro',
    outlierThreshold: 0.25,
    extraction,
  });
  procClip.provenance = { source: 'video', fileName: (extraction && extraction.fileName) || name };
  return procClip;
}

// Kiểm khớp + báo cáo clip từ dãy frame landmark.
// Trả { audit, report, heightM, flagCount, spikeCount }:
//   audit: auditFrames(frames) — { perFrame, summary, flags, flagCount,
//     spikeFlags, spikeCount } (góc khuỷu/gối/cổ tay/cổ chân/vai/hông
//     theo LIMITS của js/videomocap-studio.js).
//   report: buildClipReport(frames, { fps }) — { frames_total,
//     frames_detected, frames_missing, mean_presence,
//     frames_low_presence, sampled, fps, estimated_height_m, audit,
//     audit_flags, audit_flag_count, angular_spike_flags,
//     angular_spike_count, mean_abs_angular_step_deg_per_frame,
//     mean_abs_angular_step_all_deg }.
//   heightM: estimateHeightM(frames) (m, ước tính từ đoạn xương).
//   flagCount / spikeCount: lấy từ audit (== report.audit_flag_count /
//     report.angular_spike_count).
export function auditVideoClip(frames, clip) {
  const audit = auditFrames(frames);
  const fps = (clip && clip.fps) || 10;
  const report = buildClipReport(frames, { fps });
  const heightM = estimateHeightM(frames);
  return { audit, report, heightM, flagCount: audit.flagCount, spikeCount: audit.spikeCount };
}

// Solve 31 khớp CMU từ frame landmark rồi xuất BVH.
// Trả { solved, bvhText }: solved là kết quả solveClip
// ({ name, fps, duration, frames, joints, audit, stats }),
// bvhText là chuỗi BVH (solvedToBVH trả { text, frames, joints,
// channels, root, name } — text chính là nội dung BVH).
export function solveVideoToBVH(frames, name) {
  const solved = solveClip(frames, { name });
  const bvh = solvedToBVH(solved);
  return { solved, bvhText: bvh.text };
}

// Một dòng biên nhận của clip video (cho panel kết quả).
// clip: kết quả buildVideoProcClip; audit: kết quả auditVideoClip
// (có thể null — khi đó presence/heightM/flagCount/spikeCount lấy từ
// clip hoặc để null/0).
// presence = mean_presence của report (trung bình visibility), fallback
// sang clip.meanConfidence. verdict từ clip.realPersonGate.verdict
// ('real' | 'suspect' | 'not-real' | 'unknown').
export function summarizeVideoClip(clip, audit) {
  if (!clip || typeof clip !== 'object') {
    throw new Error('summarizeVideoClip: thiếu clip (kết quả buildVideoProcClip)');
  }
  const report = audit && audit.report ? audit.report : null;
  const gate = clip.realPersonGate || null;
  return {
    name: clip.name,
    frames: clip.frames,
    durationSec: typeof clip.duration === 'number' ? Math.round(clip.duration * 1000) / 1000 : null,
    fps: clip.fps,
    presence: report && typeof report.mean_presence === 'number'
      ? report.mean_presence
      : (typeof clip.meanConfidence === 'number' ? clip.meanConfidence : null),
    heightM: audit && typeof audit.heightM === 'number'
      ? audit.heightM
      : (report && typeof report.estimated_height_m === 'number' ? report.estimated_height_m : null),
    flagCount: audit && typeof audit.flagCount === 'number'
      ? audit.flagCount
      : (report && typeof report.audit_flag_count === 'number' ? report.audit_flag_count : 0),
    spikeCount: audit && typeof audit.spikeCount === 'number'
      ? audit.spikeCount
      : (report && typeof report.angular_spike_count === 'number' ? report.angular_spike_count : 0),
    meanConfidence: typeof clip.meanConfidence === 'number' ? clip.meanConfidence : null,
    verdict: gate ? gate.verdict : 'unknown',
  };
}

// Cổng chặn xuất: chỉ ĐỌC clip.realPersonGate.blockExport, không ghi đè.
// Trả { blocked, reason } — blocked thì reason nêu rõ verdict + lý do
// (vd 'not-real: fail:low-presence, fail:hip-tilt — ...'); không bị chặn
// thì reason nêu verdict (kể cả 'suspect' chỉ cảnh báo, vẫn cho xuất).
export function isExportBlocked(clip) {
  const gate = clip && clip.realPersonGate ? clip.realPersonGate : null;
  if (!gate) {
    return { blocked: false, reason: 'unknown: clip không có real-person gate — không có căn cứ chặn xuất' };
  }
  if (gate.blockExport) {
    const reasons = Array.isArray(gate.reasons) && gate.reasons.length
      ? gate.reasons.join(', ')
      : 'không rõ lý do';
    return {
      blocked: true,
      reason: `${gate.verdict}: ${reasons} — video bị chấm là không phải người thật (vẽ/AI), xuất BVH/GLB bị chặn`,
    };
  }
  if (gate.verdict === 'suspect') {
    return { blocked: false, reason: `suspect: ${(gate.reasons || []).join(', ') || 'dấu hiệu nghi ngờ'} — chỉ cảnh báo, vẫn cho xuất` };
  }
  return { blocked: false, reason: `${gate.verdict}: video là người thật, cho phép xuất` };
}
