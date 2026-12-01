// test-ba-arp-videomocap-retarget.js — Node tests for
// js/ba-arp-videomocap-retarget.js (retarget + đo biến dạng clip video).
// Run: node test/test-ba-arp-videomocap-retarget.js
// Writes test/test-ba-arp-videomocap-retarget.json.
// Clip video thật lấy từ buildVideoProcClip trên frame tổng hợp
// (syntheticTPoseLandmarks bọc { time, world: lm, image: lm }).
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildVideoProcClip } from '../js/ba-arp-videomocap.js';
import {
  retargetVideoClip, jointRangeFromClip, sampleBoneTravel,
  auditVideoDeformation, JOINT_SEVERE_OVERSHOOT_DEG,
  LIMB_STRETCH_FAIL_PCT, FOOT_SLIDE_FAIL_MM,
} from '../js/ba-arp-videomocap-retarget.js';
import { syntheticTPoseLandmarks } from '../js/video-to-bvh-solve.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
const failed = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failed.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

function tposeFrames(n = 5, fps = 10, elbowFlexDegL = 0) {
  const frames = [];
  for (let i = 0; i < n; i++) {
    const lm = syntheticTPoseLandmarks({ elbowFlexDegL: i === 0 ? 0 : elbowFlexDegL });
    frames.push({ time: i / fps, world: lm, image: lm });
  }
  return frames;
}
const frames = tposeFrames(5, 10, 15);
const clip = buildVideoProcClip(frames, { id: 'vm-rt', name: 'vm-rt', fps: 10 });
const KEYS = [...new Set(clip.tracks.map((t) => t.bone))]; // 7 key
const fullMap = {}; for (const k of KEYS) fullMap[k] = `mixamorig_${k}`;
const armAxes = {
  armL: { fwd: { axis: 'x', sign: 1 }, out: { axis: 'z', sign: 1 } },
  armR: { fwd: { axis: 'x', sign: -1 }, out: { axis: 'z', sign: -1 } },
  foreArmL: { fwd: { axis: 'x', sign: 1 }, out: { axis: 'z', sign: 1 } },
  foreArmR: { fwd: { axis: 'x', sign: -1 }, out: { axis: 'z', sign: -1 } },
};

// ---------- 1. retargetVideoClip: đủ map → coverage 1,0 ----------
{
  const r = retargetVideoClip(clip, { playBoneMap: fullMap });
  check('retarget: đủ map → coverage 1,0', r.coverage === 1, `cov=${r.coverage}`);
  check('retarget: đủ map → 0 unmapped, 7 mapped', r.unmappedRoles.length === 0 && r.mappedKeys.length === 7 && r.totalKeys === 7,
    `mapped=${r.mappedKeys.length} total=${r.totalKeys}`);
  check('retarget: không armAxes → adapted=false + note', r.adapted === false && r.notes.some((n) => /armAxes/.test(n)));
}
// ---------- 2. retargetVideoClip: không map → coverage 0, unmapped = đủ key ----------
// LƯU Ý: clip video có 7 key (hips/spine/armL/armR/legL/legR/head) nên
// không map thì unmapped = 7, không phải 6.
{
  const r = retargetVideoClip(clip, {});
  check('retarget: không map → coverage 0', r.coverage === 0, `cov=${r.coverage}`);
  check('retarget: không map → unmapped đủ 7 key', r.unmappedRoles.length === 7 && r.totalKeys === 7,
    `unmapped=${r.unmappedRoles.join(',')}`);
  check('retarget: không map → có note cảnh báo', r.notes.some((n) => /Không map được 7\/7/.test(n)));
}
// ---------- 3. retargetVideoClip: map một phần + fallback qua mapping role ----------
{
  const r = retargetVideoClip(clip, { playBoneMap: { hips: 'mixamorigHips', spine: 'mixamorigSpine' } });
  check('retarget: map 2/7 → coverage 2/7', Math.abs(r.coverage - 2 / 7) < 1e-4, `cov=${r.coverage}`);
  check('retarget: map 2/7 → unmapped có armL, legL', r.unmappedRoles.includes('armL') && r.unmappedRoles.includes('legL'));
  const roleMap = { map: { hips: 'Hips', spine: 'Spine', head: 'Head', upperArmL: 'ArmL', upperArmR: 'ArmR', thighL: 'LegL', thighR: 'LegR' } };
  const r2 = retargetVideoClip(clip, { mapping: roleMap });
  check('retarget: fallback mapping role → coverage 1,0', r2.coverage === 1, `cov=${r2.coverage}`);
}
// ---------- 4. retargetVideoClip: adapted=true khi có armAxes ----------
{
  const r = retargetVideoClip(clip, { playBoneMap: fullMap, armAxes });
  check('retarget: có armAxes → adapted=true, clip mới', r.adapted === true && r.clip !== clip, `adapted=${r.adapted}`);
  check('retarget: clip gốc không bị đổi (_armAdapted chỉ ở clip mới)', !clip._armAdapted && r.clip._armAdapted === true);
  check('retarget: clip đã adapt rồi thì không adapt lại', retargetVideoClip(r.clip, { playBoneMap: fullMap, armAxes }).adapted === false);
}
check('retarget: procClip thiếu tracks → throw rõ', (() => { try { retargetVideoClip({ name: 'x' }, {}); return false; } catch (e) { return /thiếu tracks/.test(e.message); } })());

