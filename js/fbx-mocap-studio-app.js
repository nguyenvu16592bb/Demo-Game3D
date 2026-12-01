// fbx-mocap-studio-app.js — FBX Mocap Studio + CORE dùng chung cho 6 trang
// mocap FBX mới (studio / batch / cleaner / blender / trimmer / motion-library).
//
// Mô hình clip chuẩn của cả 6 trang (axis tracks, giống importMocap):
//   clip = { name, fps, duration, tracks: [{ bone, axis, unit, times, values }] }
//   - bone: KEY ('hips','armL','thighR',...) hoặc tên xương nguồn ('Hips',
//     'mixamorig:LeftArm', 'LeftArm' CMU, ...)
//   - axis: 'x' | 'y' | 'z'; unit: 'deg' (góc) | 'm' (vị trí hông)
//   - times: giây, values: số đo theo unit.
// normalizeAxisTracks() chuyển cả THREE track (.quaternion/.position/.rotation)
// về dạng này; mocapRecordToClip() chuyển record của importMocap về dạng này.
//
// Đo lường (luật đo được trong trình duyệt, KHÔNG phải AI cloud, KHÔNG gọi
// API ngoài): FK chuỗi xương bằng quaternion (clip-tracks.js) với chiều dài
// đoạn xương người 1,8 m -> góc khớp (khuỷu/gối/cổ tay/cổ chân/vai/hông, đối
// chiếu LIMITS của js/video-to-bvh-solve.js), tay vung (quỹ đạo cổ tay),
// trượt chân (dịch ngang bàn chân khi chạm đất), spike/jitter/frozen qua
// độ lệch khỏi nội suy tuyến tính. Kiểm biến dạng tái dùng detectDeformation
// của js/rigbiendang.js bằng IMPORT (không copy engine).
//
// Trình duyệt KHÔNG xuất được FBX trực tiếp — chỉ xuất GLB/BVH/manifest JSON.
// js/fbx-mocap-catalog.js do builder 2 làm song song: trang Motion Library
// dùng interface tối thiểu MOCAP_CATALOG_MIN_INTERFACE (xem cuối file) và
// fallback đọc data/mocap/cmu-12/index.json khi module đó chưa có —
// KHÔNG tự tạo js/fbx-mocap-catalog.js.
//
// Pure helpers ở đầu file được export và Node-safe (three / Viewer /
// FBXLoader / GLTFExporter chỉ nạp bằng dynamic import trong initApp).
import { autoMap } from './mapping.js';
import { importMocap, sourceBoneToRole } from './mocap-import.js';
import { parseBVH, bvhBoneToRole } from './mocap-bvh.js';
import {
  sampleTrackAt, eulerToQuatXYZ, quatToEulerXYZ, quatMultiply, quatApply,
  nearestIndex, resampleTrackValues, sampleLimbTravel,
} from './clip-tracks.js';
import { JOINT_ORDER, PARENT, LIMITS, savgolSmooth } from './video-to-bvh-solve.js';
import { detectDeformation, DEFORM_DEG } from './rigbiendang.js';
import { stepPercent, runSteps } from './autogen-progress.js';
import { t as i18nT, getLang, applyI18n } from './i18n.js';

export { autoMap, importMocap, parseBVH, bvhBoneToRole, sourceBoneToRole };
export { sampleTrackAt, eulerToQuatXYZ, quatToEulerXYZ, quatMultiply, quatApply };
export { nearestIndex, resampleTrackValues, sampleLimbTravel, savgolSmooth };
export { JOINT_ORDER, PARENT, LIMITS, detectDeformation, DEFORM_DEG };
export { stepPercent, runSteps, getLang, applyI18n };

export const DISPLAY_FPS = 30;
export const CMU_INDEX_PATH = '../data/mocap/cmu-12/index.json';
export const CMU_DIR = '../data/mocap/cmu-12/';
// Độ lệch khỏi nội suy tuyến tính giữa 2 frame kề được tính là spike.
export const SPIKE_DEG = 8;
// Độ lệch trung bình khỏi trung bình trượt 3 frame vượt ngưỡng -> jitter.
export const JITTER_DEG = 2;
// Biên độ góc < ngưỡng này trong toàn clip -> khớp "đóng băng" (limb-dead).
export const FROZEN_DEG = 0.5;
// Bàn chân được coi là "chạm đất" khi cao hơn điểm thấp nhất < 5 cm.
export const GROUND_EPS_M = 0.05;

