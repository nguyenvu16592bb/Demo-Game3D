// advanced-animation-adapt.js — chuẩn hóa kind trước khi adapt clip.
// Pure, no THREE, no DOM — Node-testable.
// VẤN ĐỀ (audit a1/a4/a5): js/ba-real.js adaptClipToRig chỉ đọc
// `procClip.kind` top-level. Clip locomotion cũ chỉ có params.kind và
// clip Text-to-Motion có kind 'text2motion' đều mất chèn khuỷu.
// KHÔNG SỬA ba-real.js: test/test-autogen-posrot-rotation.js:118 PIN
// đúng hành vi đó ("kind-less copy still loses the elbow (old hole,
// pinned)") — vòng posrot đã sửa ở đầu nguồn (generateLocomotionClip
// set kind) + wrapper HTML thay vì sửa hàm chung. Vòng này làm đúng
// theo hướng đó: CHUẨN HÓA Ở ĐẦU NHẬN — mọi đường gọi adapt trên trang
// này đi qua adaptClipForPage() dưới đây, nó gắn kind hiệu dụng
// (effectiveClipKind / gaitKind) lên bản sao rồi mới gọi
// adaptClipToRig. Hàm gốc và test pin của nó không đổi.
import { adaptClipToRig } from './ba-real.js';
import { effectiveClipKind, addKneeBendTracks } from './clip-tracks.js';

// Kind dùng để adapt: kind top-level; locomotion cũ -> params.kind
// (effectiveClipKind); Text-to-Motion -> gaitKind của các bước
// (js/advanim-text2motion.js gắn gaitKind khi tổng hợp). Trả null khi
// không suy ra được.
export function adaptKindOfClip(clip) {
  if (!clip || typeof clip !== 'object') return null;
  if (clip.kind === 'text2motion') {
    return (typeof clip.gaitKind === 'string' && clip.gaitKind) || null;
  }
  return effectiveClipKind(clip);
}

// Bản sao của clip với kind đã chuẩn hóa (không đổi clip gốc). Clip
// đã có kind đúng được trả nguyên dạng (không copy thừa).
export function normalizeClipForAdapt(clip) {
  if (!clip || typeof clip !== 'object') return clip;
  const kind = adaptKindOfClip(clip);
  if (!kind || clip.kind === kind) return clip;
  return { ...clip, kind };
}

// Đường adapt duy nhất của trang này: chuẩn hóa kind rồi adapt, rồi
// chèn gối (addKneeBendTracks cũng dùng effectiveClipKind nên clip
// kind-less vẫn cong gối đúng). Trả clip mới; clip gốc không đổi.
export function adaptClipForPage(clip, armAxes) {
  if (!clip || !armAxes) return clip;
  return addKneeBendTracks(adaptClipToRig(normalizeClipForAdapt(clip), armAxes));
}
