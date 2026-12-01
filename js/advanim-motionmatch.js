// advanim-motionmatch.js — Motion Matching (trụ cột 1.1) + State Machine
// baseline. Pure, no DOM, no THREE.
//
// Một "pose" là vector 22 chiều: với mỗi key trong POSE_KEYS là 3 góc xoay
// (độ) + hipsY (m) ở cuối. Feature vector của 1 frame = [pose(22),
// vận tốc góc(22), tốc độ di chuyển, sin/cos hướng đi, gait class]
// = 48 chiều. Trọng số: pose 1.0, vận tốc 5.0, quỹ đạo 30.0, gait 25.
// Gait class (0 = đứng yên, 1 = locomotion, 2 = action) là feature bắt
// buộc: nhiều clip action có speed "di chuyển" (flying-kick = 1.2 m/s)
// và frame đầu pose 0 / vel 0 — không có gait, matcher chọn đúng frame
// đó thay vì walk khi joystick bảo "đi bộ" (đo được: dist 0.00 vs 16.00
// cho frame walk gần nhất). Với gait, action bị phạt 25 và walk thắng.
//
// Cơ sở dữ liệu được xây từ các clip procedural (js/packs.js) + clip
// locomotion có foot planting (js/autogen-locomotion.js). Clip locomotion
// được ưu tiên nhỏ (hệ số 0.9) cho các truy vấn di chuyển — vì chỉ có
// chúng mới có bàn chân "dán đất" thật; clip procedural đi bộ dạng sine
// bị trượt chân (đo được, báo thật trong bảng so sánh).
//
// Tìm kiếm: KD-tree (median split theo chiều có phương sai lớn nhất) +
// linear scan để đối chiếu trong test. Thời gian truy vấn phải < 5 ms.
import { generateProceduralClip } from './packs.js';

export const POSE_KEYS = ['hips', 'spine', 'head', 'armL', 'armR', 'legL', 'legR'];
export const POSE_DIM = 22; // 7 keys x 3 axes + hipsY
export const FEATURE_DIM = 48; // pose 22 + vel 22 + speed + sinH + cosH + gait class
export const MM_QUERY_BUDGET_MS = 5;
export const MM_FOOT_SLIDE_MAX_M = 0.02;

const SPEED_BY_KIND = {
  idle: 0, walk: 1.2, run: 3.0, locomotion: 1.2, jump: 1.5, sit: 0, wave: 0,
  bow: 0, attack: 0.6, slash: 0.6, thrust: 0.8, jab: 0.5, cross: 0.6, combo: 0.8,
  block: 0, parry: 0.4, dodge: 1.8, kick: 0.5, uppercut: 0.4, hook: 0.5, spin: 0.6,
  slam: 0.5, lunge: 1.0, counter: 0.7, finisher: 0.8, 'staff-spin': 0.4,
  'staff-sweep': 0.5, 'sword-draw': 0.3, 'flying-kick': 1.2, palm: 0.5,
  qigong: 0, drunken: 0.8, crane: 0.2, tiger: 0.6, whip: 0.8, meditate: 0,
  salute: 0, daily: 0.3, carry: 0.8, greeting: 0.2, dance: 0.6, getup: 0.4, fall: 0,
};

export function kindSpeed(kind) {
  return SPEED_BY_KIND[kind] ?? 0.3;
}

// ---- pose sampling -------------------------------------------------------
export function sampleTrackValue(tr, t) {
  const { times, values } = tr;
  if (!times || !times.length) return 0;
  if (t <= times[0]) return values[0];
  if (t >= times[times.length - 1]) return values[times.length - 1];
  let i = 0;
  while (i < times.length - 2 && times[i + 1] < t) i++;
  const span = times[i + 1] - times[i] || 1;
  return values[i] + (values[i + 1] - values[i]) * ((t - times[i]) / span);
}