// ---------- i18n: key mới (fbxMocap...) + bảng fallback ----------
// js/i18n.js CHƯA có các key này (coordinator gộp sau). tt() thử t() của
// i18n.js trước, thiếu key thì dùng bảng fallback dưới đây để UI vẫn đúng
// tiếng Việt/Anh ngay từ bây giờ. Danh sách đầy đủ key + VI + EN xem báo cáo.
export const FBX_MOCAP_I18N = {
  vi: {
    fbxMocapHonest: 'Chạy trong trình duyệt theo luật đo được, không phải AI cloud — không gọi API ngoài, không tải file lên máy chủ.',
    fbxMocapNoFbxExport: 'Trình duyệt không xuất được FBX trực tiếp — chỉ xuất GLB/BVH. Mở GLB trong Blender rồi xuất lại FBX nếu cần.',
    fbxMocapStudioTitle: 'FBX Mocap Studio',
    fbxMocapBatchTitle: 'FBX Mocap Batch',
    fbxMocapCleanerTitle: 'FBX Mocap Cleaner',
    fbxMocapBlenderTitle: 'FBX Mocap Blender',
    fbxMocapTrimmerTitle: 'FBX Mocap Trimmer',
    fbxMotionLibraryTitle: 'Motion Library — Thư viện clip mocap',
    fbxMocapWhat: 'Công cụ này làm gì',
    fbxMocapImportCharacter: 'Nhập nhân vật (.fbx/.glb)',
    fbxMocapImportMocap: 'Nhập mocap (.fbx/.bvh/.glb)',
    fbxMocapImportFiles: 'Nhập file mocap (.fbx/.bvh)',
    fbxMocapPlay: 'Phát',
    fbxMocapStop: 'Dừng',
    fbxMocapMeasure: 'Đo clip',
    fbxMocapRetarget: 'Retarget lên nhân vật',
    fbxMocapAudit: 'Kiểm khớp (audit)',
    fbxMocapExportGlb: 'Xuất GLB',
    fbxMocapExportBvh: 'Xuất BVH',
    fbxMocapExportManifest: 'Xuất manifest JSON',
    fbxMocapExportAll: 'Xuất tất cả',
    fbxMocapCancel: 'Hủy',
    fbxMocapHandSwing: 'Tay vung',
    fbxMocapFootSlide: 'Trượt chân',
    fbxMocapJointAngle: 'Góc khớp',
    fbxMocapScore: 'Điểm audit',
    fbxMocapConfidence: 'Độ tin cậy',
    fbxMocapSource: 'Nguồn gốc',
    fbxMocapCmu: 'CMU (mocap thật)',
    fbxMocapUserClip: 'Clip user tải lên',
    fbxMocapSessionOnly: 'Chỉ lưu trong phiên này — tải lại trang là mất.',
    fbxMocapAddFiles: 'Thêm file vào hàng đợi',
    fbxMocapStartBatch: 'Chạy hàng loạt',
    fbxMocapQueue: 'Hàng đợi',
    fbxMocapClean: 'Làm sạch clip',
    fbxMocapDespike: 'Gỡ spike',
    fbxMocapSmooth: 'Làm mượt jitter',
    fbxMocapFixFootSlide: 'Sửa trượt chân',
    fbxMocapBefore: 'Trước khi sửa',
    fbxMocapAfter: 'Sau khi sửa',
    fbxMocapBlend: 'Trộn clip',
    fbxMocapWeight: 'Trọng số clip B',
    fbxMocapCrossfade: 'Crossfade (frame)',
    fbxMocapMode: 'Chế độ trộn',
    fbxMocapModeCrossfade: 'Crossfade (A → B)',
    fbxMocapModeLayer: 'Chồng lớp (B cộng thêm lên A)',
    fbxMocapTrim: 'Cắt clip',
    fbxMocapLoop: 'Lặp clip',
    fbxMocapSplit: 'Tách clip',
    fbxMocapStartFrame: 'Frame bắt đầu',
    fbxMocapEndFrame: 'Frame kết thúc',
    fbxMocapLoopCount: 'Số lần lặp',
    fbxMocapSearch: 'Tìm clip theo tên…',
    fbxMocapFilterState: 'Trạng thái',
    fbxMocapFilterSource: 'Nguồn',
    fbxMocapNoFile: 'Chưa tải file nào.',
    fbxMocapLoading: 'Đang tải…',
    fbxMocapDone: 'Xong',
    fbxMocapCancelled: 'Đã hủy',
    fbxMocapError: 'Lỗi',
    fbxMocapFrames: 'frame',
    fbxMocapDuration: 'Thời lượng',
    fbxMocapFps: 'fps',
    fbxMocapBones: 'xương',
    fbxMocapClips: 'clip',
    fbxMocapMapping: 'Mapping xương',
    fbxMocapNoRootTrack: 'Không có track vị trí hông X/Z — không đo được trượt chân thật (chỉ có bob Y); số trượt sẽ bằng sải chân nên không hiện số.',
    fbxMocapRootTrack: 'Có track vị trí hông X/Z — trượt chân đo theo chuyển động gốc thật.',
    fbxMocapAttach: 'Gắn clip lên nhân vật',
    fbxMocapPreview: 'Xem trước',
    fbxMocapFitView: 'Vừa khít mô hình',
    fbxMocapResetView: 'Đặt lại camera',
    fbxMocapWireframe: 'Khung dây',
    fbxMocapSkeleton: 'Bộ xương',
    fbxMocapLoopPlay: 'Lặp lại clip',
    fbxMocapSpeed: 'Tốc độ phát',
    fbxMocapClipList: 'Danh sách clip',
    fbxMocapSelected: 'Clip đang chọn',
    fbxMocapResults: 'Kết quả đo',
    fbxMocapFlags: 'Cờ lỗi',
    fbxMocapNoFlags: 'Không có cờ lỗi nào.',
    fbxMocapSpike: 'spike',
    fbxMocapJitter: 'jitter',
    fbxMocapFrozen: 'khớp đóng băng',
    fbxMocapLimit: 'vượt giới hạn khớp',
    fbxMocapDeform: 'Kiểm biến dạng',
    fbxMocapManifestNote: 'Manifest ghi lại nhân vật, clip, mapping, điểm audit và giới hạn đo — mở lại được bằng trang này.',
    fbxMocapBatchNote: 'Chạy tuần tự từng file: tách clip → đo → xuất GLB/BVH. Trình duyệt không nén ZIP — mỗi file xuất ra được tải về riêng.',
    fbxMocapCleanerNote: 'Làm sạch chỉ sửa axis track (gỡ spike, làm mượt, khóa gốc chống trượt) — không sửa mesh, không sửa rig.',
    fbxMocapBlenderNote: 'Trộn 2 clip mocap thành 1 clip mới trên cùng trục xương. Crossfade chuyển dần trọng số; chồng lớp cộng độ lệch của B lên A.',
    fbxMocapTrimmerNote: 'Cắt / lặp / tách chỉ cắt axis track theo frame — không re-encode, không làm mất frame ngoài khoảng đã chọn (bản gốc còn trong bộ nhớ).',
    fbxMocapLibraryNote: '12 clip CMU của repo + clip user tải lên (chỉ trong phiên này). Cờ audit + độ tin cậy đo từ clip thật, không đoán.',
    fbxMocapVideoTitle: 'FBX Video Mocap',
    fbxMocapExtractPose: 'Trích pose từ video',
    fbxMocapSendToLibrary: 'Gửi sang Motion Library',
    fbxMocapDownloadBvhToFbx: 'Tải script BVH → FBX (Blender 5.1)',
    fbxMocapDownloadAutorig: 'Tải script Auto-Rig Gen AI Pro (Blender 5.1)',
    fbxMocapBlenderScriptNote: 'Script chạy trên Blender 5.1 ở PC, không chạy trong trình duyệt; FBX xuất từ Blender chứ không xuất trực tiếp trong trình duyệt.',
    fbxMocapOverlayNote: 'Overlay skeleton ở frame giữa — tự xem khớp tay/chân có tự nhiên không.',
    fbxMocapModelNeedsNetwork: 'File .task cần mạng lần đầu để tải.',
  },
  en: {
    fbxMocapHonest: 'Runs in the browser under measurable rules, not cloud AI — no external API calls, no uploads.',
    fbxMocapNoFbxExport: 'The browser cannot export FBX directly — GLB/BVH only. Open the GLB in Blender and re-export FBX if needed.',
    fbxMocapStudioTitle: 'FBX Mocap Studio',
    fbxMocapBatchTitle: 'FBX Mocap Batch',
    fbxMocapCleanerTitle: 'FBX Mocap Cleaner',
    fbxMocapBlenderTitle: 'FBX Mocap Blender',
    fbxMocapTrimmerTitle: 'FBX Mocap Trimmer',
    fbxMotionLibraryTitle: 'Motion Library — mocap clip library',
    fbxMocapWhat: 'What does this tool do',
    fbxMocapImportCharacter: 'Import character (.fbx/.glb)',
    fbxMocapImportMocap: 'Import mocap (.fbx/.bvh/.glb)',
    fbxMocapImportFiles: 'Import mocap files (.fbx/.bvh)',
    fbxMocapPlay: 'Play',
    fbxMocapStop: 'Stop',
    fbxMocapMeasure: 'Measure clip',
    fbxMocapRetarget: 'Retarget onto character',
    fbxMocapAudit: 'Joint audit',
    fbxMocapExportGlb: 'Export GLB',
    fbxMocapExportBvh: 'Export BVH',
    fbxMocapExportManifest: 'Export manifest JSON',
    fbxMocapExportAll: 'Export all',
    fbxMocapCancel: 'Cancel',
    fbxMocapHandSwing: 'Hand swing',
    fbxMocapFootSlide: 'Foot slide',
    fbxMocapJointAngle: 'Joint angle',
    fbxMocapScore: 'Audit score',
    fbxMocapConfidence: 'Confidence',
    fbxMocapSource: 'Source',
    fbxMocapCmu: 'CMU (real mocap)',
    fbxMocapUserClip: 'User-uploaded clip',
    fbxMocapSessionOnly: 'Session-only — gone when the page reloads.',
    fbxMocapAddFiles: 'Add files to queue',
    fbxMocapStartBatch: 'Run batch',
    fbxMocapQueue: 'Queue',
    fbxMocapClean: 'Clean clip',
    fbxMocapDespike: 'Remove spikes',
    fbxMocapSmooth: 'Smooth jitter',
    fbxMocapFixFootSlide: 'Fix foot slide',
    fbxMocapBefore: 'Before cleaning',
    fbxMocapAfter: 'After cleaning',
    fbxMocapBlend: 'Blend clips',
    fbxMocapWeight: 'Clip B weight',
    fbxMocapCrossfade: 'Crossfade (frames)',
    fbxMocapMode: 'Blend mode',
    fbxMocapModeCrossfade: 'Crossfade (A → B)',
    fbxMocapModeLayer: 'Layer (add B on top of A)',
    fbxMocapTrim: 'Trim clip',
    fbxMocapLoop: 'Loop clip',
    fbxMocapSplit: 'Split clip',
    fbxMocapStartFrame: 'Start frame',
    fbxMocapEndFrame: 'End frame',
    fbxMocapLoopCount: 'Loop count',
    fbxMocapSearch: 'Search clips by name…',
    fbxMocapFilterState: 'State',
    fbxMocapFilterSource: 'Source',
    fbxMocapNoFile: 'No file loaded yet.',
    fbxMocapLoading: 'Loading…',
    fbxMocapDone: 'Done',
    fbxMocapCancelled: 'Cancelled',
    fbxMocapError: 'Error',
    fbxMocapFrames: 'frames',
    fbxMocapDuration: 'Duration',
    fbxMocapFps: 'fps',
    fbxMocapBones: 'bones',
    fbxMocapClips: 'clips',
    fbxMocapMapping: 'Bone mapping',
    fbxMocapNoRootTrack: 'No hips X/Z position track — real foot slide cannot be measured (bob Y only); a slide number would equal stride length, so none is shown.',
    fbxMocapRootTrack: 'Hips X/Z position track present — foot slide is measured against real root motion.',
    fbxMocapAttach: 'Attach clip to character',
    fbxMocapPreview: 'Preview',
    fbxMocapFitView: 'Fit model',
    fbxMocapResetView: 'Reset camera',
    fbxMocapWireframe: 'Wireframe',
    fbxMocapSkeleton: 'Skeleton',
    fbxMocapLoopPlay: 'Loop clip',
    fbxMocapSpeed: 'Playback speed',
    fbxMocapClipList: 'Clip list',
    fbxMocapSelected: 'Selected clip',
    fbxMocapResults: 'Measurements',
    fbxMocapFlags: 'Error flags',
    fbxMocapNoFlags: 'No error flags.',
    fbxMocapSpike: 'spike',
    fbxMocapJitter: 'jitter',
    fbxMocapFrozen: 'frozen joint',
    fbxMocapLimit: 'joint-limit violation',
    fbxMocapDeform: 'Deformation check',
    fbxMocapManifestNote: 'The manifest records character, clips, mapping, audit scores and measurement limits — it can be reopened on this page.',
    fbxMocapBatchNote: 'Runs one file at a time: split clips → measure → export GLB/BVH. The browser cannot zip — each exported file downloads separately.',
    fbxMocapCleanerNote: 'Cleaning only edits axis tracks (despike, smooth, root lock against sliding) — it never edits the mesh or the rig.',
    fbxMocapBlenderNote: 'Blends 2 mocap clips into 1 new clip on the same bone axes. Crossfade ramps the weight; layering adds B’s offset onto A.',
    fbxMocapTrimmerNote: 'Trim / loop / split only slice axis tracks by frame — no re-encoding, and frames outside the range stay in memory (the original is kept).',
    fbxMocapLibraryNote: 'The repo’s 12 CMU clips + user-uploaded clips (session-only). Audit flags and confidence are measured from the real clips, never guessed.',
    fbxMocapVideoTitle: 'FBX Video Mocap',
    fbxMocapExtractPose: 'Extract pose from video',
    fbxMocapSendToLibrary: 'Send to Motion Library',
    fbxMocapDownloadBvhToFbx: 'Download BVH → FBX script (Blender 5.1)',
    fbxMocapDownloadAutorig: 'Download Auto-Rig Gen AI Pro script (Blender 5.1)',
    fbxMocapBlenderScriptNote: 'Scripts run in Blender 5.1 on a PC, not in the browser; FBX is exported from Blender, not directly in the browser.',
    fbxMocapOverlayNote: 'Skeleton overlay at the middle frame — check by eye whether arm/leg joints look natural.',
    fbxMocapModelNeedsNetwork: 'The .task file needs network on first download.',
  },
};
export function tt(lang, key, vars) {
  const L = lang === 'en' ? 'en' : 'vi';
  let s;
  try { s = i18nT(L, key); } catch { s = undefined; }
  if (s === undefined || s === key) {
    s = (FBX_MOCAP_I18N[L] && FBX_MOCAP_I18N[L][key])
      || FBX_MOCAP_I18N.vi[key] || key;
  }
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}
// Áp chuỗi fbxMocap* lên mọi [data-i18n-fbx] trong trang (dùng kèm
// applyI18n của js/i18n.js). No-op khi không có DOM (Node tests).
export function applyFbxMocapI18n(lang, root = (typeof document !== 'undefined' ? document : null)) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  root.querySelectorAll('[data-i18n-fbx]').forEach((el) => {
    el.textContent = tt(lang, el.dataset.i18nFbx);
  });
}

// ---------- định dạng ----------
export function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}
export function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '—';
  return `${sec.toFixed(2)}s`;
}
export function timeToFrame(timeSec, fps = DISPLAY_FPS) {
  return Math.max(0, Math.round(timeSec * fps));
}
export function frameToTime(frame, fps = DISPLAY_FPS) {
  return Math.max(0, frame / fps);
}
export function frameCount(durationSec, fps = DISPLAY_FPS) {
  return Math.max(1, Math.round(durationSec * fps));
}
export function slugifyName(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'clip';
}
export function exportFileName(base, suffix, ext) {
  const stem = String(base || 'mocap').replace(/\.(fbx|glb|bvh)$/i, '');
  return `${stem}-${slugifyName(suffix || 'clip')}.${ext}`;
}
export function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

