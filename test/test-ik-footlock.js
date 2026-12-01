// test-ik-footlock.js — Node tests cho js/ik-footlock.js (Foot Lock wrapper
// quanh ba-real.js) và js/ik-hand.js (hand target + look-at).
// Run: node test/test-ik-footlock.js
// Writes test-ik-footlock.json next to this file.
// Dòng tổng kết cuối: "N PASS / 0 FAIL".
// Đo thật: 2 case cuối đọc boss1_rigged_14clips_11_ttih.glb thật (Walk/Run)
// và nv2_Rigged.glb thật (0 clip) — không stub số đo.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createGroundPlane, footClearance, detectStanceFrames, measureSlide,
  lockableCheck, applyFootLock, footLockSummary, GROUND_Y_DEFAULT,
} from '../js/ik-footlock.js';
import { solveHandReach, handTargetReachable, lookAt, lookAtStep } from '../js/ik-hand.js';
import { parseGLB, readAccessor } from './glb-read.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
const failed = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failed.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ---------- synthetic trajectories ----------
// Bàn chân đi bộ tại chỗ: y thấp ở stance (đầu/cuối), cao ở swing (giữa).
function synthFootTraj(n = 40, slideM = 0.08) {
  const traj = [];
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    const y = 0.05 + 0.06 * Math.sin(Math.PI * u) ** 2; // 0.05 stance -> 0.11 swing
    traj.push({ t: u, x: 0, y, z: 0.10 - slideM * u });
  }
  return traj;
}
function synthHipTraj(n = 40) {
  const traj = [];
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    traj.push({ t: u, x: 0, y: 0.42, z: 0.02 });
  }
  return traj;
}

// ---------- (a) ground plane + clearance ----------
check('a1: default ground plane is y=0', createGroundPlane().groundY === 0 && GROUND_Y_DEFAULT === 0);
check('a2: custom ground plane keeps its height', createGroundPlane(0.047).groundY === 0.047);
{
  let threw = false;
  try { createGroundPlane(NaN); } catch { threw = true; }
  check('a3: non-finite groundY throws', threw);
}
{
  const c = footClearance(synthFootTraj(), 0.05);
  check('a4: clearance = minY - groundY (0 mm at the plant height)', c.ok && c.clearanceMm === 0 && c.reachesGround === true, `clearanceMm=${c.clearanceMm}`);
  const c2 = footClearance(synthFootTraj(), -0.15);
  check('a5: foot 200 mm above the plane does NOT reach the ground', c2.ok && c2.clearanceMm === 200 && c2.reachesGround === false, `clearanceMm=${c2.clearanceMm}`);
  const c3 = footClearance([], 0);
  check('a6: empty trajectory reports not-ok', c3.ok === false);
}

// ---------- (b) stance + slide ----------
{
  const traj = synthFootTraj();
  const st = detectStanceFrames(traj, { groundY: 0.05 });
  check('b1: stance frames found at both ends of the clip', st.frames.length >= 4 && st.heelStrike === 0, `stance=${st.frames.length} frames, heelStrike=${st.heelStrike}`);
  check('b2: stance carries ground info', st.groundY === 0.05 && st.reachesGround === true);
  const m = measureSlide(traj, { groundY: 0.05 });
  check('b3: slide before lock is ~80 mm on the synthetic drift', m.ok && Math.abs(m.slideMm - 80) <= 5, `slideMm=${m.slideMm}`);
  const m2 = measureSlide(traj, { groundY: 0.05, stanceFrames: st.frames });
  check('b4: measuring with explicit original stance frames gives the same slide', m2.ok && m2.slideMm === m.slideMm);
  const flat = Array.from({ length: 10 }, (_, i) => ({ t: i / 9, x: 0, y: 0.05, z: 0 }));
  const m3 = measureSlide(flat, { groundY: 0.05 });
  check('b5: a foot that never moves slides 0 mm', m3.ok && m3.slideMm === 0);
}

