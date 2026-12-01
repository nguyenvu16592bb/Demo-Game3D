// ba-arp-videomocap-retarget.js — retarget + phát + đo biến dạng cho
// clip video-mocap trên trang ARP (tools/blender-addons.html).
//
// Builder 2/3 (2026-12-01). Module MỚI, chỉ module này + (nếu thật cần)
// js/ba-real.js được sửa trong vòng này. KHÔNG đẩy GitHub.
//
// Luồng trang (builder 3 nối UI): clip 7-key từ video (xem
// js/ba-arp-videomocap.js buildVideoProcClip) -> retargetVideoClip()
// kiểm từng key có xương thật không + adapt trục tay (nếu có armAxes) ->
// Viewer.play(clip, playBoneMap) phát thật trên rig -> sampleBoneTravel()
// đo tay/chân di chuyển bao nhiêu mét trong lúc phát -> auditVideoDeformation()
// đo biến dạng từ landmark + clip.
//
// TÁI DÙNG (import, không viết lại):
//   - js/ba-real.js: poseAtTime (pose Euler tại thời điểm t),
//     adaptClipToRig (đổi trục tay theo rig thật), measureFootSlide
//     (trượt chân từ quỹ đạo bàn chân đã lấy mẫu).
//   - js/rigbiendang.js: detectDeformation ({current, rest}) — SO tư thế
//     hiện tại với tư thế nghỉ theo từng khớp, ngưỡng DEFORM_DEG = 15°.
//     Ở ĐÂY CHỈ DÙNG ĐỂ ĐO BIÊN ĐỘ CHUYỂN ĐỘNG (motionRangeDeg): góc lớn
//     là chuyển động lớn, bình thường — KHÔNG kết luận "biến dạng" chỉ
//     vì góc lớn. Chỉ cờ khi vượt giới hạn giải phẫu (xem LIMITS).
//   - js/video-to-bvh-solve.js: auditAngles (12 góc khớp từ landmark),
//     LIMITS (giới hạn giải phẫu, verbatim solve_clip.py).
//   - js/videomocap-studio.js: landmarkJointPositions (vị trí khớp
//     CMU-31 từ landmark — dùng để đo độ dài chi từng frame).
//
// NGƯỠNG DÙNG TRONG auditVideoDeformation (ghi rõ, không bịa ngầm):
//   - JOINT_SEVERE_OVERSHOOT_DEG = 10: cờ vượt giới hạn giải phẫu được
//     coi là NẶNG khi vượt quá biên giới hạn > 10° (vd. khuỷu 170° so với
//     giới hạn 155° -> vượt 15° -> nặng); vượt <= 10° là NHẸ (có thể là
//     nhiễu đo hoặc tư thế sâu thật, vd. tấn sâu gối ~110° vẫn trong
//     giới hạn 150° nên không cờ gì cả).
//   - LIMB_STRETCH_FAIL_PCT = 10 / REVIEW_PCT = 5: độ dài chi lệch khỏi
//     độ dài trung vị (median) của chính nó qua các frame. Chi người
//     thật không giãn — lệch > 10% là lỗi tracking/landmark, không phải
//     chuyển động.
//   - FOOT_SLIDE_REVIEW_MM = 50 / FAIL_MM = 150: bàn chân trượt khỏi
//     điểm đặt trong lúc stance (đo bằng measureFootSlide). Trượt nhỏ
//     là nhiễu đo; > 150 mm là chân trượt rõ.
//   - motionRangeDeg KHÔNG BAO GIỜ gây fail/review một mình: nó chỉ là
//     biên độ chuyển động (so với nghỉ = 0°). Một cú đấm vung tay 90°
//     là bình thường.
// Verdict:
//   - 'fail': có cờ NẶNG vượt giới hạn giải phẫu, hoặc limbStretchPct
//     > 10%, hoặc footSlideMm > 150 mm.
//   - 'review': có cờ NHẸ, hoặc limbStretchPct > 5%, hoặc footSlideMm
//     > 50 mm, hoặc không đủ dữ liệu để kết luận.
//   - 'ok': sạch — không cờ nào, chi không giãn, chân không trượt.
//
// NODE-TESTABLE: mọi hàm đều pure, trừ sampleBoneTravel (cần xương thật
// đang phát + rAF/setTimeout). sampleBoneTravel có fallback setTimeout
// nên test được trong Node với bone giả có getWorldPosition().
// auditVideoDeformation KHÔNG cần xương thật: footSlide đo từ quỹ đạo
// cổ chân trong landmark frames (vị trí thật, đơn vị mét), chỉ tính khi
// clip có track legL/legR (clip không lái chân thì không có ý nghĩa đo
// trượt); nếu trang đã lấy mẫu quỹ đạo bàn chân trên rig thật thì truyền
// qua tham số thứ ba `clip.footTrajL` / `clip.footTrajR` để dùng quỹ đạo
// đó thay cho landmark (xem auditVideoDeformation).

