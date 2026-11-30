// realMotion-compare.js — Thông tin RealMotion Pro + bảng so sánh +
// pipeline hoàn chỉnh. Pure, no DOM.
// GIÁ KIỂM TRA THẬT ngày 2026-11-30 (Superhive):
//   - Trang ratings: trung bình 5 sao từ 20 đánh giá (95% 5 sao).
//     https://superhivemarket.com/products/realmotion-pro-blender-addon-for-animation-/ratings
//   - JSON-LD Product Offer trên trang ratings: giá hiển thị $22.75 USD
//     (Cyber Sale 35% 27/11–02/12/2026; $35 × 0,65 = $22,75).
//   - Crawl 6 ngày trước: $35.00. Kết quả tìm kiếm có dải $25.00–$45.00
//     (chưa rõ là 2 gói nào — KHÔNG ghi là giá Full/Lite).
//   - Số "800+ lượt mua" trong phân tích user gửi: KHÔNG kiểm chứng được
//     (trang bán không hiện số lượt mua) — ghi rõ "chưa kiểm chứng".
//   - Số "Full $45 / sale ~$31.50" trong phân tích user gửi: $45 nằm
//     trong dải $25–$45 nhưng không xác nhận được là giá Full hiện tại;
//     $31.50 = $45 × 0,7 (giảm 30%) không khớp đợt sale hiện tại (35%).
//     Ghi rõ "chưa kiểm chứng", chỉ ghi số đã kiểm được làm số chính.
//   - Tác giả: Alhassan Suabiru (xác nhận qua trả lời review).
//   - Phiên bản: v2.0.2; RMP v1.57.8.1 cho Blender 3.6–4.5;
//     RMP v1.60.1 cho Blender 5.0x (trang bán chính thức).
export const REALMOTION_INFO = {
  name: 'RealMotion Pro',
  author: 'Alhassan Suabiru',
  version: 'v2.0.2',
  versions: [
    { id: 'v1.57.8.1', blender: 'Blender 3.6 – 4.5' },
    { id: 'v1.60.1', blender: 'Blender 5.0x' },
  ],
  blender: '3.6 – 5.0x',
  priceBase: 35,
  priceNow: 22.75,
  priceSaleNote: 'Cyber Sale 35% (27/11–02/12/2026): $35 → $22.75',
  priceRangeNote: 'Dải $25–$45 xuất hiện trong kết quả tìm kiếm (chưa rõ là 2 gói nào).',
  claimedFull: 45,
  claimedSale: 31.5,
  claimedSales: '800+',
  claimedReviews: 19,
  priceUnverifiedNote: 'Phân tích gửi kèm ghi Full $45 / sale ~$31.50 / 800+ lượt mua / 19 đánh giá — các số này CHƯA kiểm chứng được từ trang bán ngày 2026-11-30 (chỉ kiểm được: giá hiển thị $22.75, giá gốc $35, 5 sao từ 20 đánh giá; không thấy số lượt mua).',
  verifiedRating: 5,
  verifiedReviews: 20,
  verifiedRatingNote: 'Trung bình 5 sao từ 20 đánh giá (95% 5 sao) — trang Ratings Superhive, kiểm tra 2026-11-30.',
  salesVerified: false,
  source: 'Superhive (superhivemarket.com/products/realmotion-pro-blender-addon-for-animation-)',
  checkedDate: '2026-11-30',
  buyUrl: 'https://superhivemarket.com/products/realmotion-pro-blender-addon-for-animation-',
  docsUrl: 'https://superhivemarket.com/products/realmotion-pro-blender-addon-for-animation-/docs',
};

