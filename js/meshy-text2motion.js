// meshy-text2motion.js — Text-to-Motion (rule-based synthesis, pure).
// HONESTY: Meshy's real Text-to-Motion is a cloud API (needs account +
// credits, biped only, the motion task is kept only 3 days, then you
// retarget the clip onto your rig via the Animation API). This page
// CANNOT call that API (no key, no credits, browser-only). What it does
// instead: parse the Vietnamese/English description into motion
// parameters (verb -> clip kind, speed, direction, secondary action),
// then synthesise the clip from the local procedural clip library
// (js/packs.js) + retarget it onto the rig — the same pipeline shape,
// labelled plainly as rule-based synthesis, NOT Meshy's API.

export const MOTION_VERBS = [
  // order matters: multi-word / specific verbs first.
  { re: /múa côn|staff/i, kind: 'staff-spin', label: 'Múa côn' },
  { re: /xoay người|xoay vòng|quay người|spin|turn around|twirl/i, kind: 'spin', label: 'Xoay người' },
  { re: /nhảy lên|nhảy|jump|leap/i, kind: 'jump', label: 'Nhảy lên' },
  { re: /chạy nhanh|chạy|run|sprint/i, kind: 'run', label: 'Chạy' },
  { re: /đi bộ|đi\b|walk|stroll/i, kind: 'walk', label: 'Đi bộ' },
  { re: /vẫy tay|vẫy|wave/i, kind: 'wave', label: 'Vẫy tay' },
  { re: /cúi chào|cúi|bow/i, kind: 'bow', label: 'Cúi chào' },
  { re: /tấn công|đánh|attack|punch|đấm|strike/i, kind: 'attack', label: 'Tấn công' },
  { re: /chém|slash|sword/i, kind: 'slash', label: 'Chém' },
  { re: /đâm|thrust|stab/i, kind: 'thrust', label: 'Đâm' },
  // "đá" must be followed by whitespace/end, not \b: "á" is not a \w char,
  // so /đá\b/ never matches "đá" at end of string. (?=\s|$) also keeps
  // "đánh" (attack) from matching kick — attack is checked first anyway.
  { re: /đá(?=\s|$)|kick/i, kind: 'kick', label: 'Đá' },
  { re: /đỡ|chặn|block|parry/i, kind: 'block', label: 'Đỡ đòn' },
  { re: /ngồi|sit/i, kind: 'sit', label: 'Ngồi' },
  { re: /múa|dance|nhảy múa/i, kind: 'dance', label: 'Múa' },
  { re: /nằm|ngã|fall|nằm xuống/i, kind: 'fall', label: 'Ngã / nằm' },
  { re: /đứng|đứng yên|idle|stand/i, kind: 'idle', label: 'Đứng yên' },
];

const SPEED_MODS = [
  { re: /rất nhanh|nhanh chóng|nhanh|fast|quick|sprint/i, speed: 1.5, label: 'nhanh' },
  { re: /chậm rãi|chậm|slow/i, speed: 0.6, label: 'chậm' },
];

const DIRECTIONS = [
  { re: /về phía trước|tiến lên|forward|forwards/i, direction: 'forward', label: 'về phía trước' },
  { re: /lùi lại|backward|backwards/i, direction: 'backward', label: 'lùi lại' },
  { re: /sang trái|to the left/i, direction: 'left', label: 'sang trái' },
  { re: /sang phải|to the right/i, direction: 'right', label: 'sang phải' },
];