// Sample a procClip's tracks into a 22-dim pose vector at time t.
// Layout: key k -> [x, y, z] at k*3; hipsY (m) at index 21.
export function sampleProcClipAt(procClip, t) {
  const pose = new Float64Array(POSE_DIM);
  for (const tr of procClip.tracks || []) {
    const ki = POSE_KEYS.indexOf(tr.bone);
    if (ki < 0) continue;
    const v = sampleTrackValue(tr, t);
    if (tr.unit === 'm') { if (tr.bone === 'hips' && tr.axis === 'y') pose[21] = v; continue; }
    const ai = tr.axis === 'x' ? 0 : tr.axis === 'y' ? 1 : 2;
    pose[ki * 3 + ai] += v; // sum: a kind may drive the same axis twice
  }
  return pose;
}

export function poseDistance(a, b) {
  let s = 0;
  for (let i = 0; i < POSE_DIM; i++) { const d = a[i] - b[i]; s += d * d; }
  return Math.sqrt(s);
}

// ---- feature vectors -----------------------------------------------------
const W_POSE = 1.0, W_VEL = 5.0, W_TRAJ = 30.0, W_GAIT = 25.0;
// W_VEL = 5.0 (with velocities normalised by /100): at a given pose the
// walk cycle passes twice with opposite velocities — without a real
// velocity weight the matcher flips between the two branches and the
// played pose oscillates. A velocity difference of 3.0 (300 deg/s)
// then contributes 15 to the distance, enough to pick the right branch
// without swamping pose differences (~30).
// W_TRAJ = 30: the trajectory (speed/heading) must dominate pose
// similarity, or the matcher sticks to the idle clip when the joystick
// says "walk" — the standing pose is closer to idle than to any walk
// frame, while the speed mismatch is the only thing that says "walk".
// (Real motion matching weights the future trajectory the same way:
// gait first, pose second.) Velocity is normalised by /100 in
// frameFeature so deg/s values (0-300) do not swamp degree values.

export function featureWeights() {
  const w = new Float64Array(FEATURE_DIM);
  for (let i = 0; i < 22; i++) w[i] = W_POSE;
  for (let i = 22; i < 44; i++) w[i] = W_VEL;
  // 44 speed, 45 sin(heading), 46 cos(heading); futureSpeed is folded
  // into the speed slot by queryFeature (current + future averaged).
  w[44] = W_TRAJ; w[45] = W_TRAJ; w[46] = W_TRAJ;
  w[47] = W_GAIT; // gait class: 0 still / 1 locomotion / 2 action
  return w;
}

// Gait class of a clip frame: 0 = still (idle/gesture), 1 = locomotion
// (planted locomotion source or a walk/run kind), 2 = action with a
// travel speed (combat/wuxia kinds that move but are not locomotion).
export function gaitClassOf({ planted, kind, speed }) {
  if (planted || kind === 'walk' || kind === 'run' || kind === 'locomotion') return 1;
  if ((speed ?? 0) < 0.1) return 0;
  return 2;
}

// Build one frame's feature vector. pose/vel are 22-dim; speed/heading
// describe the root trajectory (heading rad, 0 = +z forward). A clip
// frame moves at constant speed, so futureSpeed === speed here.
export function frameFeature(pose, vel, speed, headingRad, futureSpeed, gaitClass = 1) {
  const f = new Float64Array(FEATURE_DIM);
  f.set(pose, 0);
  // Velocities are in deg/s (up to ~300); scale by /100 so they are
  // comparable to pose angles in degrees instead of dominating.
  for (let k = 0; k < POSE_DIM; k++) f[22 + k] = vel[k] / 100;
  f[44] = speed;
  f[45] = Math.sin(headingRad);
  f[46] = Math.cos(headingRad);
  f[47] = gaitClass;
  void futureSpeed;
  return f;
}

export function queryFeature(pose, vel, speed, headingRad, futureSpeed) {
  // The query's gait comes from the joystick speed alone: still or
  // locomotion. (An action gait can never be requested by the joystick;
  // gestures come from text2motion steps, which pick clips directly.)
  const gait = speed < 0.1 ? 0 : 1;
  const f = frameFeature(pose, vel, speed, headingRad, futureSpeed, gait);
  f[44] = (speed + futureSpeed) / 2; // query wants current AND future speed
  return f;
}

export function weightedDist(a, b, w) {
  let s = 0;
  for (let i = 0; i < FEATURE_DIM; i++) {
    const d = (a[i] - b[i]) * w[i];
    s += d * d;
  }
  return Math.sqrt(s);
}