// ---------- bảng xương: KEY -> cha / hướng nghỉ / offset / CMU ----------
// KEY là id vai trò của js/mocap-import.js (hips/armL/thighR/...). Hướng nghỉ
// và offset theo khung Y-up, mặt trước +Z, người cao 1,8 m (cùng quy ước với
// REST_DIR của js/video-to-bvh-solve.js). Offset parent->child tính theo
// khung nghỉ của PARENT (xoay theo quaternion thế giới của parent).
export const ROLE_PARENT = {
  hips: null, spine: 'hips', neck: 'spine', head: 'neck',
  shoulderL: 'spine', armL: 'shoulderL', foreArmL: 'armL', handL: 'foreArmL',
  shoulderR: 'spine', armR: 'shoulderR', foreArmR: 'armR', handR: 'foreArmR',
  thighL: 'hips', shinL: 'thighL', footL: 'shinL', toeL: 'footL',
  thighR: 'hips', shinR: 'thighR', footR: 'shinR', toeR: 'footR',
};
export const ROLE_REST_DIR = {
  hips: [0, 1, 0], spine: [0, 1, 0], neck: [0, 1, 0], head: [0, 1, 0],
  shoulderL: [1, 0, 0], armL: [1, 0, 0], foreArmL: [1, 0, 0], handL: [1, 0, 0],
  shoulderR: [-1, 0, 0], armR: [-1, 0, 0], foreArmR: [-1, 0, 0], handR: [-1, 0, 0],
  thighL: [0, -1, 0], shinL: [0, -1, 0], footL: [0, 0, 1], toeL: [0, 0, 1],
  thighR: [0, -1, 0], shinR: [0, -1, 0], footR: [0, 0, 1], toeR: [0, 0, 1],
};
// Offset parent -> child (mét, khung nghỉ của parent).
export const ROLE_OFFSET = {
  spine: [0, 0.15, 0], neck: [0, 0.20, 0], head: [0, 0.10, 0],
  shoulderL: [0.10, 0.12, 0], shoulderR: [-0.10, 0.12, 0],
  armL: [0.08, 0, 0], armR: [-0.08, 0, 0],
  foreArmL: [0.28, 0, 0], foreArmR: [-0.28, 0, 0],
  handL: [0.26, 0, 0], handR: [-0.26, 0, 0],
  thighL: [-0.09, -0.05, 0], thighR: [0.09, -0.05, 0],
  shinL: [0, -0.42, 0], shinR: [0, -0.42, 0],
  footL: [0, -0.42, 0], footR: [0, -0.42, 0],
  toeL: [0, -0.05, 0.15], toeR: [0, -0.05, 0.15],
};
export const KEY_TO_CMU = {
  hips: 'Hips', spine: 'Spine', neck: 'Neck', head: 'Head',
  shoulderL: 'LeftShoulder', armL: 'LeftArm', foreArmL: 'LeftForeArm', handL: 'LeftHand',
  shoulderR: 'RightShoulder', armR: 'RightArm', foreArmR: 'RightForeArm', handR: 'RightHand',
  thighL: 'LeftUpLeg', shinL: 'LeftLeg', footL: 'LeftFoot', toeL: 'LeftToeBase',
  thighR: 'RightUpLeg', shinR: 'RightLeg', footR: 'RightFoot', toeR: 'RightToeBase',
};
export const CMU_TO_KEY = Object.fromEntries(
  Object.entries(KEY_TO_CMU).map(([k, v]) => [v, k]),
);
// role id của js/mapping.js -> KEY của bảng trên.
export const ROLE_TO_KEY = {
  hips: 'hips', spine: 'spine', neck: 'neck', head: 'head',
  upperArmL: 'armL', upperArmR: 'armR', foreArmL: 'foreArmL', foreArmR: 'foreArmR',
  handL: 'handL', handR: 'handR', thighL: 'thighL', thighR: 'thighR',
  shinL: 'shinL', shinR: 'shinR', footL: 'footL', footR: 'footR',
  shoulderL: 'shoulderL', shoulderR: 'shoulderR',
};
export function boneNameToKey(name) {
  const raw = String(name || '');
  const stripped = raw.replace(/^mixamorig:?/i, '');
  if (KEY_TO_CMU[stripped]) return stripped;
  if (CMU_TO_KEY[stripped]) return CMU_TO_KEY[stripped];
  if (CMU_TO_KEY[raw]) return CMU_TO_KEY[raw];
  const role = sourceBoneToRole(raw);
  if (role && ROLE_TO_KEY[role]) return ROLE_TO_KEY[role];
  return null;
}
export function boneNameToCmu(name) {
  const key = boneNameToKey(name);
  if (key && KEY_TO_CMU[key]) return KEY_TO_CMU[key];
  const stripped = String(name || '').replace(/^mixamorig:?/i, '');
  if (JOINT_ORDER.includes(stripped)) return stripped;
  return null;
}
// Khớp đo góc: cặp đoạn xương + khóa LIMITS tương ứng.
export const FLEX_JOINTS = {
  elbowL: { a: 'armL', b: 'foreArmL', limit: 'elbow_L' },
  elbowR: { a: 'armR', b: 'foreArmR', limit: 'elbow_R' },
  kneeL: { a: 'thighL', b: 'shinL', limit: 'knee_L' },
  kneeR: { a: 'thighR', b: 'shinR', limit: 'knee_R' },
  wristL: { a: 'foreArmL', b: 'handL', limit: 'wrist_L' },
  wristR: { a: 'foreArmR', b: 'handR', limit: 'wrist_R' },
  ankleL: { a: 'shinL', b: 'footL', limit: 'ankle_L' },
  ankleR: { a: 'shinR', b: 'footR', limit: 'ankle_R' },
  shoulderL: { a: 'spine', b: 'armL', limit: 'shoulder_L' },
  shoulderR: { a: 'spine', b: 'armR', limit: 'shoulder_R' },
  hipL: { a: 'spine', b: 'thighL', limit: 'hip_L' },
  hipR: { a: 'spine', b: 'thighR', limit: 'hip_R' },
};

// ---------- chuẩn hóa clip về axis tracks ----------
// Chấp nhận: axis track {bone,axis,unit,times,values}; THREE track
// {name:'Bone.quaternion'|'Bone.position'|'Bone.rotation', times, values}.
// Quaternion -> 3 axis track deg qua quatToEulerXYZ (XYZ); position -> 'm'.
export function normalizeAxisTracks(tracks) {
  const out = [];
  for (const tr of tracks || []) {
    if (!tr || !Array.isArray(tr.times) || !Array.isArray(tr.values)) continue;
    if (tr.bone && tr.axis && Array.isArray(tr.values)) {
      out.push({
        bone: String(tr.bone), axis: String(tr.axis).toLowerCase(),
        unit: tr.unit === 'm' ? 'm' : 'deg',
        times: [...tr.times], values: [...tr.values],
      });
      continue;
    }
    if (typeof tr.name === 'string') {
      const dot = tr.name.lastIndexOf('.');
      if (dot < 0) continue;
      const bone = tr.name.slice(0, dot);
      const prop = tr.name.slice(dot + 1);
      if (prop === 'quaternion') {
        const xs = [], ys = [], zs = [];
        for (let i = 0; i + 3 < tr.values.length; i += 4) {
          const e = quatToEulerXYZ([tr.values[i], tr.values[i + 1], tr.values[i + 2], tr.values[i + 3]]);
          xs.push(e[0]); ys.push(e[1]); zs.push(e[2]);
        }
        if (xs.length !== tr.times.length) continue;
        out.push({ bone, axis: 'x', unit: 'deg', times: [...tr.times], values: xs });
        out.push({ bone, axis: 'y', unit: 'deg', times: [...tr.times], values: ys });
        out.push({ bone, axis: 'z', unit: 'deg', times: [...tr.times], values: zs });
      } else if (prop === 'position') {
        const xs = [], ys = [], zs = [];
        for (let i = 0; i + 2 < tr.values.length; i += 3) {
          xs.push(tr.values[i]); ys.push(tr.values[i + 1]); zs.push(tr.values[i + 2]);
        }
        if (xs.length !== tr.times.length) continue;
        out.push({ bone, axis: 'x', unit: 'm', times: [...tr.times], values: xs });
        out.push({ bone, axis: 'y', unit: 'm', times: [...tr.times], values: ys });
        out.push({ bone, axis: 'z', unit: 'm', times: [...tr.times], values: zs });
      } else if (prop === 'rotation') {
        const xs = [], ys = [], zs = [];
        for (let i = 0; i + 2 < tr.values.length; i += 3) {
          xs.push((tr.values[i] * 180) / Math.PI);
          ys.push((tr.values[i + 1] * 180) / Math.PI);
          zs.push((tr.values[i + 2] * 180) / Math.PI);
        }
        if (xs.length !== tr.times.length) continue;
        out.push({ bone, axis: 'x', unit: 'deg', times: [...tr.times], values: xs });
        out.push({ bone, axis: 'y', unit: 'deg', times: [...tr.times], values: ys });
        out.push({ bone, axis: 'z', unit: 'deg', times: [...tr.times], values: zs });
      }
    }
  }
  return out;
}
// ---------- tỉ lệ đơn vị BVH ----------
// BVH KHÔNG ghi đơn vị. File CMU: vị trí gốc ~16,7 đơn vị ở hông, OFFSET
// đùi 7,6 + cẳng 7,3 đơn vị — nếu tính là mét thì người cao ~26 m (vô lý).
// Tỉ lệ suy từ chính file: (đùi + cẳng chân) ≈ 0,84 m (2 đoạn 0,42 m).
// restPose của parseBVH giữ OFFSET từng khớp (trừ root = vị trí frame đầu).
export const BVH_LEG_LENGTH_M = 0.84;
export function bvhPositionScale(restPose) {
  if (!restPose) return null;
  const len = (name) => {
    const p = restPose[name]?.position;
    if (!Array.isArray(p) || p.length < 3) return null;
    return Math.hypot(p[0], p[1], p[2]);
  };
  const thigh = len('LeftLeg') ?? len('RightLeg');
  const shin = len('LeftFoot') ?? len('RightFoot');
  if (!thigh || !shin || thigh + shin <= 0) return null;
  return BVH_LEG_LENGTH_M / (thigh + shin);
}
// parseBVH -> importMocap -> clip chuẩn, kèm tỉ lệ vị trí suy từ file BVH.
// Dùng ở mọi trang khi nạp .bvh (thay cho gọi parseBVH + importMocap rời).
export function bvhToStudioClip(text, fileName, { targetMapping = null } = {}) {
  const { parsed } = parseBVH(text, fileName);
  const scale = bvhPositionScale(parsed.restPose);
  const out = importMocap(parsed, { targetMapping, boneToRole: bvhBoneToRole });
  const clips = [];
  for (const rec of out.clips) {
    const c = mocapRecordToClip(rec, {
      positionScale: scale ?? 1,
      rootPositionMode: 'relative-bob',
    });
    if (c) clips.push(c);
  }
  return { clips, scale, warnings: out.failed, parsed };
}
export function mocapRecordToClip(rec, { positionScale = 1, rootPositionMode = 'absolute' } = {}) {
  if (!rec) return null;
  const tracks = normalizeAxisTracks(rec.tracks || []);
  let fps = DISPLAY_FPS;
  const t0 = tracks[0];
  if (t0 && t0.times.length > 1) {
    const dur = t0.times[t0.times.length - 1] - t0.times[0];
    if (dur > 0) fps = Math.round(((t0.times.length - 1) / dur) * 10) / 10;
  }
  const duration = typeof rec.duration === 'number'
    ? rec.duration
    : (t0 && t0.times.length ? t0.times[t0.times.length - 1] : 0);
  return {
    name: rec.name || 'clip', fps, duration, tracks, mappable: rec.mappable !== false,
    positionScale, rootPositionMode,
  };
}
export function clipStats(clip) {
  if (!clip || !Array.isArray(clip.tracks)) return null;
  const bones = new Set(clip.tracks.map((t) => t.bone));
  let frames = 0;
  for (const tr of clip.tracks) frames = Math.max(frames, tr.times.length);
  return {
    name: clip.name || 'clip',
    fps: clip.fps || DISPLAY_FPS,
    duration: clip.duration || 0,
    frames,
    trackCount: clip.tracks.length,
    boneCount: bones.size,
    bones: [...bones].sort(),
    hasRootTrack: clip.tracks.some((t) => boneNameToKey(t.bone) === 'hips' && t.unit === 'm'),
  };
}
export function trackOf(clip, bone, axis, unit = 'deg') {
  if (!clip) return null;
  return (clip.tracks || []).find((t) => t.bone === bone && t.axis === axis && t.unit === unit) || null;
}
// Lấy track theo KEY (chấp nhận mọi tên xương map được về key đó).
export function trackOfKey(clip, key, axis, unit = 'deg') {
  if (!clip) return null;
  return (clip.tracks || []).find(
    (t) => boneNameToKey(t.bone) === key && t.axis === axis && t.unit === unit,
  ) || null;
}
export function trackValuesAt(clip, bone, axis, timeSec, unit = 'deg') {
  const tr = trackOf(clip, bone, axis, unit);
  if (!tr) return null;
  return sampleTrackAt(tr, timeSec);
}
// Chỉ mục track theo KEY (WeakMap theo clip — clip bất biến trong lúc đo).
const _trackIndexCache = new WeakMap();
function trackIndex(clip) {
  let idx = _trackIndexCache.get(clip);
  if (idx) return idx;
  idx = new Map();
  for (const tr of clip?.tracks || []) {
    const key = boneNameToKey(tr.bone);
    if (!key) continue;
    const k = `${key}|${tr.axis}|${tr.unit}`;
    if (!idx.has(k)) idx.set(k, tr);
  }
  _trackIndexCache.set(clip, idx);
  return idx;
}
// Euler (deg) của 1 KEY tại frame i (nearest index theo times của track x).
export function eulerAtKey(clip, key, frameIdx) {
  const out = { x: 0, y: 0, z: 0, found: false };
  const idx = trackIndex(clip);
  for (const axis of ['x', 'y', 'z']) {
    const tr = idx.get(`${key}|${axis}|deg`);
    if (!tr || !tr.times.length) continue;
    const i = clamp(frameIdx, 0, tr.times.length - 1);
    out[axis] = tr.values[i];
    out.found = true;
  }
  return out;
}

