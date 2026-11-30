// fbx-auto-gen-ai-animation-app.js — FBX Auto Gen AI Animation (trang RIÊNG).
// Tự sinh clip animation cho 1 file FBX nhân vật, chạy hoàn toàn trong trình
// duyệt theo luật đo được — KHÔNG phải AI cloud, KHÔNG gọi API ngoài.
//
// Luồng:
//   1. Nạp FBX (đã rig hoặc mesh-only — mesh-only thì rig trước bằng luồng
//      rig hiện có qua import js/auto-rig.js, CHỈ import không sửa).
//   2. Phát hiện dạng cơ thể (detectExoticFormFromBones trong js/packs.js +
//      đo chiều cao / tỉ lệ bbox).
//   3a. Sinh procedural 12 clip Basic States — tái dùng generateProceduralClip
//      qua import js/packs.js, thích ứng theo dạng (thú 4 chân -> 4 clip quad,
//      quái có cánh / 4 tay / nhân mã / rắn / nhện / bay -> clip đúng dạng;
//      KHÔNG áp clip người lên thú).
//   3b. Retarget 12 clip mocap CMU thật trong repo (data/mocap/cmu-12/ —
//      parseBVH trong js/mocap-bvh.js + importMocap trong js/mocap-import.js,
//      CHỈ import không sửa).
//   3c. Mỗi clip đều chạy kiểm biến dạng + tự sửa bằng engine
//      Auto AI của Rigbiendang qua import (js/autogen-ai-fix.js:
//      diagnoseToPlan / renderPlan / formatAutoFixReport;
//      js/rigbiendang.js: detectDeformation — CHỈ import, không sửa).
//      Clip procedural FAIL sẽ được tự sửa ngay bằng luật đo được trên
//      track (applyAutoFix + checkAndAutoFix) rồi kiểm lại; clip mocap
//      CMU chỉ lập kế hoạch, không sửa track mocap gốc.
//   4. Xem trước từng clip trên nhân vật (Viewer.play — resetPose trước mỗi
//      lần phát nên đổi clip không cộng dồn tư thế), xuất GLB kèm clip đã
//      chọn (trình duyệt KHÔNG xuất FBX trực tiếp).
//
// Pure helpers được export và chạy được trong Node (không import tĩnh three,
// không chạm DOM ở top-level) để test/test-fbx-auto-gen-ai-animation.js kiểm
// được. Phần trình duyệt (three / FBXLoader / Viewer / auto-rig) chỉ nạp
// bằng dynamic import khi `document` tồn tại.

import {
  PACKS, TOTAL_CLIPS, getPack, generateProceduralClip, clipSeamError,
  registerQuadrupedPack, registerOtherFormsPack,
  QUADRUPED_PACK, OTHER_FORMS_PACK,
  detectExoticFormFromBones, detectExoticFormFromJoints,
  clipForm, canPlayClip, resolveClipBoneMap,
} from './packs.js';
import { autoMapWithFallbacks } from './mapping.js';
import {
  diagnoseToPlan, renderPlan,
  HONESTY_NOTE, HONESTY_SHORT, FORM_LABELS, normalizeForm,
} from './autogen-ai-fix.js';
import { detectDeformation, DEFORM_DEG } from './rigbiendang.js';
import { runSteps, wireAutoGenBar } from './autogen-progress.js';
import { parseBVH } from './mocap-bvh.js';
import { importMocap } from './mocap-import.js';
import { analyzeBlend, decompressBlendGzip, isGzipBlend, BLEND_LIMITS } from './blend-import.js';

export { HONESTY_NOTE, HONESTY_SHORT, FORM_LABELS, DEFORM_DEG, BLEND_LIMITS };

// ---------- 12 Basic States (khớp data/packs.json pack basic-states-12) ----------
// Thứ tự đúng như nhiệm vụ: đứng yên, đi, chạy, nhảy, vẫy tay, cúi chào,
// đánh, chém, đâm, đấm, đánh chéo, combo.
export const BASIC12_STATES = [
  { state: 'Idle', kind: 'idle', label: 'Đứng yên' },
  { state: 'Walk', kind: 'walk', label: 'Đi' },
  { state: 'Run', kind: 'run', label: 'Chạy' },
  { state: 'Jump', kind: 'jump', label: 'Nhảy' },
  { state: 'Wave', kind: 'wave', label: 'Vẫy tay' },
  { state: 'Bow', kind: 'bow', label: 'Cúi chào' },
  { state: 'Attack', kind: 'attack', label: 'Đánh' },
  { state: 'Slash', kind: 'slash', label: 'Chém' },
  { state: 'Thrust', kind: 'thrust', label: 'Đâm' },
  { state: 'Jab', kind: 'jab', label: 'Đấm' },
  { state: 'Cross', kind: 'cross', label: 'Đánh chéo' },
  { state: 'Combo', kind: 'combo', label: 'Combo' },
];

// 12 file BVH CMU thật trong repo (data/mocap/cmu-12/index.json). Danh sách
// này là FALLBACK khi fetch index.json thất bại (mở trang bằng file://):
// file / state / giây / frame khớp từng byte với index.json thật.
export const CMU12_FILES = [
  { file: '140_06.bvh', state: 'Idle', seconds: 29.69, frames: 3563 },
  { file: '02_01.bvh', state: 'Walk', seconds: 2.87, frames: 344 },
  { file: '09_01.bvh', state: 'Run', seconds: 1.24, frames: 149 },
  { file: '13_11.bvh', state: 'Jump', seconds: 3.47, frames: 416 },
  { file: '111_37.bvh', state: 'Wave', seconds: 2.71, frames: 325 },
  { file: '111_02.bvh', state: 'Bow', seconds: 3.53, frames: 424 },
  { file: '02_05.bvh', state: 'Attack', seconds: 15.46, frames: 1855 },
  { file: '02_07.bvh', state: 'Slash', seconds: 18.77, frames: 2252 },
  { file: '135_09.bvh', state: 'Thrust', seconds: 17.92, frames: 2151 },
  { file: '144_13.bvh', state: 'Jab', seconds: 16.22, frames: 1947 },
  { file: '144_20.bvh', state: 'Cross', seconds: 18.92, frames: 2271 },
  { file: '143_23.bvh', state: 'Combo', seconds: 6.79, frames: 815 },
];
export const CMU12_DIR = '../data/mocap/cmu-12/';

// Index.json thật (mảng entry {file, state, ...}) -> danh sách clip CMU.
export function cmu12FromIndex(index) {
  const list = Array.isArray(index) ? index : [];
  return list
    .filter((e) => e && e.file && e.state)
    .map((e) => ({
      id: `cmu-${String(e.state).toLowerCase()}`,
      file: e.file, state: e.state,
      seconds: e.seconds ?? null, frames: e.frames ?? null,
      joints: e.joints ?? 31, valid: e.valid !== false,
    }));
}

// ---------- phát hiện dạng cơ thể ----------
// Ưu tiên dấu hiệu xương (detectExoticFormFromBones / FromJoints trong
// js/packs.js), rồi đếm chân (thú 4 chân), rồi chiều cao + tỉ lệ bbox.
// Trả {form, variant, heightM, label, exotic} — form là một trong:
// 'human' | 'monster-biped' | 'quadruped' | 'winged' | 'four-armed' |
// 'centaur' | 'snake' | 'spider' | 'floating' | 'unknown'.
export function heightMetersFromRaw(raw) {
  if (!Number.isFinite(raw) || raw <= 0) return null;
  if (raw >= 50 && raw <= 300) return raw / 100; // FBX thường lưu cm
  if (raw >= 0.5 && raw <= 3) return raw; // đã là mét
  return null;
}

