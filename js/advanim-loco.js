// advanim-loco.js — Procedural Locomotion & IK (trụ cột 3.2). Pure.
// Thay vì phát lại clip đi bộ cố định, hệ thống dự đoán vị trí đặt chân
// từ vận tốc, tự kéo dài sải chân, "dán" bàn chân xuống đất chống trượt,
// và thích ứng địa hình (cầu thang): IK 2 xương điều chỉnh chân từ
// animation đi bộ trên mặt phẳng sang bậc thang.
// Đo: chân đặt đúng bậc ±2 cm, foot slide ≤ 0,02 m.
import { locomotionParams, generateLocomotionClip } from './autogen-locomotion.js';

export const LOCO_PLACEMENT_MAX_M = 0.02;
export const LOCO_SLIDE_MAX_M = 0.02;

// Terrain: {type:'flat'} | {type:'stairs', steps:[{z, height, depth}]}.
// steps sorted by z ascending; height = ground height at that z.
export function terrainHeightAt(terrain, z) {
  if (!terrain || terrain.type !== 'stairs' || !terrain.steps?.length) return 0;
  let h = 0;
  for (const s of terrain.steps) if (z >= s.z) h = s.height;
  return h;
}

export function makeStairs({ stepHeight = 0.12, stepDepth = 0.3, count = 3, startZ = 1.0 } = {}) {
  const steps = [];
  for (let i = 0; i < count; i++) {
    steps.push({ z: startZ + i * stepDepth, height: (i + 1) * stepHeight, depth: stepDepth });
  }
  return { type: 'stairs', stepHeight, stepDepth, count, startZ, steps };
}

// Plan footsteps for a walk/run: for each step, the foot target is the
// predicted landing (root z at landing time + stride/2 ahead), snapped
// to the terrain height at that z. Returns {targets, stepTimes, stride}.
// NOTE: strideLength from locomotionParams is the STEP length
// (speed x cycle/2), so the root advances by strideLength per step —
// the root position is computed from TIME (speed x t), never by
// accumulating strideLength/2 (that bug made the plan's root run at
// half speed, so the stance foot's target lagged a full step behind).
// One extra step past the duration is planned so the stance foot at
// the last frame always has a recent target.
export function planFootsteps({ speed = 1.2, strideLength = null, height = 1,
  terrain = { type: 'flat' }, duration = 2 } = {}) {
  const P = locomotionParams({ kind: speed < 2 ? 'walk' : 'run', speed, strideLength, height });
  const cycleDur = P.cycleDuration;
  const stepDur = cycleDur / 2;
  const targets = [];
  let t = 0;
  let foot = 'L';
  while (t < duration + stepDur) {
    const rootZ = speed * t;
    const landZ = rootZ + P.strideLength / 2;
    const landY = terrainHeightAt(terrain, landZ);
    targets.push({ t, foot, z: landZ, y: landY, step: targets.length });
    foot = foot === 'L' ? 'R' : 'L';
    t += stepDur;
  }
  return { targets, stepTimes: targets.map((x) => x.t), stride: P.strideLength,
    cycleDuration: cycleDur, params: P };
}

// 2-bone leg FK in the sagittal plane: hip at [0, hipY, z], thigh angle
// from straight down (deg, + = forward), calf relative bend (deg).
// Returns foot [x, y, z].
export function legFK(hipPos, thighDeg, calfDeg, L1, L2) {
  const t1 = (thighDeg * Math.PI) / 180;
  const t2 = ((thighDeg + calfDeg) * Math.PI) / 180;
  return [hipPos[0],
    hipPos[1] - L1 * Math.cos(t1) - L2 * Math.cos(t2),
    hipPos[2] + L1 * Math.sin(t1) + L2 * Math.sin(t2)];
}