// ---------- (c) lockableCheck ----------
{
  const clipNoLeg = { id: 'x', kind: 'walk', duration: 1, tracks: [] };
  const r = lockableCheck(clipNoLeg, 'legL', synthHipTraj(), synthFootTraj(), 0.22, 0.15);
  check('c1: clip without a thigh track is not lockable', r.ok === false && r.reasons.some((s) => s.includes('legL')));
  const times = Array.from({ length: 40 }, (_, i) => i / 39);
  const clip = {
    id: 'synth_walk', kind: 'walk', duration: 1,
    tracks: [{ bone: 'legL', axis: 'x', unit: 'deg', times, values: times.map((t) => 20 * Math.sin(2 * Math.PI * t)) }],
  };
  const r2 = lockableCheck(clip, 'legL', synthHipTraj(), synthFootTraj(), 0.22, 0.15, { groundY: 0.05 });
  check('c2: synthetic walk clip is lockable', r2.ok === true, r2.reasons.join('; '));
  check('c3: synthetic slide before lock is reported', r2.slideBeforeMm !== null && Math.abs(r2.slideBeforeMm - 80) <= 5, `slideBeforeMm=${r2.slideBeforeMm}`);
  // Điểm khóa ngoài tầm với là WARNING, không chặn khóa (ba-real kẹp về tầm xa nhất).
  const farFoot = synthFootTraj().map((p) => ({ ...p, z: p.z + 0.5 }));
  const r3 = lockableCheck(clip, 'legL', synthHipTraj(), farFoot, 0.22, 0.15, { groundY: 0.05 });
  check('c4: heel-strike out of reach is a warning, not a block', r3.ok === true && r3.warnings.length === 1, `warnings=${r3.warnings.join('; ')}`);
}

// ---------- (d) applyFootLock on synthetic data ----------
{
  const times = Array.from({ length: 40 }, (_, i) => i / 39);
  const clip = {
    id: 'synth_walk', kind: 'walk', duration: 1,
    tracks: [{ bone: 'legL', axis: 'x', unit: 'deg', times, values: times.map((t) => 20 * Math.sin(2 * Math.PI * t)) }],
  };
  const locked = applyFootLock(clip, 'legL', 'calfL', synthHipTraj(), synthFootTraj(), 0.22, 0.15, { groundY: 0.05 });
  check('d1: synthetic foot lock succeeds', locked.ok === true, locked.reason || '');
  if (locked.ok) {
    check('d2: measured slide after lock is far below before', locked.slideAfterMeasuredMm <= locked.slideBeforeMm * 0.2, `before=${locked.slideBeforeMm}mm after=${locked.slideAfterMeasuredMm}mm`);
    check('d3: wrapper re-measurement matches ba-real prediction within 2 mm', locked.predictionGapMm <= 2, `predicted=${locked.slideAfterPredictedMm}mm measured=${locked.slideAfterMeasuredMm}mm gap=${locked.predictionGapMm}mm`);
    check('d4: corrected clip carries the calf track the lock added', locked.clip.tracks.some((t) => t.bone === 'calfL'));
    check('d5: knee flex stays within a plausible range', locked.maxKneeFlexDeg >= 0 && locked.maxKneeFlexDeg < 90, `maxKneeFlex=${locked.maxKneeFlexDeg}deg`);
    const s = footLockSummary(locked);
    check('d6: summary reports reduction + frames', s.ok && s.reductionPct > 50 && s.lockedFrames === locked.lockedFrames, `reduction=${s.reductionPct}%`);
  }
  const bad = applyFootLock({ id: 'empty', tracks: [] }, 'legL', 'calfL', synthHipTraj(), synthFootTraj(), 0.22, 0.15);
  check('d7: lock fails cleanly when the clip has no thigh track', bad.ok === false && bad.precheck.reasons.length > 0);
}