// ---------- 5. jointRangeFromClip ----------
{
  const hand = { name: 'hand', fps: 10, duration: 0.2, tracks: [
    { bone: 'armL', axis: 'x', unit: 'deg', times: [0, 0.1, 0.2], values: [0, 10, 20] },
    { bone: 'armL', axis: 'z', unit: 'deg', times: [0, 0.1, 0.2], values: [-5, 0, 5] },
    { bone: 'hips', axis: 'y', unit: 'm', times: [0, 0.2], values: [0.9, 0.95] },
  ] };
  const rg = jointRangeFromClip(hand);
  check('range: armL.x min 0 max 20 range 20 deg', rg.armL.x.min === 0 && rg.armL.x.max === 20 && rg.armL.x.range === 20 && rg.armL.x.unit === 'deg', JSON.stringify(rg.armL.x));
  check('range: armL.z min -5 max 5 range 10', rg.armL.z.min === -5 && rg.armL.z.max === 5 && rg.armL.z.range === 10);
  check('range: hips.y đơn vị m, range 0,05', rg.hips.y.unit === 'm' && Math.abs(rg.hips.y.range - 0.05) < 1e-9, JSON.stringify(rg.hips.y));
  check('range: clip rỗng → {}', Object.keys(jointRangeFromClip({ tracks: [] })).length === 0 && Object.keys(jointRangeFromClip(null)).length === 0);
  const real = jointRangeFromClip(clip);
  check('range: clip video thật có đủ 7 key', Object.keys(real).length === 7, Object.keys(real).join(','));
}

// ---------- 6. auditVideoDeformation: T-pose → ok ----------
{
  const a = auditVideoDeformation(clip, frames);
  check('audit: T-pose verdict ok', a.verdict === 'ok', a.verdict);
  check('audit: T-pose stretch 0%, slide 0 mm, 0 cờ', a.limbStretchPct === 0 && a.footSlideMm === 0 && a.jointLimitFlags.length === 0,
    `stretch=${a.limbStretchPct} slide=${a.footSlideMm} flags=${a.jointLimitFlags.length}`);
  check('audit: T-pose motionRange 0° (đứng yên)', a.motionRangeDeg === 0, `motion=${a.motionRangeDeg}`);
  check('audit: thresholds ghi rõ (severe 10°, stretch fail 10%, slide fail 150 mm)',
    JOINT_SEVERE_OVERSHOOT_DEG === 10 && LIMB_STRETCH_FAIL_PCT === 10 && FOOT_SLIDE_FAIL_MM === 150);
}

// ---------- 7. auditVideoDeformation: khuỷu 170° → fail ----------
{
  const bent = [];
  for (let i = 0; i < 5; i++) bent.push({ time: i / 10, world: syntheticTPoseLandmarks({ elbowFlexDegL: 170 }), image: null });
  const bentClip = buildVideoProcClip(bent, { id: 'bent', name: 'bent', fps: 10 });
  const a = auditVideoDeformation(bentClip, bent);
  const elbow = a.jointLimitFlags.find((f) => f.joint === 'elbow_L');
  check('audit: khuỷu 170° → fail', a.verdict === 'fail', a.verdict);
  check('audit: khuỷu 170° cờ elbow_L = 170°, severe', elbow && elbow.value_deg === 170 && elbow.severe === true && elbow.limit[1] === 155,
    JSON.stringify(elbow));
  check('audit: khuỷu 170° có severeFlagCount > 0', a.severeFlagCount > 0, `severe=${a.severeFlagCount}`);
}

