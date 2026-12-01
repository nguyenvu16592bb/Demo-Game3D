// test-videomocap-deform-aifixer.js — hồi quy cho lỗi hợp thành Euler cứng ZXY
// trong js/mocap-ai-fixer.js.
// VIDEOMOCAP-ALLPAGES 2026-12-01: parseBVHRaw đọc đúng góc từng trục nhưng
// eulerToMatrix hợp thành CỨNG R = Rz*Rx*Ry (ZXY) cho mọi file, trong khi cả 5
// clip video-mocap + 12 clip CMU đều dùng CHANNELS Zrotation Yrotation
// Xrotation (ZYX). Kết quả đo trước sửa (probe-prefix): MonkForm 35 cờ thay
// vì 16 cờ đúng, khuỷu đo tới 167,2° thay vì 102,6°, gối tới 90,2° thay vì
// 45,7°, cổ chân min 24,2° thay vì 102,2° — và bước "sửa" kẹp nhầm khớp
// không lỗi. Sửa: đọc thứ tự kênh từ CHANNELS (clip.rotationOrder +
// rotationOrderByJoint), dùng xuyên suốt FK/audit/spike/clamp/xuất.
// Ground truth: report.json của pipeline Python (đo trên landmark) trong
// ~/workspace/monk-form-mocap/ + ~/workspace/monster-mocap/*/
// (không có trong repo — test đọc file thật ngoài repo như test-fbx-to-bvh).
// Run: node test/test-videomocap-deform-aifixer.js — writes test-videomocap-deform-aifixer.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseBVHRaw, auditClip, autoFixClip, cloneClip, toBVHFrames,
  eulerZXYToQuat, quatToEulerZXY,
} from '../js/mocap-ai-fixer.js';
import { buildBVH } from '../js/bvh-export.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(DIR, 'test-videomocap-deform-aifixer.json');
const WS = path.resolve(DIR, '../..');
const CLIPS = [
  { label: 'MonkForm', bvh: path.join(WS, 'monk-form-mocap/MonkForm.bvh'), report: path.join(WS, 'monk-form-mocap/report.json') },
  { label: 'MonsterWalk', bvh: path.join(WS, 'monster-mocap/walk_real/MonsterWalk.bvh'), report: path.join(WS, 'monster-mocap/walk_real/report.json') },
  { label: 'MonsterAttack', bvh: path.join(WS, 'monster-mocap/attack/MonsterAttack.bvh'), report: path.join(WS, 'monster-mocap/attack/report.json') },
  { label: 'MonsterIdle', bvh: path.join(WS, 'monster-mocap/idle/MonsterIdle.bvh'), report: path.join(WS, 'monster-mocap/idle/report.json') },
  { label: 'MonsterWalkAI', bvh: path.join(WS, 'monster-mocap/walk_ai/MonsterWalkAI.bvh'), report: path.join(WS, 'monster-mocap/walk_ai/report.json') },
];
const CMU_RUN = path.resolve(DIR, '../data/mocap/cmu-12/09_01.bvh');

let pass = 0, fail = 0;
const results = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  results[name] = cond ? 'PASS' : `FAIL${detail ? ' — ' + detail : ''}`;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
function flagKey(f) { return `${f.frame}:${f.joint}`; }