// ---------- (e) hand reach ----------
{
  // Vai (0, 1.4, 0), khuỷu (0.25, 1.15, 0), tay (0.45, 0.9, 0): cánh tay dài
  // sqrt(0.125) + sqrt(0.1025) = 0.3536 + 0.3202 = 0.6738 m -> reach 674 mm.
  const S = [0, 1.4, 0], E = [0.25, 1.15, 0], H = [0.45, 0.9, 0];
  const near = solveHandReach(S, E, H, [0.3, 1.1, 0.3]);
  check('e1: reachable hand target solves with ~0 mm FK residual', near.ok && near.reachable === true && near.residualMm <= 0.5, `residual=${near.residualMm}mm shoulder=${near.shoulderDeg}deg elbow=${near.elbowDeg}deg`);
  const far = solveHandReach(S, E, H, [0, 1.4, 2.0]);
  check('e2: unreachable target is flagged with a positive shortfall', far.ok && far.reachable === false && far.shortfallMm > 0, `shortfall=${far.shortfallMm}mm reach=${far.reachMm}mm dist=${far.targetDistMm}mm`);
  check('e3: even the unreachable solve lands on the clamped target (~0 mm residual)', far.residualMm <= 0.5, `residual=${far.residualMm}mm`);
  const r = handTargetReachable(S, E, H, [0.3, 1.1, 0.3]);
  check('e4: handTargetReachable agrees with the solver', r.reachable === true && r.reachMm === 674, `reachMm=${r.reachMm}`);
  const r2 = handTargetReachable(S, E, H, [0, 1.4, 2.0]);
  check('e5: far target is out of reach by the cheap check too', r2.reachable === false);
}

// ---------- (f) look-at ----------
{
  const head = [0, 1.6, 0];
  const front = lookAt(head, [0, 1.6, 2]);
  check('f1: target straight ahead needs 0 deg and is within limits', front.ok && front.angleToTargetDeg === 0 && front.withinLimits === true && front.residualDeg === 0);
  const above = lookAt(head, [0, 2.8, 1]);
  check('f2: target 50.2 deg up is pitch-clamped to 40 deg with 10.2 deg residual', above.ok && above.pitchAppliedDeg === 40 && Math.abs(above.residualDeg - 10.2) <= 0.3 && above.withinLimits === false, `need pitch=${above.pitchDeg} applied=${above.pitchAppliedDeg} residual=${above.residualDeg}`);
  const behind = lookAt(head, [0, 1.6, -2]);
  check('f3: target behind is yaw-clamped to 60 deg with 120 deg residual', behind.ok && behind.yawAppliedDeg === 60 && Math.abs(behind.residualDeg - 120) <= 0.3 && behind.withinLimits === false, `need yaw=${behind.yawDeg} residual=${behind.residualDeg}`);
  const right = lookAt(head, [2, 1.6, 0.001]);
  check('f4: target to the right needs ~90 deg yaw, clamped to 60', right.ok && Math.abs(right.yawDeg - 90) <= 0.5 && right.yawAppliedDeg === 60, `yaw=${right.yawDeg}`);
  const same = lookAt(head, head);
  check('f5: target at the head position reports not-ok', same.ok === false);
  const step = lookAtStep(0, 0, 50, 30, 5);
  check('f6: lookAtStep moves at most maxStep per frame', step.yawDeg === 5 && step.pitchDeg === 5 && step.reached === false);
  const step2 = lookAtStep(48, 28, 50, 30, 5);
  check('f7: lookAtStep lands exactly on a near target and reports reached', step2.yawDeg === 50 && step2.pitchDeg === 30 && step2.reached === true);
}