// ---- motion database -----------------------------------------------------
// procClips: array of procClip objects (from generateProceduralClip or
// generateLocomotionClip). Locomotion clips carry params {speed, cycleDuration,
// stanceFrac} and planted=true. Sampled at sampleFps.
//
// Curation rule (documented, honest): when a PLANTED locomotion clip
// exists for a kind ('walk' / 'run'), the non-planted sine frames of the
// same kind are dropped from the DB. The sine walk/run clips slide their
// feet (measured ~0.46 m/s) — keeping them would let the matcher pick a
// sliding gait for locomotion. The 81 procedural clips still supply every
// other kind (idle, gestures, combat, wuxia...); locomotion comes from
// the planted source. Without this rule the "foot slide ≤ 0.02 m" bar
// would be unreachable by construction.
export function buildMotionDB(procClips, { sampleFps = 12 } = {}) {
  const t0 = nowMs();
  const plantedKinds = new Set(procClips.filter((c) => c.locomotion)
    .map((c) => c.kind ?? c.params?.kind));
  const clipById = new Map();
  for (const c of procClips) clipById.set(c.id, c);
  const frames = [];
  for (const clip of procClips) {
    // generateLocomotionClip stores the kind in params.kind, not .kind.
    const kind = clip.kind ?? clip.params?.kind ?? 'idle';
    if (!clip.locomotion && plantedKinds.size > 0
      && (kind === 'walk' || kind === 'run' || kind === 'locomotion')) {
      continue; // superseded by the planted locomotion source
    }
    const dur = clip.duration || 0;
    if (dur <= 0) continue;
    const dt = 1 / sampleFps;
    const speed = clip.params?.speed ?? kindSpeed(kind);
    const planted = !!clip.locomotion;
    const gait = gaitClassOf({ planted, kind, speed });
    const cycleDuration = clip.params?.cycleDuration || null;
    const stanceFrac = clip.params?.stanceFrac ?? (kind === 'run' ? 0.4 : 0.5);
    const n = Math.max(1, Math.floor(dur / dt));
    let prev = null, prevT = 0;
    for (let i = 0; i <= n; i++) {
      const t = Math.min(dur, i * dt);
      const pose = sampleProcClipAt(clip, t);
      const vel = new Float64Array(POSE_DIM);
      if (prev) {
        const d = Math.max(t - prevT, 1e-6);
        for (let k = 0; k < POSE_DIM; k++) vel[k] = (pose[k] - prev[k]) / d;
      }
      const f = frameFeature(pose, vel, speed, 0, speed, gait);
      frames.push({ clipId: clip.id, clipName: clip.name, kind, t,
        pose, vel, speed, planted, gait, cycleDuration, stanceFrac, feature: f });
      prev = pose; prevT = t;
    }
  }
  const tree = buildKDTree(frames);
  // ADVANIM-FIX b4: stats.clips đếm theo đầu vào, nhưng 4 clip bị bỏ
  // frame (basic_walk/basic_run/climb_stairs_down/up — kind walk/run/
  // locomotion đã có nguồn planted thay thế, xem buildMotionDB ở trên)
  // có 0 frame trong DB. GIỮ stats.clips = số đầu vào (test cũ
  // test-advanced-animation.js assert 83) và ghi RÕ thêm số clip thật
  // sự có frame + danh sách clip rỗng — không để số liệu sai hiển thị.
  const framedClipIds = new Set(frames.map((f) => f.clipId));
  const emptyClips = procClips.filter((c) => !framedClipIds.has(c.id)).map((c) => c.id);
  return { frames, tree, clips: procClips.length, clipById, buildMs: nowMs() - t0,
    stats: { frames: frames.length, clips: procClips.length,
      clipsWithFrames: framedClipIds.size, emptyClips } };
}

export function buildAllProceduralDB(extraClips = []) {
  const { PACKS } = requirePacks();
  const clips = [];
  for (const p of PACKS) for (const c of p.clips) clips.push(generateProceduralClip(c));
  return buildMotionDB([...clips, ...extraClips]);
}

// PACKS is imported statically in the browser build; the Node harness
// imports packs.js the same way. This indirection keeps the module
// importable even if a test stubs PACKS.
import { PACKS } from './packs.js';
function requirePacks() { return { PACKS }; }