// ---------- 8. auditVideoDeformation: giãn chi +36% → fail ----------
{
  const st = [];
  for (let i = 0; i < 5; i++) {
    const lm = syntheticTPoseLandmarks();
    if (i === 4) { // kéo dài cẳng tay trái thêm 36% ở frame cuối
      lm[15] = { x: 0.50 + 0.25 * 1.36, y: 1.45, z: 0, visibility: 1 };
      lm[17] = { x: 0.50 + 0.25 * 1.36 + 0.04, y: 1.45, z: -0.03, visibility: 1 };
      lm[19] = { x: 0.50 + 0.25 * 1.36 + 0.04, y: 1.45, z: 0.01, visibility: 1 };
      lm[21] = { x: 0.50 + 0.25 * 1.36 + 0.02, y: 1.45, z: 0.04, visibility: 1 };
    }
    st.push({ time: i / 10, world: lm, image: lm });
  }
  const stClip = buildVideoProcClip(st, { id: 'st', name: 'st', fps: 10 });
  const a = auditVideoDeformation(stClip, st);
  check('audit: giãn chi +36% → fail', a.verdict === 'fail', a.verdict);
  check('audit: giãn chi đo đúng 36% ở foreArmL frame 4',
    a.limbStretchPct === 36 && a.limbStretchDetail.worst.segment === 'foreArmL' && a.limbStretchDetail.worst.frame === 4,
    `pct=${a.limbStretchPct} worst=${JSON.stringify(a.limbStretchDetail.worst)}`);
}

// ---------- 9. auditVideoDeformation: không frame → review; không track leg → footSlideMm null ----------
{
  const armOnly = { name: 'arm-only', fps: 10, duration: 0.4, tracks: [
    { bone: 'armL', axis: 'x', unit: 'deg', times: [0, 0.4], values: [0, 10] },
  ] };
  const a = auditVideoDeformation(armOnly, []);
  check('audit: không frame → review', a.verdict === 'review', a.verdict);
  check('audit: không track leg → footSlideMm null', a.footSlideMm === null, `slide=${a.footSlideMm}`);
  check('audit: không frame → limbStretchPct null', a.limbStretchPct === null, `stretch=${a.limbStretchPct}`);
  check('audit: không frame nhưng clip vung tay 10° → motionRange 10°', a.motionRangeDeg === 10, `motion=${a.motionRangeDeg}`);
  const b = auditVideoDeformation(armOnly, frames);
  check('audit: có frame T-pose nhưng không track leg → footSlideMm vẫn null', b.footSlideMm === null);
  check('audit: có frame T-pose, không track leg → verdict ok', b.verdict === 'ok', b.verdict);
}

// ---------- 10. sampleBoneTravel với bone giả ----------
{
  let n = 0;
  const mkBone = (base) => ({
    getWorldPosition(out) {
      const p = { x: base[0] + n * 0.02, y: base[1], z: base[2] };
      n++;
      if (out) { out.x = p.x; out.y = p.y; out.z = p.z; return out; }
      return p;
    },
  });
  const trav = await sampleBoneTravel({
    LeftWrist: mkBone([0.2, 1.0, 0]), RightWrist: mkBone([-0.2, 1.0, 0]),
    LeftAnkle: mkBone([0.1, 0.1, 0]), RightAnkle: mkBone([-0.1, 0.1, 0]),
  }, { durationMs: 300, sampleMs: 50 });
  check('travel: bone giả di chuyển → 4 quỹ đạo > 0 m', trav.wristL > 0 && trav.wristR > 0 && trav.ankleL > 0 && trav.ankleR > 0,
    `wL=${trav.wristL} wR=${trav.wristR} aL=${trav.ankleL} aR=${trav.ankleR}`);
  check('travel: lấy mẫu >= 2 lần', trav.samples >= 2, `samples=${trav.samples}`);
  const travMap = await sampleBoneTravel(new Map([['mixamorigLeftHand', mkBone([0, 1, 0])]]), { durationMs: 600, sampleMs: 50 });
  check('travel: chấp nhận Map + tên hand (không chỉ wrist)', travMap.wristL > 0 && travMap.wristR === null, `wL=${travMap.wristL} wR=${travMap.wristR}`);
  const trav0 = await sampleBoneTravel({}, { durationMs: 100 });
  check('travel: không xương khớp → 4 null, 0 mẫu', trav0.wristL === null && trav0.ankleR === null && trav0.samples === 0);
}

console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (failed.length) console.log('FAILED:', failed.join(', '));
writeFileSync(join(__dirname, 'test-ba-arp-videomocap-retarget.json'),
  JSON.stringify({ pass, fail, failed, at: new Date().toISOString() }, null, 2));
process.exit(fail ? 1 : 0);
