// advanim-text2motion.js — "Text-to-Motion" theo luật (trụ cột 1.2).
// TRUNG THỰC: Text-to-Motion thật (VQ-VAE + Transformer, Uthana) KHÔNG
// chạy được trong trình duyệt — cần model huấn luyện + GPU/WebGPU, bản
// chất là cloud trả phí. Module này làm điều khả thi trong trình duyệt:
// phân tích câu lệnh tiếng Việt/Anh thành tham số (loại chuyển động, tốc
// độ, hướng, cử chỉ phụ, thời lượng), rồi tổng hợp clip bằng cách chọn
// frame từ cơ sở dữ liệu Motion Matching + blend nối các bước. Kết quả
// được ghi nhãn rõ ràng là "tổng hợp theo luật", không phải model AI.
//
// Ngữ pháp hỗ trợ:
//   đi bộ / đi / walk ... chạy / run ... nhảy / jump ... ngồi / sit
//   đứng / stand ... bước / step
//   nhanh / fast (x1.6) · chậm / slow (x0.6) · rất nhanh / very fast (x2.0)
//   về phía trước / forward · sang trái / left · sang phải / right
//   quay lại / turn around · lùi lại / backward
//   vẫy tay / wave · cúi chào / bow · tấn công / attack · chém / slash
//   đấm / punch · múa côn / staff · chào / salute · thiền / meditate
//   rồi / then / , : tách các bước. "trong N giây" / "for N seconds": thời lượng.
import { POSE_KEYS, POSE_DIM, sampleProcClipAt } from './advanim-motionmatch.js';

export const TEXT2MOTION_HONEST_NOTE =
  'Tổng hợp theo luật từ mô tả (rule-based synthesis qua Motion Matching + blend) — KHÔNG phải model Text-to-Motion thật (VQ-VAE + Transformer cần GPU/cloud trả phí, không chạy được trong trình duyệt).';

const LOCOMOTION_WORDS = [
  { re: /chạy nhanh|chạy|run|running/i, kind: 'run', baseSpeed: 3.0 },
  { re: /đi bộ|đi|walk|walking/i, kind: 'walk', baseSpeed: 1.2 },
  { re: /nhảy|jump|jumping/i, kind: 'jump', baseSpeed: 1.5 },
  { re: /ngồi|sit|sitting/i, kind: 'sit', baseSpeed: 0 },
  { re: /đứng|stand|standing/i, kind: 'idle', baseSpeed: 0 },
  { re: /bước|step/i, kind: 'walk', baseSpeed: 0.8 },
];

const SPEED_WORDS = [
  { re: /rất nhanh|very fast|really fast/i, mult: 2.0 },
  { re: /nhanh|fast|quick/i, mult: 1.6 },
  { re: /chậm|slow|slowly/i, mult: 0.6 },
  { re: /bình thường|normal/i, mult: 1.0 },
];

const DIRECTION_WORDS = [
  { re: /về phía trước|phía trước|forward|forwards|ahead/i, headingDeg: 0 },
  { re: /sang trái|trái|left/i, headingDeg: -90 },
  { re: /sang phải|phải|right/i, headingDeg: 90 },
  { re: /quay lại|quay đầu|turn around|turn back/i, headingDeg: 180 },
  { re: /lùi lại|lùi|backward|backwards|back/i, headingDeg: 180 },
];

const GESTURE_WORDS = [
  { re: /vẫy tay|vẫy|wave|waving/i, kind: 'wave' },
  { re: /cúi chào|chào hỏi|bow|bowing/i, kind: 'bow' },
  { re: /múa côn|quay côn|staff/i, kind: 'staff-spin' },
  { re: /tấn công|đánh|attack/i, kind: 'attack' },
  { re: /chém|slash/i, kind: 'slash' },
  { re: /đấm|punch/i, kind: 'jab' },
  { re: /chào|salute/i, kind: 'salute' },
  { re: /thiền|meditate|meditation/i, kind: 'meditate' },
  { re: /múa|dance|nhảy múa/i, kind: 'dance' },
];