const audited = {};
for (const c of CLIPS) {
  const text = fs.readFileSync(c.bvh, 'utf8');
  const clip = parseBVHRaw(text, path.basename(c.bvh));
  const report = JSON.parse(fs.readFileSync(c.report, 'utf8'));
  const audit = auditClip(clip);
  audited[c.label] = { clip, audit, report };

  check(`${c.label}: parseBVHRaw đọc thứ tự kênh ZYX từ CHANNELS`,
    JSON.stringify(clip.rotationOrder) === JSON.stringify(['z', 'y', 'x']),
    `rotationOrder=${JSON.stringify(clip.rotationOrder)}`);

  // Số cờ khớp đúng report.json (trước sửa: MonkForm 35 thay vì 16).
  const wantFlags = report.audit_flags.map(flagKey).sort();
  const gotFlags = audit.audit_flags.map(flagKey).sort();
  check(`${c.label}: audit đúng ${report.audit_flag_count} cờ (khung+khớp)`,
    audit.audit_flag_count === report.audit_flag_count && JSON.stringify(gotFlags) === JSON.stringify(wantFlags),
    `got ${audit.audit_flag_count} [${gotFlags.join(',')}] want ${report.audit_flag_count} [${wantFlags.join(',')}]`);

  // Giá trị cờ từng frame khớp report trong 1° (trước sửa: frame 71 đo 161,4° thay vì 169,8°).
  let worstFlag = 0;
  for (const wf of report.audit_flags) {
    const gf = audit.audit_flags.find((f) => f.frame === wf.frame && f.joint === wf.joint);
    if (gf) worstFlag = Math.max(worstFlag, Math.abs(gf.value_deg - wf.value_deg));
  }
  check(`${c.label}: giá trị cờ lệch report < 1°`,
    worstFlag < 1.0, `worst=${worstFlag.toFixed(2)}°`);

  // Min/max góc khớp khớp report trong 1° (trước sửa: khuỷu_R max 167,2° thay vì 102,6°).
  let worstRange = 0; let worstJoint = '';
  for (const [joint, r] of Object.entries(report.audit)) {
    const ar = audit.audit[joint];
    if (!ar) continue;
    const d = Math.max(Math.abs(ar.min - r.min), Math.abs(ar.max - r.max));
    if (d > worstRange) { worstRange = d; worstJoint = joint; }
  }
  check(`${c.label}: min/max góc khớp lệch report < 1°`,
    worstRange < 1.0, `worst=${worstRange.toFixed(2)}° (${worstJoint})`);

  // Không spike góc (report: 0).
  check(`${c.label}: 0 spike góc`, audit.angular_spike_count === 0,
    `spikes=${audit.angular_spike_count}`);
}

// ---------- CMU: thứ tự ZYX; cổ tay đo được nhờ fallback (FingerBase OFFSET 0) ----------
// File CMU trong repo CÓ khớp ngón nhưng FingerBase OFFSET 0 0 0 (bản gốc CMU
// không có chuyển động ngón tay). handPoint phải bỏ qua điểm trùng cổ tay
// (không thì vector 0 -> cổ tay 180° giả mọi frame) và rơi về trung điểm
// (Index1, Thumb). Gối CMU đo được bằng engine này (Run 09_01 knee_L max
// ~116,6° theo measure-bvh.mjs độc lập).
{
  const text = fs.readFileSync(CMU_RUN, 'utf8');
  const clip = parseBVHRaw(text, '09_01.bvh');
  const audit = auditClip(clip);
  check('CMU Run 09_01: thứ tự kênh ZYX',
    JSON.stringify(clip.rotationOrder) === JSON.stringify(['z', 'y', 'x']),
    `rotationOrder=${JSON.stringify(clip.rotationOrder)}`);
  check('CMU Run 09_01: đo được hết frame, cổ tay hữu hạn (không 180° giả), gối max ~116,6°',
    audit.frames_measured === clip.frames.length
    && Number.isFinite(audit.audit.wrist_L.max) && audit.audit.wrist_L.max < 170
    && Math.abs(audit.audit.knee_L.max - 116.6) < 1.0,
    `measured=${audit.frames_measured}/${clip.frames.length} wrist_L max=${audit.audit.wrist_L.max}° knee_L max=${audit.audit.knee_L.max}° flags=${audit.audit_flag_count}`);
}

// ---------- cloneClip giữ thứ tự kênh ----------
{
  const { clip } = audited.MonkForm;
  const cloned = cloneClip(clip);
  check('cloneClip: giữ rotationOrder + rotationOrderByJoint',
    JSON.stringify(cloned.rotationOrder) === JSON.stringify(['z', 'y', 'x'])
    && JSON.stringify(cloned.rotationOrderByJoint.LeftArm) === JSON.stringify(['z', 'y', 'x']),
    `cloned=${JSON.stringify(cloned.rotationOrder)}`);
  const a1 = auditClip(clip);
  const a2 = auditClip(cloned);
  check('cloneClip: audit trên bản sao = bản gốc (16 cờ)',
    a2.audit_flag_count === a1.audit_flag_count && a1.audit_flag_count === 16,
    `orig=${a1.audit_flag_count} clone=${a2.audit_flag_count}`);
}