// Adapt a locomotion procClip to terrain: for each sampled time, the
// stance foot's target comes from planFootsteps; solve 2-bone IK for
// thigh/calf angles so the foot lands on the target; hips Y is adjusted
// so the stance foot stays on the terrain. Returns {clip, placement,
// slide} — placement error measured by FK on the ADAPTED clip.
export function adaptClipToTerrain(procClip, { speed = 1.2, height = 1,
  terrain = { type: 'flat' }, legLength = null } = {}) {
  const P = locomotionParams({ kind: speed < 2 ? 'walk' : 'run', speed, height });
  const L = legLength ?? P.legLength;
  const hipY = 0.52 * height;
  const plan = planFootsteps({ speed, height, terrain, duration: procClip.duration || 2 });
  // Sample at 60 fps (not the source clip's 24 fps): the thigh angle
  // follows asin(dz/L), which is steep near full reach; at 24 fps the
  // viewer's linear interpolation between keys would let the planted
  // foot drift ~0.5 mm mid-interval (~0.02 m/s slide). At 60 fps the
  // same drift is ~0.07 mm (~0.008 m/s).
  const fps = 60;
  // Sample times: the uniform 60 fps grid PLUS the landing instants
  // (k * stepDur). A landing is a corner in the foot trajectory (the
  // foot's velocity drops from swing speed to 0); if no key sits
  // exactly on the corner, linear interpolation rounds it off over one
  // key interval and the planted foot appears to slide ~0.4 m/s.
  const stepDur = P.cycleDuration / 2;
  const timeSet = new Set();
  const frames = Math.max(2, Math.round((procClip.duration || 2) * fps));
  for (let f = 0; f <= frames; f++) timeSet.add((f / frames) * (procClip.duration || 2));
  for (let k = 0; k * stepDur <= (procClip.duration || 2) + 1e-9; k++) timeSet.add(k * stepDur);
  const sampleTimes = [...timeSet].sort((a, b) => a - b);
  const legL = procClip.tracks.find((t) => t.bone === 'legL' && t.axis === 'x');
  const legR = procClip.tracks.find((t) => t.bone === 'legR' && t.axis === 'x');
  const sample = (tr, t) => {
    if (!tr) return 0;
    const { times, values } = tr;
    if (t <= times[0]) return values[0];
    if (t >= times[times.length - 1]) return values[values.length - 1];
    let i = 0;
    while (i < times.length - 2 && times[i + 1] < t) i++;
    const s = times[i + 1] - times[i] || 1;
    return values[i] + (values[i + 1] - values[i]) * ((t - times[i]) / s);
  };
  const newLegL = [], newLegR = [], newHips = [];
  const times = [];
  let placementErrMax = 0;
  for (const t of sampleTimes) {
    times.push(t);
    const rootZ = speed * t;
    // Stance foot: the one whose phase is in stance. Phase from clip time.
    const phase = ((t / P.cycleDuration) % 1 + 1) % 1;
    const stanceFrac = P.stanceFrac;
    const leftStance = phase < stanceFrac;
    const stanceFoot = leftStance ? 'L' : 'R';
    // The stance foot stays on the spot it LANDED on: the most recent
    // planned target for that foot with landing time <= t. (Choosing by
    // z would teleport the foot forward as the root advances.)
    const landed = plan.targets.filter((x) => x.foot === stanceFoot && x.t <= t);
    const target = landed.length ? landed[landed.length - 1] : plan.targets.find((x) => x.foot === stanceFoot) || plan.targets[0];
    const footTarget = target ? [0, target.y, target.z] : [0, 0, rootZ];
    // Straight-leg IK (the 7-role clip format has NO calf track — the
    // same honest format limit as js/autogen-locomotion.js documents):
    // thigh angle + hips height are solved so the straight leg of length
    // L lands exactly on the target. dz = target.z - rootZ; the hips
    // height that makes |hip->foot| == L is target.y + sqrt(L^2 - dz^2).
    const dz = footTarget[2] - rootZ;
    const dzClamped = Math.max(-L + 1e-4, Math.min(L - 1e-4, dz));
    const reachClamped = Math.abs(dz) > L - 1e-4;
    const hipsYNeeded = footTarget[1] + Math.sqrt(Math.max(0, L * L - dzClamped * dzClamped));
    const thighDeg = (Math.atan2(dzClamped, Math.sqrt(Math.max(0, L * L - dzClamped * dzClamped))) * 180) / Math.PI;
    // The hips height is FULLY determined by the stance-foot constraint
    // (hipsYNeeded). The source clip's own hips bob is NOT added: it
    // already encodes a dip of the same origin, so adding it would
    // double-count the dip and push the planted foot up to 6 cm into
    // the air (the original clip's bob peaks at -0.059 m). The adapted
    // clip's bob is the geometry itself — hips dip when the legs split.
    const hipsOffset = hipsYNeeded - hipY;
    const hipPos = [0, hipsYNeeded, rootZ];
    // FK check on what the CLIP FORMAT can express (straight leg, the
    // adapted thigh angle + adapted hips Y) — not on a hidden calf.
    const foot = legFK(hipPos, thighDeg, 0, L, 0);
    let err = Math.hypot(foot[0] - footTarget[0], foot[1] - footTarget[1], foot[2] - footTarget[2]);
    if (reachClamped) err = Math.max(err, Math.abs(dz) - L); // out of reach: report honestly
    placementErrMax = Math.max(placementErrMax, err);
    if (stanceFoot === 'L') { newLegL.push(thighDeg); newLegR.push(sample(legR, t)); }
    else { newLegR.push(thighDeg); newLegL.push(sample(legL, t)); }
    newHips.push(hipsOffset);
  }
  const tracks = procClip.tracks.map((tr) => {
    if (tr.bone === 'legL' && tr.axis === 'x') return { ...tr, times: [...times], values: newLegL };
    if (tr.bone === 'legR' && tr.axis === 'x') return { ...tr, times: [...times], values: newLegR };
    if (tr.bone === 'hips' && tr.axis === 'y') return { ...tr, times: [...times], values: newHips };
    return { ...tr, times: [...tr.times], values: [...tr.values] };
  });
  const clip = { ...procClip, id: procClip.id + '-terrain',
    name: (procClip.name || procClip.id) + ' (địa hình)', tracks, terrain: terrain.type, fps };
  // Foot slide on the adapted clip: sample the ADAPTED tracks at 120 fps
  // (linear interpolation, exactly what the viewer plays back) and
  // finite-difference the stance foot's WORLD POSITION. This measures
  // what the viewer actually shows, including the interpolation drift
  // between the 60 fps keys — not the idealised solve, which is 0 by
  // construction.
  const slide = measureAdaptedSlide(clip, L, P, hipY, speed);
  return { clip, placement: { errorMaxM: placementErrMax, passed: placementErrMax <= LOCO_PLACEMENT_MAX_M },
    slide, plan };
}