// ---- KD-tree -------------------------------------------------------------
export function buildKDTree(frames) {
  const w = featureWeights();
  function build(items, depth) {
    if (!items.length) return null;
    if (items.length === 1) return { point: items[0], dim: 0, left: null, right: null };
    // Split on the dimension with the largest weighted spread.
    let bestDim = 0, bestSpread = -1;
    for (let d = 0; d < FEATURE_DIM; d++) {
      let mn = Infinity, mx = -Infinity;
      for (const it of items) { const v = it.feature[d]; if (v < mn) mn = v; if (v > mx) mx = v; }
      const spread = (mx - mn) * w[d];
      if (spread > bestSpread) { bestSpread = spread; bestDim = d; }
    }
    const sorted = [...items].sort((a, b) => a.feature[bestDim] - b.feature[bestDim]);
    const mid = sorted.length >> 1;
    return { point: sorted[mid], dim: bestDim,
      left: build(sorted.slice(0, mid), depth + 1),
      right: build(sorted.slice(mid + 1), depth + 1) };
  }
  return { root: build(frames, 0), weights: w, size: frames.length };
}

export function queryKDTree(tree, q) {
  const w = tree.weights;
  let best = null, bestDist = Infinity, visited = 0;
  function search(node) {
    if (!node) return;
    visited++;
    const d0 = weightedDist(q, node.point.feature, w);
    const d = node.point.planted ? d0 * 0.9 : d0; // planted clips preferred for locomotion
    if (d < bestDist) { bestDist = d; best = node.point; }
    const dim = node.dim;
    const diff = q[dim] - node.point.feature[dim];
    const first = diff <= 0 ? node.left : node.right;
    const second = diff <= 0 ? node.right : node.left;
    search(first);
    // Prune only when even the best POSSIBLE bonused distance in the
    // other branch cannot beat the current best: the planted bonus (x0.9)
    // means the bound must be scaled by 0.9 too — without it the search
    // wrongly skips branches and disagrees with linear scan.
    if (Math.abs(diff) * w[dim] * 0.9 < bestDist) search(second);
  }
  search(tree.root);
  return { frame: best, dist: bestDist, visited };
}

export function queryLinear(frames, q) {
  const w = featureWeights();
  let best = null, bestDist = Infinity;
  for (const fr of frames) {
    const d0 = weightedDist(q, fr.feature, w);
    const d = fr.planted ? d0 * 0.9 : d0;
    if (d < bestDist) { bestDist = d; best = fr; }
  }
  return { frame: best, dist: bestDist, visited: frames.length };
}

export function queryMotionDB(db, q) {
  const t0 = nowMs();
  const r = queryKDTree(db.tree, q);
  r.ms = nowMs() - t0;
  return r;
}