// ---------- Vòng ZXY: xuất lại MonkForm qua buildBVH (kênh ZXY) rồi audit lại ----------
// Cùng geometry (offset nghỉ của file gốc) + cùng quaternion -> audit phải cho
// đúng 16 cờ như file ZYX gốc. Chứng minh module đọc đúng cả 2 thứ tự.
{
  const { clip } = audited.MonkForm;
  const { joints, frames } = toBVHFrames(clip);
  const out = buildBVH(joints, frames, { dt: clip.frameTime });
  const re = parseBVHRaw(out.text, 'MonkForm-zxy.bvh');
  check('ZXY roundtrip: buildBVH viết kênh ZXY, parseBVHRaw đọc ra ZXY',
    JSON.stringify(re.rotationOrder) === JSON.stringify(['z', 'x', 'y']),
    `rotationOrder=${JSON.stringify(re.rotationOrder)}`);
  const audit = auditClip(re);
  const want = audited.MonkForm.report.audit_flags.map(flagKey).sort();
  const got = audit.audit_flags.map(flagKey).sort();
  check('ZXY roundtrip: audit vẫn đúng 16 cờ như file gốc',
    audit.audit_flag_count === 16 && JSON.stringify(got) === JSON.stringify(want),
    `got ${audit.audit_flag_count} [${got.join(',')}]`);
}

// ---------- autoFixClip vẫn sửa hết cờ (hành vi cũ được giữ) ----------
// autoFixClip là async (nhường event loop cho nút Hủy) nên await ở top-level.
{
  const fixedAttack = await autoFixClip(audited.MonsterAttack.clip);
  check('autoFix MonsterAttack: 3 cờ -> 0 cờ, fixed=true',
    fixedAttack.before.audit_flag_count === 3 && fixedAttack.after.audit_flag_count === 0 && fixedAttack.fixed === true,
    `before=${fixedAttack.before.audit_flag_count} after=${fixedAttack.after.audit_flag_count} fixed=${fixedAttack.fixed}`);
  const fixedMonk = await autoFixClip(audited.MonkForm.clip);
  check('autoFix MonkForm: 16 cờ -> 0 cờ, fixed=true',
    fixedMonk.before.audit_flag_count === 16 && fixedMonk.after.audit_flag_count === 0 && fixedMonk.fixed === true,
    `before=${fixedMonk.before.audit_flag_count} after=${fixedMonk.after.audit_flag_count} fixed=${fixedMonk.fixed}`);
}

// ---------- Hàm ZXY cũ còn đúng (tương thích) ----------
{
  const q = eulerZXYToQuat([30, 40, 50]);
  const back = quatToEulerZXY(q);
  check('eulerZXYToQuat/quatToEulerZXY: khứ hồi đúng',
    Math.abs(back[0] - 30) < 1e-6 && Math.abs(back[1] - 40) < 1e-6 && Math.abs(back[2] - 50) < 1e-6,
    `back=[${back.map((v) => v.toFixed(4))}]`);
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Hồi quy lỗi hợp thành Euler cứng ZXY trong mocap-ai-fixer (VIDEOMOCAP-ALLPAGES 2026-12-01). Trước sửa: MonkForm 35 cờ (đúng 16), khuỷu_R max 167,2° (đúng 102,6°), frame 71 cổ tay 161,4° (đúng 169,8°).',
  before: { MonkForm: { flags: 35, elbow_R_max: 167.2 }, MonsterWalk: { knee_L_max: 83.6 }, MonsterAttack: { frame71_wrist_L: 161.4 } },
  after: Object.fromEntries(Object.entries(audited).map(([k, v]) => [k, {
    rotationOrder: v.clip.rotationOrder,
    flags: v.audit.audit_flag_count,
    elbow_R_max: v.audit.audit.elbow_R ? +v.audit.audit.elbow_R.max.toFixed(1) : null,
    knee_L_max: v.audit.audit.knee_L ? +v.audit.audit.knee_L.max.toFixed(1) : null,
  }])),
  results,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