import { poseAtTime, adaptClipToRig, measureFootSlide } from './ba-real.js';
import { detectDeformation, DEFORM_DEG } from './rigbiendang.js';
import { auditAngles, LIMITS } from './video-to-bvh-solve.js';
import { landmarkJointPositions } from './videomocap-studio.js';

// Ngưỡng verdict (lý do chọn: xem header file).
export const JOINT_SEVERE_OVERSHOOT_DEG = 10;
export const LIMB_STRETCH_FAIL_PCT = 10;
export const LIMB_STRETCH_REVIEW_PCT = 5;
export const FOOT_SLIDE_REVIEW_MM = 50;
export const FOOT_SLIDE_FAIL_MM = 150;
// Ngưỡng đo biên độ của detectDeformation (re-export để UI ghi rõ):
// khớp lệch khỏi nghỉ > 15° mới liệt kê vào motionRangeDetail.joints.
export { DEFORM_DEG };

// Clip key procedural -> role của autoMap (cùng bảng với buildPlayBoneMap
// trong js/blender-addons.js — key nào không có trong bảng thì chỉ resolve
// được qua playBoneMap trực tiếp, không qua mapping).
export const CLIP_KEY_TO_ROLE = {
  hips: 'hips', spine: 'spine', head: 'head',
  armL: 'upperArmL', armR: 'upperArmR',
  legL: 'thighL', legR: 'thighR',
  calfL: 'calfL', calfR: 'calfR',
  foreArmL: 'foreArmL', foreArmR: 'foreArmR',
  handL: 'handL', handR: 'handR',
  footL: 'footL', footR: 'footR',
};