// ---------- FK: vị trí + hướng thế giới của từng KEY tại 1 frame ----------
// pos[hips] = track vị trí hông (m) nếu có, ngược lại [0, 0.95, 0] (đứng).
// Trả { pos, dir, quat } keyed theo KEY. Memoize theo (clip, frame) — clip
// bất biến trong lúc đo nên an toàn; audit clip dài 120 fps dùng lại kết quả.
const _fkCache = new WeakMap();
export function fkFrame(clip, frameIdx) {
  const n = clipStats(clip)?.frames || 1;
  const fi = clamp(frameIdx, 0, Math.max(0, n - 1));
  let byFrame = _fkCache.get(clip);
  if (!byFrame) { byFrame = new Map(); _fkCache.set(clip, byFrame); }
  if (byFrame.has(fi)) return byFrame.get(fi);
  const result = fkFrameCompute(clip, fi);
  byFrame.set(fi, result);
  return result;
}
function fkFrameCompute(clip, fi) {
  const pos = {};
  const dir = {};
  const quat = {};
  // Gốc hông:
  // - 'relative-bob' (BVH qua importMocap): track hông chỉ có bob Y quanh
  //   tư thế nghỉ, đơn vị là đơn vị BVH gốc (CMU ~0,056 m/đơn vị) nên nhân
  //   clip.positionScale; X/Z không có nên giữ 0.
  // - 'absolute' (FBX/GLB/video-solve): track hông là vị trí tuyệt đối (m).
  const scale = clip.positionScale || 1;
  const px = trackOfKey(clip, 'hips', 'x', 'm');
  const py = trackOfKey(clip, 'hips', 'y', 'm');
  const pz = trackOfKey(clip, 'hips', 'z', 'm');
  const at = (tr) => (tr ? tr.values[clamp(fi, 0, tr.values.length - 1)] : null);
  let root;
  if (clip.rootPositionMode === 'relative-bob') {
    const bob = at(py);
    root = [
      (at(px) ?? 0) * scale,
      0.95 + (bob ?? 0) * scale,
      (at(pz) ?? 0) * scale,
    ];
  } else {
    root = [at(px) ?? 0, at(py) ?? 0.95, at(pz) ?? 0];
  }
  const order = ['hips', 'spine', 'neck', 'head',
    'shoulderL', 'armL', 'foreArmL', 'handL',
    'shoulderR', 'armR', 'foreArmR', 'handR',
    'thighL', 'shinL', 'footL', 'toeL',
    'thighR', 'shinR', 'footR', 'toeR'];
  const IDENTITY = [0, 0, 0, 1];
  for (const key of order) {
    const e = eulerAtKey(clip, key, fi);
    const local = e.found ? eulerToQuatXYZ([e.x, e.y, e.z]) : IDENTITY;
    const parent = ROLE_PARENT[key];
    const qWorld = parent && quat[parent] ? quatMultiply(quat[parent], local) : local;
    quat[key] = qWorld;
    dir[key] = quatApply(qWorld, ROLE_REST_DIR[key]);
    if (!parent) {
      pos[key] = [...root];
    } else {
      const off = ROLE_OFFSET[key];
      const rotated = quatApply(quat[parent], off);
      pos[key] = [
        pos[parent][0] + rotated[0],
        pos[parent][1] + rotated[1],
        pos[parent][2] + rotated[2],
      ];
    }
  }
  return { pos, dir, quat, frame: fi };
}
function angleBetween(a, b) {
  const d = clamp(
    (a[0] * b[0] + a[1] * b[1] + a[2] * b[2])
    / (Math.hypot(...a) * Math.hypot(...b) || 1), -1, 1,
  );
  return (Math.acos(d) * 180) / Math.PI;
}
// Góc gập của 1 khớp theo từng frame (độ). Góc = góc giữa 2 đoạn xương kề:
// 0° = duỗi thẳng (khuỷu/gối/cổ tay), riêng cổ chân/vai/hông tính từ tư thế nghỉ.
export function jointFlexSeries(clip, jointId) {
  const def = FLEX_JOINTS[jointId];
  if (!def) return null;
  // Khớp chỉ đo được khi CẢ HAI đoạn xương đều có track — thiếu một bên thì
  // trả null (không bịa góc hằng số từ tư thế nghỉ).
  if (!eulerAtKey(clip, def.a, 0).found || !eulerAtKey(clip, def.b, 0).found) return null;
  const n = clipStats(clip)?.frames || 0;
  const angles = [];
  for (let i = 0; i < n; i++) {
    const fk = fkFrame(clip, i);
    angles.push(angleBetween(fk.dir[def.a], fk.dir[def.b]));
  }
  const lim = LIMITS[def.limit];
  const violations = [];
  if (lim) {
    angles.forEach((a, i) => {
      if (a < lim[0] || a > lim[1]) violations.push({ frame: i, angle: Math.round(a * 10) / 10 });
    });
  }
  const min = angles.length ? Math.min(...angles) : 0;
  const max = angles.length ? Math.max(...angles) : 0;
  const mean = angles.length ? angles.reduce((s, v) => s + v, 0) / angles.length : 0;
  return { joint: jointId, limit: lim || null, angles, min, max, mean, violations };
}

// ---------- đo tay vung / trượt chân ----------
// Tay vung: biên độ quỹ đạo cổ tay (m) + độ dài đường đi (m) + biên độ góc vai.
export function handSwingMeasure(clip) {
  const n = clipStats(clip)?.frames || 0;
  const out = {};
  for (const side of ['L', 'R']) {
    const key = side === 'L' ? 'handL' : 'handR';
    const armKey = side === 'L' ? 'armL' : 'armR';
    const pts = [];
    for (let i = 0; i < n; i++) pts.push(fkFrame(clip, i).pos[key]);
    let pathM = 0;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
      minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
      minZ = Math.min(minZ, p[2]); maxZ = Math.max(maxZ, p[2]);
      if (i > 0) pathM += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1], p[2] - pts[i - 1][2]);
    }
    const rangeM = pts.length
      ? Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) : 0;
    const shoulder = jointFlexSeries(clip, side === 'L' ? 'shoulderL' : 'shoulderR');
    // Đối chiếu bằng sampleLimbTravel (clip-tracks.js) khi có đủ track tay.
    let travelCheck = null;
    const up = trackOfKey(clip, armKey, 'x', 'deg');
    const fo = trackOfKey(clip, side === 'L' ? 'foreArmL' : 'foreArmR', 'x', 'deg');
    if (up && fo) {
      try { travelCheck = sampleLimbTravel(up.values, fo.values, 0.28, 0.26); } catch { travelCheck = null; }
    }
    out[side] = {
      rangeM: Math.round(rangeM * 1000) / 1000,
      pathM: Math.round(pathM * 1000) / 1000,
      shoulderRangeDeg: shoulder ? Math.round((shoulder.max - shoulder.min) * 10) / 10 : 0,
      travelCheck,
    };
  }
  return out;
}
// Trượt chân: với mỗi bàn chân, các frame "chạm đất" (bàn chân thấp nhất,
// y <= minY + 2 cm) mà bàn chân vẫn dịch ngang -> cộng dồn quãng trượt (m).
// CHỈ ĐO ĐƯỢC khi clip có đủ track vị trí hông X VÀ Z (chuyển động gốc
// thật). importMocap thường chỉ giữ bob Y — khi đó gốc cố định, chân vung
// qua gốc sẽ cho số bằng độ dài sải chân chứ không phải trượt, nên trả
// measurable:false và KHÔNG bịa số (ghi rõ trong UI + manifest).
export function footSlideMeasure(clip) {
  const n = clipStats(clip)?.frames || 0;
  const stats = clipStats(clip);
  const hasXZ = !!(trackOfKey(clip, 'hips', 'x', 'm') && trackOfKey(clip, 'hips', 'z', 'm'));
  const out = { rootTrack: !!stats?.hasRootTrack, measurable: hasXZ, feet: {} };
  if (!hasXZ) {
    for (const side of ['L', 'R']) {
      out.feet[side] = { slideM: null, maxStepM: null, contactFrames: 0, minY: null };
    }
    out.totalSlideM = null;
    return out;
  }
  for (const side of ['L', 'R']) {
    const key = side === 'L' ? 'footL' : 'footR';
    const otherKey = side === 'L' ? 'footR' : 'footL';
    const pts = [];
    const other = [];
    for (let i = 0; i < n; i++) {
      const fk = fkFrame(clip, i);
      pts.push(fk.pos[key]);
      other.push(fk.pos[otherKey]);
    }
    let minY = Infinity;
    for (const p of pts) minY = Math.min(minY, p[1]);
    let slideM = 0;
    let contactFrames = 0;
    let maxStepM = 0;
    for (let i = 1; i < pts.length; i++) {
      // Bàn chân này là chân chống (thấp nhất, trong 2 cm của điểm thấp nhất).
      const contact = pts[i][1] <= minY + 0.02 && pts[i - 1][1] <= minY + 0.02
        && pts[i][1] <= other[i][1] + 0.005;
      if (!contact) continue;
      contactFrames++;
      const step = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][2] - pts[i - 1][2]);
      slideM += step;
      maxStepM = Math.max(maxStepM, step);
    }
    out.feet[side] = {
      slideM: Math.round(slideM * 1000) / 1000,
      maxStepM: Math.round(maxStepM * 1000) / 1000,
      contactFrames,
      minY: Math.round(minY * 1000) / 1000,
    };
  }
  out.totalSlideM = Math.round(
    (out.feet.L.slideM + out.feet.R.slideM) * 1000,
  ) / 1000;
  return out;
}