export function detectBodyForm(boneNames = [], joints = [], bbox = null) {
  const names = (boneNames || []).map((n) => String(n));
  const exotic = detectExoticFormFromBones(names);
  if (exotic) return formResult(exotic, bbox, true);
  const byJoints = detectExoticFormFromJoints(joints || []);
  if (byJoints) return formResult(byJoints, bbox, true);
  // Thú 4 chân: >= 4 chân gốc (thigh/leg treo ở pelvis/hips/shoulder/hip)
  // và KHÔNG có xương tay nào.
  const legRoots = (joints || []).filter((j) =>
    /^(thigh|leg|upperleg|hindupper|frontupper)/i.test(j.name || '')
    && /^(pelvis|root|hips|shoulder_[lr]|hip_[lr]|thorax)$/i.test(j.parent || '')).length;
  const hasArms = names.some((n) => /upperarm|forearm|leftarm|rightarm/i.test(n));
  const hasLegs = names.some((n) => /thigh|calf|upperleg|hindupper|frontupper|leftupleg|rightupleg|leftleg|rightleg/i.test(n));
  if (legRoots >= 4 && !hasArms) return formResult('quadruped', bbox, false);
  if (!hasLegs && !hasArms) return formResult('unknown', bbox, false);
  if (!hasLegs && hasArms) return formResult('floating', bbox, true);
  // Người 2 chân 2 tay — phân biệt quái 2 chân lùn/vạm vỡ bằng tỉ lệ:
  // boss/monster thật cao ~1,07 m mà rộng ~0,93 m (rộng/cao ~0,87), người
  // 1,8 m rộng vai ~0,5 m (tỉ lệ ~0,28).
  const h = bbox ? heightMetersFromRaw(bbox.height ?? bbox.maxDim ?? 0) : null;
  const w = bbox && Number.isFinite(bbox.width) ? heightMetersFromRaw(bbox.width) : null;
  const ratio = (h && w) ? w / h : null;
  if (h != null && h < 1.4 && ratio != null && ratio > 0.6) {
    return { form: 'monster-biped', variant: 'quái 2 chân lùn', heightM: h, label: 'Quái 2 chân (dạng người lùn)', exotic: false };
  }
  let variant = 'chuẩn';
  if (h != null) {
    if (h < 1.35) variant = 'chibi / lùn';
    else if (h < 1.6) variant = 'lùn';
    else if (h <= 1.95) variant = 'chuẩn';
    else variant = 'cao';
  }
  return { form: 'human', variant, heightM: h, label: `Người 2 chân 2 tay (${variant})`, exotic: false };
}

function formResult(form, bbox, exotic) {
  const h = bbox ? heightMetersFromRaw(bbox.height ?? bbox.maxDim ?? 0) : null;
  const labels = {
    quadruped: 'Thú 4 chân', winged: 'Quái có cánh', 'four-armed': 'Quái 4 tay',
    centaur: 'Nhân mã (4 chân + thân người)', snake: 'Quái rắn',
    spider: 'Quái nhện 8 chân', floating: 'Ma bay (không chân)',
  };
  return { form, variant: labels[form] || form, heightM: h, label: labels[form] || form, exotic };
}

// ---------- chọn clip procedural theo dạng ----------
// Trả {source, clips} — clips là clip descriptor trong PACKS (chưa generate).
// Người / quái 2 chân / chưa rõ dạng -> 12 Basic States. Thú 4 chân -> 4
// clip quad. Dạng quái khác -> clip đúng dạng đó trong OTHER_FORMS_PACK.
// KHÔNG BAO GIỜ trả clip người cho thú 4 chân và ngược lại.
export function clipsForForm(form) {
  const f = normalizeForm(form) === 'unknown' ? form : normalizeForm(form);
  const norm = (f === 'monster2' || f === 'monster-biped') ? 'monster-biped' : f;
  if (norm === 'quadruped' || norm === 'quad') {
    registerQuadrupedPack();
    return { source: 'quadruped', clips: QUADRUPED_PACK.clips.slice() };
  }
  if (['winged', 'four-armed', 'centaur', 'snake', 'spider', 'floating'].includes(norm)
    || ['winged', 'four-armed', 'centaur', 'snake', 'spider', 'floating'].includes(f)) {
    registerOtherFormsPack();
    const want = norm === 'four-armed' ? 'four-armed' : norm;
    const clips = OTHER_FORMS_PACK.clips.filter((c) => c.form === want);
    return { source: `other-forms:${want}`, clips };
  }
  const pack = getPack('basic-states-12');
  return { source: 'basic-states-12', clips: pack ? pack.clips.slice() : [] };
}

// Sinh procedural clip (đối tượng tracks) cho 1 descriptor.
export function generateClip(descriptor) {
  return generateProceduralClip(descriptor);
}

// Sinh toàn bộ clip procedural cho 1 dạng cơ thể.
export function generateProceduralForForm(form) {
  const { source, clips } = clipsForForm(form);
  return { source, form, clips: clips.map((c) => generateProceduralClip(c)) };
}

// ---------- thống kê pack (dùng TOTAL_CLIPS của js/packs.js) ----------
// TOTAL_CLIPS đếm 5 pack người trong data/packs.json (81 clip); pack thú 4
// chân + pack dạng khác đăng ký riêng nên đếm thêm ở đây.
export function packStats() {
  return {
    packCount: PACKS.length,
    totalClips: TOTAL_CLIPS,
    basic12: BASIC12_STATES.length,
    quadruped: QUADRUPED_PACK.clips.length,
    otherForms: OTHER_FORMS_PACK.clips.length,
  };
}

// ---------- kiểm biến dạng từng clip (3c) ----------
// Các cổng kiểm đo được trên chính track của clip (không cần render):
//   1. seam — vòng lặp phải khép kín (cuối = đầu), chỉ áp cho procedural.
//   2. end-pose — tư thế cuối clip so với tư thế nghỉ bằng detectDeformation
//      của js/rigbiendang.js (ngưỡng DEFORM_DEG = 15°). Clip procedural có
//      seam = 0 nên cổng này PASS; clip mocap KHÔNG phải vòng lặp nên chỉ
//      báo số đo, không FAIL.
//   3. limits — không track xoay nào vượt 150° (vượt giới hạn giải phẫu).
//   4. forward — các đòn đánh/chém/đâm/đấm phải vung RA TRƯỚC: theo quy ước
//      dấu đã đo trong js/packs.js (giá trị âm trên trục x = ra trước),
//      đỉnh vung của tay phải / chân trước phải âm. Đòn vung ra sau = FAIL.
//   5. spine-twist — xoắn thân (spine trục y) không quá 60°.
// Khi có cổng FAIL, lập kế hoạch sửa bằng diagnoseToPlan() của engine Auto
// AI (js/autogen-ai-fix.js) và trả kèm dòng kế hoạch (renderPlan).
// Trả {pass, checks:[{id,label,pass,detail}], maxDeg, joints, plan, planLines, report}.
export const FORWARD_KINDS = new Set([
  'attack', 'slash', 'thrust', 'jab', 'cross', 'kick', 'uppercut',
  'lunge', 'palm', 'quad-attack',
]);
export const FORWARD_STATES = new Set(['Attack', 'Slash', 'Thrust', 'Jab', 'Cross', 'Combo']);

function poseAtFrame(procClip, frameIndex) {
  const pose = {};
  for (const tr of procClip.tracks || []) {
    if (tr.unit === 'm') continue;
    const v = tr.values[Math.min(frameIndex, tr.values.length - 1)];
    const cur = pose[tr.bone] || [0, 0, 0];
    cur[tr.axis === 'x' ? 0 : tr.axis === 'y' ? 1 : 2] = v;
    pose[tr.bone] = cur;
  }
  return pose;
}