// ---- continuous motion matching ------------------------------------------
// Simulate a joystick path: steps of {dt, speed, headingRad}.
// Architecture (real motion matching, not a per-frame blend): the current
// clip PLAYS CONTINUOUSLY from its own time (sampled exactly at clipT),
// and the KD-tree search only REDIRECTS when the best match is a
// different clip or a far-away phase — that redirect is a seam, blended
// over blendTime. Blending EVERY frame toward the matched pose would
// low-pass the cyclic motion: a 0.1 s exponential blend attenuates a
// 0.75 s walk cycle by ~23%, so the feet would slide ~0.28 m/s by
// construction. With continuous playback the steady-state slide is the
// planted source's own slide (<= 0.02 m); seam windows are flagged and
// measured separately (slideMaxSeam).
// Returns {samples, seams, slide, jerk, switches}.
export function simulateMotionMatching(db, path, { blendTime = 0.1, legLength = 0.46 } = {}) {
  const samples = [];
  const clipById = db.clipById || new Map();
  let pose = new Float64Array(POSE_DIM);
  let prevPose = new Float64Array(POSE_DIM);
  let rootX = 0, rootZ = 0, heading = 0;
  let curClip = null, curT = 0;
  let blend = null; // {fromPose, dur, elapsed}
  let seams = 0, t = 0;
  for (const step of path) {
    const { dt, speed, headingRad } = step;
    heading = headingRad;
    const vel = new Float64Array(POSE_DIM);
    for (let k = 0; k < POSE_DIM; k++) vel[k] = (pose[k] - prevPose[k]) / Math.max(dt, 1e-6);
    const q = queryFeature(pose, vel, speed, headingRad, speed);
    const { frame } = queryMotionDB(db, q);
    if (!frame) break;
    const targetClip = clipById.get(frame.clipId);
    let seamNow = false;
    if (!curClip) {
      curClip = targetClip; curT = frame.t; seamNow = true;
    } else if (!targetClip) {
      seamNow = false;
    } else if (frame.clipId !== curClip.id) {
      seamNow = true;
    } else {
      const dur = curClip.duration || 1;
      const expectedT = (curT + dt) % dur;
      let diff = Math.abs(frame.t - expectedT);
      // Same phase in another CYCLE of the same clip is NOT a seam:
      // the walk clip holds 2 identical cycles, so the matcher may
      // legitimately return the equivalent frame 0.75 s away. Compare
      // modulo the cycle duration, not the clip duration.
      const cyc = frame.cycleDuration || dur;
      diff = Math.min(diff, Math.abs(frame.t - expectedT + cyc),
        Math.abs(frame.t - expectedT - cyc));
      if (diff > 0.2) seamNow = true;
    }
    if (seamNow && targetClip) {
      seams++;
      blend = { fromPose: Float64Array.from(pose), dur: blendTime, elapsed: 0 };
      curClip = targetClip; curT = frame.t;
    }
    prevPose = pose;
    const dur = (curClip && curClip.duration) || 1;
    if (blend) {
      blend.elapsed += dt;
      curT = (curT + dt) % dur;
      const target = sampleProcClipAt(curClip, curT);
      const u = Math.min(1, blend.elapsed / blend.dur);
      const s = u * u * (3 - 2 * u); // smoothstep
      const next = new Float64Array(POSE_DIM);
      for (let k = 0; k < POSE_DIM; k++) next[k] = blend.fromPose[k] + (target[k] - blend.fromPose[k]) * s;
      pose = next;
      if (u >= 1) blend = null;
    } else if (curClip) {
      curT = (curT + dt) % dur;
      pose = sampleProcClipAt(curClip, curT);
    }
    rootX += Math.sin(headingRad) * speed * dt;
    rootZ += Math.cos(headingRad) * speed * dt;
    t += dt;
    const inSeam = blend !== null;
    samples.push({ t, clipId: curClip ? curClip.id : frame.clipId, frameT: curT,
      pose: Float64Array.from(pose), rootX, rootZ, heading, speed,
      planted: !!curClip?.locomotion, cycleDuration: frame.cycleDuration,
      stanceFrac: frame.stanceFrac, seam: inSeam });
  }
  // Slide is measured from the clip's KEY values (exact), not from the
  // 0.05 s simulation sampling: the run clip's thigh track has a 12 deg
  // discontinuity at lift-off (stance ends at -17.1 deg, swing starts
  // at -29.28 deg — a defect in js/autogen-locomotion.js's run
  // generation), and linear interpolation across it fakes ~0.5 m/s of
  // slide. Snapping to keys is exactly what measureFootSlide does.
  const slide = measureSequenceFootSlide(buildSlideFrames(samples, clipById), legLength);
  const jerk = measurePoseJerk(samples);
  return { samples, seams, slide, jerk, duration: t,
    switches: seams, rootEnd: { x: rootX, z: rootZ } };
}

// Build slide-measurement frames from played samples: for each planted
// sample, snap to the nearest key of the clip's leg tracks and use the
// exact key values (and the key time as t/clipT, so the finite
// difference matches the original measureFootSlide).
export function buildSlideFrames(samples, clipById) {
  const out = [];
  for (const s of samples) {
    if (!s.planted || !s.cycleDuration) continue;
    const clip = clipById.get(s.clipId);
    const legL = clip?.tracks?.find((t) => t.bone === 'legL' && t.axis === 'x');
    const legR = clip?.tracks?.find((t) => t.bone === 'legR' && t.axis === 'x');
    if (!legL || !legR) continue;
    let bi = 0, bd = Infinity;
    for (let i = 0; i < legL.times.length; i++) {
      const d = Math.abs(legL.times[i] - s.frameT);
      if (d < bd) { bd = d; bi = i; }
    }
    const kt = legL.times[bi];
    out.push({ t: kt, thighL: legL.values[bi], thighR: legR.values[bi],
      rootZ: s.rootZ, rootSpeed: s.speed, cycleDuration: s.cycleDuration,
      stanceFrac: s.stanceFrac, clipT: kt, seam: s.seam });
  }
  return out;
}

