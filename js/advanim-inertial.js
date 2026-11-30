// advanim-inertial.js — Inertialization / Dead Blending / Cross-fade
// (trụ cột 2.3). Pure, no DOM, no THREE.
//
// Bài toán: chuyển từ clip A sang clip B trong T giây mà không "gãy"
// chuyển động. Cross-fade tuyến tính hòa trộn 2 pose — làm mất đà
// (momentum) vì vận tốc bị ép về 0 ở biên. Inertialization ghi lại
// offset giữa pose hiện tại và pose mục tiêu, rồi giảm dần offset theo
// hàm đa thức — bảo toàn vận tốc và đà. Dead Blending ngoại suy nguồn
// theo vận tốc rồi suy giảm theo hàm mũ.
//
// Pose = vector 22 chiều (xem js/advanim-motionmatch.js). Vận tốc pose
// được ước lượng bằng hiệu hữu hạn trên 0,1 s cuối của clip nguồn.
// Đo: mất đà (độ gián đoạn vận tốc tại thời điểm bắt đầu chuyển) + jerk
// (đạo hàm bậc 3 lớn nhất của quỹ đạo pose).
import { sampleProcClipAt, POSE_DIM } from './advanim-motionmatch.js';

// Decay đa thức của inertialization: d(0)=1, d(1)=0, d'(0)=d'(1)=0.
export function inertialDecay(u) {
  const c = Math.max(0, Math.min(1, u));
  return (1 - c) * (1 - c) * (1 + 2 * c);
}
// Hạng vận tốc: e(0)=0, e(1)=0, cực đại ở giữa — mang đà của nguồn đi tiếp.
export function inertialVelocityShape(u) {
  const c = Math.max(0, Math.min(1, u));
  return c * (1 - c) * (1 - c);
}

export function poseVelocityAt(clip, t, dt = 0.05) {
  const a = sampleProcClipAt(clip, Math.max(0, t - dt));
  const b = sampleProcClipAt(clip, t);
  const v = new Float64Array(POSE_DIM);
  for (let k = 0; k < POSE_DIM; k++) v[k] = (b[k] - a[k]) / Math.max(dt, 1e-6);
  return v;
}

// Build a transition of duration T (seconds) from fromClip (taken at its
// end) to toClip (taken from its start). Sampled at fps. Returns
// {frames: [{t, pose}], method, T}.
export function buildTransition(fromClip, toClip, T, method, { fps = 60, tau = 0.12 } = {}) {
  const dur = Math.max(0.05, T);
  const fromT = (fromClip.duration || 0.1);
  const fromPose = sampleProcClipAt(fromClip, fromT);
  const fromVel = poseVelocityAt(fromClip, fromT);
  const toPose0 = sampleProcClipAt(toClip, 0);
  const offset0 = new Float64Array(POSE_DIM);
  for (let k = 0; k < POSE_DIM; k++) offset0[k] = fromPose[k] - toPose0[k];
  const n = Math.max(2, Math.round(dur * fps));
  const frames = [];
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * dur;
    const u = t / dur;
    const toPose = sampleProcClipAt(toClip, t);
    const pose = new Float64Array(POSE_DIM);
    if (method === 'crossfade') {
      for (let k = 0; k < POSE_DIM; k++) pose[k] = fromPose[k] + (toPose[k] - fromPose[k]) * u;
    } else if (method === 'dead') {
      // Dead blending: nguồn được ngoại suy theo vận tốc rồi suy giảm mũ.
      const decay = Math.exp(-t / tau);
      for (let k = 0; k < POSE_DIM; k++) {
        pose[k] = toPose[k] + (fromPose[k] + fromVel[k] * t - toPose[k]) * decay;
      }
    } else { // 'inertial' (default)
      const d = inertialDecay(u);
      const e = inertialVelocityShape(u);
      for (let k = 0; k < POSE_DIM; k++) {
        pose[k] = toPose[k] + offset0[k] * d + fromVel[k] * dur * e;
      }
    }
    frames.push({ t, pose });
  }
  return { frames, method, T: dur, fromVel };
}

