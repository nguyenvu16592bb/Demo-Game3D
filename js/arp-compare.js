// arp-compare.js — Bảng Lite vs Full, so sánh ARP vs AccuRIG vs Meshy.ai
// vs Rigify vs CloudRig, gợi ý "khi nào dùng cái nào", 2 hướng tích hợp.
// Pure, no DOM/THREE.
// Nguồn giá + tính năng: Superhive "Auto-Rig Pro" (Full $50 / Lite $25,
// kiểm tra 2026-11-30; sale Black Friday 27/11/2026: Full $32.50, Lite
// $16.25 — giá sale thay đổi theo đợt); tài liệu ARP (Gumroad Artell);
// Blender Manual (Rigify); Blender Studio (CloudRig); phân tích user gửi.

// Giá chính thức — kiểm tra 2026-11-30 (ghi rõ ngày trong trang + docs).
export const ARP_PRICES = {
  checkedDate: '2026-11-30',
  source: 'Superhive (superhivemarket.com/products/auto-rig-pro), đối chiếu artblast.co + sorceress.games + app.cinevva.com (tháng 11/2026)',
  lite: { price: 25, label: 'Lite', note: 'Core only — không Smart, không export engine, không Remap' },
  full: { price: 50, label: 'Full', note: 'Core + Smart + FBX/GLTF export Unity/Unreal/Godot + Remap' },
  team10: { price: 162, label: 'Full 10 seats', note: '$16.20/seat' },
  team20: { price: 227, label: 'Full 20 seats', note: '$11.35/seat' },
  upgrade: { price: 25, label: 'Lite → Full', note: 'Nâng cấp sau tốn đúng $25 — tổng vẫn $50' },
  saleNote: 'Sale Black Friday 27/11/2026: Full $32.50 / Lite $16.25 (strayspark.studio) — giá sale thay đổi theo đợt, kiểm tra lại trang bán trước khi mua',
  freeNote: 'KHÔNG có bản miễn phí. Nhân vật demo "Mike" là miễn phí để thử rig mẫu; các bản "free" khác là lậu — rủi ro malware + vi phạm bản quyền',
};

// Bảng Lite vs Full — mỗi tính năng ghi rõ có ở bản nào + panel tương ứng.
export const LITE_VS_FULL = [
  { feature: 'Core rig generation (tạo rig từ marker tay)', lite: true, full: true, panel: 'modular' },
  { feature: 'Modular rig definition (tay/chân/đuôi/cánh/váy/spline...)', lite: true, full: true, panel: 'modular' },
  { feature: 'Facial rig (mày/mí/môi/má/hàm/mắt)', lite: true, full: true, panel: 'facial' },
  { feature: 'Skinning: Auto Weights / Voxelize / Split Parts', lite: true, full: true, panel: 'skinning' },
  { feature: 'IK/FK ngón tay + ngón chân, Foot Roll Break', lite: true, full: true, panel: 'ikfk' },
  { feature: '3-bone IK quadruped', lite: true, full: true, panel: 'ikfk' },
  { feature: 'Spline IK, Kilt, Wings', lite: true, full: true, panel: 'ikfk' },
  { feature: 'Secondary Controllers (Twist/Additive/Bendy)', lite: true, full: true, panel: 'secondary' },
  { feature: 'Stretchy limbs, Squash & Stretch, Auto A-Pose', lite: true, full: true, panel: 'secondary' },
  { feature: 'ChildOf Switcher, Bone Shapes, Custom UI', lite: true, full: true, panel: 'custom' },
  { feature: 'Custom rig definition, Multi-character', lite: true, full: true, panel: 'custom' },
  { feature: 'Smart — tự đặt marker bằng AI (biped)', lite: false, full: true, panel: 'smart' },
  { feature: 'Smart — Guess Markers (AI đoán marker)', lite: false, full: true, panel: 'smart' },
  { feature: 'Smart — facial pass tự đặt xương mặt', lite: false, full: true, panel: 'facial' },
  { feature: 'Remap — retarget Mixamo/Rokoko/XSens/BVH/FBX', lite: false, full: true, panel: 'remap' },
  { feature: 'Remap — IK feet/hands + offset tool', lite: false, full: true, panel: 'remap' },
  { feature: 'Export FBX/glTF Unity / Unreal / Godot', lite: false, full: true, panel: 'export' },
  { feature: 'Export — Humanoid/Universal/Generic + root motion', lite: false, full: true, panel: 'export' },
  { feature: 'Export — twist bones, shape keys, multi-action', lite: false, full: true, panel: 'export' },
  { feature: 'Quick Rig (extension, cần ARP)', lite: false, full: false, panel: 'remap', note: 'Extension trả phí riêng ($12.50), cần ARP' },
];