// ---------- audit clip ----------
// Cờ: spike (lệch nội suy tuyến tính > 8°), jitter (lệch trung bình trượt
// > 2°), frozen (biên độ < 0,5° cả clip -> tay/chân "chết"), limit (góc khớp
// vượt LIMITS). Điểm 100 trừ theo mức độ. Tất cả đều đo được từ axis track.
export function trackSpikeDeviations(track, thresholdDeg = SPIKE_DEG) {
  const v = track?.values || [];
  const out = [];
  for (let i = 1; i < v.length - 1; i++) {
    const mid = (v[i - 1] + v[i + 1]) / 2;
    const dev = Math.abs(v[i] - mid);
    if (dev > thresholdDeg) out.push({ frame: i, dev });
  }
  return out;
}
export function detectTrackSpikes(track, thresholdDeg = SPIKE_DEG) {
  return trackSpikeDeviations(track, thresholdDeg).map((d) => d.frame);
}
export function trackJitterMean(track) {
  const v = track?.values || [];
  if (v.length < 3) return 0;
  let sum = 0;
  for (let i = 1; i < v.length - 1; i++) {
    sum += Math.abs(v[i] - (v[i - 1] + v[i] + v[i + 1]) / 3);
  }
  return sum / (v.length - 2);
}
export function auditClip(clip, opts = {}) {
  const spikeDeg = opts.spikeDeg ?? SPIKE_DEG;
  const jitterDeg = opts.jitterDeg ?? JITTER_DEG;
  const flags = [];
  const stats = clipStats(clip);
  const n = stats?.frames || 0;
  // 1) spike / jitter / frozen trên từng axis track (deg).
  const seenKeys = new Set();
  for (const tr of clip?.tracks || []) {
    if (tr.unit !== 'deg') continue;
    const key = boneNameToKey(tr.bone);
    if (key) seenKeys.add(key);
    const spikes = detectTrackSpikes(tr, spikeDeg);
    if (spikes.length) {
      flags.push({
        kind: 'spike', bone: tr.bone, axis: tr.axis, frames: spikes,
        severity: spikes.length >= 5 ? 'high' : spikes.length >= 2 ? 'medium' : 'low',
        value: spikes.length,
        message: `${tr.bone}.${tr.axis}: ${spikes.length} spike (lệch nội suy > ${spikeDeg}°)`,
      });
    }
    const jit = trackJitterMean(tr);
    if (jit > jitterDeg) {
      flags.push({
        kind: 'jitter', bone: tr.bone, axis: tr.axis, frames: [],
        severity: jit > 4 ? 'high' : 'medium', value: Math.round(jit * 100) / 100,
        message: `${tr.bone}.${tr.axis}: jitter trung bình ${jit.toFixed(2)}° > ${jitterDeg}°`,
      });
    }
  }
  // 2) frozen: KEY có track nhưng biên độ góc tối đa < 0,5° cả clip.
  for (const key of seenKeys) {
    let range = 0;
    for (const axis of ['x', 'y', 'z']) {
      const tr = trackOfKey(clip, key, axis, 'deg');
      if (!tr || !tr.values.length) continue;
      range = Math.max(range, Math.max(...tr.values) - Math.min(...tr.values));
    }
    if (range < FROZEN_DEG) {
      flags.push({
        kind: 'frozen', bone: key, axis: '', frames: [],
        severity: 'medium', value: Math.round(range * 100) / 100,
        message: `${key}: biên độ góc chỉ ${range.toFixed(2)}° — khớp gần như không cử động`,
      });
    }
  }
  // 3) góc khớp vượt LIMITS (FK).
  const flex = {};
  for (const jointId of Object.keys(FLEX_JOINTS)) {
    const s = jointFlexSeries(clip, jointId);
    if (!s) continue;
    flex[jointId] = {
      min: Math.round(s.min * 10) / 10, max: Math.round(s.max * 10) / 10,
      mean: Math.round(s.mean * 10) / 10, limit: s.limit,
      violationFrames: s.violations.length,
    };
    if (s.violations.length) {
      const pct = n ? (s.violations.length / n) * 100 : 0;
      flags.push({
        kind: 'limit', bone: jointId, axis: '', frames: s.violations.map((v) => v.frame),
        severity: pct > 5 ? 'high' : 'medium', value: s.violations.length,
        message: `${jointId}: ${s.violations.length}/${n} frame vượt giới hạn [${s.limit}] (${pct.toFixed(1)}%)`,
      });
    }
  }
  const counts = {
    high: flags.filter((f) => f.severity === 'high').length,
    medium: flags.filter((f) => f.severity === 'medium').length,
    low: flags.filter((f) => f.severity === 'low').length,
  };
  const score = clamp(100 - 12 * counts.high - 6 * counts.medium - 2 * counts.low, 0, 100);
  return {
    clip: clip?.name || 'clip', frames: n, score,
    counts, flags, flex,
    handSwing: handSwingMeasure(clip),
    footSlide: footSlideMeasure(clip),
  };
}
export function confidenceFromAudit(audit) {
  const score = typeof audit?.score === 'number' ? audit.score : 0;
  return {
    score,
    level: score >= 85 ? 'high' : score >= 60 ? 'medium' : 'low',
    label: score >= 85 ? 'Cao' : score >= 60 ? 'Trung bình' : 'Thấp',
  };
}

// ---------- xuất BVH từ axis tracks ----------
// Hierarchy CMU 31 khớp (JOINT_ORDER/PARENT), offset xấp xỉ cho người 1,8 m
// (ghi rõ trong UI + manifest: cần hiệu chỉnh trong Blender nếu retarget
// chính xác). Thứ tự kênh quay ZXY như file CMU gốc. Vị trí gốc tính bằng
// mét; không có track vị trí hông thì hông đứng yên ở 0,95 m.
export const BVH_OFFSETS = {
  Hips: [0, 0, 0], LHipJoint: [0.09, 0, 0], RHipJoint: [-0.09, 0, 0],
  LeftUpLeg: [0, -0.05, 0], RightUpLeg: [0, -0.05, 0],
  LeftLeg: [0, -0.42, 0], RightLeg: [0, -0.42, 0],
  LeftFoot: [0, -0.42, 0], RightFoot: [0, -0.42, 0],
  LeftToeBase: [0, -0.06, 0.15], RightToeBase: [0, -0.06, 0.15],
  LowerBack: [0, 0.10, 0], Spine: [0, 0.10, 0], Spine1: [0, 0.15, 0],
  Neck: [0, 0.12, 0], Neck1: [0, 0.08, 0], Head: [0, 0.10, 0],
  LeftShoulder: [0.12, 0.14, 0], RightShoulder: [-0.12, 0.14, 0],
  LeftArm: [0.08, 0, 0], RightArm: [-0.08, 0, 0],
  LeftForeArm: [0.28, 0, 0], RightForeArm: [-0.28, 0, 0],
  LeftHand: [0.26, 0, 0], RightHand: [-0.26, 0, 0],
  LeftFingerBase: [0.09, 0, 0], RightFingerBase: [-0.09, 0, 0],
  LeftHandIndex1: [0.05, 0, 0], RightHandIndex1: [-0.05, 0, 0],
  LThumb: [-0.03, 0, 0.04], RThumb: [0.03, 0, 0.04],
};
export const BVH_END_SITES = {
  LeftToeBase: [0, 0, 0.08], RightToeBase: [0, 0, 0.08],
  Head: [0, 0.10, 0], LeftHandIndex1: [0.05, 0, 0], RightHandIndex1: [-0.05, 0, 0],
  LThumb: [-0.03, 0, 0.04], RThumb: [0.03, 0, 0.04],
};
export function exportBVHText(clip, { name = null, fps = null } = {}) {
  const stats = clipStats(clip);
  if (!stats) throw new Error('BVH: clip rỗng');
  const useFps = fps || clip.fps || DISPLAY_FPS;
  const n = stats.frames;
  const children = {};
  for (const j of JOINT_ORDER) children[j] = [];
  for (const j of JOINT_ORDER) {
    const p = PARENT[j];
    if (p) children[p].push(j);
  }
  const fmt = (v) => (Math.round(v * 10000) / 10000).toFixed(4);
  const lines = ['HIERARCHY'];
  const writeJoint = (joint, depth) => {
    const pad = '  '.repeat(depth);
    const isRoot = PARENT[joint] === null;
    lines.push(`${pad}${isRoot ? 'ROOT' : 'JOINT'} ${joint}`);
    lines.push(`${pad}{`);
    const off = BVH_OFFSETS[joint] || [0, 0, 0];
    lines.push(`${pad}  OFFSET ${fmt(off[0])} ${fmt(off[1])} ${fmt(off[2])}`);
    lines.push(isRoot
      ? `${pad}  CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation`
      : `${pad}  CHANNELS 3 Zrotation Xrotation Yrotation`);
    for (const c of children[joint]) writeJoint(c, depth + 1);
    if (BVH_END_SITES[joint]) {
      const e = BVH_END_SITES[joint];
      lines.push(`${pad}  End Site`);
      lines.push(`${pad}  {`);
      lines.push(`${pad}    OFFSET ${fmt(e[0])} ${fmt(e[1])} ${fmt(e[2])}`);
      lines.push(`${pad}  }`);
    }
    lines.push(`${pad}}`);
  };
  writeJoint('Hips', 0);
  lines.push('MOTION');
  lines.push(`Frames: ${n}`);
  lines.push(`Frame Time: ${(1 / useFps).toFixed(6)}`);
  const px = trackOfKey(clip, 'hips', 'x', 'm');
  const py = trackOfKey(clip, 'hips', 'y', 'm');
  const pz = trackOfKey(clip, 'hips', 'z', 'm');
  const scale = clip.positionScale || 1;
  for (let i = 0; i < n; i++) {
    const row = [];
    for (const joint of JOINT_ORDER) {
      const key = CMU_TO_KEY[joint];
      if (joint === 'Hips') {
        // Vị trí gốc: 'relative-bob' (BVH) thì Y = 0,95 + bob*scale, X/Z = 0;
        // 'absolute' thì lấy trực tiếp (m). Xuất BVH theo mét.
        if (clip.rootPositionMode === 'relative-bob') {
          row.push(fmt(0));
          row.push(fmt(0.95 + (py ? py.values[clamp(i, 0, py.values.length - 1)] : 0) * scale));
          row.push(fmt(0));
        } else {
          row.push(fmt(px ? px.values[clamp(i, 0, px.values.length - 1)] : 0));
          row.push(fmt(py ? py.values[clamp(i, 0, py.values.length - 1)] : 0.95));
          row.push(fmt(pz ? pz.values[clamp(i, 0, pz.values.length - 1)] : 0));
        }
      }
      if (!key) { row.push('0.0000', '0.0000', '0.0000'); continue; }
      const e = eulerAtKey(clip, key, i);
      row.push(fmt(e.z), fmt(e.x), fmt(e.y));
    }
    lines.push(row.join(' '));
  }
  return lines.join('\n') + '\n';
}

