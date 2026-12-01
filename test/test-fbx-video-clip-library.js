// test-fbx-video-clip-library.js — test hồi quy lỗi tích hợp sessionStorage
// video-mocap -> clip-library (builder 3, 2026-12-01).
// LỖI: trang video ghi key mới 'fbx-video-mocap.clip.v1' dạng
// [{...entry, clip:{tracks}}], còn clip-library chỉ đọc key cũ
// 'fbx-mocap-video-clips' dạng [{name, bvhText,...}] — key không trang nào
// ghi — nên clip video KHÔNG bao giờ hiện trong clip-library.
// SỬA: clip-library đọc key mới (videoTransferEntries) + đăng ký entry
// trực tiếp kèm clip studio; key cũ giữ làm fallback (legacyVideoClipItems).
// Clip video dùng tên xương CMU nên phải đổi về KEY của trang này
// (videoClipTracksToKeys: LeftUpLeg->legL, LeftLeg->calfL, ...) trước khi
// chuyển sang quaternion theo xương thật — nếu không chân bị mất.
// 1) Round-trip thật: solveClip synthetic -> solvedToStudioClip ->
//    videoClipToLibraryEntry -> sessionStorage JSON -> videoTransferEntries:
//    entry nguồn 'video', audit 'video-measured', độ tin cậy, clip còn nguyên.
// 2) videoClipTracksToKeys + axisTracksToBoneQuats trên rig Mixamo thật
//    (21 xương nv2_v2_joints.json): chân map được, >= 14 nhóm xương.
// 3) legacyVideoClipItems: key cũ vẫn đọc được, dữ liệu hỏng -> [].
// 4) Static: app import đúng key từ video app, dùng videoClips trong
//    buildClipFor, catalog auditSummary có status 'video-measured'.
// Writes test/test-fbx-video-clip-library.json. Run: node test/test-fbx-video-clip-library.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  solveClip, syntheticTPoseLandmarks, solvedToStudioClip,
  videoClipToLibraryEntry, FBX_VIDEO_TRANSFER_KEY,
} from '../js/fbx-video-mocap-app.js';
import {
  videoTransferEntries, legacyVideoClipItems, videoClipTracksToKeys,
  videoEntryAudit, CMU_TO_CLIPLIB_KEY, resolveKeyBoneMap, clipCoverage,
  axisTracksToBoneQuats, FBX_VIDEO_LEGACY_KEY,
} from '../js/fbx-clip-library-app.js';
import { auditSummary, describeEntry } from '../js/fbx-mocap-catalog.js';
import { auditClip } from '../js/fbx-mocap-studio-app.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const OUT = path.resolve(HERE, 'test-fbx-video-clip-library.json');
const APP = path.resolve(REPO, 'js/fbx-clip-library-app.js');
const appSrc = fs.readFileSync(APP, 'utf8');
const videoSrc = fs.readFileSync(path.resolve(REPO, 'js/fbx-video-mocap-app.js'), 'utf8');
const catalogSrc = fs.readFileSync(path.resolve(REPO, 'js/fbx-mocap-catalog.js'), 'utf8');

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// ---------- 1) round-trip thật qua key mới ----------
const frames = [];
for (let i = 0; i < 48; i++) {
  const u = i / 47;
  const lm = syntheticTPoseLandmarks({ elbowFlexDegL: u * 60 });
  frames.push({ time: i / 10, world: lm, image: null });
}
const solved = solveClip(frames, { name: 'mua-quyen-test', fps: 10 });
const studioClip = solvedToStudioClip(solved);
check('solved clip: 31 khớp CMU, 96 track', studioClip.tracks.length === 96
  && new Set(studioClip.tracks.map((t) => t.bone)).size === 31,
  `${studioClip.tracks.length} track`);
const audit = auditClip(studioClip);
const entry = videoClipToLibraryEntry(studioClip, { videoName: 'mua-quyen.mp4' });
check('videoClipToLibraryEntry: source video + audit đã đo', entry.source === 'video'
  && typeof entry.confidence === 'number' && typeof entry.auditScore === 'number'
  && entry.videoName === 'mua-quyen.mp4', `conf=${entry.confidence} audit=${entry.auditScore}`);