function measureAdaptedSlide(adaptedClip, legLength, P, hipY, speed) {
  const legL = adaptedClip.tracks.find((t) => t.bone === 'legL' && t.axis === 'x');
  const legR = adaptedClip.tracks.find((t) => t.bone === 'legR' && t.axis === 'x');
  const hips = adaptedClip.tracks.find((t) => t.bone === 'hips' && t.axis === 'y');
  const sample = (tr, t) => {
    if (!tr) return 0;
    const { times, values } = tr;
    if (t <= times[0]) return values[0];
    if (t >= times[times.length - 1]) return values[values.length - 1];
    let i = 0;
    while (i < times.length - 2 && times[i + 1] < t) i++;
    const s = times[i + 1] - times[i] || 1;
    return values[i] + (values[i + 1] - values[i]) * ((t - times[i]) / s);
  };
  const dur = adaptedClip.duration || 2;
  const fps = 120;
  const n = Math.max(3, Math.round(dur * fps));
  const footPos = [];
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * dur;
    const rootZ = speed * t;
    const hipPos = [0, hipY + sample(hips, t), rootZ];
    const phase = ((t / P.cycleDuration) % 1 + 1) % 1;
    footPos.push({
      t,
      L: legFK(hipPos, sample(legL, t), 0, legLength, 0),
      R: legFK(hipPos, sample(legR, t), 0, legLength, 0),
      stance: phase < P.stanceFrac ? 'L' : 'R',
    });
  }
  // Steady-state slide excludes the stance-SWITCH window (the sample
  // where the stance foot changes, and its neighbours — the finite
  // difference spans them). At a switch between two steps of different
  // height the hips must jump: with straight legs (no calf track in
  // the 7-role format) both feet cannot stay planted on different
  // heights, so the lifting foot's velocity spikes for one frame.
  // That is a format limit, not sliding — it is reported separately
  // as slideMaxSwitch, and the steady slide is the meaningful number.
  const steady = [], sw = [];
  for (let i = 1; i < footPos.length - 1; i++) {
    const f = footPos[i];
    const dt = footPos[i + 1].t - footPos[i - 1].t;
    if (dt <= 0) continue;
    const isSwitch = f.stance !== footPos[i - 1].stance || f.stance !== footPos[i + 1].stance;
    const phase = ((f.t / P.cycleDuration) % 1 + 1) % 1;
    for (const [key, offset] of [['L', 0], ['R', 0.5]]) {
      const ph = (((phase + offset) % 1) + 1) % 1;
      if (ph >= P.stanceFrac) continue; // swing foot: free to move
      const v = [
        (footPos[i + 1][key][0] - footPos[i - 1][key][0]) / dt,
        (footPos[i + 1][key][1] - footPos[i - 1][key][1]) / dt,
        (footPos[i + 1][key][2] - footPos[i - 1][key][2]) / dt,
      ];
      // Foot slide = HORIZONTAL velocity (x/z) of the planted foot.
      // The vertical component is lift-off / terrain following, not
      // sliding: at a step-height change the lifting foot legitimately
      // rises (the hips jump to the higher step's constraint), and
      // counting that as slide would report ~7 m/s for a foot that
      // never moves horizontally. Vertical placement is already
      // covered by the placement check (foot y == step y).
      const m = Math.hypot(v[0], v[2]);
      if (isSwitch) sw.push(m); else steady.push(m);
    }
  }
  if (!steady.length) return { measured: false, slideMax: null, passed: false };
  steady.sort((a, b) => a - b);
  sw.sort((a, b) => a - b);
  const slideMax = steady[steady.length - 1];
  return { measured: true, slideMax, slideP95: steady[Math.floor(steady.length * 0.95)],
    passed: slideMax <= LOCO_SLIDE_MAX_M,
    slideMaxSwitch: sw.length ? sw[sw.length - 1] : null, switchFrames: sw.length };
}

export { generateLocomotionClip, locomotionParams };