const DURATION_RE = /trong\s+(\d+(?:[.,]\d+)?)\s*giây|for\s+(\d+(?:[.,]\d+)?)\s*(?:seconds?|secs?|s)\b/i;

// Parse ONE step (one clause, no "rồi"/"then").
export function parseMotionStep(text) {
  const t = (text || '').trim();
  const step = { raw: t, kind: 'idle', speed: 0, headingDeg: 0, duration: 2,
    gesture: null, locomotion: false };
  if (!t) return { ...step, error: 'empty' };
  const dur = t.match(DURATION_RE);
  if (dur) step.duration = Math.max(0.5, Math.min(20, parseFloat((dur[1] || dur[2]).replace(',', '.'))));
  for (const d of DIRECTION_WORDS) if (d.re.test(t)) { step.headingDeg = d.headingDeg; break; }
  let speedMult = 1;
  for (const s of SPEED_WORDS) if (s.re.test(t)) { speedMult = s.mult; break; }
  for (const g of GESTURE_WORDS) {
    if (g.re.test(t)) { step.gesture = g.kind; break; }
  }
  for (const l of LOCOMOTION_WORDS) {
    if (l.re.test(t)) {
      step.kind = l.kind; step.speed = l.baseSpeed * speedMult; step.locomotion = true;
      break;
    }
  }
  if (step.gesture && !step.locomotion) {
    step.kind = step.gesture; // gesture-only step
  }
  if (step.locomotion && step.gesture) step.kind = step.kind; // keep locomotion kind
  return step;
}

// Parse a full command: split on "rồi" / "then" / "," into steps.
export function parseMotionCommand(text) {
  const raw = (text || '').trim();
  if (!raw) return { ok: false, error: 'empty command', steps: [] };
  const parts = raw.split(/\s+rồi\s+|\s+then\s+|,/i).map((s) => s.trim()).filter(Boolean);
  const steps = parts.map(parseMotionStep);
  const unknown = steps.filter((s) => s.kind === 'idle' && !s.gesture && s.speed === 0
    && !/đứng|stand/i.test(s.raw));
  return { ok: true, raw, steps,
    unknown: unknown.map((s) => s.raw),
    totalDuration: steps.reduce((n, s) => n + s.duration, 0) };
}

export const SAMPLE_COMMANDS = [
  'chạy nhanh về phía trước',
  'đi bộ chậm sang trái',
  'đi bộ rồi vẫy tay',
  'nhảy lên rồi cúi chào',
  'chạy rất nhanh về phía trước trong 3 giây',
  'đi bộ sang phải rồi tấn công',
  'đứng yên rồi thiền trong 5 giây',
  'múa côn rồi chào',
  'lùi lại chậm',
  'quay lại rồi chạy nhanh',
];