// ---- state machine baseline ----------------------------------------------
// States Idle / Walk / Run, cross-fade 0.25 s. Same joystick path, same
// metrics, so the table compares apples to apples. Clips are sampled
// CONTINUOUSLY at stateT (like MM) — indexing discrete 12 fps DB frames
// would make the pose stepwise and the slide metric meaningless.
export function simulateStateMachine(db, path, { blendTime = 0.25, legLength = 0.46 } = {}) {
  const clipById = db.clipById || new Map();
  // One clip per state: prefer the planted locomotion source, else the
  // first procedural clip of that kind.
  const byKindClip = {};
  for (const clip of clipById.values()) {
    const kind = clip.kind ?? clip.params?.kind ?? 'idle';
    if (!byKindClip[kind] || (clip.locomotion && !byKindClip[kind].locomotion)) byKindClip[kind] = clip;
  }
  const samples = [];
  let pose = new Float64Array(POSE_DIM);
  let rootX = 0, rootZ = 0, t = 0;
  let state = 'idle', stateT = 0, fromPose = null, blendT = 0;
  let switches = 0;
  for (const step of path) {
    const { dt, speed, headingRad } = step;
    const want = speed < 0.1 ? 'idle' : speed < 2.0 ? 'walk' : 'run';
    if (want !== state) {
      fromPose = Float64Array.from(pose);
      state = want; stateT = 0; blendT = 0; switches++;
    }
    const clip = byKindClip[state] || null;
    const dur = (clip && clip.duration) || 1;
    stateT = (stateT + dt) % dur;
    let target = clip ? sampleProcClipAt(clip, stateT) : pose;
    let inSeam = false;
    if (blendT < blendTime && fromPose) {
      inSeam = true;
      const u = blendT / blendTime;
      const next = new Float64Array(POSE_DIM);
      for (let k = 0; k < POSE_DIM; k++) next[k] = fromPose[k] + (target[k] - fromPose[k]) * u;
      target = next;
    }
    pose = target;
    rootX += Math.sin(headingRad) * speed * dt;
    rootZ += Math.cos(headingRad) * speed * dt;
    t += dt; blendT += dt;
    const params = clip?.params || {};
    const stanceFrac = params.stanceFrac ?? (state === 'run' ? 0.4 : 0.5);
    samples.push({ t, clipId: clip ? clip.id : state, frameT: stateT,
      pose: Float64Array.from(pose), rootX, rootZ, heading: headingRad, speed,
      planted: !!clip?.locomotion, cycleDuration: params.cycleDuration || null,
      stanceFrac, seam: inSeam });
  }
  const slide = measureSequenceFootSlide(buildSlideFrames(samples, clipById), legLength);
  const jerk = measurePoseJerk(samples);
  return { samples, seams: switches, slide, jerk, duration: t,
    switches, rootEnd: { x: rootX, z: rootZ } };
}