// Metrics on a transition (frames sampled at uniform dt):
// - velocityGap: |v(blend end) - v(target at T)| / |v(target at T)| —
//   the HANDOVER snap when the blend hands control to clip B. This is
//   the honest "mất đà" number: cross-fade's velocity at the end is
//   vB + (pose diff)/T (a big extra term when the poses differ), while
//   inertialization's offset decay has zero derivative at u=1, so its
//   end velocity is exactly vB. (Measuring the gap at the START instead
//   is wrong for inertialization: it deliberately ADDS the source
//   velocity to the target pose via the e(u) term, so the start gap is
//   large by design — that is the momentum being carried, not lost.)
// - startGap: same quantity at the start of the blend (reported, not
//   the headline — cross-fade wins there by construction).
// - jerkMax: largest 3rd derivative of the pose path (deg/s^3).
// - poseJump: largest per-frame pose change (deg).
export function measureTransition(transition, fromClip, toClip) {
  const { frames } = transition;
  if (!frames || frames.length < 4) return { velocityGap: null, jerkMax: null, poseJump: null };
  const dt = frames[1].t - frames[0].t || 1 / 60;
  const T = transition.T;
  // End (handover) gap.
  const vEnd = new Float64Array(POSE_DIM);
  for (let k = 0; k < POSE_DIM; k++) vEnd[k] = (frames[frames.length - 1].pose[k] - frames[frames.length - 2].pose[k]) / dt;
  const vTargetEnd = toClip ? poseVelocityAt(toClip, T) : vEnd;
  let gapNum = 0, gapDen = 0;
  for (let k = 0; k < POSE_DIM; k++) {
    gapNum += (vEnd[k] - vTargetEnd[k]) ** 2;
    gapDen += vTargetEnd[k] ** 2;
  }
  const velocityGap = Math.sqrt(gapNum) / (Math.sqrt(gapDen) + 1e-9);
  // Start gap (for reference).
  const vBefore = poseVelocityAt(fromClip, fromClip.duration || 0.1);
  const vAfter = new Float64Array(POSE_DIM);
  for (let k = 0; k < POSE_DIM; k++) vAfter[k] = (frames[1].pose[k] - frames[0].pose[k]) / dt;
  let sNum = 0, sDen = 0;
  for (let k = 0; k < POSE_DIM; k++) {
    sNum += (vAfter[k] - vBefore[k]) ** 2;
    sDen += vBefore[k] ** 2;
  }
  const startGap = Math.sqrt(sNum) / (Math.sqrt(sDen) + 1e-9);
  let jerkMax = 0, poseJump = 0;
  for (let i = 1; i < frames.length; i++) {
    for (let k = 0; k < POSE_DIM; k++) {
      poseJump = Math.max(poseJump, Math.abs(frames[i].pose[k] - frames[i - 1].pose[k]));
    }
  }
  for (let i = 2; i < frames.length - 1; i++) {
    for (let k = 0; k < POSE_DIM; k++) {
      const j = Math.abs((frames[i + 1].pose[k] - 3 * frames[i].pose[k]
        + 3 * frames[i - 1].pose[k] - frames[i - 2].pose[k]) / (dt * dt * dt));
      if (j > jerkMax) jerkMax = j;
    }
  }
  return { velocityGap, startGap, jerkMax, poseJump };
}

// Compare the 3 methods on one transition pair. Returns a table row.
export function compareTransitions(fromClip, toClip, T = 0.3) {
  const rows = [];
  for (const method of ['crossfade', 'inertial', 'dead']) {
    const tr = buildTransition(fromClip, toClip, T, method);
    const m = measureTransition(tr, fromClip, toClip);
    rows.push({ method, T, ...m });
  }
  return rows;
}

export const TRANSITION_PAIRS = [
  { id: 'idle-run', from: 'idle', to: 'run', label: 'Idle → Run' },
  { id: 'run-turn', from: 'run', to: 'run', label: 'Run → đổi hướng 180° (cùng clip, heading đổi)' },
  { id: 'walk-jump', from: 'walk', to: 'jump', label: 'Walk → Jump' },
];