// Split a description into sequential actions on "rồi", "sau đó", "và",
// "and then", "then". NOTE: do NOT use \b around Vietnamese words — JS
// \b is ASCII-only, so \bvà\b never matches ("à" is not a \w char).
// Splitting on the separator word surrounded by whitespace is exact.
export function splitActions(text) {
  return String(text || '')
    .split(/\s+(?:rồi|sau đó|và|and then|then)\s+|;/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function parseMotionText(text) {
  const raw = String(text || '').trim();
  if (!raw) return { ok: false, raw, actions: [], reason: 'Chưa nhập mô tả.' };
  const segments = splitActions(raw);
  const actions = [];
  const unsupported = [];
  for (const seg of segments) {
    let kind = null, label = null;
    for (const v of MOTION_VERBS) {
      if (v.re.test(seg)) { kind = v.kind; label = v.label; break; }
    }
    let speed = 1.0, speedLabel = 'bình thường';
    for (const m of SPEED_MODS) {
      if (m.re.test(seg)) { speed = m.speed; speedLabel = m.label; break; }
    }
    let direction = 'forward', directionLabel = 'về phía trước';
    for (const d of DIRECTIONS) {
      if (d.re.test(seg)) { direction = d.direction; directionLabel = d.label; break; }
    }
    if (!kind) unsupported.push(seg);
    actions.push({ text: seg, kind, label, speed, speedLabel, direction, directionLabel });
  }
  const known = actions.filter((a) => a.kind);
  return {
    ok: known.length > 0,
    raw,
    actions,
    unsupported,
    reason: known.length === 0 ? 'Không nhận ra động tác nào — thử: "chạy nhanh về phía trước", "đi bộ rồi vẫy tay", "nhảy lên và xoay người".' : null,
  };
}

// ---------- M3 fix: fit the plan to the requested duration ----------
// The raw plan total is sum(clip.duration / speed). The user asks for a
// fixed duration (2-10 s, step 0.5 s). If the raw plan is LONGER, trim
// from the end: keep whole actions while they fit, shorten the last kept
// action to fill exactly, drop the rest (recorded in `dropped`). If the
// raw plan is SHORTER, keep it as-is — never stretch fake time.
// Each action gets `fittedDuration` (effective seconds after speed +
// trimming). Returns a new plan object with:
//   totalDuration = fitted total, originalTotalDuration = raw total,
//   trimmed (bool), dropped ([labels]).
export function fitPlanToDuration(plan, targetSec) {
  const target = Number(targetSec);
  const actions = (plan.actions || []).map((a) => ({ ...a, fittedDuration: a.duration / a.speed }));
  const originalTotal = actions.reduce((s, a) => s + a.fittedDuration, 0);
  const out = { ...plan, actions, originalTotalDuration: originalTotal, totalDuration: originalTotal, trimmed: false, dropped: [] };
  if (!Number.isFinite(target) || target <= 0 || originalTotal <= target + 1e-9) return out;
  let acc = 0;
  const kept = [], dropped = [];
  for (let i = 0; i < actions.length; i++) {
    const a = actions[i];
    if (acc + a.fittedDuration <= target + 1e-9) { kept.push(a); acc += a.fittedDuration; continue; }
    const room = target - acc;
    if (room >= 0.2) kept.push({ ...a, fittedDuration: room });
    else dropped.push(a.label);
    for (let j = i + 1; j < actions.length; j++) dropped.push(actions[j].label);
    acc = target;
    break;
  }
  // Never return an empty plan: if nothing fits, keep the raw plan.
  if (kept.length === 0) return out;
  out.actions = kept;
  out.totalDuration = kept.reduce((s, a) => s + a.fittedDuration, 0);
  out.trimmed = true;
  out.dropped = dropped;
  return out;
}

// Build a synthesis plan from a parsed description. findClip(kind) is
// supplied by the caller (the page looks kinds up in data/packs.json and
// returns {id, name, duration, kind} or null). Unknown kinds fall back
// to 'idle' with a note — never a fake clip.
// targetSec (optional): requested duration — the plan is FITTED to it
// (see fitPlanToDuration) so the clip actually created matches what the
// user asked for; the result states the raw total vs the fitted total.
// Returns {ok, actions: [{text, kind, clip, duration, speed, fittedDuration}],
// totalDuration, originalTotalDuration, trimmed, dropped,
// warnings, bipedOnly: true, retentionDays: 3}.
export function synthesizeMotionPlan(parsed, findClip, targetSec) {
  if (!parsed || !parsed.ok) {
    return { ok: false, actions: [], totalDuration: 0, originalTotalDuration: 0, trimmed: false, dropped: [], warnings: [parsed?.reason || 'Mô tả không hợp lệ.'], bipedOnly: true, retentionDays: 3 };
  }
  const actions = [];
  const warnings = [];
  for (const a of parsed.actions) {
    if (!a.kind) { warnings.push(`Bỏ qua đoạn không nhận ra: "${a.text}"`); continue; }
    let clip = findClip ? findClip(a.kind) : null;
    if (!clip) {
      warnings.push(`Không có clip mẫu cho "${a.label}" (${a.kind}) — dùng Idle thay thế.`);
      clip = findClip ? findClip('idle') : null;
    }
    if (!clip) { warnings.push('Thư viện clip trống — không tổng hợp được.'); continue; }
    actions.push({
      text: a.text, kind: a.kind, label: a.label,
      clip, clipId: clip.id, clipName: clip.name, duration: clip.duration, speed: a.speed,
      direction: a.direction,
    });
  }
  const totalDuration = actions.reduce((s, a) => s + a.duration / a.speed, 0);
  const plan = {
    ok: actions.length > 0,
    actions,
    totalDuration,
    warnings,
    bipedOnly: true, // Meshy Text-to-Motion only supports biped
    retentionDays: 3, // Meshy keeps a motion task only 3 days (reference)
  };
  if (targetSec !== undefined && targetSec !== null) return fitPlanToDuration(plan, targetSec);
  return plan;
}

export const TEXT2MOTION_SAMPLES = [
  'một người nhảy lên và xoay người',
  'chạy nhanh về phía trước',
  'đi bộ rồi vẫy tay',
  'a person walks forward then waves',
  'tấn công rồi đá',
  'ngồi xuống rồi đứng lên múa côn',
];