// ---------- manifest JSON ----------
export function buildManifest({ character = null, clips = [], mapping = null, audits = [], notes = [] } = {}) {
  return {
    tool: 'FBX Mocap Studio (Demo-Game3D)',
    version: 1,
    generatedAt: new Date().toISOString(),
    honesty: 'Chạy trong trình duyệt theo luật đo được, không phải AI cloud. Trình duyệt không xuất được FBX trực tiếp.',
    limits: [
      'Offset BVH xuất ra là xấp xỉ cho người 1,8 m.',
      'Góc khớp đo bằng FK với chiều dài đoạn xương cố định (không phải chiều dài thật của rig).',
      'Trượt chân không có track vị trí hông X/Z thì không đo được (không bịa số).',
    ],
    character: character ? {
      name: character.name || null, size: character.size ?? null,
      bones: character.bones ?? null, clips: character.clips ?? null,
    } : null,
    mapping: mapping || null,
    clips: clips.map((c, i) => ({
      name: c.name, fps: c.fps, duration: c.duration,
      frames: clipStats(c)?.frames ?? 0,
      auditScore: audits[i]?.score ?? null,
      flags: audits[i]?.flags?.length ?? 0,
    })),
    notes,
  };
}

// ---------- axis tracks -> THREE.AnimationClip (cần THREE thật, browser) ----------
// keyBone: KEY -> tên xương thật trên rig (từ autoMap/resolveClipBoneMap).
// Mỗi KEY có track -> 1 QuaternionKeyframeTrack theo tên xương thật.
export function axisTracksToThreeClip(THREE, axisTracks, keyBone, duration, name) {
  if (!THREE || !THREE.AnimationClip || !THREE.QuaternionKeyframeTrack) {
    throw new Error('axisTracksToThreeClip: cần THREE (AnimationClip + QuaternionKeyframeTrack)');
  }
  const byKey = new Map();
  for (const tr of axisTracks || []) {
    if (tr.unit !== 'deg') continue;
    const key = boneNameToKey(tr.bone) || tr.bone;
    if (!byKey.has(key)) byKey.set(key, { times: tr.times, x: null, y: null, z: null });
    const slot = byKey.get(key);
    if (tr.axis === 'x') slot.x = tr.values;
    if (tr.axis === 'y') slot.y = tr.values;
    if (tr.axis === 'z') slot.z = tr.values;
  }
  const tracks = [];
  for (const [key, slot] of byKey) {
    const boneName = (keyBone && keyBone[key]) || key;
    if (!boneName) continue;
    const n = slot.times.length;
    const quats = [];
    for (let i = 0; i < n; i++) {
      const q = eulerToQuatXYZ([
        slot.x ? slot.x[i] : 0, slot.y ? slot.y[i] : 0, slot.z ? slot.z[i] : 0,
      ]);
      quats.push(q[0], q[1], q[2], q[3]);
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${boneName}.quaternion`, slot.times, quats));
  }
  return new THREE.AnimationClip(name || 'mocap', duration || 0, tracks);
}

// ---------- danh mục mocap: interface THẬT của builder 2 ----------
// js/fbx-mocap-catalog.js ĐÃ CÓ (builder 2, xuất hiện trong lúc builder 1
// làm). Exports thật: CMU_12, CMU_AUDIT, cmuEntry(e), packEntry(pack, clip),
// buildPackEntries(), buildUploadEntry({...}), buildVideoEntry({...}),
// attachAudit(entry, audit), buildCatalog({cmuIndex, uploads, videos}),
// searchCatalog(entries, {query, source, minDuration, maxDuration}),
// auditTracks(tracks, {thresholdDeg}), auditSummary(audit),
// sourceLabel(source), reliabilityLabel(level).
// Shape entry của catalog: source 'cmu'/'pack'/'upload'/'video' (thường),
// `duration` (giây, không phải `seconds`), `reliability: {level,label,reason}`
// (không có điểm confidence 0-100), `audit` dạng {status, limbJoints, spike,
// footSlide, notes}. Trang Motion Library chuẩn hóa entry catalog về shape
// nội bộ (source 'CMU', `seconds`, confidence suy từ reliability) qua
// normalizeCatalogEntry() — xem js/fbx-motion-library-app.js.
// Fallback khi module chưa có: buildCmuCatalogEntries(indexJson) +
// filterCatalogEntries() trong file này.
export const MOCAP_CATALOG_MIN_INTERFACE = {
  module: 'js/fbx-mocap-catalog.js',
  owner: 'builder 2',
  status: 'ĐÃ CÓ — đã nối thật trong js/fbx-motion-library-app.js (loadCmuCatalog)',
  realExports: [
    'CMU_12 (12 mục: file/state/cmuLabel/bytes/frames/fps/seconds)',
    'cmuEntry(e) -> entry {id, name, source:"cmu", duration, reliability, audit}',
    'buildCatalog({cmuIndex, uploads, videos})',
    'searchCatalog(entries, {query, source, minDuration, maxDuration})',
    'buildVideoEntry({...}) / buildUploadEntry({...})',
    'attachAudit(entry, audit) / auditTracks(tracks) / auditSummary(audit)',
  ],
  normalizeInLibrary: 'normalizeCatalogEntry(): source cmu->CMU, duration->seconds, reliability high/medium/low -> confidence 90/70/40 (ước lượng, chưa phải điểm audit 0-100 đã đo)',
  fallbackInThisFile: [
    'buildCmuCatalogEntries(indexJson)',
    'filterCatalogEntries(entries, {query, state, source, minConfidence})',
    'confidenceFromAudit(audit)',
  ],
  note: 'Catalog đánh footSlide là "not-computed" (track xoay không đủ dữ kiện vị trí world); trang studio/cleaner cũng KHÔNG bịa số khi thiếu track vị trí hông X/Z (measurable:false) — chỉ đo khi có đủ track gốc thật (clip video solveClip có đủ).',
};
export function normalizeCatalogEntry(e) {
  if (!e) return null;
  const level = e.reliability?.level || null;
  const confByLevel = { high: 90, medium: 70, low: 40 };
  return {
    ...e,
    source: e.source === 'cmu' ? 'CMU' : e.source,
    seconds: e.seconds ?? e.duration ?? null,
    confidence: typeof e.confidence === 'number' ? e.confidence
      : (level && confByLevel[level] != null ? confByLevel[level] : null),
    confidenceLevel: level,
    confidenceEstimated: typeof e.confidence !== 'number' && level != null,
    catalogAudit: e.audit || null,
  };
}
export function buildCmuCatalogEntries(indexJson) {
  if (!Array.isArray(indexJson)) return [];
  return indexJson
    .filter((e) => e && e.file)
    .map((e) => ({
      id: `cmu-${String(e.file).replace(/\.bvh$/i, '')}`,
      file: e.file,
      name: e.state || String(e.file).replace(/\.bvh$/i, ''),
      state: e.state || 'Unknown',
      cmuLabel: e.cmu_label || e.state || '',
      bytes: e.bytes ?? null,
      frames: e.frames ?? null,
      fps: e.fps ?? 120,
      seconds: e.seconds ?? null,
      joints: e.joints ?? 31,
      valid: e.valid !== false,
      source: 'CMU',
      confidence: e.valid === false ? 0 : null, // null = chưa audit, đo sau khi parse
    }));
}
export function filterCatalogEntries(entries, { query = '', state = 'all', source = 'all', minConfidence = null } = {}) {
  const q = String(query || '').trim().toLowerCase();
  return (entries || []).filter((e) => {
    if (state !== 'all' && e.state !== state) return false;
    if (source !== 'all' && e.source !== source) return false;
    if (minConfidence !== null && minConfidence !== undefined
      && typeof e.confidence === 'number' && e.confidence < minConfidence) return false;
    if (!q) return true;
    return [e.name, e.file, e.state, e.cmuLabel, e.source]
      .filter(Boolean).some((s) => String(s).toLowerCase().includes(q));
  });
}
export function catalogStats(entries) {
  const list = entries || [];
  return {
    total: list.length,
    cmu: list.filter((e) => e.source === 'CMU').length,
    user: list.filter((e) => e.source === 'user').length,
    states: [...new Set(list.map((e) => e.state))].sort(),
    audited: list.filter((e) => typeof e.confidence === 'number').length,
  };
}

// ---------- trình duyệt ----------
// CHỈ chạy initApp trên đúng trang studio (#file-mocap chỉ có ở
// tools/fbx-mocap-studio.html). Module này còn được import làm thư viện
// helper (auditClip, clipStats...) bởi batch/cleaner/blender/trimmer/
// motion-library/video-mocap — chạy initApp ở đó chỉ gây lỗi console
// (Viewer cần #viewport, setStep cần #next-label) mà không làm gì được.
// (builder 3, 2026-12-01 — sửa lỗi console trên 5 trang + clip-library.)
if (typeof document !== 'undefined' && document.getElementById('file-mocap')) {
  initApp().catch((err) => console.error('[fbx-mocap-studio]', err));
}
async function initApp() {
  const { Viewer } = await import('./viewer.js');
  const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
  const THREE = await import('three');
  const { ProgressBar } = await import('./progress-bar.js');
  const $ = (id) => document.getElementById(id);
  const toast = (msg) => {
    const t = $('toast'); if (!t) return;
    t.textContent = msg; t.classList.add('show');
    setTimeout(() => t.classList.remove('show'), 4000);
  };
  const escapeHtml = (s) => String(s ?? '').replace(/[&<>\"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const download = (name, blob) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  let lang = getLang();
  const applyLang = () => { applyI18n(lang); applyFbxMocapI18n(lang); };

  const viewer = new Viewer($('viewport'));
  const bar = new ProgressBar($('progress-box'), {
    label: '', cancellable: true,
    onCancel: () => { if (abortCtl) abortCtl.abort(); },
    texts: {
      cancelBtn: tt(lang, 'fbxMocapCancel'), running: (d) => `Đang chạy ${d}`,
      done: (d) => `Xong trong ${d}`, stopped: (d) => `Dừng sau ${d}`,
      cancelledLabel: tt(lang, 'fbxMocapCancelled'),
      cancelledAfter: (d) => `Đã hủy sau ${d}`,
      almostDone: 'Sắp xong', remaining: (d) => `Còn khoảng ${d} (ước tính)`,
    },
  });
  $('progress-box').style.display = 'none';

  let charObj = null, charMeta = null, bones = [], boneNames = [];
  let keyBone = {}; // KEY -> tên xương thật trên nhân vật
  let mapping = null;
  let mixer = null, currentAction = null, currentThreeClip = null;
  let playing = false, loopOn = true, speed = 1, isScrubbing = false;
  const clips = []; // clip chuẩn {name,fps,duration,tracks}
  let selectedIdx = -1;
  let abortCtl = null;

  window.__fbxMocapStudio = {
    get state() {
      return {
        loaded: !!charObj, file: charMeta?.name || null, bones: bones.length,
        clips: clips.map((c) => c.name), selected: selectedIdx,
        mapping: mapping ? mapping.summary : null, playing,
      };
    },
  };

  function setStep(n) {
    document.querySelectorAll('#steps .step').forEach((el, i) => {
      el.classList.toggle('done', i < n);
      el.classList.toggle('active', i === n);
    });
    $('next-label').textContent = [
      'Tiếp theo: nhập nhân vật (.fbx/.glb) đã rig.',
      'Tiếp theo: nhập file mocap (.fbx/.bvh) hoặc chọn clip CMU.',
      'Tiếp theo: bấm "Retarget" rồi "Đo clip" để đo tay vung / trượt chân / góc khớp.',
      'Tiếp theo: xuất GLB / BVH / manifest.',
    ][n] || '';
  }
  setStep(0);

  $('btn-what').addEventListener('click', () => $('what-box').classList.toggle('open'));
  $('btn-lang').addEventListener('click', () => {
    lang = lang === 'vi' ? 'en' : 'vi';
    try { localStorage.setItem('demo3d-lang', lang); } catch { /* ignore */ }
    applyLang();
  });
  $('btn-import-char').addEventListener('click', () => $('file-char').click());
  $('btn-import-char2').addEventListener('click', () => $('file-char').click());
  $('btn-import-mocap').addEventListener('click', () => $('file-mocap').click());
  $('btn-fit').addEventListener('click', () => viewer.fitModel());
  $('btn-reset-view').addEventListener('click', () => { viewer.resetCamera(); if (viewer.model) viewer.fitModel(); });
  $('btn-wire2').addEventListener('click', () => {
    const on = !$('btn-wire2').classList.contains('on');
    $('btn-wire2').classList.toggle('on', on);
    if (viewer.model) viewer.setDisplayMode(on ? 'wireframe' : 'material');
  });
  $('btn-skeleton2').addEventListener('click', () => {
    const on = !$('btn-skeleton2').classList.contains('on');
    $('btn-skeleton2').classList.toggle('on', on);
    viewer.setSkeletonVisible(on);
  });
  $('opt-grid').addEventListener('change', (e) => viewer.setGrid(e.target.checked));
  $('opt-loop').addEventListener('change', (e) => {
    loopOn = e.target.checked;
    if (currentAction) currentAction.setLoop(loopOn ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
  });
  $('speed-select').addEventListener('change', (e) => {
    speed = parseFloat(e.target.value) || 1;
    if (currentAction) currentAction.timeScale = speed;
  });

  function collectBones(obj) {
    bones = [];
    obj.traverse((o) => { if (o.isBone) bones.push(o); });
    boneNames = bones.map((b) => b.name);
    mapping = autoMap(boneNames);
    keyBone = {};
    for (const [role, boneName] of Object.entries(mapping.map || {})) {
      const key = ROLE_TO_KEY[role];
      if (key && !keyBone[key]) keyBone[key] = boneName;
    }
    $('map-info').textContent = mapping.summary
      || `Mapping: ${Object.keys(mapping.map || {}).length}/23 vai trò khớp tên xương.`;
  }

  async function loadCharacter(file) {
    const buf = await file.arrayBuffer();
    const ext = file.name.split('.').pop().toLowerCase();
    let obj;
    if (ext === 'glb' || ext === 'gltf') {
      const gltf = await new GLTFLoader().parseAsync(buf, '');
      obj = gltf.scene;
      for (const a of gltf.animations || []) {
        clips.push({ name: `${file.name}:${a.name || 'clip'}`, fps: DISPLAY_FPS, duration: a.duration, tracks: normalizeAxisTracks(a.tracks) });
      }
    } else {
      // FBXLoader r160 KHÔNG có parseAsync — dùng parse() đồng bộ, trả Group.
      obj = new FBXLoader().parse(buf, '');
      for (const a of obj.animations || []) {
        clips.push({ name: `${file.name}:${a.name || 'clip'}`, fps: DISPLAY_FPS, duration: a.duration, tracks: normalizeAxisTracks(a.tracks) });
      }
    }
    if (charObj) viewer.scene.remove(charObj);
    charObj = obj;
    charMeta = { name: file.name, size: file.size, clips: (obj.animations || []).length };
    viewer.setObject(obj);
    viewer.snapshotRestPose();
    collectBones(obj);
    viewer.fitModel();
    $('char-status').textContent = `${file.name} — ${bones.length} xương`;
    $('char-status').classList.remove('bad');
    $('char-status').classList.add('ok');
    $('empty-state').style.display = 'none';
    renderClips();
    setStep(1);
    toast(`Đã nhập nhân vật ${file.name} (${bones.length} xương).`);
  }
  $('file-char').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try { await loadCharacter(f); } catch (err) { toast(`Lỗi nhập nhân vật: ${err.message}`); }
    e.target.value = '';
  });

  async function loadMocapFile(file) {
    const ext = file.name.split('.').pop().toLowerCase();
    const buf = await file.arrayBuffer();
    let added = 0;
    if (ext === 'bvh') {
      const text = new TextDecoder().decode(buf);
      const { clips: bvhClips } = bvhToStudioClip(text, file.name, { targetMapping: mapping?.map || null });
      for (const c of bvhClips) {
        c.name = `${file.name}:${c.name}`; clips.push(c); added++;
      }
    } else if (ext === 'glb' || ext === 'gltf') {
      const gltf = await new GLTFLoader().parseAsync(buf, '');
      for (const a of gltf.animations || []) {
        clips.push({ name: `${file.name}:${a.name || 'clip'}`, fps: DISPLAY_FPS, duration: a.duration, tracks: normalizeAxisTracks(a.tracks) });
        added++;
      }
    } else {
      const obj = new FBXLoader().parse(buf, '');
      for (const a of obj.animations || []) {
        clips.push({ name: `${file.name}:${a.name || 'clip'}`, fps: DISPLAY_FPS, duration: a.duration, tracks: normalizeAxisTracks(a.tracks) });
        added++;
      }
      if (!added) toast('File FBX này không có clip animation nào.');
    }
    renderClips();
    setStep(2);
    toast(`Đã nhập ${file.name}: +${added} clip.`);
  }
  $('file-mocap').addEventListener('change', async (e) => {
    for (const f of e.target.files) {
      try { await loadMocapFile(f); } catch (err) { toast(`Lỗi nhập ${f.name}: ${err.message}`); }
    }
    e.target.value = '';
  });

  // Kéo-thả file vào viewport.
  $('viewport').addEventListener('dragover', (e) => { e.preventDefault(); $('viewport').classList.add('drop'); });
  $('viewport').addEventListener('dragleave', () => $('viewport').classList.remove('drop'));
  $('viewport').addEventListener('drop', async (e) => {
    e.preventDefault();
    $('viewport').classList.remove('drop');
    for (const f of e.dataTransfer.files) {
      const ext = f.name.split('.').pop().toLowerCase();
      try {
        if ((ext === 'fbx' || ext === 'glb' || ext === 'gltf') && !charObj) await loadCharacter(f);
        else await loadMocapFile(f);
      } catch (err) { toast(`Lỗi nhập ${f.name}: ${err.message}`); }
    }
  });

  function renderClips() {
    const box = $('clip-list');
    box.innerHTML = '';
    $('clip-count').textContent = `Hiện ${clips.length} clip.`;
    if (!clips.length) {
      box.innerHTML = '<p class="muted">Chưa có clip nào — nhập file mocap hoặc nhân vật có sẵn clip.</p>';
      return;
    }
    clips.forEach((c, i) => {
      const st = clipStats(c);
      const b = document.createElement('button');
      b.className = 'clip-btn' + (i === selectedIdx ? ' active' : '');
      b.type = 'button';
      b.innerHTML = `<b>${escapeHtml(c.name)}</b><span>${formatTime(st.duration)} · ${st.frames} frame · ${st.boneCount} xương · ${st.fps} fps</span>`;
      b.addEventListener('click', () => { selectedIdx = i; renderClips(); renderSelected(); });
      box.appendChild(b);
    });
  }
  function renderSelected() {
    const c = clips[selectedIdx];
    $('btn-play').disabled = !c || !charObj;
    $('btn-measure').disabled = !c;
    $('btn-export-bvh').disabled = !c;
    $('btn-export-glb').disabled = !c || !charObj;
    $('btn-export-manifest').disabled = !c;
    if (!c) { $('sel-name').textContent = 'Chưa chọn clip nào.'; $('sel-meta').textContent = 'Chọn một clip để xem trước và đo.'; return; }
    const st = clipStats(c);
    $('sel-name').textContent = c.name;
    $('sel-meta').textContent = `${formatTime(st.duration)} · ${st.frames} frame · ${st.boneCount} xương · ${st.fps} fps`
      + (st.hasRootTrack ? ' · có track vị trí hông' : ' · không có track vị trí hông');
  }

  function stopPlayback() {
    if (mixer) mixer.stopAllAction();
    if (viewer) viewer.resetPose();
    playing = false;
    $('btn-play').textContent = tt(lang, 'fbxMocapPlay');
    $('btn-play').disabled = !clips[selectedIdx] || !charObj;
  }
  function buildThreeClip(c) {
    return axisTracksToThreeClip(THREE, c.tracks, keyBone, c.duration, c.name);
  }
  $('btn-play').addEventListener('click', () => {
    const c = clips[selectedIdx];
    if (!c || !charObj) return;
    if (playing) { stopPlayback(); return; }
    try {
      stopPlayback(); // chống dồn tư thế: reset về tư thế nghỉ trước khi tạo action mới
      if (!mixer) mixer = new THREE.AnimationMixer(charObj);
      currentThreeClip = buildThreeClip(c);
      currentAction = mixer.clipAction(currentThreeClip);
      currentAction.setLoop(loopOn ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
      currentAction.clampWhenFinished = !loopOn;
      currentAction.timeScale = speed;
      currentAction.play();
      playing = true;
      $('btn-play').textContent = tt(lang, 'fbxMocapStop');
      $('btn-stop').disabled = false;
      $('seek').disabled = false;
      $('seek').max = Math.max(1, Math.round(c.duration * 100));
    } catch (err) { toast(`Không phát được clip: ${err.message}`); }
  });
  $('btn-stop').addEventListener('click', () => { stopPlayback(); $('btn-stop').disabled = true; });
  $('seek').addEventListener('input', (e) => {
    if (!currentAction || !clips[selectedIdx]) return;
    isScrubbing = true;
    const t = (parseFloat(e.target.value) / 100) * clips[selectedIdx].duration;
    currentAction.paused = true;
    currentAction.time = t;
    mixer.update(0);
    isScrubbing = false;
  });
  viewer.onTick = (dt) => {
    if (playing && mixer && currentAction && !currentAction.paused) mixer.update(dt);
    if (currentAction && clips[selectedIdx]) {
      const c = clips[selectedIdx];
      const t = currentAction.time % (c.duration || 1);
      $('time-label').textContent = `${t.toFixed(2)}s / ${c.duration.toFixed(2)}s`;
      $('frame-label').textContent = `Khung ${timeToFrame(t, c.fps)} / ${clipStats(c).frames}`;
      if (!isScrubbing) $('seek').value = String(Math.round((t / c.duration) * 100));
    }
  };

  // Retarget + đo: pipeline có % thật + Hủy thật (runSteps + AbortController).
  $('btn-retarget').addEventListener('click', async () => {
    const c = clips[selectedIdx];
    if (!c || !charObj) { toast('Cần nhân vật + clip trước.'); return; }
    abortCtl = new AbortController();
    $('progress-box').style.display = '';
    try {
      const res = await runSteps([
        { label: 'Chuẩn hóa axis track…', run: async () => { c.tracks = normalizeAxisTracks(c.tracks); } },
        { label: 'Map xương nguồn -> KEY -> xương nhân vật…', run: async () => { collectBones(charObj); } },
        { label: 'Đo góc khớp / tay vung / trượt chân…', run: async () => { window.__lastAudit = auditClip(c); } },
        { label: 'Kiểm biến dạng (rigbiendang)…', run: async () => { /* xem nút Kiểm biến dạng */ } },
      ], { bar, signal: abortCtl.signal });
      if (res && res.cancelled) { toast(tt(lang, 'fbxMocapCancelled')); return; }
      if (res && res.error) { toast(`Lỗi: ${res.error.message || res.error}`); return; }
      renderMeasure(window.__lastAudit);
      setStep(3);
      toast('Retarget + đo xong — xem bảng kết quả bên phải.');
    } catch (err) {
      if (err && err.name === 'AbortError') toast(tt(lang, 'fbxMocapCancelled'));
      else toast(`Lỗi: ${err.message}`);
    } finally { $('progress-box').style.display = 'none'; }
  });
  $('btn-measure').addEventListener('click', () => {
    const c = clips[selectedIdx];
    if (!c) return;
    renderMeasure(auditClip(c));
  });
  function renderMeasure(audit) {
    if (!audit) return;
    const c = clips[selectedIdx];
    const conf = confidenceFromAudit(audit);
    $('measure-result').innerHTML = `
      <p><b>${escapeHtml(audit.clip)}</b> — ${tt(lang, 'fbxMocapScore')}: <b>${audit.score}/100</b> (${conf.label})</p>
      <p>Tay vung trái: ${audit.handSwing.L.rangeM} m (đường đi ${audit.handSwing.L.pathM} m) · phải: ${audit.handSwing.R.rangeM} m (đường đi ${audit.handSwing.R.pathM} m)</p>
      <p>Trượt chân: ${audit.footSlide.measurable ? `trái ${audit.footSlide.feet.L.slideM} m · phải ${audit.footSlide.feet.R.slideM} m · tổng ${audit.footSlide.totalSlideM} m (${tt(lang, 'fbxMocapRootTrack')})` : `không đo được — ${tt(lang, 'fbxMocapNoRootTrack')}`}</p>
      <table class="measure-table"><thead><tr><th>Khớp</th><th>Min°</th><th>Max°</th><th>Giới hạn</th><th>Frame vi phạm</th></tr></thead><tbody>
      ${Object.entries(audit.flex).map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td>${v.min}</td><td>${v.max}</td><td>${v.limit ? v.limit.join('–') : '—'}</td><td>${v.violationFrames}</td></tr>`).join('')}
      </tbody></table>`;
    const box = $('flags-list');
    box.innerHTML = '';
    if (!audit.flags.length) { box.innerHTML = `<p class="muted">${tt(lang, 'fbxMocapNoFlags')}</p>`; return; }
    for (const f of audit.flags.slice(0, 40)) {
      const p = document.createElement('p');
      p.className = `flag ${f.severity}`;
      p.textContent = `[${f.severity}] ${f.kind}: ${f.message}`;
      box.appendChild(p);
    }
    if (audit.flags.length > 40) {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = `…và ${audit.flags.length - 40} cờ nữa (xem manifest JSON).`;
      box.appendChild(p);
    }
    void c;
  }

  // Kiểm biến dạng: so tư thế hiện tại của rig với tư thế nghỉ đã snapshot.
  $('btn-deform').addEventListener('click', () => {
    if (!charObj || !viewer.restPose) { toast('Cần nhân vật đã nhập.'); return; }
    try {
      const current = {};
      for (const b of bones) {
        const e = new THREE.Euler().setFromQuaternion(b.quaternion, 'XYZ');
        current[b.name] = [e.x * 180 / Math.PI, e.y * 180 / Math.PI, e.z * 180 / Math.PI];
      }
      const rest = {};
      for (const [name, pose] of viewer.restPose) {
        if (pose.quaternion) {
          const q = new THREE.Quaternion(...pose.quaternion);
          const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
          rest[name] = [e.x * 180 / Math.PI, e.y * 180 / Math.PI, e.z * 180 / Math.PI];
        }
      }
      const res = detectDeformation({ current, rest, eulerUnit: 'deg' });
      const bad = res.joints.length;
      $('deform-result').textContent = `Biến dạng: ${bad} xương vượt ${DEFORM_DEG}° so với tư thế nghỉ (lệch lớn nhất ${res.maxDeg}°)`
        + (bad ? ` — ${res.joints.slice(0, 5).map((d) => `${d.name} ${d.deg}°`).join(', ')}` : ' — tư thế hiện tại khớp tư thế nghỉ.');
    } catch (err) { $('deform-result').textContent = `Không kiểm được biến dạng: ${err.message}`; }
  });

  $('btn-export-bvh').addEventListener('click', () => {
    const c = clips[selectedIdx];
    if (!c) return;
    try {
      const text = exportBVHText(c, { fps: c.fps });
      download(exportFileName(charMeta?.name || c.name, c.name, 'bvh'), new Blob([text], { type: 'text/plain' }));
      toast(`Đã xuất BVH (${formatBytes(text.length)}). Offset BVH là xấp xỉ cho người 1,8 m.`);
    } catch (err) { toast(`Lỗi xuất BVH: ${err.message}`); }
  });
  $('btn-export-manifest').addEventListener('click', () => {
    const c = clips[selectedIdx];
    if (!c) return;
    const audit = auditClip(c);
    const manifest = buildManifest({
      character: charMeta ? { ...charMeta, bones: bones.length } : null,
      clips: [c], mapping: mapping ? mapping.map : null, audits: [audit],
      notes: [audit.footSlide.rootTrack ? 'Có track vị trí hông.' : 'Không có track vị trí hông.'],
    });
    download(exportFileName(charMeta?.name || c.name, 'manifest', 'json'),
      new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' }));
    toast('Đã xuất manifest JSON.');
  });
  $('btn-export-glb').addEventListener('click', async () => {
    const c = clips[selectedIdx];
    if (!c || !charObj) return;
    $('progress-box').style.display = '';
    bar.start(2, 'Chuẩn bị clip đã gắn…');
    try {
      stopPlayback();
      const threeClip = buildThreeClip(c);
      bar.setProgress(1, 2, 'Xuất GLB — đang ghi file (không hủy được ở bước này)…');
      if (bar.cancelBtn) bar.cancelBtn.style.display = 'none';
      const exporter = new GLTFExporter();
      const buf = await exporter.parseAsync(charObj, { binary: true, animations: [threeClip] });
      const name = exportFileName(charMeta?.name || 'character', c.name, 'glb');
      download(name, new Blob([buf], { type: 'model/gltf-binary' }));
      bar.complete(`Đã xuất ${name} — ${formatBytes(buf.byteLength)}`);
      $('export-result').textContent = `Đã xuất ${name} (${formatBytes(buf.byteLength)}) kèm 1 clip: ${c.name}. ${tt(lang, 'fbxMocapNoFbxExport')}`;
    } catch (err) {
      bar.fail(`Xuất GLB lỗi: ${err.message}`);
      $('export-result').textContent = `Xuất GLB lỗi: ${err.message}`;
    } finally {
      if (bar.cancelBtn) bar.cancelBtn.style.display = '';
      $('progress-box').style.display = 'none';
    }
  });

  renderClips();
  renderSelected();
  applyLang();
}