export function clipPeakAngles(procClip) {
  const peak = {};
  for (const tr of procClip.tracks || []) {
    if (tr.unit === 'm') continue;
    let m = 0;
    for (const v of tr.values) if (Math.abs(v) > Math.abs(m)) m = v;
    peak[`${tr.bone}.${tr.axis}`] = m;
  }
  return peak;
}

export function checkClipDeformation(procClip, form = 'human', { source = 'procedural' } = {}) {
  const checks = [];
  const isProc = source === 'procedural';
  // 1. seam (chỉ procedural mới phải khép vòng).
  if (isProc) {
    const seam = clipSeamError(procClip);
    checks.push({ id: 'seam', label: 'Vòng lặp khép kín (cuối = đầu)', pass: seam === 0, detail: `sai số seam ${seam}°` });
  }
  // 2. end-pose vs rest (detectDeformation của Rigbiendang).
  const tracks = procClip.tracks || [];
  const lastIdx = Math.max(0, ...tracks.map((t) => t.values.length - 1));
  const endPose = poseAtFrame(procClip, lastIdx);
  const restPose = {};
  for (const b of Object.keys(endPose)) restPose[b] = [0, 0, 0];
  const det = detectDeformation({ current: endPose, rest: restPose });
  const maxDeg = det.maxDeg ?? 0;
  if (isProc) {
    checks.push({ id: 'end-pose', label: 'Cuối clip về tư thế nghỉ (không pose-bake)', pass: !det.deformed, detail: det.deformed ? `lệch lớn nhất ${maxDeg}° ở ${det.joints.map((j) => j.name).join(', ')}` : `lệch lớn nhất ${maxDeg}°` });
  } else {
    checks.push({ id: 'end-pose', label: 'Lệch cuối clip so với tư thế nghỉ (mocap không phải vòng lặp — chỉ báo số đo)', pass: true, detail: `lệch lớn nhất ${maxDeg}°` });
  }
  // 3. limits.
  let worst = { bone: null, axis: null, v: 0 };
  for (const tr of tracks) {
    if (tr.unit === 'm') continue;
    for (const v of tr.values) if (Math.abs(v) > Math.abs(worst.v)) worst = { bone: tr.bone, axis: tr.axis, v };
  }
  checks.push({ id: 'limits', label: 'Góc khớp trong giới hạn (≤ 150°)', pass: Math.abs(worst.v) <= 150, detail: worst.bone ? `lớn nhất ${worst.v}° (${worst.bone} trục ${worst.axis})` : 'không có track xoay' });
  // 4. forward — đòn đánh phải ra trước (đỉnh âm trên trục x).
  const kind = procClip.kind || '';
  const state = procClip.state || procClip.name || '';
  const isForwardClip = FORWARD_KINDS.has(kind) || FORWARD_STATES.has(state);
  if (isForwardClip) {
    const peak = clipPeakAngles(procClip);
    const armPeak = peak['armR.x'] ?? peak['frontLegL.x'] ?? peak['frontLegR.x'] ?? null;
    const ok = armPeak != null && armPeak < 0;
    checks.push({ id: 'forward', label: 'Đòn vung ra TRƯỚC (đỉnh âm trên trục x)', pass: ok, detail: armPeak == null ? 'không đo được đỉnh vung tay phải' : `đỉnh vung ${armPeak}° (${armPeak < 0 ? 'ra trước' : 'RA SAU — sai hướng'})` });
  }
  // 5. spine twist.
  const peak = clipPeakAngles(procClip);
  const twist = Math.max(Math.abs(peak['spine.y'] ?? 0), Math.abs(peak['hips.y'] ?? 0));
  checks.push({ id: 'spine-twist', label: 'Không xoắn thân quá 60°', pass: twist <= 60, detail: `xoắn lớn nhất ${twist}°` });
  // 6. form guard — clip không được áp sai dạng (canPlayClip trong packs.js).
  const cf = clipForm(procClip);
  const rigForm = form === 'monster-biped' ? 'monster-biped' : form;
  const guard = canPlayClip(cf, rigForm);
  checks.push({ id: 'form-guard', label: 'Clip đúng dạng cơ thể', pass: guard.allowed, detail: guard.reason });
  const failed = checks.filter((c) => !c.pass);
  const pass = failed.length === 0;
  let plan = null, planLines = [];
  if (!pass) {
    const cause = failed.some((c) => c.id === 'end-pose') ? 'pose-bake'
      : failed.some((c) => c.id === 'form-guard') ? 'mapping-fail' : 'pose-fail';
    plan = diagnoseToPlan({ joints: det.joints || [], deformed: det.deformed, cause }, form, null);
    planLines = renderPlan(null, plan) || [];
  }
  const report = pass
    ? `PASS — ${procClip.name}: ${checks.map((c) => c.label).length} cổng đều đạt (lệch cuối ${maxDeg}°).`
    : `FAIL — ${procClip.name}: ${failed.map((c) => `${c.label} (${c.detail})`).join(' | ')}. Kế hoạch sửa: ${planLines.join(' ')}`;
  return { pass, checks, maxDeg, joints: det.joints || [], plan, planLines, report };
}

// ---------- tự sửa clip bằng luật đo được (áp dụng kế hoạch, không chỉ lập) ----------
// Mỗi cổng FAIL đều có cách sửa xác định trên chính track của clip — toàn bộ
// đều là phép biến đổi số đo được, chạy trong trình duyệt, không phải AI:
//   seam / end-pose (pose-bake) -> trừ offset khung đầu khỏi TOÀN BỘ track
//     xoay (giữ nguyên hình dạng chuyển động, chỉ đưa vòng lặp về tư thế
//     nghỉ) rồi khép khung cuối = khung đầu. Chỉ gán cuối = đầu thì KHÔNG
//     đủ: clip exotic như winged_fly (wingTip z = 16,18° ngay khung đầu)
//     và snake_slither (spine2.y = 18° ngay khung đầu) có seam = 0 nhưng
//     vẫn lệch cuối 16–18° > ngưỡng 15° — gán cuối = đầu là no-op với
//     chúng, phải trừ offset mới sửa được thật; limits -> kẹp góc về ±150°; forward (đòn vung ra sau)
//     -> đổi dấu track tay phải / chân trước trục x (vung ra trước);
//     spine-twist -> kẹp xoắn thân về ±60°.
// form-guard (clip sai dạng cơ thể) KHÔNG sửa được bằng căn track — trả vào
// unfixable, clip đó giữ FAIL và cần chọn đúng clip theo dạng.
// applyAutoFix KHÔNG đổi clip gốc (clone trước khi sửa).
// Trả {clip, fixed:[id cổng đã sửa], unfixable:[id cổng không sửa được]}.
export function applyAutoFix(procClip, check) {
  const failedIds = new Set((check?.checks || []).filter((c) => !c.pass).map((c) => c.id));
  const fixed = [], unfixable = [];
  if (!failedIds.size) return { clip: procClip, fixed, unfixable };
  const clip = structuredClone(procClip);
  const tracks = clip.tracks || [];
  const isRot = (tr) => tr.unit !== 'm';
  if (failedIds.has('seam') || failedIds.has('end-pose')) {
    for (const tr of tracks) {
      if (!tr.values.length) continue;
      // Trừ offset khung đầu khỏi track xoay: đưa khung đầu (= khung cuối
      // của vòng lặp) về đúng tư thế nghỉ 0°. Phép trừ đều trên mọi khung
      // nên seam (cuối − đầu) không đổi, hình dạng chuyển động giữ nguyên.
      // Track 'm' (hips bob, đơn vị mét) không tham gia cổng end-pose nên
      // không trừ offset — chỉ khép cuối = đầu như trước.
      if (isRot(tr) && tr.values[0]) tr.values = tr.values.map((v) => v - tr.values[0]);
      tr.values[tr.values.length - 1] = tr.values[0];
    }
    if (failedIds.has('seam')) fixed.push('seam');
    if (failedIds.has('end-pose')) fixed.push('end-pose');
  }
  if (failedIds.has('limits')) {
    for (const tr of tracks) if (isRot(tr)) tr.values = tr.values.map((v) => Math.max(-150, Math.min(150, v)));
    fixed.push('limits');
  }
  if (failedIds.has('forward')) {
    let flipped = false;
    for (const tr of tracks) {
      if (isRot(tr) && tr.axis === 'x' && /^(armR|frontLegL|frontLegR)$/.test(tr.bone)) {
        tr.values = tr.values.map((v) => -v);
        flipped = true;
      }
    }
    if (flipped) fixed.push('forward'); else unfixable.push('forward');
  }
  if (failedIds.has('spine-twist')) {
    for (const tr of tracks) {
      if (isRot(tr) && tr.axis === 'y' && /^(spine|hips)$/.test(tr.bone)) {
        tr.values = tr.values.map((v) => Math.max(-60, Math.min(60, v)));
      }
    }
    fixed.push('spine-twist');
  }
  if (failedIds.has('form-guard')) unfixable.push('form-guard');
  return { clip, fixed, unfixable };
}