// So sánh 6 công cụ (theo phân tích user + nguồn đã tra).
export const TOOL_COMPARE = [
  { id: 'arpFull', label: 'Auto-Rig Pro Full', env: 'Add-on Blender (offline)', cost: '$50 một lần', automation: 'Cao (Smart AI, cần can thiệp)', control: 'Rất cao', creature: 'Có (module linh hoạt)', retarget: 'Rất mạnh (Remap)', facial: 'Có (bone-based)', free: false },
  { id: 'arpLite', label: 'Auto-Rig Pro Lite', env: 'Add-on Blender (offline)', cost: '$25 một lần', automation: 'Cao (đặt marker tay)', control: 'Rất cao', creature: 'Có (module linh hoạt)', retarget: 'Không (cần Remap)', facial: 'Có (bone-based)', free: false },
  { id: 'accurig', label: 'AccuRIG', env: 'App Desktop (offline)', cost: 'Miễn phí (cơ bản)', automation: 'Cao (Auto-rig)', control: 'Trung bình', creature: 'Kém', retarget: 'Yếu', facial: 'Không', free: true },
  { id: 'meshy', label: 'Meshy.ai', env: 'Cloud (online)', cost: 'Miễn phí (giới hạn credit)', automation: 'Rất cao (end-to-end)', control: 'Thấp', creature: 'Có (Quadruped, Smart Rig)', retarget: 'Có (Text-to-Motion, preset)', facial: 'Không', free: true },
  { id: 'rigify', label: 'Rigify', env: 'Tích hợp sẵn Blender', cost: 'Miễn phí', automation: 'Trung bình (metarig + Generate)', control: 'Cao', creature: 'Có (Human/Quadruped/Cat/Wolf/Horse/Shark)', retarget: 'Không (cần add-on khác)', facial: 'Có (mẫu Human)', free: true },
  { id: 'cloudrig', label: 'CloudRig', env: 'Add-on Blender Studio (miễn phí)', cost: 'Miễn phí (GPL)', automation: 'Cao (metarig + component)', control: 'Rất cao', creature: 'Có (component mở rộng)', retarget: 'Không (cần add-on khác)', facial: 'Có (component)', free: true },
];

// Gợi ý theo mục đích — trả về tool phù hợp + lý do (dùng số đo trang).
export const ADVISOR_GOALS = {
  fastest: { label: 'Nhanh nhất (có rig trong vài phút)', pick: ['meshy', 'accurig'], reason: 'Meshy/AccuRIG tự động end-to-end trên cloud; ARP Smart cũng nhanh nhưng cần Blender + mua' },
  control: { label: 'Kiểm soát sâu nhất', pick: ['arpFull', 'cloudrig'], reason: 'ARP Full: chỉnh marker/xương non-destructive, module, Secondary Controllers; CloudRig: component tùy biến production' },
  free: { label: 'Miễn phí hoàn toàn', pick: ['rigify', 'cloudrig', 'meshy', 'accurig'], reason: 'Rigify tích hợp sẵn Blender $0; CloudRig GPL $0; Meshy 100 credit/tháng; AccuRIG $0' },
  creature: { label: 'Sinh vật / quadruped / nhiều chi', pick: ['arpFull', 'rigify'], reason: 'ARP: module đuôi/cánh/váy/spline + preset Dog/Horse/Bird + 3-bone IK; Rigify: mẫu Cat/Wolf/Horse/Shark' },
  game: { label: 'Game engine (Unity/Unreal/Godot)', pick: ['arpFull'], reason: 'Chỉ ARP Full có export preset + root motion + Mannequin naming + Remap; Rigify/Meshy phải tự xuất lại' },
  film: { label: 'Phim / production Blender', pick: ['cloudrig', 'arpFull'], reason: 'CloudRig là chuẩn production của Blender Studio; ARP Full có facial + Secondary Controllers' },
};
export function recommend(goalId) {
  const g = ADVISOR_GOALS[goalId];
  if (!g) throw new Error('Unknown goal: ' + goalId);
  return { goal: goalId, label: g.label, pick: g.pick.map((id) => TOOL_COMPARE.find((t) => t.id === id)), reason: g.reason };
}

// 2 hướng tích hợp cloud + ARP (theo phân tích user).
export const INTEGRATION_PATHS = [
  {
    id: 'cloud-first', label: 'Hướng 1 — Cloud làm xương thô, ARP tinh chỉnh (khuyên dùng)',
    steps: ['Meshy.ai hoặc AccuRIG tạo xương + weight nhanh', 'Import FBX vào Blender', 'ARP Remap chuyển animation / tinh chỉnh weight', 'Thêm IK/FK ngón tay, module váy/tóc, export engine'],
    time: 'Vài phút cloud + 30–60 phút tinh chỉnh', cost: '$0 cloud + $50 ARP Full', best: true,
  },
  {
    id: 'arp-full', label: 'Hướng 2 — ARP làm toàn bộ trong Blender',
    steps: ['Smart đặt marker (hoặc đặt tay cho creature)', 'Generate rig + facial + module', 'Bind (Auto/Voxelize/Split Parts)', 'Remap mocap/Mixamo, export engine'],
    time: '30–90 phút/nhân vật (cần học)', cost: '$50 ARP Full', best: false,
  },
];

// Panel nào bị khóa khi chọn Lite (chỉ Full mới có).
export function lockedPanelsForEdition(edition) {
  if (edition === 'full') return [];
  return LITE_VS_FULL.filter((r) => !r.lite && r.full).map((r) => r.panel);
}
export function editionSummary(edition) {
  const locked = lockedPanelsForEdition(edition);
  const price = edition === 'full' ? ARP_PRICES.full : ARP_PRICES.lite;
  return { edition, price: price.price, label: price.label, lockedPanels: [...new Set(locked)], lockedCount: new Set(locked).size };
}