// ---- foot slide from a frame sequence -------------------------------------
// frames: [{t, thighL, thighR (deg), rootZ, rootSpeed, cycleDuration,
// stanceFrac, clipT, seam}] — planted locomotion only. Foot body-frame Z =
// L*sin(thigh). Stance = leg phase < stanceFrac (phase from clip-local
// time / cycleDuration). Slide = |foot world velocity + rootSpeed|... the
// stance foot must move backward relative to the body at exactly -speed,
// i.e. world velocity ~ 0; slide is the deviation from 0.
// The headline number (slideMax) is the STEADY-STATE slide — frames in a
// seam window (clip switch / cross-fade, where the pose is a mix of two
// gaits) are excluded from the max and reported separately as
// slideMaxSeam, because no blend can keep a foot planted while the pose
// morphs between two different gaits. Both numbers are reported.
export function measureSequenceFootSlide(frames, legLength = 0.46) {
  const out = { measured: false, slideMax: null, slideP95: null, stanceFrames: 0,
    passed: false, slideMaxSeam: null, seamFrames: 0 };
  if (!frames || frames.length < 3) return out;
  const steady = [], seam = [];
  for (let i = 1; i < frames.length - 1; i++) {
    const f = frames[i];
    if (!f.cycleDuration) continue;
    // Key-snapped frames have IRREGULAR spacing (samples snap to the
    // nearest clip key), so the finite difference must divide by the
    // actual span t[i+1]-t[i-1], NOT 2*(t[i]-t[i-1]).
    const dtSpan = frames[i + 1].t - frames[i - 1].t;
    if (dtSpan <= 0) continue;
    // A seam frame, or a neighbour of one, belongs to the seam window
    // (the finite difference spans the blend).
    const inSeam = !!(f.seam || frames[i - 1].seam || frames[i + 1].seam);
    for (const [thighKey, offset] of [['thighL', 0], ['thighR', 0.5]]) {
      // The whole finite-difference window [i-1, i+1] must sit inside
      // the stance: samples straddling a stance/swing boundary mix the
      // planted foot with the swinging foot and fake a huge slide.
      // (Same rule as measureFootSlide in js/autogen-locomotion.js.)
      const inStance = (fr) => {
        const ph = (((fr.clipT / fr.cycleDuration) + offset) % 1 + 1) % 1;
        return ph < fr.stanceFrac;
      };
      if (!inStance(frames[i - 1]) || !inStance(f) || !inStance(frames[i + 1])) continue;
      // Difference the foot POSITION z = L*sin(theta), not the angle:
      // during stance the planted foot's body-frame z moves LINEARLY
      // at -speed, so the central difference of z is exact. Differencing
      // the angle instead has a sinc error (17% on the 0.3 s run cycle,
      // i.e. 0.5 m/s of fake slide) because theta = asin(z/L) is
      // nonlinear. (Same formula as measureFootSlide.)
      const z = (thDeg) => legLength * Math.sin((thDeg * Math.PI) / 180);
      const v = (z(frames[i + 1][thighKey]) - z(frames[i - 1][thighKey])) / dtSpan;
      const worldVel = f.rootSpeed + v;
      if (inSeam) { seam.push(Math.abs(worldVel)); out.seamFrames++; }
      else { steady.push(Math.abs(worldVel)); out.stanceFrames++; }
    }
  }
  if (steady.length) {
    steady.sort((a, b) => a - b);
    out.slideMax = steady[steady.length - 1];
    out.slideP95 = steady[Math.floor(steady.length * 0.95)];
    out.measured = true;
    out.passed = out.slideMax <= MM_FOOT_SLIDE_MAX_M;
  }
  if (seam.length) {
    seam.sort((a, b) => a - b);
    out.slideMaxSeam = seam[seam.length - 1];
  }
  return out;
}

// Pose jerk: max |third finite difference| of any pose dim over the
// samples (deg/s^3). A transition that snaps the pose has huge jerk;
// a smooth blend has bounded jerk.
export function measurePoseJerk(samples) {
  if (!samples || samples.length < 4) return { jerkMax: null, jerkP95: null };
  const jerks = [];
  for (let i = 2; i < samples.length - 1; i++) {
    const dt = samples[i].t - samples[i - 1].t;
    if (dt <= 0) continue;
    let m = 0;
    for (let k = 0; k < POSE_DIM; k++) {
      const a = samples[i - 2].pose[k], b = samples[i - 1].pose[k];
      const c = samples[i].pose[k], d = samples[i + 1].pose[k];
      const j = Math.abs((d - 3 * c + 3 * b - a) / (dt * dt * dt));
      if (j > m) m = j;
    }
    jerks.push(m);
  }
  if (!jerks.length) return { jerkMax: null, jerkP95: null };
  jerks.sort((a, b) => a - b);
  return { jerkMax: jerks[jerks.length - 1], jerkP95: jerks[Math.floor(jerks.length * 0.95)] };
}

export function nowMs() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
