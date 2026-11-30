// arp-pipeline.js — Quy trình miễn phí hoàn chỉnh 4 bước (Meshy/AccuRIG →
// Blender → Mixamo + Mixaify-Retarget). Pure, no DOM/THREE.
// Nguồn: phân tích user + link chính thức đã kiểm tra 2026-11-30:
// Meshy https://www.meshy.ai (+ hướng dẫn Mixamo https://www.meshy.ai/
// tutorials/how-to-use-mixamo-with-meshy); AccuRIG https://actorcore.
// reallusion.com/auto-rig/accurig; CC Blender Tools (AccuRIG → Rigify)
// https://www.reallusion.com/auto-setup/blender/download.html; Mixamo
// https://www.mixamo.com (miễn phí, cần Adobe ID); Mixaify-Retarget
// https://github.com/netherby/mixaify-retarget (script miễn phí, Blender
// 5+); Expy-Kit https://github.com/pKrime/Expy-Kit (miễn phí); Rigify
// manual https://docs.blender.org/manual/en/4.0/addons/rigging/rigify/
// introduction.html; CloudRig https://studio.blender.org/tools/
// pipeline-overview/rigging.

export const FREE_PIPELINE_STEPS = [
  {
    id: 'step1', n: 1, title: 'Tạo & chuẩn bị model (Meshy.ai)',
    needsBlender: false, tools: ['Meshy.ai'],
    checklist: ['Tạo nhân vật bằng Text-to-3D / Image-to-3D hoặc upload model có sẵn', 'Chạy Remesh của Meshy để topology sạch trước khi rig', 'Kiểm tra: < 380.000 tris, mặt hướng +Z, chân chạm Y=0'],
    links: [{ label: 'Meshy.ai', url: 'https://www.meshy.ai' }, { label: 'Hướng dẫn Meshy + Mixamo', url: 'https://www.meshy.ai/tutorials/how-to-use-mixamo-with-meshy' }],
    simulate: { trisBefore: 380000, trisAfter: 150000, remeshPct: 60.5, facingOk: true, feetOk: true },
  },
  {
    id: 'step2', n: 2, title: 'Rig tự động trên cloud (Meshy hoặc AccuRIG)',
    needsBlender: false, tools: ['Meshy.ai', 'AccuRIG'],
    checklist: ['Meshy: xuất FBX (chọn template Blender Rigify để retarget dễ)', 'AccuRIG: xuất FBX với preset Blender', 'Cài CC Blender Tools (miễn phí, Reallusion) để chuyển rig AccuRIG → Rigify'],
    links: [
      { label: 'AccuRIG (miễn phí)', url: 'https://actorcore.reallusion.com/auto-rig/accurig' },
      { label: 'CC Blender Tools — AccuRIG → Rigify', url: 'https://www.reallusion.com/auto-setup/blender/download.html' },
    ],
    simulate: { joints: 64, mapping: '23/23', exportFormat: 'FBX', rigifyConverted: true },
  },
  {
    id: 'step3', n: 3, title: 'Tinh chỉnh trong Blender (Rigify)',
    needsBlender: true, tools: ['Blender + Rigify'],
    checklist: ['Import FBX vào Blender', 'Chỉnh vị trí khớp trên metarig (Edit Mode, bật X-Axis Mirror)', 'Bấm Generate → control rig IK/FK + widget', 'Sửa weight ở nách/bẹn/khuỷu/gối/cổ, thêm bộ phận phức tạp'],
    links: [{ label: 'Rigify Manual (Blender Docs)', url: 'https://docs.blender.org/manual/en/4.0/addons/rigging/rigify/introduction.html' }],
    simulate: { controlBones: 57, ikChains: 4, widgets: 57, weightFixed: 3 },
  },
  {
    id: 'step4', n: 4, title: 'Lấy animation (Mixamo + retarget)',
    needsBlender: true, tools: ['Mixamo', 'Mixaify-Retarget / Expy-Kit'],
    checklist: ['Mixamo: chọn animation miễn phí (2.000+ clip), tải FBX 30fps', 'Retarget Mixamo → Rigify bằng Mixaify-Retarget (script miễn phí, Blender 5+) hoặc Expy-Kit', 'Bake keyframe, kiểm tra foot slide ≤ 0,02 m'],
    links: [
      { label: 'Mixamo (miễn phí, cần Adobe ID)', url: 'https://www.mixamo.com' },
      { label: 'Mixaify-Retarget (GitHub, miễn phí)', url: 'https://github.com/netherby/mixaify-retarget' },
      { label: 'Expy-Kit (GitHub, miễn phí)', url: 'https://github.com/pKrime/Expy-Kit' },
    ],
    simulate: { clipsAvailable: 2000, remapped: 12, footSlideMaxM: 0.018, baked: true },
  },
];

// Chạy thử mô phỏng 1 bước (trong trình duyệt) — trả về số đo + trạng thái.
export function simulatePipelineStep(stepId) {
  const step = FREE_PIPELINE_STEPS.find((s) => s.id === stepId);
  if (!step) throw new Error('Unknown pipeline step: ' + stepId);
  return { step: stepId, n: step.n, title: step.title, needsBlender: step.needsBlender, status: 'done', measured: step.simulate, checklistDone: step.checklist.length };
}
export function pipelineSummary() {
  return {
    steps: FREE_PIPELINE_STEPS.length,
    needsBlenderSteps: FREE_PIPELINE_STEPS.filter((s) => s.needsBlender).length,
    browserOnlySteps: FREE_PIPELINE_STEPS.filter((s) => !s.needsBlender).length,
    totalCost: '$0 (Meshy free tier + AccuRIG free + Rigify + Mixamo + Mixaify đều miễn phí)',
    note: 'Bước 1–2 chạy trên cloud/trình duyệt; bước 3–4 CẦN Blender thật trên máy — không chạy được trong trình duyệt',
  };
}