check('videoClipToLibraryEntry: có auditFlagMessages (nội dung cờ thật)',
  Array.isArray(entry.auditFlagMessages) && entry.auditFlagMessages.length > 0,
  `${entry.auditFlagMessages.length} cờ`);

// Mô phỏng đúng những gì video page ghi vào sessionStorage.
const stored = JSON.stringify([entry]);
const transferred = videoTransferEntries(stored);
check('videoTransferEntries: đọc được 1 entry từ key mới', transferred.length === 1);
const t0 = transferred[0];
check('transfer entry: nguồn video + tên + video gốc giữ nguyên',
  t0 && t0.entry.source === 'video' && t0.entry.name === 'mua-quyen-test'
  && t0.entry.videoName === 'mua-quyen.mp4' && t0.entry.packId === 'video',
  t0 ? `${t0.entry.source} / ${t0.entry.name}` : 'không có entry');
check('transfer entry: clip tracks còn nguyên (không mất khi qua JSON)',
  t0 && Array.isArray(t0.clip.tracks) && t0.clip.tracks.length === 96,
  t0 ? `${t0.clip.tracks.length} track` : '');
check('transfer entry: audit video-measured + độ tin cậy khớp video page',
  t0 && t0.entry.audit.status === 'video-measured'
  && t0.entry.audit.videoFlags === entry.auditFlags
  && t0.entry.audit.videoScore === entry.auditScore
  && t0.entry.reliability.label === ({ high: 'cao', medium: 'trung bình', low: 'thấp' }[entry.confidenceLevel] || 'chưa rõ'),
  t0 ? `${t0.entry.audit.status} / ${t0.entry.reliability.label}` : '');
check('describeEntry: ghi nguồn video + audit video (không nói "chưa kiểm")',
  t0 && /Trích từ video/.test(describeEntry(t0.entry)) && /Audit video: \d+ cờ, điểm \d+\/100/.test(describeEntry(t0.entry)),
  t0 ? describeEntry(t0.entry) : '');
check('auditSummary video-measured: không bịa spike, ghi đúng cờ + điểm',
  /Audit video: 18 cờ, điểm 0\/100/.test(auditSummary(t0.entry.audit)),
  auditSummary(t0.entry.audit));
check('videoTransferEntries: JSON hỏng -> [] (không throw)',
  videoTransferEntries('not json {{{').length === 0);
check('videoTransferEntries: mục thiếu clip.tracks -> bỏ qua',
  videoTransferEntries(JSON.stringify([{ noClip: true }, { clip: { tracks: [] } }])).length === 0);
check('videoTransferEntries: không phải mảng -> []',
  videoTransferEntries(JSON.stringify({ clip: {} })).length === 0);
check('videoEntryAudit: không có số đo -> unknown, không bịa số',
  (() => {
    const { audit: a, reliability: r } = videoEntryAudit({ videoName: 'x.mp4' });
    return a.status === 'video-measured' && a.videoFlags === null && r.level === 'unknown';
  })());

// ---------- 2) CMU -> KEY clip-library + chuyển sang xương thật ----------
// Rig Mixamo thật (21 xương) — đo thật, không đoán tên xương.
const jointsJson = JSON.parse(fs.readFileSync(
  path.join(process.env.HOME, 'workspace/nhanvat23/nv2_v2_joints.json'), 'utf8'));
const mixamoBones = Object.keys(jointsJson.joints);
const { keyBone } = resolveKeyBoneMap(mixamoBones);
check('CMU_TO_CLIPLIB_KEY: chân dùng legL/calfL (key của trang này)',
  CMU_TO_CLIPLIB_KEY.LeftUpLeg === 'legL' && CMU_TO_CLIPLIB_KEY.LeftLeg === 'calfL'
  && CMU_TO_CLIPLIB_KEY.RightUpLeg === 'legR' && CMU_TO_CLIPLIB_KEY.RightLeg === 'calfR');
const keyed = videoClipTracksToKeys(studioClip.tracks);
check('videoClipTracksToKeys: giữ đủ 96 track, không mất track nào',
  keyed.length === 96);
const cov = clipCoverage(keyed, keyBone);
check('clip video trên rig Mixamo: chân map được (legL+calfL, không mất chân)',
  cov.mapped >= 14 && ['legL', 'legR', 'calfL', 'calfR'].every((k) => !cov.missingKeys.includes(k)),
  `map ${cov.mapped}/${cov.total}`);