// ---- rule-based synthesis -----------------------------------------------
// clipIndex: { byKind: Map<kind, procClip>, locomotion: {walk, run} } —
// the page builds it from the Motion Matching DB + locomotion clips.
// Each step picks its clip; consecutive steps are joined with a 0.15 s
// linear cross-blend of sampled poses. Returns a procClip-like object
// plus a receipt. Nothing here is a neural model.
export function synthesizeFromParams(parsed, clipIndex, { blendDur = 0.15, fps = 24 } = {}) {
  if (!parsed || !parsed.ok || !parsed.steps.length) {
    return { ok: false, error: 'no steps to synthesize', clip: null, receipt: null };
  }
  const frames = []; // {t, pose}
  let t = 0;
  const used = [];
  for (const step of parsed.steps) {
    let clip = null;
    if (step.locomotion && step.kind === 'walk') clip = clipIndex.locomotion?.walk || clipIndex.byKind?.get('walk');
    else if (step.locomotion && step.kind === 'run') clip = clipIndex.locomotion?.run || clipIndex.byKind?.get('run');
    else clip = clipIndex.byKind?.get(step.kind) || clipIndex.byKind?.get('idle');
    if (!clip) continue;
    used.push({ step: step.raw, kind: step.kind, clipId: clip.id, duration: step.duration,
      speed: step.speed, headingDeg: step.headingDeg, gesture: step.gesture });
    const dur = step.duration;
    const n = Math.max(1, Math.round(dur * fps));
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const clipT = (u * dur) % (clip.duration || 1);
      frames.push({ t: t + u * dur, pose: sampleProcClipAt(clip, clipT), step: step.raw });
    }
    t += dur;
  }
  if (!frames.length) return { ok: false, error: 'no clip matched any step', clip: null, receipt: null };
  // Blend across step boundaries: linear cross-fade over blendDur.
  const blended = blendStepBoundaries(frames, parsed.steps, blendDur, fps);
  const clip = posesToClip(blended, fps, 'text2motion', `Text→Motion: ${parsed.raw.slice(0, 40)}`);
  clip.text2motion = true;
  // ADVANIM-FIX a4: clip Text-to-Motion mang kind 'text2motion' nên
  // adaptClipToRig không biết đoạn đi/chạy trong đó để chèn khuỷu.
  // Ghi rõ gait của các bước: 1 gait duy nhất -> gaitKind đó; nhiều
  // gait khác nhau -> null (không suy diễn sai). Wrapper adapt của
  // trang (js/advanced-animation-adapt.js) đọc gaitKind này.
  clip.stepKinds = used.map((u) => u.kind);
  clip.gaitKind = used.length && used.every((u) => u.kind === used[0].kind) ? used[0].kind : null;
  clip.synthesisNote = TEXT2MOTION_HONEST_NOTE;
  const receipt = { steps: used, totalDuration: t, frames: blended.length,
    blends: Math.max(0, used.length - 1), note: TEXT2MOTION_HONEST_NOTE };
  return { ok: true, clip, receipt };
}

function blendStepBoundaries(frames, steps, blendDur, fps) {
  if (steps.length < 2) return frames;
  // Find boundary times from the steps' durations.
  const boundaries = [];
  let acc = 0;
  for (let i = 0; i < steps.length - 1; i++) { acc += steps[i].duration; boundaries.push(acc); }
  const out = frames.map((f) => ({ ...f, pose: Float64Array.from(f.pose) }));
  for (const b of boundaries) {
    const half = blendDur / 2;
    for (const f of out) {
      if (Math.abs(f.t - b) > half) continue;
      // Linear blend toward the pose at the mirrored time across the
      // boundary (the other side's motion) — smooths the seam.
      const mirror = 2 * b - f.t;
      const other = nearestFrame(frames, mirror);
      if (!other) continue;
      const u = (f.t - (b - half)) / blendDur; // 0..1 across the window
      for (let k = 0; k < POSE_DIM; k++) f.pose[k] = f.pose[k] * (1 - u) + other.pose[k] * u;
    }
  }
  return out;
}

function nearestFrame(frames, t) {
  let best = null, bd = Infinity;
  for (const f of frames) { const d = Math.abs(f.t - t); if (d < bd) { bd = d; best = f; } }
  return best;
}

// Sampled pose frames -> procClip-like {tracks} (one track per pose dim).
export function posesToClip(frames, fps, id, name) {
  const duration = frames.length ? frames[frames.length - 1].t : 0;
  const tracks = [];
  for (let k = 0; k < POSE_DIM; k++) {
    const keyIdx = Math.floor(k / 3), axis = ['x', 'y', 'z'][k % 3];
    if (k === 21) { // hipsY (m)
      tracks.push({ bone: 'hips', axis: 'y', unit: 'm',
        times: frames.map((f) => f.t), values: frames.map((f) => f.pose[k]) });
      continue;
    }
    const bone = POSE_KEYS[keyIdx];
    tracks.push({ bone, axis, unit: 'deg',
      times: frames.map((f) => f.t), values: frames.map((f) => f.pose[k]) });
  }
  return { id, name, duration, kind: 'text2motion', fps, frames: frames.length,
    procedural: true, tracks };
}

export { POSE_KEYS, POSE_DIM };