// Kiểm + tự sửa + kiểm lại. Trả {before, after, fixedClip, fixed,
// unfixable, autoFixed}. Clip đã PASS thì không chạm gì (autoFixed false).
// autoFixed chỉ true khi kiểm lại PASS THẬT — sửa xong mà vẫn FAIL (ví dụ
// còn cổng form-guard không sửa được) thì autoFixed false, để giao diện
// không bao giờ ghi "PASS sau tự sửa" cho một clip vẫn FAIL.
// Chỉ dùng cho clip procedural — clip mocap CMU KHÔNG tự sửa (mocap thật
// không phải vòng lặp; sửa track sẽ làm sai dữ liệu mocap gốc).
export function checkAndAutoFix(procClip, form = 'human', opts = {}) {
  const before = checkClipDeformation(procClip, form, opts);
  if (before.pass) return { before, after: before, fixedClip: procClip, fixed: [], unfixable: [], autoFixed: false };
  const { clip, fixed, unfixable } = applyAutoFix(procClip, before);
  if (!fixed.length) return { before, after: before, fixedClip: procClip, fixed, unfixable, autoFixed: false };
  const after = checkClipDeformation(clip, form, opts);
  return { before, after, fixedClip: clip, fixed, unfixable, autoFixed: after.pass };
}

// ---------- retarget BVH CMU -> clip shape của trang (3b) ----------
// parseBVH (js/mocap-bvh.js) + importMocap (js/mocap-import.js). targetMapping
// là map {roleId: boneName} của rig đích (autoMapWithFallbacks).
// Trả clip record (tracks dạng bone-key như procedural) + thống kê mapping.
export function retargetCmuBvh(bvhText, fileName, targetMapping, existingIds = []) {
  const { parsed } = parseBVH(bvhText, fileName);
  const res = importMocap(parsed, { targetMapping: targetMapping || null, existingIds });
  const clip = (res.clips || [])[0] || null;
  return { clip, res };
}