check('clip video trên rig Mixamo: tay + hông + cột sống map được',
  ['armL', 'armR', 'foreArmL', 'foreArmR', 'handL', 'handR', 'hips', 'spine', 'head']
    .every((k) => !cov.missingKeys.includes(k)),
  `thiếu: ${cov.missingKeys.join(',')}`);
const converted = axisTracksToBoneQuats(keyed, keyBone, studioClip.duration);
check('axisTracksToBoneQuats: ra track quaternion theo tên xương thật',
  converted.tracks.length === cov.mapped
  && converted.tracks.some((t) => t.bone === 'LeftUpLeg')
  && converted.tracks.some((t) => t.bone === 'LeftLeg')
  && converted.tracks.every((t) => t.quats.length === t.times.length * 4),
  `${converted.tracks.length} track: ${converted.tracks.map((t) => t.bone).join(',')}`);
check('videoClipTracksToKeys: tên không có KEY (bàn chân/ngón tay) giữ nguyên, không đoán',
  keyed.some((t) => t.bone === 'LeftFoot') && keyed.some((t) => t.bone === 'LThumb'));

// ---------- 3) fallback key cũ ----------
const legacyRaw = JSON.stringify([
  { name: 'cu', bvhText: 'HIERARCHY\nROOT Hips', fps: 120, frames: 10, duration: 1, joints: 31, videoSource: 'cu.mp4' },
  { name: 'rong', fps: 120 },
]);
check('legacyVideoClipItems: chỉ lấy mục có bvhText',
  legacyVideoClipItems(legacyRaw).length === 1
  && legacyVideoClipItems(legacyRaw)[0].name === 'cu');
check('legacyVideoClipItems: JSON hỏng -> []',
  legacyVideoClipItems('{{{').length === 0);

// ---------- 4) static: nối thật trong app ----------
// Key mới PHẢI là cùng hằng số với video app (import, không copy chuỗi).
check('clip-library import FBX_VIDEO_TRANSFER_KEY từ video app (1 nguồn thật)',
  /from '\.\/fbx-video-mocap-app\.js'/.test(appSrc) && appSrc.includes('FBX_VIDEO_TRANSFER_KEY')
  && FBX_VIDEO_TRANSFER_KEY === 'fbx-video-mocap.clip.v1');
check('clip-library đọc key mới qua videoTransferEntries + đăng ký clip trực tiếp',
  appSrc.includes('videoTransferEntries(') && appSrc.includes('videoClips.set(entry.id, studioClip)')
  && appSrc.includes('sessionStorage.getItem(FBX_VIDEO_TRANSFER_KEY)'));
check('clip-library giữ fallback key cũ (không xóa đường cũ)',
  appSrc.includes('FBX_VIDEO_LEGACY_KEY') && FBX_VIDEO_LEGACY_KEY === 'fbx-mocap-video-clips'
  && appSrc.includes('legacyVideoClipItems('));
check('buildClipFor video: dùng videoClips trực tiếp (không cần BVH)',
  appSrc.includes('videoClips.has(entry.id)') && appSrc.includes('videoClipTracksToKeys(vc.tracks)'));
check('video page: toast gửi clip nhắc cả Clip Library',
  /Clip Library/.test(videoSrc) && /fbx-clip-library\.html/.test(videoSrc));
check('catalog: auditSummary có nhánh video-measured',
  catalogSrc.includes("audit.status === 'video-measured'"));

// ---------- summary ----------
const summary = {
  pass, fail,
  transferKey: FBX_VIDEO_TRANSFER_KEY,
  legacyKey: FBX_VIDEO_LEGACY_KEY,
  videoTracks: studioClip.tracks.length,
  clipCoverageMapped: cov.mapped,
  clipCoverageTotal: cov.total,
  convertedTracks: converted.tracks.length,
  auditScore: audit.score,
  auditFlags: audit.flags.length,
  generatedAt: new Date().toISOString(),
};
fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
console.log(`\n${pass} PASS / ${fail} FAIL — wrote ${OUT}`);
process.exit(fail ? 1 : 0);