// ---------- helpers (pure) ----------
function round1(v) { return Math.round(v * 10) / 10; }
function round3(v) { return Math.round(v * 1000) / 1000; }
function median(vals) {
  const s = [...vals].filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return NaN;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
// 1 landmark -> [x, y, z] (chấp nhận mảng [x,y,z] hoặc object {x,y,z}).
function p3(lm) {
  if (Array.isArray(lm)) return [lm[0], lm[1], lm[2]];
  return [lm.x, lm.y, lm.z];
}
// 1 frame landmark -> mảng 33x [x,y,z] cho auditAngles.
// Frame chấp nhận: {time, world:[...33]} | {time, landmarks:[...33]} |
// mảng 33 landmark trực tiếp.
function frameToLmArray(frame) {
  const lm = Array.isArray(frame) ? frame : (frame.world || frame.landmarks || frame);
  if (!Array.isArray(lm) || lm.length < 33) return null;
  return lm.map(p3);
}
function frameTime(frame, i) {
  return (frame && typeof frame.time === 'number') ? frame.time : i / 24;
}
// Lấy map role->bone name từ `mapping`: chấp nhận cả kết quả autoMap
// ({map:{role:bone}}) lẫn map phẳng ({role:bone}).
function roleMapOf(mapping) {
  if (!mapping || typeof mapping !== 'object') return null;
  if (mapping.map && typeof mapping.map === 'object') return mapping.map;
  return mapping;
}

// ---------- 1) retargetVideoClip ----------
// Kiểm từng track bone key của clip video có resolve được lên rig thật
// không (qua playBoneMap, fallback qua mapping role), rồi adapt trục tay
// nếu có armAxes. KHÔNG throw khi thiếu 1-2 key — chỉ báo unmapped để
// UI hiện (Viewer.play vốn đã bỏ qua track không có xương, nhưng không
// được im lặng). Chỉ throw khi procClip không có tracks (input sai hẳn).
// Trả { clip, coverage (0..1 = số key map được / tổng key),
//   unmappedRoles: [bone key không map được],
//   mappedKeys, totalKeys, adapted, addedTracks, notes }.
// coverage đo trên key của clip GỐC (trước adapt): adaptClipToRig có thể
// thêm track foreArmL/R (walk/run) mà playBoneMap 9-key không có — track
// thêm đó liệt kê ở addedTracks, không trừ coverage (Viewer.play bỏ qua
// nó, tay vẫn vung đúng nhờ track arm đã adapt).
export function retargetVideoClip(procClip, { mapping, playBoneMap, armAxes } = {}) {
  if (!procClip || !Array.isArray(procClip.tracks)) {
    throw new Error('retargetVideoClip: procClip thiếu tracks (cần clip procedural từ buildVideoProcClip).');
  }
  const notes = [];
  const keys = [...new Set(procClip.tracks.map((tr) => tr.bone))];
  const roles = roleMapOf(mapping);
  const mappedKeys = [];
  const unmappedRoles = [];
  for (const key of keys) {
    let ok = !!(playBoneMap && playBoneMap[key]);
    if (!ok && roles) {
      const role = CLIP_KEY_TO_ROLE[key];
      if (role && roles[role]) ok = true;
    }
    if (ok) mappedKeys.push(key);
    else unmappedRoles.push(key);
  }
  const totalKeys = keys.length;
  const coverage = totalKeys ? Math.round((mappedKeys.length / totalKeys) * 10000) / 10000 : 0;
  if (unmappedRoles.length) {
    notes.push(`Không map được ${unmappedRoles.length}/${totalKeys} key: ${unmappedRoles.join(', ')} — track đó sẽ bị bỏ qua khi phát (không throw).`);
  }
  if (!playBoneMap || !Object.keys(playBoneMap).length) {
    notes.push('Không có playBoneMap — kiểm mapping-only (role -> tên xương); trang nên truyền playBoneMap của rig đang kích hoạt để kiểm chắc.');
  }
  let clip = procClip;
  let adapted = false;
  let addedTracks = [];
  if (armAxes && Object.keys(armAxes).length) {
    const before = new Set((procClip.tracks || []).map((tr) => `${tr.bone}.${tr.axis}`));
    clip = adaptClipToRig(procClip, armAxes);
    adapted = clip !== procClip;
    if (adapted) {
      addedTracks = (clip.tracks || [])
        .filter((tr) => !before.has(`${tr.bone}.${tr.axis}`))
        .map((tr) => tr.bone);
      addedTracks = [...new Set(addedTracks)];
      if (addedTracks.length) {
        notes.push(`adaptClipToRig thêm track: ${addedTracks.join(', ')} — playBoneMap 9-key không có các key này nên Viewer.play bỏ qua chúng (tay vẫn vung đúng nhờ track arm đã adapt).`);
      }
    } else if (procClip._armAdapted) {
      notes.push('Clip đã adapt trục tay từ trước (_armAdapted) — không adapt lại.');
    }
  } else {
    notes.push('Không có armAxes — phát clip gốc, tay có thể vung sai trục trên rig nhập (xem detectArmAxes trong js/ba-real.js).');
  }
  return { clip, coverage, unmappedRoles, mappedKeys, totalKeys, adapted, addedTracks, notes };
}

// ---------- 2) jointRangeFromClip ----------
// min/max từng key/trục từ tracks (pure, test được Node).
// Trả { [boneKey]: { [axis]: { min, max, range, unit } } } — range cùng
// đơn vị với track ('deg' cho xoay, 'm' cho track hips bob). Clip rỗng
// -> {} (không throw).
export function jointRangeFromClip(procClip) {
  const out = {};
  for (const tr of (procClip && procClip.tracks) || []) {
    if (!tr || !Array.isArray(tr.values) || !tr.values.length) continue;
    const unit = tr.unit || 'deg';
    const min = Math.min(...tr.values);
    const max = Math.max(...tr.values);
    if (!out[tr.bone]) out[tr.bone] = {};
    out[tr.bone][tr.axis] = { min: round3(min), max: round3(max), range: round3(max - min), unit };
  }
  return out;
}

// ---------- 3) sampleBoneTravel ----------
// Lấy mẫu vị trí world của xương cổ tay/chân trong lúc clip đang phát.
// boneByName: {tên xương: THREE.Bone} (chấp nhận cả Map) — tìm key chứa
// 'wrist'/'hand'/'foot'/'ankle', cả trái/phải. Ưu tiên 'wrist' hơn 'hand'
// (cổ tay) và 'ankle' hơn 'foot' (cổ chân) khi cả hai đều có.
// Trả Promise<{ wristL, wristR, ankleL, ankleR (mét — khoảng di chuyển
//   max = khoảng cách Euclid lớn nhất từ vị trí mẫu đầu tiên; null khi
//   không tìm được xương / xương không có getWorldPosition),
//   samples (số lần lấy mẫu), positions: {wristL: [{t,x,y,z}...], ...} }>
// Dùng requestAnimationFrame nếu có, fallback setTimeout trong Node (để
// test được với bone giả có getWorldPosition). Không có xương nào khớp
// -> resolve ngay (không chờ hết durationMs).
function sideOfBoneName(name) {
  const lower = String(name).toLowerCase();
  if (lower.includes('left')) return 'L';
  if (lower.includes('right')) return 'R';
  if (/[._-]l([^a-z]|$)/.test(lower)) return 'L';
  if (/[._-]r([^a-z]|$)/.test(lower)) return 'R';
  if (/[a-z]l$/.test(lower)) return 'L'; // handL / footL (camelCase)
  if (/[a-z]r$/.test(lower)) return 'R';
  return null;
}
function pickTravelBones(boneByName) {
  const entries = boneByName instanceof Map
    ? [...boneByName.entries()]
    : Object.entries(boneByName || {});
  const cands = { wrist: { L: [], R: [] }, ankle: { L: [], R: [] } };
  for (const [name, bone] of entries) {
    if (!bone || typeof bone.getWorldPosition !== 'function') continue;
    const lower = String(name).toLowerCase();
    const side = sideOfBoneName(name);
    if (!side) continue;
    const isWrist = lower.includes('wrist') || lower.includes('hand');
    const isAnkle = lower.includes('ankle') || lower.includes('foot');
    if (isWrist) cands.wrist[side].push({ name, bone, prio: lower.includes('wrist') ? 0 : 1 });
    if (isAnkle) cands.ankle[side].push({ name, bone, prio: lower.includes('ankle') ? 0 : 1 });
  }
  const pick = (list) => {
    if (!list.length) return null;
    list.sort((a, b) => a.prio - b.prio);
    return list[0];
  };
  return {
    wristL: pick(cands.wrist.L), wristR: pick(cands.wrist.R),
    ankleL: pick(cands.ankle.L), ankleR: pick(cands.ankle.R),
  };
}
function readWorldPos(bone) {
  const out = { x: 0, y: 0, z: 0 };
  try {
    const ret = bone.getWorldPosition(out);
    const v = (ret && typeof ret.x === 'number' && typeof ret.y === 'number' && typeof ret.z === 'number') ? ret : out;
    if (![v.x, v.y, v.z].every(Number.isFinite)) return null;
    return { x: v.x, y: v.y, z: v.z };
  } catch (_) {
    return null;
  }
}
export function sampleBoneTravel(boneByName, { durationMs = 2000, sampleMs = 100 } = {}) {
  return new Promise((resolve) => {
    const picked = pickTravelBones(boneByName);
    const slots = ['wristL', 'wristR', 'ankleL', 'ankleR'];
    const positions = { wristL: [], wristR: [], ankleL: [], ankleR: [] };
    const hasAny = slots.some((s) => picked[s]);
    if (!hasAny) {
      resolve({ wristL: null, wristR: null, ankleL: null, ankleR: null, samples: 0, positions });
      return;
    }
    const dur = Math.max(0, durationMs);
    const step = Math.max(1, sampleMs);
    const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
    const t0 = now();
    let lastSampleAt = -Infinity;
    let samples = 0;
    const hasRAF = typeof globalThis !== 'undefined' && typeof globalThis.requestAnimationFrame === 'function';
    const sampleOnce = () => {
      const t = (now() - t0) / 1000;
      for (const s of slots) {
        const p = picked[s];
        if (!p) continue;
        const pos = readWorldPos(p.bone);
        if (pos) positions[s].push({ t: round3(t), ...pos });
      }
      samples++;
    };
    const finish = () => {
      const travel = {};
      for (const s of slots) {
        const pts = positions[s];
        if (pts.length < 2) { travel[s] = pts.length === 1 ? 0 : null; continue; }
        const p0 = pts[0];
        let maxD = 0;
        for (const p of pts) {
          maxD = Math.max(maxD, Math.hypot(p.x - p0.x, p.y - p0.y, p.z - p0.z));
        }
        travel[s] = Math.round(maxD * 10000) / 10000;
      }
      resolve({ ...travel, samples, positions });
    };
    if (hasRAF) {
      const loop = () => {
        const elapsed = now() - t0;
        if (elapsed - lastSampleAt >= step || lastSampleAt === -Infinity) {
          sampleOnce();
          lastSampleAt = elapsed;
        }
        if (elapsed >= dur) finish();
        else globalThis.requestAnimationFrame(loop);
      };
      globalThis.requestAnimationFrame(loop);
    } else {
      // Node / không có rAF: setTimeout theo đúng nhịp sampleMs.
      sampleOnce();
      lastSampleAt = 0;
      const tick = () => {
        const elapsed = now() - t0;
        if (elapsed >= dur) { finish(); return; }
        sampleOnce();
        setTimeout(tick, step);
      };
      setTimeout(tick, step);
    }
  });
}

// ---------- 4) auditVideoDeformation ----------
// Đo biến dạng / chất lượng clip video-mocap từ landmark frames + clip.
//   procClip: clip procedural 7-key (để đo motionRangeDeg + cổng leg track).
//   frames: [{time, world:[33 landmark]}] (world đã ở character space).
//   clip: (tùy chọn) clip đã retarget / dữ liệu thêm — nếu có
//     clip.footTrajL / clip.footTrajR (quỹ đạo bàn chân [{t,x,y,z}] đã
//     lấy mẫu trên rig thật) thì footSlide đo trên quỹ đạo đó thay vì
//     landmark; nếu không, đo trên quỹ đạo cổ chân (landmark 27/28).
// Trả { jointLimitFlags, limbStretchPct, footSlideMm, motionRangeDeg,
//   verdict, ...detail }:
//   - jointLimitFlags: [{frame, time_s, joint, value_deg, limit:[lo,hi],
//     overshoot_deg, severe}] từ auditAngles/LIMITS trên từng frame.
//     severe = vượt biên giới hạn > JOINT_SEVERE_OVERSHOOT_DEG (10°).
//   - limbStretchPct: độ lệch % độ dài chi lớn nhất qua các frame
//     (so với median của chính đoạn chi đó; null khi không đủ frame).
//     Đo 8 đoạn: upperArm/forearm/thigh/shin x trái/phải.
//   - footSlideMm: trượt chân (mm) từ measureFootSlide; null + ghi rõ
//     trong footSlideDetail.reason khi clip không có track legL/legR
//     hoặc không có quỹ đạo đo được.
//   - motionRangeDeg: biên độ chuyển động lớn nhất (độ) qua các pha mẫu
//     (detectDeformation so với nghỉ = 0). CHỈ LÀ BIÊN ĐỘ — không gây
//     fail/review.
//   - verdict: 'ok' | 'review' | 'fail' (ngưỡng xem header file).
// Không throw khi thiếu dữ liệu — trả null + reason trong detail.
const LIMB_SEGMENTS = [
  { id: 'upperArmL', a: 'LeftArm', b: 'LeftForeArm' },
  { id: 'upperArmR', a: 'RightArm', b: 'RightForeArm' },
  { id: 'foreArmL', a: 'LeftForeArm', b: 'LeftHand' },
  { id: 'foreArmR', a: 'RightForeArm', b: 'RightHand' },
  { id: 'thighL', a: 'LeftUpLeg', b: 'LeftLeg' },
  { id: 'thighR', a: 'RightUpLeg', b: 'RightLeg' },
  { id: 'shinL', a: 'LeftLeg', b: 'LeftFoot' },
  { id: 'shinR', a: 'RightLeg', b: 'RightFoot' },
];
const SAMPLE_PHASES = [0, 0.25, 0.5, 0.75, 1];

function auditJointLimitFlags(frames) {
  const flags = [];
  const summary = {};
  const perJointVals = {};
  for (const key of Object.keys(LIMITS)) perJointVals[key] = [];
  (frames || []).forEach((f, i) => {
    const lmArr = frameToLmArray(f);
    if (!lmArr) return;
    let angles;
    try { angles = auditAngles(lmArr); } catch (_) { return; }
    const t = frameTime(f, i);
    for (const [joint, [lo, hi]] of Object.entries(LIMITS)) {
      const v = angles[joint];
      if (!Number.isFinite(v)) continue;
      perJointVals[joint].push(v);
      if (v < lo || v > hi) {
        const overshoot = v < lo ? round1(lo - v) : round1(v - hi);
        flags.push({
          frame: i, time_s: round3(t), joint, value_deg: round1(v),
          limit: [lo, hi], overshoot_deg: overshoot,
          severe: overshoot > JOINT_SEVERE_OVERSHOOT_DEG,
        });
      }
    }
  });
  for (const [joint, vals] of Object.entries(perJointVals)) {
    summary[joint] = vals.length
      ? { min: round1(Math.min(...vals)), max: round1(Math.max(...vals)), mean: round1(vals.reduce((a, b) => a + b, 0) / vals.length) }
      : { min: null, max: null, mean: null };
  }
  flags.sort((a, b) => a.frame - b.frame || a.joint.localeCompare(b.joint));
  return { flags, summary };
}

function measureLimbStretch(frames) {
  const jointPos = [];
  for (const f of frames || []) {
    const lm = Array.isArray(f) ? f : (f.world || f.landmarks || f);
    if (!Array.isArray(lm) || lm.length < 33) continue;
    try { jointPos.push(landmarkJointPositions(lm)); } catch (_) { /* bỏ frame lỗi */ }
  }
  if (jointPos.length < 2) {
    return { pct: null, detail: null, reason: `Cần ít nhất 2 frame landmark hợp lệ để đo độ giãn chi, got ${jointPos.length}.` };
  }
  let worst = { pct: 0, segment: null, frame: -1 };
  const perSegment = {};
  for (const seg of LIMB_SEGMENTS) {
    const lens = jointPos.map((pos) => {
      const a = pos[seg.a], b = pos[seg.b];
      if (!a || !b) return NaN;
      return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    });
    const med = median(lens);
    if (!Number.isFinite(med) || med <= 1e-9) {
      perSegment[seg.id] = { medianM: null, maxPct: null };
      continue;
    }
    let maxPct = 0, worstFrame = -1;
    lens.forEach((L, i) => {
      if (!Number.isFinite(L)) return;
      const pct = (Math.abs(L - med) / med) * 100;
      if (pct > maxPct) { maxPct = pct; worstFrame = i; }
    });
    perSegment[seg.id] = { medianM: round3(med), maxPct: round1(maxPct) };
    if (maxPct > worst.pct) worst = { pct: maxPct, segment: seg.id, frame: worstFrame };
  }
  return {
    pct: round1(worst.pct),
    detail: { worst: { ...worst, pct: round1(worst.pct) }, perSegment },
    reason: null,
  };
}

function measureFootSlideForAudit(procClip, frames, clip) {
  const tracks = (procClip && procClip.tracks) || [];
  const hasLegL = tracks.some((tr) => tr.bone === 'legL');
  const hasLegR = tracks.some((tr) => tr.bone === 'legR');
  if (!hasLegL && !hasLegR) {
    return { mm: null, detail: { ok: false, reason: 'Clip không có track legL/legR — không lái chân nên không có ý nghĩa đo trượt chân.' } };
  }
  // Ưu tiên quỹ đạo bàn chân đã lấy mẫu trên rig thật (trang truyền qua).
  const rigTraj = (side) => {
    const key = side === 'L' ? 'footTrajL' : 'footTrajR';
    const arr = clip && Array.isArray(clip[key]) ? clip[key] : null;
    return arr && arr.length >= 2 ? arr : null;
  };
  const results = {};
  for (const side of ['L', 'R']) {
    if (side === 'L' && !hasLegL) continue;
    if (side === 'R' && !hasLegR) continue;
    let traj = rigTraj(side);
    let source = 'rig';
    if (!traj) {
      // Fallback: quỹ đạo cổ chân từ landmark (mét, character space).
      const idx = side === 'L' ? 27 : 28;
      traj = (frames || []).map((f, i) => {
        const lm = Array.isArray(f) ? f : (f.world || f.landmarks || f);
        if (!Array.isArray(lm) || lm.length <= idx) return null;
        const p = p3(lm[idx]);
        return { t: frameTime(f, i), x: p[0], y: p[1], z: p[2] };
      }).filter(Boolean);
      source = 'landmark-ankle';
    }
    if (!traj || traj.length < 2) {
      results[side] = { ok: false, reason: `Không đủ điểm quỹ đạo chân ${side} để đo trượt.` };
      continue;
    }
    const m = measureFootSlide(traj);
    results[side] = { ...m, source };
  }
  const okSides = Object.values(results).filter((r) => r.ok);
  if (!okSides.length) {
    const reasons = Object.entries(results).map(([s, r]) => `${s}: ${r.reason}`).join('; ');
    return { mm: null, detail: { ok: false, reason: reasons || 'Không đo được trượt chân.' } };
  }
  const mm = Math.max(...okSides.map((r) => r.slideMm));
  return {
    mm,
    detail: {
      ok: true, slideMm: mm, source: okSides.map((r) => r.source).join('+'),
      perSide: Object.fromEntries(Object.entries(results).map(([s, r]) => [s, r.ok
        ? { slideMm: r.slideMm, stanceFrames: r.lockedFrames, source: r.source }
        : { ok: false, reason: r.reason }])),
    },
  };
}

function measureMotionRange(procClip) {
  const tracks = (procClip && procClip.tracks) || [];
  const duration = (procClip && typeof procClip.duration === 'number' && procClip.duration > 0)
    ? procClip.duration : 0;
  if (!tracks.length || !duration) {
    return { maxDeg: 0, detail: { perPhase: [], perBone: {}, reason: !tracks.length ? 'Clip không có track.' : 'Clip không có duration.' } };
  }
  const perPhase = [];
  const perBoneMax = {};
  let maxDeg = 0;
  for (const u of SAMPLE_PHASES) {
    const t = u * duration;
    const pose = poseAtTime(procClip, t);
    const current = {};
    const rest = {};
    for (const [bone, rot] of Object.entries(pose.rot)) {
      current[bone] = { x: rot.x || 0, y: rot.y || 0, z: rot.z || 0 };
      rest[bone] = { x: 0, y: 0, z: 0 };
    }
    // detectDeformation so với nghỉ = 0: maxDeg ở đây là BIÊN ĐỘ chuyển
    // động của pha, KHÔNG phải biến dạng (xem header file).
    const det = detectDeformation({ current, rest, meshMm: null });
    perPhase.push({ u, t: round3(t), maxDeg: det.maxDeg, joints: det.joints });
    maxDeg = Math.max(maxDeg, det.maxDeg);
    for (const j of det.joints) {
      perBoneMax[j.name] = Math.max(perBoneMax[j.name] || 0, j.deg);
    }
    // Khớp lệch dưới ngưỡng DEFORM_DEG (15°) không vào det.joints nhưng
    // vẫn là chuyển động — lấy max thật từ pose để biên độ không bị 0
    // oan khi clip chỉ vung nhẹ: đo thêm norm Euler từng khớp.
    for (const [bone, rot] of Object.entries(pose.rot)) {
      const amp = Math.hypot(rot.x || 0, rot.y || 0, rot.z || 0);
      perBoneMax[bone] = Math.max(perBoneMax[bone] || 0, round1(amp));
    }
  }
  // maxDeg thật = max biên độ Euler từng khớp (không bị chặn bởi ngưỡng
  // 15° của detectDeformation); det.maxDeg chỉ dùng để liệt kê khớp.
  const trueMax = Math.max(0, ...Object.values(perBoneMax));
  return {
    maxDeg: round1(trueMax),
    detail: {
      perPhase,
      perBone: Object.fromEntries(Object.entries(perBoneMax).map(([k, v]) => [k, round1(v)])),
      detectMaxDeg: round1(maxDeg),
      note: `Biên độ chuyển động lớn nhất ${round1(trueMax)}° (so với nghỉ = 0, ngưỡng liệt kê khớp ${DEFORM_DEG}°) — góc lớn là chuyển động lớn, KHÔNG phải biến dạng.`,
    },
  };
}

export function auditVideoDeformation(procClip, frames, clip = null) {
  const notes = [];
  const { flags: jointLimitFlags, summary: jointLimitSummary } = auditJointLimitFlags(frames || []);
  const stretch = measureLimbStretch(frames || []);
  const foot = measureFootSlideForAudit(procClip, frames || [], clip);
  const motion = measureMotionRange(procClip);

  const severeFlags = jointLimitFlags.filter((f) => f.severe);
  const limbStretchPct = stretch.pct;
  const footSlideMm = foot.mm;
  const motionRangeDeg = motion.maxDeg;

  let verdict = 'ok';
  const reasons = [];
  if (severeFlags.length) {
    verdict = 'fail';
    reasons.push(`${severeFlags.length} cờ NẶNG vượt giới hạn giải phẫu > ${JOINT_SEVERE_OVERSHOOT_DEG}°: ${severeFlags.map((f) => `${f.joint} ${f.value_deg}° (giới hạn ${f.limit[0]}–${f.limit[1]}°) frame ${f.frame}`).join('; ')}`);
  }
  if (limbStretchPct != null && limbStretchPct > LIMB_STRETCH_FAIL_PCT) {
    verdict = 'fail';
    reasons.push(`Độ giãn chi ${limbStretchPct}% > ${LIMB_STRETCH_FAIL_PCT}% (đoạn ${stretch.detail.worst.segment}, frame ${stretch.detail.worst.frame}) — chi giãn là lỗi tracking, không phải chuyển động.`);
  }
  if (footSlideMm != null && footSlideMm > FOOT_SLIDE_FAIL_MM) {
    verdict = 'fail';
    reasons.push(`Trượt chân ${footSlideMm} mm > ${FOOT_SLIDE_FAIL_MM} mm.`);
  }
  if (verdict !== 'fail') {
    if (jointLimitFlags.length) {
      verdict = 'review';
      reasons.push(`${jointLimitFlags.length} cờ NHẸ vượt giới hạn giải phẫu (<= ${JOINT_SEVERE_OVERSHOOT_DEG}°): ${jointLimitFlags.map((f) => `${f.joint} ${f.value_deg}° frame ${f.frame}`).join('; ')} — có thể là nhiễu đo hoặc tư thế sâu thật, xem lại bằng mắt.`);
    }
    if (limbStretchPct != null && limbStretchPct > LIMB_STRETCH_REVIEW_PCT) {
      verdict = 'review';
      reasons.push(`Độ giãn chi ${limbStretchPct}% > ${LIMB_STRETCH_REVIEW_PCT}% (đoạn ${stretch.detail.worst.segment}).`);
    }
    if (footSlideMm != null && footSlideMm > FOOT_SLIDE_REVIEW_MM) {
      verdict = 'review';
      reasons.push(`Trượt chân ${footSlideMm} mm > ${FOOT_SLIDE_REVIEW_MM} mm.`);
    }
  }
  if (!frames || !frames.length) {
    if (verdict === 'ok') verdict = 'review';
    reasons.push('Không có frame landmark — không kiểm được giới hạn khớp / độ giãn chi / trượt chân; kết luận chỉ dựa trên clip.');
  }
  if (stretch.reason) notes.push(stretch.reason);
  if (!foot.detail.ok) notes.push(`footSlideMm = null: ${foot.detail.reason}`);
  if (motion.detail.reason) notes.push(motion.detail.reason);
  notes.push(motion.detail.note || '');

  return {
    jointLimitFlags,
    limbStretchPct,
    footSlideMm,
    motionRangeDeg,
    verdict,
    // Detail thêm cho UI (không nằm trong hợp đồng tối thiểu):
    jointLimitSummary,
    severeFlagCount: severeFlags.length,
    limbStretchDetail: stretch.detail,
    footSlideDetail: foot.detail,
    motionRangeDetail: motion.detail,
    thresholds: {
      jointSevereOvershootDeg: JOINT_SEVERE_OVERSHOOT_DEG,
      limbStretchFailPct: LIMB_STRETCH_FAIL_PCT,
      limbStretchReviewPct: LIMB_STRETCH_REVIEW_PCT,
      footSlideReviewMm: FOOT_SLIDE_REVIEW_MM,
      footSlideFailMm: FOOT_SLIDE_FAIL_MM,
      deformListDeg: DEFORM_DEG,
    },
    reasons,
    notes: notes.filter(Boolean),
  };
}