// Bảng so sánh RealMotion Pro vs Puppet Studio (theo phân tích user gửi).
export const REALMOTION_COMPARE = [
  { criterion: 'Trọng tâm chính', realmotion: 'Animation & Thư viện chuyển động', puppet: 'Rigging & Tạo chuyển động thủ tục' },
  { criterion: 'Chức năng cốt lõi', realmotion: 'Cung cấp thư viện animation, công cụ retarget và tinh chỉnh chuyển động.', puppet: 'Tạo bộ xương tự động, thiết lập IK/FK và sinh animation cơ bản (walk, run, idle).' },
  { criterion: 'Điểm mạnh', realmotion: 'Kho animation đồ sộ (450+ preset, 1.700+ mocap), hỗ trợ nhiều loại rig, công cụ Foot Lock và IK/FK snapping mạnh mẽ.', puppet: 'Quy trình rigging trực quan, không phá hủy, giao diện thân thiện, tích hợp sẵn bộ sinh animation đơn giản.' },
  { criterion: 'Điểm yếu', realmotion: 'Không tạo rig. Phụ thuộc vào việc bạn đã có sẵn một rig tương thích.', puppet: 'Thư viện animation hạn chế hơn nhiều so với RealMotion Pro.' },
  { criterion: 'Mối quan hệ', realmotion: '"Người tiêu thụ" rig — nhận rig từ Puppet Studio, AccuRIG, Rigify, v.v. và cung cấp animation.', puppet: '"Người sản xuất" rig — tạo ra bộ xương để RealMotion Pro hoặc các công cụ khác có thể sử dụng.' },
  { criterion: 'Thư viện animation', realmotion: '450+ preset built-in + 1.700+ mocap (thật, trả phí)', puppet: '5 clip procedural sinh sẵn (đi/chạy/idle/nhảy/múa) — ít hơn nhiều' },
  { criterion: 'Tạo rig', realmotion: 'Không — cần rig có sẵn', puppet: 'Có — rig < 3 phút (claim), non-destructive' },
  { criterion: 'Tinh chỉnh trong viewport', realmotion: 'Tweak / blend / reverse / smooth trực tiếp, không cần Graph Editor hay NLA', puppet: 'Motion Paths realtime + pin + Onion Skin' },
  { criterion: 'Chống trượt chân', realmotion: 'Foot Lock — khóa chân theo khoảng frame', puppet: 'Foot slide 0 m theo thiết kế gait (procedural)' },
  { criterion: 'Giá (kiểm tra 2026-11-30)', realmotion: '$22.75 (sale 35%; gốc $35) — xem ghi chú giá', puppet: 'Beta: miễn phí Discord / $21 Superhive' },
];

export function rmCompareRows() { return REALMOTION_COMPARE; }

// Pipeline hoàn chỉnh: Puppet làm rig → RealMotion khoác animation.
// Mỗi chặng ghi rõ công cụ + làm gì + đầu ra.
export const REALMOTION_PIPELINE = [
  { n: 1, tool: 'Meshy.ai / AccuRIG (cloud)', does: 'Tạo model 3D + rig thô (auto-rig cloud, có credit). Meshy: text/image-to-3D; AccuRIG: 5 bước wizard chuẩn humanoid.', output: 'Model + rig thô (GLB/FBX)' },
  { n: 2, tool: 'Puppet Studio / Auto-Rig Pro / Rigify (Blender)', does: 'Tinh chỉnh rig trong Blender: Puppet Studio rig nhanh < 3 phút (non-destructive, Silhouette Cues); ARP Smart/Modular cho rig phức tạp; Rigify miễn phí thay thế.', output: 'Rig hoàn chỉnh (IK/FK, ngón, mặt)' },
  { n: 3, tool: 'RealMotion Pro (Blender)', does: 'Khoác animation lên rig: chọn clip từ thư viện 450+ preset / 1.700+ mocap → retarget theo loại rig (ARP/Rigify/Mixamo/Daz/Cascadeur) → tinh chỉnh trong viewport (tweak/blend/reverse/smooth) → Foot Lock chống trượt → IK/FK snap & bake → Strip Timer chỉnh tốc độ.', output: 'Animation đã retarget + tinh chỉnh, lưu vào thư viện cá nhân' },
  { n: 4, tool: 'Blender Export → Game Engine', does: 'Xuất FBX/GLB (preset Unity/Unreal/Godot của ARP hoặc export Blender) → mang sang Unity / Unreal / Godot. Trình duyệt KHÔNG xuất được FBX — bước này cần Blender thật.', output: 'FBX/GLB + clip cho game engine' },
];

export function rmPipelineSteps() { return REALMOTION_PIPELINE; }