// ---------- build THREE.AnimationClip từ clip shape (phát + xuất GLB) ----------
// THREE được truyền vào (tránh import tĩnh three để file chạy được trong Node
// test với stub). boneNameMap: {boneKey: boneName thật trong rig}.
// Track 'm' (hips bob) bị bỏ qua khi xuất — giống js/advanced-animation.js.
export function buildThreeClip(THREE, procClip, boneNameMap) {
  if (!procClip || !Array.isArray(procClip.tracks) || !procClip.tracks.length) return null;
  const dur = procClip.duration || 0;
  if (!(dur > 0)) return null;
  const byBone = {};
  for (const tr of procClip.tracks) {
    if (tr.unit === 'm') continue;
    const joint = boneNameMap ? boneNameMap[tr.bone] : null;
    if (!joint) continue;
    (byBone[joint] = byBone[joint] || []).push(tr);
  }
  const tracks = [];
  const n = Math.max(2, Math.round(dur * 24));
  const sample = (tr, t) => {
    const { times, values } = tr;
    if (t <= times[0]) return values[0];
    if (t >= times[times.length - 1]) return values[values.length - 1];
    let i = 0;
    while (i < times.length - 2 && times[i + 1] < t) i++;
    const s = times[i + 1] - times[i] || 1;
    return values[i] + (values[i + 1] - values[i]) * ((t - times[i]) / s);
  };
  for (const [joint, trs] of Object.entries(byBone)) {
    const times = [], values = [];
    for (let f = 0; f <= n; f++) {
      const t = (f / n) * dur;
      const e = new THREE.Euler();
      for (const tr of trs) {
        const deg = THREE.MathUtils.degToRad(sample(tr, t) || 0);
        if (tr.axis === 'x') e.x = deg; else if (tr.axis === 'y') e.y = deg; else e.z = deg;
      }
      times.push(t);
      const q = new THREE.Quaternion().setFromEuler(e);
      values.push(q.x, q.y, q.z, q.w);
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${joint}.quaternion`, times, values));
  }
  if (!tracks.length) return null;
  return new THREE.AnimationClip(procClip.name || 'clip', dur, tracks);
}

// ---------- helper hiển thị ----------
export function formatBytes(n) {
  if (n == null || Number.isNaN(n)) return '—';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(2)} MB`;
}
export function formatClipTime(sec) {
  if (sec == null || !Number.isFinite(sec) || sec < 0) return '0:00';
  return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
}
export function slugFile(s) {
  return String(s || 'clip').replace(/[^\w\-]+/g, '_').slice(0, 60) || 'clip';
}

// ---------- đầu vào FBX / .blend / GLB (pure, Node-safe) ----------
// Hàm hiển thị gọn, viết riêng cho trang này (không import helper từ
// module của trang chính — mỗi trang có app riêng). Trình duyệt không
// đọc hết file .blend (xem BLEND_LIMITS trong js/blend-import.js): chỉ
// đọc được header, danh sách block và tên object/mesh/armature/action.
export const INPUT_EXTS = ['.fbx', '.blend', '.glb'];

export function inputKind(fileName) {
  const n = String(fileName || '').toLowerCase();
  if (n.endsWith('.blend')) return 'blend';
  if (n.endsWith('.glb')) return 'glb';
  if (n.endsWith('.fbx')) return 'fbx';
  return null;
}

export function listNames(arr, max = 10) {
  const list = Array.isArray(arr) ? arr : [];
  if (!list.length) return '—';
  const shown = list.slice(0, max);
  return list.length > max ? `${shown.join(', ')} +${list.length - max}` : shown.join(', ');
}

export function blendConvertCommand(fileName, kind = 'glb') {
  const script = kind === 'fbx' ? 'export_blend_to_fbx.py' : 'export_blend_to_glb.py';
  const out = kind === 'fbx' ? 'out.fbx' : 'out.glb';
  return `blender --background ${fileName} --python ${script} -- ${out}`;
}

export function continuedFromBlendNote(pending, fileName) {
  if (!pending) return null;
  const base = (s) => String(s || '').replace(/\.[^.]*$/, '').toLowerCase();
  const match = base(pending.fileName) === base(fileName);
  return match
    ? `Tiếp tục từ file .blend ${pending.fileName} (Blender ${pending.version}) — tên file chuyển đổi khớp tên gốc.`
    : `Tiếp tục từ file .blend ${pending.fileName} (Blender ${pending.version}) — file chuyển đổi (tên khác tên gốc, không khẳng định cùng nguồn).`;
}

export function formatBlendReportLines(r, fileName) {
  if (!r || r.ok !== true) {
    return [
      `File: ${fileName || '—'}`,
      `BLEND: ${r?.code || 'ERROR'} — ${r?.error || ''}`,
      'Không phải file .blend hợp lệ — xuất GLB/FBX từ Blender rồi kéo lại vào trang.',
    ];
  }
  const h = r.header || {};
  const names = r.names || {};
  const lines = [
    `File: ${fileName} (${formatBytes(r.fileSize)})`,
    `Blender: ${h.versionLabel || '?'} (raw ${h.version || '?'}), pointer ${h.pointerSize || '?'} B, ${h.littleEndian === false ? 'big-endian' : 'little-endian'}`,
    `Nén: ${r.compressed ? 'gzip (đã giải nén để đọc)' : 'không nén'}`,
    `Block: ${r.totalBlocks} block`,
    `Object: ${(names.objectNames || []).length} (${listNames(names.objectNames)})`,
    `Mesh: ${(names.meshNames || []).length} (${listNames(names.meshNames)})`,
    `Armature: ${(names.armatureNames || []).length} (${listNames(names.armatureNames)})`,
    `Action: ${(names.actionNames || []).length} (${listNames(names.actionNames)})`,
    'Không đọc được: đỉnh mesh, skin weight, curve animation, modifiers, materials/textures, shape keys',
    'Trình duyệt không đọc hết file .blend — cần chuyển đổi trong Blender trước.',
  ];
  for (const w of r.warnings || []) lines.push(`Cảnh báo: ${w}`);
  return lines;
}

// Giải nén gzip .blend có giới hạn thời gian: DecompressionStream trên
// một số môi trường (đã gặp: chrome-headless-shell trên VM) KHÔNG bao giờ
// settle — không resolve cũng không reject — khiến handleBlend kẹt mãi ở
// trạng thái "Đang phân tích .blend…" mà không báo lỗi. Race với timeout
// để bước gzip luôn kết thúc bằng kết quả hoặc lỗi rõ ràng.
export const BLEND_GZIP_TIMEOUT_MS = 15000;
export async function decompressBlendGzipTimed(u8, ms = BLEND_GZIP_TIMEOUT_MS) {
  let timer = null;
  try {
    return await Promise.race([
      decompressBlendGzip(u8),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(
          `Không giải nén được file .blend nén gzip trong trình duyệt này (không phản hồi sau ${Math.round(ms / 1000)} giây) — hãy mở file trong Blender rồi xuất GLB/FBX, kéo file đã xuất vào trang.`,
        )), ms);
      }),
    ]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

// analyzeBlend() trong handleBlend nhận buffer ĐÃ giải nén nên không tự
// thấy gzip: cờ nén + kích thước file thật phải lấy từ bước giải nén /
// File gốc, nếu không báo cáo gzip sẽ ghi sai "không nén" + số byte sau
// giải nén. Ghi đè 2 trường đó (và thêm cảnh báo gzip như analyzeBlend
// vẫn làm khi nó tự giải nén) rồi trả lại chính report.
export function applyBlendGzipInfo(report, file, gzipInfo) {
  if (!report) return report;
  if (gzipInfo) report.compressed = !!gzipInfo.compressed;
  if (file && Number.isFinite(file.size)) report.fileSize = file.size;
  if (report.compressed && Array.isArray(report.warnings)) {
    const w = 'File was gzip-compressed; header and blocks were read from the decompressed data';
    if (!report.warnings.includes(w)) report.warnings.push(w);
  }
  return report;
}

// Dòng báo cáo khi phân tích .blend lỗi giữa chừng (vd timeout giải nén
// gzip): nêu đúng lỗi thay vì gán "Không phải file .blend hợp lệ".
export function blendErrorReportLines(fileName, err) {
  return [
    `File: ${fileName || '—'}`,
    `BLEND: ERROR — ${err?.message || err || ''}`,
    'Xuất GLB/FBX từ Blender rồi kéo lại vào trang.',
  ];
}

// ===========================================================================
// PHẦN TRÌNH DUYỆT — chỉ chạy khi có document. three / FBXLoader / Viewer /
// auto-rig nạp bằng dynamic import (importmap trong trang).
// ===========================================================================
const isBrowser = typeof document !== 'undefined' && typeof window !== 'undefined';

const S = {
  THREE: null, viewer: null, object: null, fileName: '',
  bones: [], boneNames: [], joints: [], boneObjects: {},
  form: null, mapping: null, heightM: null,
  procDescriptors: [], cmuEntries: [],
  generated: [], // [{id, name, state, kind, source, duration, frames, procClip, check}]
  selectedProc: new Set(), selectedCmu: new Set(),
  playingId: null, bar: null, controller: null,
  pendingBlend: null, blendContinueNote: null, sourceKind: null,
};

function $(id) { return document.getElementById(id); }
function setStatus(t, ok) {
  const el = $('char-status');
  if (el) { el.textContent = t; el.className = `status ${ok ? 'ok' : 'bad'}`; }
}
function toast(t) {
  const el = $('toast');
  if (el) { el.textContent = t; setTimeout(() => { el.textContent = ''; }, 4000); }
}
function esc(s) { return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

async function initBrowser() {
  const [{ Viewer }, { FBXLoader }, { GLTFLoader }] = await Promise.all([
    import('../js/viewer.js'),
    import('three/addons/loaders/FBXLoader.js'),
    import('three/addons/loaders/GLTFLoader.js'),
  ]);
  S.THREE = await import('three');
  S.viewer = new Viewer($('viewport'));
  S.FBXLoader = FBXLoader;
  S.GLTFLoader = GLTFLoader;
  wireUI();
  // Nạp danh mục CMU (index.json thật; lỗi -> fallback CMU12_FILES).
  try {
    const r = await fetch(`${CMU12_DIR}index.json`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const idx = await r.json();
    S.cmuEntries = cmu12FromIndex(idx);
    if (!S.cmuEntries.length) throw new Error('index.json rỗng');
  } catch (e) {
    S.cmuEntries = CMU12_FILES.map((x) => ({ id: `cmu-${x.state.toLowerCase()}`, ...x, joints: 31, valid: true }));
    $('cmu-note').textContent = `Không tải được index.json (${e?.message || e}) — dùng danh sách 12 file CMU đã biết sẵn.`;
  }
  renderCmuList();
  // Cho probe kiểm chứng: window.__fbxAnim
  window.__fbxAnim = S;
}

function wireUI() {
  $('btn-import').addEventListener('click', () => $('file-input').click());
  $('btn-import2')?.addEventListener('click', () => $('file-input').click());
  $('file-input').addEventListener('change', (e) => { if (e.target.files[0]) loadFBXFile(e.target.files[0]); });
  $('btn-what').addEventListener('click', () => $('what-box').classList.toggle('open'));
  $('btn-reset-view').addEventListener('click', () => { S.viewer?.resetCamera(); S.viewer?.fitModel(); });
  $('btn-fit').addEventListener('click', () => S.viewer?.fitModel());
  $('btn-rig').addEventListener('click', rigMeshOnly);
  $('btn-generate').addEventListener('click', generateSelected);
  $('btn-stop').addEventListener('click', stopPreview);
  $('btn-export-glb').addEventListener('click', exportGLB);
  $('btn-sel-all-proc').addEventListener('click', () => { S.procDescriptors.forEach((d) => S.selectedProc.add(d.id)); renderProcList(); });
  $('btn-sel-none-proc').addEventListener('click', () => { S.selectedProc.clear(); renderProcList(); });
  $('btn-sel-all-cmu').addEventListener('click', () => { S.cmuEntries.forEach((e) => S.selectedCmu.add(e.id)); renderCmuList(); });
  $('btn-sel-none-cmu').addEventListener('click', () => { S.selectedCmu.clear(); renderCmuList(); });
  const vp = $('viewport');
  vp.addEventListener('dragover', (e) => { e.preventDefault(); vp.classList.add('drag'); });
  vp.addEventListener('dragleave', () => vp.classList.remove('drag'));
  vp.addEventListener('drop', (e) => {
    e.preventDefault(); vp.classList.remove('drag');
    const f = [...(e.dataTransfer.files || [])].find((x) => inputKind(x.name));
    if (f) loadFBXFile(f); else toast('Kéo-thả file .fbx / .blend / .glb vào đây.');
  });
  const dz = $('dropzone');
  if (dz) {
    dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('drag'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('drag'));
    dz.addEventListener('drop', (e) => {
      e.preventDefault(); dz.classList.remove('drag');
      const f = [...(e.dataTransfer.files || [])].find((x) => inputKind(x.name));
      if (f) loadFBXFile(f); else toast('Kéo-thả file .fbx / .blend / .glb vào đây.');
    });
  }
}

// Phân tích .blend qua runSteps (bước gzip riêng, % + Hủy thật). Trả
// false — chưa có model, chỉ lưu phân tích đang chờ (pendingBlend) và
// hiện hướng dẫn chuyển đổi; file GLB/FBX chuyển đổi kéo vào sau sẽ
// chạy tiếp luồng sinh clip như bình thường.
async function handleBlend(file) {
  setStatus('Đang phân tích .blend…', false);
  $('file-list').innerHTML = `<li>${esc(file.name)} — ${formatBytes(file.size)}</li>`;
  let buf = null, raw = null, gzipInfo = null;
  const { bar, controller } = wireAutoGenBar($('progress-wrap'), { title: 'Phân tích .blend' });
  const signal = controller.signal;
  const defs = [
    {
      label: '0. Phân tích .blend — đọc file',
      run: async ({ progress }) => { buf = await file.arrayBuffer(); progress(1); return buf.byteLength; },
    },
    {
      label: '0. Phân tích .blend — giải nén gzip (nếu có)',
      run: async ({ progress }) => {
        const u8 = new Uint8Array(buf);
        if (isGzipBlend(u8)) { raw = await decompressBlendGzipTimed(u8); progress(1); gzipInfo = { compressed: true }; return gzipInfo; }
        raw = u8; progress(1); gzipInfo = { compressed: false }; return gzipInfo;
      },
    },
    {
      label: '0. Phân tích .blend — đọc header + block + tên',
      run: async ({ progress }) => { const rep = await analyzeBlend(raw); applyBlendGzipInfo(rep, file, gzipInfo); progress(1); return rep; },
    },
  ];
  bar.start(defs.length, 'Phân tích .blend');
  const res = await runSteps(defs, { bar, signal });
  const report = res.results && res.results[2];
  const el = $('blend-report');
  const conv = $('blend-convert');
  if (res.cancelled) {
    if (el) el.textContent = 'Đã hủy phân tích .blend.';
    setStatus('Đã hủy phân tích .blend', false);
    return false;
  }
  if (res.error || !report || report.ok !== true) {
    if (el) el.textContent = (res.error ? blendErrorReportLines(file.name, res.error) : formatBlendReportLines(report, file.name)).join('\n');
    setStatus(res.error ? `Phân tích .blend lỗi: ${String(res.error?.message || res.error).slice(0, 160)}` : 'Không phải file .blend hợp lệ', false);
    return false;
  }
  S.pendingBlend = {
    fileName: file.name, fileSize: file.size,
    version: report.header.versionLabel, versionRaw: report.header.version,
    counts: report.counts, names: report.names,
    compressed: report.compressed, totalBlocks: report.totalBlocks,
  };
  if (el) el.textContent = formatBlendReportLines(report, file.name).join('\n');
  if (conv) {
    conv.hidden = false;
    const cli = $('blend-cli');
    if (cli) cli.textContent = blendConvertCommand(file.name, 'glb');
    const cliF = $('blend-cli-fbx');
    if (cliF) cliF.textContent = blendConvertCommand(file.name, 'fbx');
  }
  bar.complete('Phân tích xong — cần chuyển đổi trong Blender trước');
  setStatus(`Đã phân tích .blend ${file.name} (Blender ${report.header.versionLabel}) — cần chuyển đổi trong Blender trước`, true);
  return false;
}

async function loadFBXFile(file) {
  const kind = inputKind(file.name);
  if (kind === 'blend') { await handleBlend(file); return; }
  if (!kind) { toast('Chỉ nhận file .fbx / .blend / .glb.'); return; }
  setStatus(kind === 'glb' ? 'Đang nạp GLB…' : 'Đang nạp FBX…', false);
  $('file-list').innerHTML = `<li>${esc(file.name)} — ${formatBytes(file.size)}</li>`;
  try {
    const buf = await file.arrayBuffer();
    let obj;
    if (kind === 'fbx') {
      obj = new S.FBXLoader().parse(buf, '');
    } else {
      // GLB làm đầu vào tiếp tục: GLTFLoader.parseAsync, lấy
      // gltf.scene rồi đưa vào đúng điểm pipeline nhận kết quả FBX parse.
      const res = await new S.GLTFLoader().parseAsync(buf, '');
      obj = res.scene;
      obj.animations = res.animations || [];
    }
    if (S.object) { S.viewer.scene.remove(S.object); }
    S.object = obj; S.fileName = file.name; S.sourceKind = kind;
    if (S.pendingBlend) {
      S.blendContinueNote = continuedFromBlendNote(S.pendingBlend, file.name);
      S.pendingBlend = null;
    } else {
      S.blendContinueNote = null;
    }
    S.viewer.setObject(obj);
    collectRig();
    setStatus(`Đã nạp: ${esc(file.name)}`, true);
    $('btn-generate').disabled = false;
    $('btn-rig').disabled = S.bones.length > 0;
    renderProcList();
    $('results').innerHTML = '<p class="muted">Đã nạp nhân vật. Tích chọn clip rồi bấm “Sinh clip đã chọn”.</p>'
      + (S.blendContinueNote ? `<p class="muted">${esc(S.blendContinueNote)}</p>` : '');
  } catch (e) {
    setStatus(kind === 'glb' ? 'Lỗi nạp GLB' : 'Lỗi nạp FBX', false);
    $('results').innerHTML = `<p class="bad">Không nạp được ${esc(file.name)}: ${esc(e?.message || e)}</p>`;
  }
}

function collectRig() {
  const THREE = S.THREE;
  S.bones = []; S.boneNames = []; S.joints = []; S.boneObjects = {};
  let meshes = 0, verts = 0, skinned = 0;
  S.object.traverse((o) => {
    if (o.isBone) {
      S.bones.push(o); S.boneNames.push(o.name);
      S.joints.push({ name: o.name, parent: o.parent?.isBone ? o.parent.name : (o.parent?.name || null) });
      if (!S.boneObjects[o.name]) S.boneObjects[o.name] = o;
    }
    if (o.isMesh) {
      meshes++;
      verts += o.geometry?.attributes?.position?.count || 0;
      if (o.isSkinnedMesh) skinned++;
    }
  });
  const box = new THREE.Box3().setFromObject(S.object);
  const size = box.getSize(new THREE.Vector3());
  const heightRaw = Math.max(size.x, size.y, size.z);
  const widthRaw = [size.x, size.y, size.z].sort((a, b) => b - a)[1] || 0;
  S.form = detectBodyForm(S.boneNames, S.joints, { height: heightRaw, width: widthRaw, maxDim: heightRaw });
  S.heightM = S.form.heightM;
  S.mapping = S.bones.length ? autoMapWithFallbacks(S.boneNames) : null;
  const mapPct = S.mapping ? Math.round(S.mapping.coverage * 100) : 0;
  const clipsInFile = (S.object.animations || []).map((c) => c.name).join(', ') || 'không có';
  $('form-info').innerHTML =
    `<b>Dạng cơ thể:</b> ${esc(S.form.label)}<br>` +
    `<b>Chiều cao:</b> ${S.heightM ? S.heightM.toFixed(2) + ' m' : 'không đo được'} (bbox ${heightRaw.toFixed(1)} đơn vị)<br>` +
    `<b>Xương:</b> ${S.bones.length} · <b>Mesh:</b> ${meshes} (${verts.toLocaleString()} verts, skinned ${skinned})<br>` +
    `<b>Mapping:</b> ${S.mapping ? `${S.mapping.mapped}/${S.mapping.total} vai trò (${mapPct}%)${S.mapping.ready ? '' : ' — dưới 80%, retarget CMU vẫn chạy nhưng sẽ thiếu vai trò'}` : 'chưa có rig (mesh-only)'}<br>` +
    `<b>Clip gốc trong file:</b> ${esc(clipsInFile)}`;
  const { source, clips } = clipsForForm(S.form.form);
  S.procDescriptors = clips;
  S.selectedProc = new Set(clips.map((c) => c.id));
  $('proc-note').textContent = `Gói procedural theo dạng ${S.form.label}: ${source} — ${clips.length} clip. Clip người KHÔNG áp lên thú 4 chân và ngược lại.`;
}

function renderProcList() {
  const el = $('proc-list');
  if (!S.procDescriptors.length) { el.innerHTML = '<li class="muted">Nạp file FBX trước để thấy clip theo dạng cơ thể.</li>'; return; }
  el.innerHTML = S.procDescriptors.map((c) => {
    const st = BASIC12_STATES.find((s) => s.kind === c.kind);
    const label = st ? `${st.label} (${c.name})` : c.name;
    return `<li><label><input type="checkbox" data-proc="${esc(c.id)}" ${S.selectedProc.has(c.id) ? 'checked' : ''}> ${esc(label)} — ${c.duration}s · procedural</label></li>`;
  }).join('');
  el.querySelectorAll('[data-proc]').forEach((cb) => cb.addEventListener('change', () => {
    if (cb.checked) S.selectedProc.add(cb.dataset.proc); else S.selectedProc.delete(cb.dataset.proc);
  }));
}

function renderCmuList() {
  const el = $('cmu-list');
  el.innerHTML = S.cmuEntries.map((e) => `<li><label><input type="checkbox" data-cmu="${esc(e.id)}" ${S.selectedCmu.has(e.id) ? 'checked' : ''}> ${esc(e.state)} — ${esc(e.file)} · ${e.seconds ?? '?'}s · ${e.frames ?? '?'} frame · mocap CMU thật</label></li>`).join('');
  el.querySelectorAll('[data-cmu]').forEach((cb) => cb.addEventListener('change', () => {
    if (cb.checked) S.selectedCmu.add(cb.dataset.cmu); else S.selectedCmu.delete(cb.dataset.cmu);
  }));
}

function clipBoneMapForViewer() {
  const resolved = resolveClipBoneMap(S.boneNames);
  const map = {};
  for (const [key, name] of Object.entries(resolved)) {
    if (name && S.boneObjects[name]) map[key] = S.boneObjects[name];
  }
  return map;
}

async function generateSelected() {
  if (!S.object) { toast('Nạp file FBX trước.'); return; }
  if (!S.bones.length) { toast('File mesh-only — bấm “Rig trước (Auto Rig)” rồi sinh clip.'); return; }
  const procSel = S.procDescriptors.filter((d) => S.selectedProc.has(d.id));
  const cmuSel = S.cmuEntries.filter((e) => S.selectedCmu.has(e.id));
  if (!procSel.length && !cmuSel.length) { toast('Chưa chọn clip nào.'); return; }
  S.generated = [];
  const { bar, controller } = wireAutoGenBar($('progress-wrap'), { title: 'Sinh clip animation' });
  S.bar = bar; S.controller = controller;
  const signal = controller.signal;
  const steps = [];
  if (procSel.length) {
    steps.push({
      label: `Sinh procedural ${procSel.length} clip (${S.form.label})`,
      run: async ({ progress }) => {
        for (let i = 0; i < procSel.length; i++) {
          if (signal.aborted) return;
          const desc = procSel[i];
          const procClip = generateProceduralClip(desc);
          procClip.state = BASIC12_STATES.find((s) => s.kind === desc.kind)?.state || desc.name;
          // Kiểm biến dạng -> tự sửa bằng luật đo được -> kiểm lại.
          // Clip procedural FAIL mà sửa được sẽ thành PASS sau tự sửa và
          // chính bản đã sửa mới là bản được phát / xuất GLB.
          const res = checkAndAutoFix(procClip, S.form.form, { source: 'procedural' });
          const fixedClip = res.fixedClip;
          S.generated.push({ id: `proc-${desc.id}`, name: desc.name, state: fixedClip.state, kind: desc.kind, source: 'procedural', duration: fixedClip.duration, frames: fixedClip.frames, procClip: fixedClip, check: res.after, autoFixed: res.autoFixed, fixedGates: res.fixed, unfixableGates: res.unfixable, checkBefore: res.before });
          progress((i + 1) / procSel.length, `${desc.name} — ${res.after.pass ? (res.autoFixed ? 'PASS sau tự sửa' : 'PASS') : 'FAIL'}`);
          await new Promise((r) => setTimeout(r, 0));
        }
      },
    });
  }
  if (cmuSel.length) {
    steps.push({
      label: `Retarget CMU ${cmuSel.length} clip thật lên rig`,
      run: async ({ progress }) => {
        const existingIds = new Set(S.generated.map((g) => g.id));
        for (let i = 0; i < cmuSel.length; i++) {
          if (signal.aborted) return;
          const entry = cmuSel[i];
          try {
            const r = await fetch(`${CMU12_DIR}${entry.file}`);
            if (!r.ok) throw new Error(`HTTP ${r.status} khi tải ${entry.file}`);
            const text = await r.text();
            const { clip } = retargetCmuBvh(text, entry.file, S.mapping ? S.mapping.map : null, [...existingIds]);
            if (!clip) throw new Error('importMocap không ra clip nào');
            clip.state = entry.state;
            const check = checkClipDeformation(clip, S.form.form, { source: 'cmu' });
            S.generated.push({ id: clip.id, name: `${entry.state} (CMU ${entry.file})`, state: entry.state, kind: 'mocap', source: 'cmu', duration: clip.duration, frames: clip.frames, procClip: clip, check });
            existingIds.add(clip.id);
          } catch (e) {
            S.generated.push({ id: `cmu-${entry.state.toLowerCase()}-error`, name: `${entry.state} (CMU ${entry.file})`, state: entry.state, kind: 'mocap', source: 'cmu', duration: 0, frames: 0, procClip: null, check: { pass: false, checks: [], maxDeg: 0, joints: [], plan: null, planLines: [], report: `FAIL — không retarget được: ${e?.message || e}` } });
          }
          progress((i + 1) / cmuSel.length, `${entry.state} — ${S.generated[S.generated.length - 1].check.pass ? 'PASS' : 'FAIL'}`);
          await new Promise((r) => setTimeout(r, 0));
        }
      },
    });
  }
  const res = await runSteps(steps, { bar, signal });
  if (res.cancelled) { $('report').textContent = 'Đã hủy — các clip sinh xong trước khi hủy vẫn giữ lại.'; }
  else if (res.error) { $('report').textContent = `Lỗi khi sinh: ${res.error?.message || res.error}`; }
  else { bar.complete('Sinh xong'); }
  renderResults();
  $('btn-export-glb').disabled = !S.generated.some((g) => g.procClip);
}

function renderResults() {
  const passN = S.generated.filter((g) => g.check.pass).length;
  const failN = S.generated.length - passN;
  const fixedN = S.generated.filter((g) => g.autoFixed && g.check.pass).length;
  $('report').textContent = `Sinh xong ${S.generated.length} clip — PASS ${passN} / FAIL ${failN} (kiểm biến dạng từng clip${fixedN ? `; ${fixedN} clip FAIL đã tự sửa thành PASS bằng luật đo được trên track` : ''}). ` +
    (failN ? 'Clip FAIL còn lại đã có kế hoạch tự sửa (xem cột Kế hoạch) — cổng form-guard (clip sai dạng cơ thể) không sửa được bằng căn track, cần chọn đúng clip theo dạng.' : 'Tất cả clip đều PASS các cổng kiểm.');
  const rows = S.generated.map((g) => {
    const c = g.check;
    const plan = c.planLines?.length ? esc(c.planLines.join(' | ')) : '—';
    const fixNote = g.autoFixed
      ? ` [Tự sửa: ${(g.fixedGates || []).join(', ')} → PASS sau tự sửa]`
      : (g.unfixableGates?.length ? ` [Không sửa được: ${g.unfixableGates.join(', ')}]` : '');
    return `<tr><td>${esc(g.name)}</td><td>${esc(g.source === 'procedural' ? 'Procedural' : 'Mocap CMU thật')}</td>` +
      `<td>${g.duration ? g.duration.toFixed(2) + 's' : '—'}</td><td>${g.frames || '—'}</td>` +
      `<td class="${c.pass ? 'ok' : 'bad'}"><b>${c.pass ? (g.autoFixed ? 'PASS sau tự sửa' : 'PASS') : 'FAIL'}</b></td>` +
      `<td>${esc(c.report || '')}${esc(fixNote)}</td><td>${plan}</td>` +
      `<td>${g.procClip ? `<button data-play="${esc(g.id)}">▶ Phát</button>` : '—'}</td></tr>`;
  }).join('');
  $('results').innerHTML = `<table class="clip-table"><thead><tr><th>Clip</th><th>Nguồn</th><th>Dài</th><th>Frame</th><th>Kiểm biến dạng</th><th>Chi tiết</th><th>Kế hoạch tự sửa</th><th>Xem trước</th></tr></thead><tbody>${rows}</tbody></table>`;
  $('results').querySelectorAll('[data-play]').forEach((b) => b.addEventListener('click', () => playClip(b.dataset.play)));
}

function playClip(id) {
  const g = S.generated.find((x) => x.id === id);
  if (!g || !g.procClip) return;
  stopPreview();
  const boneMap = clipBoneMapForViewer();
  // Viewer.play() tự resetPose() trước khi phát (fix 2026-11-30) nên đổi
  // clip giữa chừng không cộng dồn tư thế cũ.
  S.viewer.play(g.procClip, boneMap, { loop: true, speed: 1 });
  S.playingId = id;
  $('btn-stop').disabled = false;
  setStatus(`Đang phát: ${g.name}`, true);
}

function stopPreview() {
  S.viewer?.stop();
  S.playingId = null;
  $('btn-stop').disabled = true;
  if (S.object) setStatus(`Đã nạp: ${S.fileName}`, true);
}

async function exportGLB() {
  const clips = S.generated.filter((g) => g.procClip);
  if (!clips.length) { toast('Chưa có clip nào để xuất.'); return; }
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
  const { bar } = wireAutoGenBar($('progress-wrap'), { title: 'Xuất GLB' });
  try {
    const boneMap = {};
    const resolved = resolveClipBoneMap(S.boneNames);
    for (const [key, name] of Object.entries(resolved)) if (name) boneMap[key] = name;
    const threeClips = [];
    for (let i = 0; i < clips.length; i++) {
      bar.setProgress(i, clips.length, `Chuyển clip ${clips[i].name}…`);
      const tc = buildThreeClip(S.THREE, clips[i].procClip, boneMap);
      if (tc) threeClips.push(tc);
      await new Promise((r) => setTimeout(r, 0));
    }
    bar.setProgress(clips.length, clips.length, 'Ghi file GLB…');
    const exp = new GLTFExporter();
    const buf = await exp.parseAsync(S.object, { animations: threeClips, binary: true });
    const blob = new Blob([buf], { type: 'model/gltf-binary' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${slugFile(S.fileName.replace(/\.(fbx|glb)$/i, ''))}_auto-gen-animation.glb`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    bar.complete(`Đã xuất GLB ${formatBytes(blob.size)} kèm ${threeClips.length} clip.`);
    $('report').textContent += ` Đã xuất GLB ${formatBytes(blob.size)} kèm ${threeClips.length}/${clips.length} clip (trình duyệt không xuất FBX trực tiếp — cần FBX thì Import GLB vào Blender rồi Export FBX).`;
    window.__fbxAnimLastExport = { size: blob.size, clips: threeClips.length };
  } catch (e) {
    bar.fail(`Xuất GLB lỗi: ${e?.message || e}`);
  }
}

// Rig mesh-only bằng luồng auto-rig hiện có (dynamic import, không sửa).
async function rigMeshOnly() {
  if (!S.object) { toast('Nạp file FBX trước.'); return; }
  if (S.bones.length) { toast('File đã có rig — không cần rig lại.'); return; }
  setStatus('Đang rig mesh-only…', false);
  try {
    const autoRig = await import('../js/auto-rig.js');
    const meshes = autoRig.collectCharacterMeshes(S.object);
    let verts = 0; const pos = [];
    for (const m of meshes) {
      const p = m.geometry?.attributes?.position;
      if (!p) continue;
      verts += p.count;
      for (let i = 0; i < p.count; i++) pos.push(p.getX(i), p.getY(i), p.getZ(i));
    }
    const box = new S.THREE.Box3().setFromObject(S.object);
    const size = box.getSize(new S.THREE.Vector3());
    const height = Math.max(size.x, size.y, size.z);
    const heightM = heightMetersFromRaw(height) || height;
    const positions = new Float32Array(pos);
    const api = {
      state: { character: { name: S.fileName, verts, height: heightM, positions, positionsFull: positions, skinnedMeshes: 0, bones: [] } },
      characterObj: S.object, viewer: S.viewer,
      profileId: 'standard', fingerCount: 0, weightMode: 'bone-heat',
      progress: () => {},
    };
    const report = await autoRig.runAutoRigPipeline(api);
    if (!report || !report.ok) {
      const reason = report?.reason || report?.steps?.filter((s) => s.status === 'fail').map((s) => `${s.label}: ${s.detail}`).join(' | ') || 'không rõ nguyên nhân';
      $('results').innerHTML = `<p class="bad">Rig mesh-only CHƯA xong: ${esc(reason)} — file mesh-only vẫn chưa sinh được clip. Thử rig bằng trang Basic AI / Animation rồi quay lại đây.</p>`;
      setStatus('Rig thất bại', false);
      return;
    }
    S.viewer.snapshotRestPose();
    collectRig();
    setStatus(`Đã rig: ${S.fileName}`, true);
    $('btn-generate').disabled = false;
    $('btn-rig').disabled = true;
    renderProcList();
    $('results').innerHTML = `<p class="ok">Đã rig xong (${S.bones.length} xương). Giờ tích chọn clip rồi bấm “Sinh clip đã chọn”.</p>`;
  } catch (e) {
    $('results').innerHTML = `<p class="bad">Rig mesh-only lỗi: ${esc(e?.message || e)}</p>`;
    setStatus('Rig lỗi', false);
  }
}

if (isBrowser) {
  initBrowser().catch((e) => {
    const el = $('results');
    if (el) el.innerHTML = `<p class="bad">Trang lỗi khởi động: ${esc(e?.message || e)}</p>`;
  });
}
