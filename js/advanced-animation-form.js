// advanced-animation-form.js — form gate của riêng trang Advanced Animation.
// Pure, no THREE, no DOM — Node-testable.
// VẤN ĐỀ (audit f4/f5): js/packs.js clipForm() ưu tiên field `form` hơn
// `kind`, và clip không có cả hai mặc định là 'human'. Hai lỗi đó sống
// trong packs.js — file này KHÔNG ĐƯỢC SỬA trong vòng này (thuộc nhóm
// khác, nhiều suite cũ assert đúng hành vi hiện tại của nó; sửa packs.js
// cần quyết định của parent). Trang này sửa ở LỚP CỦA MÌNH: guard của
// trang dùng advanimClipForm/advancanimCanPlay dưới đây thay cho
// packs.clipForm/canPlayClip, và clip import được gắn form lúc nhập
// (xem js/advanced-animation.js importAndRig) nên mocap thú import vào
// không bao giờ rơi vào nhánh 'unknown'.
// QUY TẮC (nhất quán, ghi rõ):
//   1. `kind` thắng `form` — kind là dữ liệu hành vi (đi/chạy/quái),
//      form chỉ là nhãn pack, nhãn sai không được đảo ngược kind.
//      kind có thể nằm ở clip.kind, clip.params.kind (locomotion cũ)
//      hoặc clip.gaitKind (clip Text-to-Motion).
//   2. Kind dạng quái (tiền tố quad-/winged-/fourarm-/centaur-/snake-/
//      spider-/ghost-) -> form quái tương ứng; mọi kind còn lại là
//      kind của gói người -> 'human'.
//   3. Không có kind và không có form hợp lệ -> 'unknown' (KHÔNG mặc
//      định 'human'). Ở cổng phát, 'unknown' được xử lý như clip người
//      (chặn trên rig thú/quái, cho phát trên rig người/quái 2 chân) —
//      vì không có bằng chứng dạng thú/quái, nhưng cũng không ai được
//      khẳng định nó là người.
import { clipForm as packsClipForm, canPlayClip } from './packs.js';

export const OTHER_FORM_KEYS = ['winged', 'four-armed', 'centaur', 'snake', 'spider', 'floating'];

const KIND_FORM_PREFIXES = [
  ['quad-', 'quadruped'],
  ['winged-', 'winged'],
  ['fourarm-', 'four-armed'],
  ['centaur-', 'centaur'],
  ['snake-', 'snake'],
  ['spider-', 'spider'],
  ['ghost-', 'floating'],
];

// Kind hành vi hiệu dụng của clip: kind top-level trước, rồi
// params.kind (locomotion cũ), rồi gaitKind (Text-to-Motion: kind của
// nó là 'text2motion', gait thật nằm ở gaitKind). Trả null khi không
// suy ra được gait nào.
export function effectiveGaitKind(clip) {
  if (!clip || typeof clip !== 'object') return null;
  if (clip.kind === 'text2motion') {
    return (typeof clip.gaitKind === 'string' && clip.gaitKind) || null;
  }
  if (typeof clip.kind === 'string' && clip.kind) return clip.kind;
  if (clip.params && typeof clip.params.kind === 'string' && clip.params.kind) return clip.params.kind;
  if (typeof clip.gaitKind === 'string' && clip.gaitKind) return clip.gaitKind;
  return null;
}

// Form của clip theo quy tắc của trang này (kind thắng form; không
// kind/form -> 'unknown', không mặc định 'human').
export function advanimClipForm(clip) {
  if (!clip || typeof clip !== 'object') return 'unknown';
  const kind = effectiveGaitKind(clip);
  if (kind) {
    for (const [prefix, form] of KIND_FORM_PREFIXES) {
      if (kind.startsWith(prefix)) return form;
    }
    return 'human';
  }
  if (typeof clip.form === 'string'
    && (clip.form === 'human' || clip.form === 'quadruped' || OTHER_FORM_KEYS.includes(clip.form))) {
    return clip.form;
  }
  return 'unknown';
}

// Cổng phát của trang: giống canPlayClip của packs.js, nhưng form
// 'unknown' được xử lý như clip người (chặn trên rig thú/quái, cho
// phát trên rig người / monster-biped / rig chưa rõ). Trả về cùng
// shape {allowed, reason} để guard dùng chung.
export function advanimCanPlay(clip, rigForm, extraForms = []) {
  const form = advanimClipForm(clip);
  if (form === 'unknown') {
    const v = canPlayClip('human', rigForm, extraForms);
    return {
      allowed: v.allowed,
      reason: v.allowed
        ? 'clip không rõ dạng (không kind/form) — không có bằng chứng dạng thú/quái, cho phát như clip người'
        : 'clip không rõ dạng — rig không phải dạng người, chặn như clip người',
    };
  }
  return canPlayClip(form, rigForm, extraForms);
}

// Re-export để guard của trang chỉ cần import từ module này.
export { packsClipForm, canPlayClip };