// ---------- (g) real files: boss1 Walk/Run + nv2 ----------
{
  const boss1 = resolve(process.env.HOME || '~', 'workspace/user/files/boss1_rigged_14clips_11_ttih.glb');
  if (!existsSync(boss1)) {
    check('g1: boss1 GLB exists for the real-file foot-lock check', false, boss1);
  } else {
    const g = parseGLB(boss1);
    check('g1: boss1 GLB holds 14 animation clips', (g.json.animations || []).length === 14, `clips=${(g.json.animations || []).length}`);
    // Minimal GLB sampler (same math as the evidence measure script).
    const quatSlerp = (a, b, t) => {
      let dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
      let bb = b;
      if (dot < 0) { dot = -dot; bb = b.map((v) => -v); }
      if (dot > 0.9995) { const o = a.map((v, i) => v + (bb[i] - v) * t); const l = Math.hypot(...o); return o.map((v) => v / l); }
      const th = Math.acos(Math.min(1, dot)), s = Math.sin(th);
      const wa = Math.sin((1 - t) * th) / s, wb = Math.sin(t * th) / s;
      return a.map((v, i) => v * wa + bb[i] * wb);
    };
    const matFromTRS = (t, r, s) => {
      const [x, y, z, w] = r;
      const x2 = x + x, y2 = y + y, z2 = z + z;
      const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
      let m = [1 - (yy + zz), xy + wz, xz - wy, 0, xy - wz, 1 - (xx + zz), yz + wx, 0, xz + wy, yz - wx, 1 - (xx + yy), 0, 0, 0, 0, 1];
      m = [m[0] * s[0], m[1] * s[0], m[2] * s[0], m[3], m[4] * s[1], m[5] * s[1], m[6] * s[1], m[7], m[8] * s[2], m[9] * s[2], m[10] * s[2], m[11], m[12], m[13], m[14], m[15]];
      m[12] = t[0]; m[13] = t[1]; m[14] = t[2];
      return m;
    };
    const matMul = (a, b) => {
      const o = new Array(16);
      for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      return o;
    };
    const quatToEulerX = (q) => {
      const [x, y, z, w] = q;
      return Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)) * 180 / Math.PI;
    };
    const wrap180 = (d) => { let v = d % 360; if (v > 180) v -= 360; if (v < -180) v += 360; return v; };
    const nodes = g.json.nodes;
    const idx = {};
    nodes.forEach((n, i) => { idx[n.name] = i; });
    const samplePose = (anim, t) => {
      const samp = new Map();
      for (const ch of anim.channels) {
        const s = anim.samplers[ch.sampler];
        const times = readAccessor(g, s.input).data;
        let lo, hi, u;
        if (t <= times[0]) { lo = hi = 0; u = 0; }
        else if (t >= times[times.length - 1]) { lo = hi = times.length - 1; u = 0; }
        else {
          let a = 0, b = times.length - 1;
          while (b - a > 1) { const m = (a + b) >> 1; if (times[m] <= t) a = m; else b = m; }
          lo = a; hi = b; u = (t - times[a]) / (times[b] - times[a]);
        }
        const outAcc = readAccessor(g, s.output);
        const nc = outAcc.n;
        const va = Array.from(outAcc.data.slice(lo * nc, (lo + 1) * nc));
        const vb = Array.from(outAcc.data.slice(hi * nc, (hi + 1) * nc));
        const cur = samp.get(ch.target.node) || {};
        if (ch.target.path === 'translation') cur.translation = va.map((v, i) => v + (vb[i] - v) * u);
        else if (ch.target.path === 'rotation') cur.rotation = quatSlerp(va, vb, u);
        samp.set(ch.target.node, cur);
      }
      const pos = {}, rot = {};
      const scene = g.json.scenes[g.json.scene || 0];
      const walk = (ni, parent) => {
        const node = nodes[ni];
        const ov = samp.get(ni) || {};
        const tr = ov.translation || node.translation || [0, 0, 0];
        const rt = ov.rotation || node.rotation || [0, 0, 0, 1];
        const sc = node.scale || [1, 1, 1];
        const w = parent ? matMul(parent, matFromTRS(tr, rt, sc)) : matFromTRS(tr, rt, sc);
        pos[node.name] = [w[12], w[13], w[14]];
        rot[node.name] = rt;
        for (const c of node.children || []) walk(c, w);
      };
      for (const ni of scene.nodes) walk(ni, null);
      return { pos, rot };
    };
    const lockOne = (clipName, side) => {
      const anim = g.json.animations.find((a) => a.name === clipName);
      const dur = readAccessor(g, anim.samplers[0].input).data.slice(-1)[0];
      const n = Math.round(dur * 30) + 1;
      const footName = `Foot.${side}`, thighName = `UpperLeg.${side}`;
      const legKey = side === 'L' ? 'legL' : 'legR';
      const calfKey = side === 'L' ? 'calfL' : 'calfR';
      const hipTraj = [], footTraj = [], thighVals = [];
      const restX = quatToEulerX(nodes[idx[thighName]].rotation || [0, 0, 0, 1]);
      let prev = 0;
      for (let f = 0; f < n; f++) {
        const t = f / 30;
        const { pos, rot } = samplePose(anim, t);
        hipTraj.push({ t, x: pos[thighName][0], y: pos[thighName][1], z: pos[thighName][2] });
        footTraj.push({ t, x: pos[footName][0], y: pos[footName][1], z: pos[footName][2] });
        let delta = wrap180(quatToEulerX(rot[thighName]) - restX);
        while (delta - prev > 180) delta -= 360;
        while (delta - prev < -180) delta += 360;
        prev = delta;
        thighVals.push(Math.round(delta * 100) / 100);
      }
      const groundY = Math.min(...footTraj.map((p) => p.y));
      const clip = {
        id: `boss1_${clipName}_${legKey}`, kind: clipName.toLowerCase(), duration: dur,
        tracks: [{ bone: legKey, axis: 'x', unit: 'deg', times: Array.from({ length: n }, (_, f) => f / 30), values: thighVals }],
      };
      return applyFootLock(clip, legKey, calfKey, hipTraj, footTraj, 0.2202, 0.1458, { groundY });
    };
    const walkL = lockOne('Walk', 'L');
    check('g2: boss1 Walk L foot lock: 79 mm -> 1 mm measured (evidence: measure-real.log)', walkL.ok && walkL.slideBeforeMm === 79 && walkL.slideAfterMeasuredMm === 1, walkL.ok ? `before=${walkL.slideBeforeMm} after=${walkL.slideAfterMeasuredMm}` : walkL.reason);
    check('g3: boss1 Walk L prediction gap is 0 mm', walkL.ok && walkL.predictionGapMm === 0, `gap=${walkL.predictionGapMm}mm`);
    const runR = lockOne('Run', 'R');
    check('g4: boss1 Run R foot lock: 83 mm -> 0 mm measured', runR.ok && runR.slideBeforeMm === 83 && runR.slideAfterMeasuredMm === 0, runR.ok ? `before=${runR.slideBeforeMm} after=${runR.slideAfterMeasuredMm}` : runR.reason);
    check('g5: boss1 Run R knee flex stays plausible (< 45 deg)', runR.ok && runR.maxKneeFlexDeg > 0 && runR.maxKneeFlexDeg < 45, `maxKneeFlex=${runR.maxKneeFlexDeg}deg`);
  }
  const nv2 = resolve(process.env.HOME || '~', 'workspace/nhanvat23/nhanvat2_Rigged.glb');
  if (!existsSync(nv2)) {
    check('g6: nv2 GLB exists for the zero-clip check', false, nv2);
  } else {
    const g2 = parseGLB(nv2);
    check('g6: nv2 GLB has 0 animation clips (foot lock N/A, documented)', (g2.json.animations || []).length === 0, `clips=${(g2.json.animations || []).length}`);
  }
}

console.log(`${pass} PASS / ${fail} FAIL`);
writeFileSync(join(__dirname, 'test-ik-footlock.json'),
  JSON.stringify({ pass, fail, failed }, null, 2) + '\n');
if (fail) process.exitCode = 1;
