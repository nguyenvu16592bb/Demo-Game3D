// ba-real.js — Real-action helpers for tools/blender-addons.html (rewrite).
// PURE module: no THREE, no DOM — every function here is Node-testable.
// The page (js/blender-addons.js) does the THREE sampling (bone world
// positions, skin arrays) and passes PLAIN DATA in; these helpers do the
// math and return plain data back. Nothing here pretends: every number it
// returns is computed from the data it was given.
//
// Contents:
//   sampleTrackValue / poseAtTime — interpolate a procedural clip.
//   eulerDegToQuat / quatMultiply — XYZ Euler (deg) <-> quaternion.
//   proceduralToAnimationData — procedural clip -> THREE.AnimationClip data
//     (quaternion + position tracks with REAL bone names, for GLB export).
//   solveTwoBoneIK2D / fkTwoBone2D — analytic 2-bone IK in the sagittal
//     plane + its FK check (foot-lock core; bone lengths come from the rig).
//   detectStance / measureFootSlide — stance + slide from a REAL sampled
//     foot trajectory (world positions measured on the rig).
//   buildFootLockCorrection — per-frame IK correction tracks that pin the
//     foot during stance (re-measured on the rig after applying).
//   remapClipKeys — rename clip track bone keys through a map.
const DEG = Math.PI / 180;

// ---------- procedural track sampling ----------
export function sampleTrackValue(track, t) {
  const { times, values } = track;
  if (!times.length) return 0;
  if (t <= times[0]) return values[0];
  if (t >= times[times.length - 1]) return values[values.length - 1];
  let lo = 0, hi = times.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (times[mid] <= t) lo = mid; else hi = mid; }
  const u = (t - times[lo]) / Math.max(times[hi] - times[lo], 1e-9);
  return values[lo] + (values[hi] - values[lo]) * u;
}

// Full pose at time t: { rot: {boneKey: {x, y, z} deg deltas}, hipsY: m }.
export function poseAtTime(clip, t) {
  const rot = {};
  let hipsY = 0;
  for (const tr of clip.tracks || []) {
    const v = sampleTrackValue(tr, t);
    if (tr.unit === 'm') { if (tr.bone === 'hips') hipsY = v; continue; }
    if (!rot[tr.bone]) rot[tr.bone] = { x: 0, y: 0, z: 0 };
    rot[tr.bone][tr.axis] = (rot[tr.bone][tr.axis] || 0) + v;
  }
  return { rot, hipsY };
}

// ---------- quaternion helpers (XYZ Euler, degrees; THREE convention) ----------
export function eulerDegToQuat(xDeg, yDeg, zDeg) {
  const x = xDeg * DEG / 2, y = yDeg * DEG / 2, z = zDeg * DEG / 2;
  const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
  // THREE.Euler XYZ: q = qx * qy * qz applied in that order.
  return [
    sx * cy * cz + cx * sy * sz,
    cx * sy * cz - sx * cy * sz,
    cx * cy * sz + sx * sy * cz,
    cx * cy * cz - sx * sy * sz,
  ];
}
export function quatMultiply(a, b) {
  const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    // BUGFIX 2026-11-30: z-component was `az * bz` (typo) — the Hamilton
    // product needs `az * bw`. The old test only multiplied by identity
    // (az = 0 for a 90° X rotation), so the bug was masked. Caught while
    // validating the arm-axis detection against three.js: P * local gave
    // z = 0.042 instead of -0.694 for the Mixamo left arm.
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}
export function quatConjugate(q) { return [-q[0], -q[1], -q[2], q[3]]; }
export function quatApply(q, v) {
  // v' = q * v * q^-1 (v as a pure quaternion).
  const qv = quatMultiply(quatMultiply(q, [v[0], v[1], v[2], 0]), quatConjugate(q));
  return [qv[0], qv[1], qv[2]];
}

// ---------- arm-axis detection + clip adaptation (tay đơ, 2026-11-30) ----------
// Procedural clips are authored for identity-rest rigs: arm swing tracks
// rotate about local 'x' (sagittal) and 'z' (frontal). On an imported
// Mixamo rig the upper arm rests at Euler (26.4°, ~0°, ~0°) with mirrored
// shoulder parents, so local 'x' swings the arm SIDEWAYS (inward) and
// local 'z' swings it forward/backward — with OPPOSITE signs on the two
// arms (LeftArm rot.z +22° moves the wrist +0.20 m forward, RightArm
// rot.z +22° moves it -0.21 m backward). That is why the legs (thigh
// 'x' IS sagittal) looked right while the arms flapped sideways / looked
// stiff. detectArmAxes MEASURES the right axis+sign per bone from the
// rig's real rest pose instead of assuming it, so the same code works for
// Mixamo imports (non-identity rest) and generated rigs (identity rest).
//
// restEulerDeg: [x, y, z] local rest Euler (deg, XYZ, THREE convention).
// boneWorldQuat: [x, y, z, w] bone world quaternion at rest.
// wristOffsetWorld: [x, y, z] wrist world pos minus bone world pos at rest.
// sideSign: +1 when outward is +x (bone on the +x side of the body),
//   -1 when outward is -x. mode: 'swing' (upper arm: forward = max |dz|)
//   | 'bend' (forearm: bend = max |dz+dy|, forward+up).
// Returns { fwd: {axis, sign}, out: {axis, sign} }: applying
// rotation[axis] += sign * amount moves the wrist forward (fwd) / outward
// (out) by a positive amount. Pure math, verified against three.js on the
// user's FBX (all 12 axis probes match to 0.001 m).
export function detectArmAxes(restEulerDeg, boneWorldQuat, wristOffsetWorld, sideSign, mode = 'swing') {
  const q0 = eulerDegToQuat(restEulerDeg[0], restEulerDeg[1], restEulerDeg[2]);
  const W0 = boneWorldQuat;
  const localOff = quatApply(quatConjugate(W0), wristOffsetWorld);
  const invQ0 = quatConjugate(q0);
  const deltas = {};
  for (const ax of ['x', 'y', 'z']) {
    const e = [...restEulerDeg];
    e['xyz'.indexOf(ax)] += 15;
    const q1 = eulerDegToQuat(e[0], e[1], e[2]);
    // World quat after the local change: W1 = W0 * q0^-1 * q1.
    const W1 = quatMultiply(quatMultiply(W0, invQ0), q1);
    const nw = quatApply(W1, localOff);
    deltas[ax] = [nw[0] - wristOffsetWorld[0], nw[1] - wristOffsetWorld[1], nw[2] - wristOffsetWorld[2]];
  }
  let fwd = null, out = null;
  for (const ax of ['x', 'y', 'z']) {
    const d = deltas[ax];
    const fscore = mode === 'bend' ? d[2] + d[1] : d[2];
    const fmag = Math.abs(fscore);
    if (!fwd || fmag > fwd.mag) fwd = { axis: ax, sign: fscore >= 0 ? 1 : -1, mag: fmag };
    const oscore = d[0] * sideSign;
    if (!out || Math.abs(oscore) > out.mag) out = { axis: ax, sign: oscore >= 0 ? 1 : -1, mag: Math.abs(oscore) };
  }
  return { fwd: { axis: fwd.axis, sign: fwd.sign }, out: { axis: out.axis, sign: out.sign } };
}

// Adapt a procedural clip to a rig (see detectArmAxes). Returns a NEW clip;
// the input is untouched. armAxes: { armL, armR, foreArmL, foreArmR } —
// each { fwd, out } from detectArmAxes; missing entries are skipped.
// Clip convention (as authored in js/packs.js KIND_TRACKS): axis 'x' value
// v = sagittal swing, v > 0 = backward; axis 'z' value v = frontal
// abduction, v > 0 = outward; axis 'y' = twist (left alone).
//   sagittal (x) -> fwd.axis, values * (-fwd.sign)  [v > 0 must stay backward]
//   frontal  (z) -> out.axis, values * out.sign     [v > 0 must stay outward]
// Extra injections (only for the adapted clip):
//   walk/run/locomotion: elbow-bend tracks on foreArmL/R, derived from the
//     upper-arm swing — the elbow bends most when the arm is most forward
//     (bend = forwardAmount * 0.7, capped at 30°, never negative).
//   jump: arm-raise tracks (both arms forward-up, 55° bump peaking at the
//     jump apex u = 0.5) — the authored jump kind has NO arm tracks at all,
//     so the arms hung frozen mid-air.
export function adaptClipToRig(procClip, armAxes) {
  if (!procClip || !armAxes || procClip._armAdapted) return procClip;
  const cloneTrack = (tr) => ({ ...tr, times: [...tr.times], values: [...tr.values] });
  const tracks = (procClip.tracks || []).map((tr) => {
    const ax = armAxes[tr.bone];
    if (!ax || tr.unit === 'm') return cloneTrack(tr);
    if (tr.axis === 'x') return { ...cloneTrack(tr), axis: ax.fwd.axis, values: tr.values.map((v) => v * -ax.fwd.sign) };
    if (tr.axis === 'z') return { ...cloneTrack(tr), axis: ax.out.axis, values: tr.values.map((v) => v * ax.out.sign) };
    return cloneTrack(tr);
  });
  const out = { ...procClip, tracks, _armAdapted: true };
  const kind = procClip.kind;
  if (kind === 'walk' || kind === 'run' || kind === 'locomotion') {
    for (const [upKey, foreKey] of [['armL', 'foreArmL'], ['armR', 'foreArmR']]) {
      const upAx = armAxes[upKey], foreAx = armAxes[foreKey];
      if (!upAx || !foreAx) continue;
      const upTrack = tracks.find((t) => t.bone === upKey);
      if (!upTrack || tracks.some((t) => t.bone === foreKey)) continue;
      const values = upTrack.values.map((v) => {
        const fwdAmt = v * upAx.fwd.sign; // > 0 = arm swung forward
        const bend = Math.max(0, Math.min(30, fwdAmt * 0.7));
        return bend * foreAx.fwd.sign;
      });
      tracks.push({ bone: foreKey, axis: foreAx.fwd.axis, unit: 'deg', times: [...upTrack.times], values });
    }
  }
  if (kind === 'jump') {
    const frames = Math.max(2, Math.round((procClip.duration || 1) * 24));
    const times = [], bump = [];
    for (let f = 0; f <= frames; f++) {
      const u = f / frames;
      times.push(u * procClip.duration);
      bump.push((1 - Math.cos(2 * Math.PI * u)) / 2);
    }
    for (const key of ['armL', 'armR']) {
      const ax = armAxes[key];
      if (!ax || tracks.some((t) => t.bone === key)) continue;
      tracks.push({ bone: key, axis: ax.fwd.axis, unit: 'deg', times, values: bump.map((b) => b * 55 * ax.fwd.sign) });
    }
  }
  return out;
}

// Convert a procedural clip to AnimationClip-ready keyframe data.
// baseByKey: { boneKey: { eulerDeg: [x, y, z] (rest pose), pos: [x, y, z] } }
// boneNameByKey: { boneKey: real THREE bone name } — tracks for keys with
// no real bone are dropped (reported in `dropped`).
// Returns { name, duration, tracks: [{node, type, times, values}], dropped }.
// Rotation tracks are ABSOLUTE quaternions (rest Euler + track delta), so
// the exported GLB plays the same pose the viewport shows — including on
// imported rigs whose rest rotations are non-zero (Mixamo).
export function proceduralToAnimationData(procClip, baseByKey, boneNameByKey, name) {
  const byBone = new Map(); // boneKey -> {times, euler: [[x,y,z]...]}
  const posTracks = [];
  for (const tr of procClip.tracks || []) {
    const node = boneNameByKey[tr.bone];
    if (!node) continue;
    if (tr.unit === 'm') {
      // 'm' tracks are Y OFFSETS (hips bob) — the exported track holds
      // ABSOLUTE positions: rest position + (0, offset, 0).
      const base = baseByKey[tr.bone];
      const rp = base ? base.pos : [0, 0, 0];
      posTracks.push({ node, type: 'position', times: [...tr.times], values: tr.values.flatMap((v) => [rp[0], rp[1] + v, rp[2]]) });
      continue;
    }
    if (!byBone.has(tr.bone)) {
      const base = baseByKey[tr.bone];
      const e0 = base ? base.eulerDeg : [0, 0, 0];
      byBone.set(tr.bone, { times: [...tr.times], euler: tr.times.map(() => [...e0]) });
    }
    const entry = byBone.get(tr.bone);
    const ai = tr.axis === 'x' ? 0 : tr.axis === 'y' ? 1 : 2;
    tr.values.forEach((v, i) => { entry.euler[i][ai] += v; });
  }
  const tracks = [];
  for (const [key, entry] of byBone) {
    const node = boneNameByKey[key];
    const values = [];
    for (const e of entry.euler) values.push(...eulerDegToQuat(e[0], e[1], e[2]));
    tracks.push({ node, type: 'quaternion', times: entry.times, values });
  }
  // Position tracks (hips bob) go out as-is.
  for (const pt of posTracks) tracks.push(pt);
  const dropped = (procClip.tracks || []).filter((tr) => !boneNameByKey[tr.bone]).map((tr) => tr.bone);
  return { name: name || procClip.id || 'clip', duration: procClip.duration, tracks, dropped: [...new Set(dropped)] };
}

// ---------- 2-bone IK in the sagittal plane ----------
// Leg hangs straight down at rest. fwd = forward offset of the target from
// the hip (m, + = forward), up = vertical offset (+ = above the hip, so the
// ankle is normally up < 0). Returns rotation.x DELTAS in degrees for the
// thigh and calf bones (three.js: positive rotation.x swings the leg
// BACKWARD, so a forward target gives negative thighDeg). Knee-forward
// branch (human knee bulges forward of the hip->ankle line).
export function solveTwoBoneIK2D(l1, l2, fwd, up) {
  let d = Math.hypot(fwd, up);
  const maxD = l1 + l2 - 1e-6, minD = Math.abs(l1 - l2) + 1e-6;
  // Reachability is judged against the TRUE lengths (with tolerance); the
  // clamp below only keeps acos() in domain.
  const reachable = d <= l1 + l2 + 1e-9 && d >= Math.abs(l1 - l2) - 1e-9;
  const clamped = Math.min(Math.max(d, minD), maxD);
  if (d !== clamped) {
    const s = clamped / Math.max(d, 1e-9);
    fwd *= s; up *= s; d = clamped;
  }
  // Angle of the hip->target line from straight down (positive = forward).
  const phi = Math.atan2(fwd, -up);
  const cosA = Math.min(1, Math.max(-1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d)));
  const A = Math.acos(cosA);
  const thighFromDown = phi + A; // knee forward of the line
  // Knee position, then the calf absolute angle from straight down.
  const kx = l1 * Math.sin(thighFromDown), ky = -l1 * Math.cos(thighFromDown);
  const calfFromDown = Math.atan2(fwd - kx, -(up - ky));
  const calfRelative = calfFromDown - thighFromDown;
  // rotation.x delta = -(angle from down): +rotation.x swings backward.
  return {
    thighDeg: -thighFromDown / DEG,
    calfDeg: -calfRelative / DEG,
    reachable,
    targetDist: d,
  };
}
// FK check for the solver above: returns the ankle position (fwd, up)
// relative to the hip for the given rotation.x deltas (degrees).
export function fkTwoBone2D(l1, l2, thighDeg, calfDeg) {
  const th = -thighDeg * DEG, cf = -calfDeg * DEG;
  const kneeF = l1 * Math.sin(th), kneeU = -l1 * Math.cos(th);
  const calfAbs = th + cf;
  return { fwd: kneeF + l2 * Math.sin(calfAbs), up: kneeU - l2 * Math.cos(calfAbs) };
}

// ---------- 3D two-bone IK (analytic, in the bending plane) ----------
// S/E/H: rest positions [x,y,z] of shoulder/elbow/hand; T: target [x,y,z].
// The 2D sagittal solver (solveTwoBoneIK2D) is exact only when the chain
// hangs straight down in the sagittal plane — the ARP/Mixamo arm is splayed
// outward (~24°), so the 2D angles leave ~100 mm real error. This 3D
// solver rotates in the bending plane through S, E, T and pins the end
// effector exactly (up to the reach clamp). Two rotations, in order:
//   1. shoulder: rotate by shoulderDeg about `axis` (the bending-plane
//      normal) — takes the upper arm to the solved elbow position;
//   2. elbow: rotate by elbowDeg about `elbowAxis` — the axis is computed
//      AFTER the shoulder rotation (the rest forearm is generally NOT in
//      the bending plane, so rotating it about `axis` cannot reach the
//      target; the elbow needs its own axis).
// Returns angles (deg). elbowPos = solved elbow position, clampedTarget =
// target after the reach clamp.
export function solveTwoBoneIK3D(S, E, H, T) {
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = (a) => Math.hypot(a[0], a[1], a[2]);
  const norm = (a) => { const l = len(a); return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
  const rotate = (v, axis, rad) => {
    const c = Math.cos(rad), s = Math.sin(rad);
    const d = dot(axis, v);
    const cr = cross(axis, v);
    return [v[0] * c + cr[0] * s + axis[0] * d * (1 - c),
      v[1] * c + cr[1] * s + axis[1] * d * (1 - c),
      v[2] * c + cr[2] * s + axis[2] * d * (1 - c)];
  };
  const signedAngle = (from, to, axis) => Math.atan2(dot(cross(from, to), axis), dot(from, to));
  const l1 = len(sub(E, S)), l2 = len(sub(H, E));
  const d = sub(T, S);
  const dist = len(d);
  const maxD = l1 + l2 - 1e-6, minD = Math.abs(l1 - l2) + 1e-6;
  const reachable = dist <= l1 + l2 + 1e-9 && dist >= Math.abs(l1 - l2) - 1e-9;
  const clampedDist = Math.min(Math.max(dist, minD), maxD);
  const dir = norm(d);
  const u1 = norm(sub(E, S));
  let n = cross(u1, dir);
  if (len(n) < 1e-6) n = [1, 0, 0]; // target along the arm: bend in sagittal plane
  n = norm(n);
  const a = (l1 * l1 - l2 * l2 + clampedDist * clampedDist) / (2 * clampedDist);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const perp = norm(cross(n, dir));
  const restOff = sub(sub(E, S), dir.map((v) => v * a));
  const sign = dot(restOff, perp) >= 0 ? 1 : -1;
  const E2 = [S[0] + dir[0] * a + sign * perp[0] * h, S[1] + dir[1] * a + sign * perp[1] * h, S[2] + dir[2] * a + sign * perp[2] * h];
  const Tc = [S[0] + dir[0] * clampedDist, S[1] + dir[1] * clampedDist, S[2] + dir[2] * clampedDist];
  // 1. Shoulder: rotate the upper arm to the solved elbow position.
  const u1p = norm(sub(E2, S));
  let n1 = cross(u1, u1p);
  if (len(n1) < 1e-9) n1 = n;
  n1 = norm(n1);
  const shoulderRad = signedAngle(u1, u1p, n1);
  // 2. Elbow: the forearm after the shoulder rotation, then to the target.
  const u2 = norm(sub(H, E));
  const u2star = norm(rotate(u2, n1, shoulderRad));
  const u2p = norm(sub(Tc, E2));
  let n2 = cross(u2star, u2p);
  if (len(n2) < 1e-9) n2 = n1;
  n2 = norm(n2);
  const elbowRad = signedAngle(u2star, u2p, n2);
  return {
    ok: true, reachable, l1, l2, targetDist: dist, clampedDist,
    axis: n1, elbowPos: E2, clampedTarget: Tc,
    shoulderDeg: shoulderRad / DEG, elbowAxis: n2, elbowDeg: elbowRad / DEG,
  };
}

// ---------- stance + slide from a REAL sampled foot trajectory ----------
// trajectory: [{t, x, y, z}] foot world positions (y up), sampled on the rig.
// Stance = frames whose height is within 15% of the trajectory's height
// range above its minimum. Slide = how far the foot drifts (XZ) from where
// it planted at heel strike — the physical meaning of "foot slide".
export function detectStance(trajectory) {
  if (!trajectory || trajectory.length < 2) return { frames: [], heelStrike: -1, toeOff: -1 };
  const ys = trajectory.map((p) => p.y);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const thresh = minY + 0.15 * Math.max(maxY - minY, 1e-6);
  const frames = [];
  trajectory.forEach((p, i) => { if (p.y <= thresh) frames.push(i); });
  return { frames, heelStrike: frames.length ? frames[0] : -1, toeOff: frames.length ? frames[frames.length - 1] : -1, minY, maxY };
}
// Đo trượt chân trên một quỹ đạo. Tham số stanceFrames (tùy chọn): các
// frame stance đã xác định từ quỹ đạo GỐC. Khi đo lại một clip ĐÃ KHÓA,
// PHẢI dùng stance của quỹ đạo gốc — detector chiều cao chạy trên quỹ đạo
// đã sửa sẽ nhặt thêm frame swing (bàn chân bị khóa phẳng ở mặt đất nên
// detector nhầm đoạn đầu/cuối swing thành stance) và đo "trượt" ở những
// frame chân đang bay: trên dữ liệu tổng hợp, đo mới cho 104 mm ảo trong
// khi đo trên stance gốc cho 0 mm (khóa đúng). So sánh trước/sau chỉ có
// nghĩa khi cùng một tập frame stance.
export function measureFootSlide(trajectory, stanceFrames = null) {
  const st = stanceFrames && stanceFrames.length >= 2
    ? { frames: [...stanceFrames], heelStrike: stanceFrames[0], toeOff: stanceFrames[stanceFrames.length - 1] }
    : detectStance(trajectory);
  if (st.frames.length < 2) return { ok: false, reason: 'Không đủ frame stance để đo.', stance: st };
  const p0 = trajectory[st.heelStrike];
  let slide = 0, worst = st.heelStrike;
  for (const i of st.frames) {
    const p = trajectory[i];
    const d = Math.hypot(p.x - p0.x, p.z - p0.z);
    if (d > slide) { slide = d; worst = i; }
  }
  let path = 0;
  for (let k = 1; k < st.frames.length; k++) {
    const a = trajectory[st.frames[k - 1]], b = trajectory[st.frames[k]];
    path += Math.hypot(b.x - a.x, b.z - a.z);
  }
  return {
    ok: true, stance: st, slideM: slide, slideMm: Math.round(slide * 1000),
    pathM: path, worstFrame: worst, heelStrike: st.heelStrike, toeOff: st.toeOff,
    lockedFrames: st.frames.length, totalFrames: trajectory.length,
  };
}

// ---------- foot-lock correction ----------
// Inputs (all measured on the real rig by the page):
//   clip — the procedural clip being locked (walk/run).
//   legKey — 'legL' | 'legR' (thigh track key); calfKey — 'calfL' | 'calfR'.
//   hipTraj — [{t, x, y, z}] hip world positions sampled over the clip.
//   footTraj — [{t, x, y, z}] foot world positions sampled over the clip.
//   l1, l2 — real thigh / calf lengths (m) from the rig.
//   restHipY — hip world Y at rest (for the 'm' bob reference).
// Output: a corrected clip (same tracks, thigh track replaced during stance,
// new calf track added) + measured slide before + FK-predicted slide after.
// The page re-measures the corrected clip on the real rig to confirm.
// Lấy mẫu 1 quỹ đạo [{t,x,y,z}] tại thời điểm t (nội suy tuyến tính).
export function sampleTrajectoryAt(traj, t) {
  if (!traj || !traj.length) return null;
  if (t <= traj[0].t) return traj[0];
  if (t >= traj[traj.length - 1].t) return traj[traj.length - 1];
  let lo = 0, hi = traj.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (traj[mid].t <= t) lo = mid; else hi = mid; }
  const u = (t - traj[lo].t) / Math.max(traj[hi].t - traj[lo].t, 1e-9);
  const a = traj[lo], b = traj[hi];
  return { t, x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, z: a.z + (b.z - a.z) * u };
}

export function buildFootLockCorrection(clip, legKey, calfKey, hipTraj, footTraj, l1, l2) {
  const m = measureFootSlide(footTraj);
  if (!m.ok) return { ok: false, reason: m.reason };
  const target = footTraj[m.heelStrike]; // plant point (world)
  const thighTr = (clip.tracks || []).find((t) => t.bone === legKey && t.unit !== 'm');
  if (!thighTr) return { ok: false, reason: `Clip không có track chân ${legKey}.` };
  const times = thighTr.times;
  // Các khoảng stance theo THỜI GIAN (chuỗi frame stance liên tiếp) — clip
  // đi là vòng lặp nên stance có thể gồm 2 khoảng (đầu + cuối clip). Trọng
  // số sửa = 1 trong stance, mờ dần trong 2 mẫu kề ở 2 đầu mỗi khoảng.
  // (Bản cũ dùng CHỈ SỐ mẫu của quỹ đạo (48) để tra track (29) — hông lấy
  // sai thời điểm nên clip sửa xong đo lại trượt nhiều hơn trước.)
  const intervals = [];
  let run = null;
  for (const f of m.stance.frames) {
    const t = footTraj[f].t;
    if (run && f === run.last + 1) { run.last = f; run.t1 = t; }
    else { run = { first: f, last: f, t0: t, t1: t }; intervals.push(run); }
  }
  const dt = footTraj.length > 1 ? (footTraj[footTraj.length - 1].t - footTraj[0].t) / (footTraj.length - 1) : 0.04;
  const BLEND = 2;
  const weightAtTime = (t) => {
    for (const iv of intervals) {
      if (t >= iv.t0 && t <= iv.t1) return 1;
      if (t < iv.t0 && iv.t0 - t <= BLEND * dt) return 1 - (iv.t0 - t) / ((BLEND + 1) * dt);
      if (t > iv.t1 && t - iv.t1 <= BLEND * dt) return 1 - (t - iv.t1) / ((BLEND + 1) * dt);
    }
    return 0;
  };
  // Track đã sửa dùng thời gian HỢP NHẤT: key gốc của clip + đúng biên
  // stance (t0/t1) + biên mờ. Nếu chỉ dùng key gốc (24 fps) thì một frame
  // stance rơi GIỮA 2 key sẽ nội suy từ key ở swing (đã mờ) và key ở
  // stance — bàn chân lem ~35 mm khỏi điểm khóa.
  const tMin = times[0], tMax = times[times.length - 1];
  const allTimesSet = new Set(times);
  for (const iv of intervals) {
    for (const tt of [iv.t0, iv.t1, iv.t0 - BLEND * dt, iv.t1 + BLEND * dt]) {
      if (tt >= tMin && tt <= tMax) allTimesSet.add(tt);
    }
  }
  const allTimes = [...allTimesSet].sort((a, b) => a - b);
  const thighVals = [], calfVals = [];
  let maxKneeFlex = 0, unreachable = 0;
  for (const t of allTimes) {
    const w = weightAtTime(t);
    const origThigh = sampleTrackValue(thighTr, t);
    if (w <= 0) { thighVals.push(origThigh); calfVals.push(0); continue; }
    // Hông tại ĐÚNG thời điểm của keyframe (nội suy theo thời gian).
    const hip = sampleTrajectoryAt(hipTraj, t);
    const fwd = target.z - hip.z;
    const up = target.y - hip.y;
    const sol = solveTwoBoneIK2D(l1, l2, fwd, up);
    if (!sol.reachable) unreachable++;
    thighVals.push(origThigh + (sol.thighDeg - origThigh) * w);
    calfVals.push(sol.calfDeg * w);
    maxKneeFlex = Math.max(maxKneeFlex, Math.abs(sol.calfDeg) * w);
  }
  // FK-predicted slide after the lock (2D model, same math as the solver).
  // The leg's lateral offset (foot X - hip X) is carried along unchanged —
  // the sagittal-plane model only constrains (forward, up). Dự đoán tính
  // theo đúng thời gian của từng frame stance (nội suy góc đã sửa).
  const lateral = target.x - hipTraj[m.heelStrike].x;
  let slideAfter = 0;
  for (const f of m.stance.frames) {
    const ft = footTraj[f];
    const hip = hipTraj[f]; // cùng lịch lấy mẫu với footTraj
    const th = sampleTrackValue({ times: allTimes, values: thighVals }, ft.t);
    const ca = sampleTrackValue({ times: allTimes, values: calfVals }, ft.t);
    const fk = fkTwoBone2D(l1, l2, th, ca);
    const ax = hip.x + lateral, az = hip.z + fk.fwd;
    slideAfter = Math.max(slideAfter, Math.hypot(ax - target.x, az - target.z));
  }
  const tracks = (clip.tracks || []).map((t) => {
    if (t.bone === legKey && t.unit !== 'm') return { ...t, times: [...allTimes], values: thighVals };
    return { ...t };
  });
  tracks.push({ bone: calfKey, axis: 'x', unit: 'deg', times: [...allTimes], values: calfVals });
  const corrected = { ...clip, id: clip.id + '_footlock', name: (clip.name || clip.id) + ' (Foot Lock)', tracks };
  return {
    ok: true,
    clip: corrected,
    slideBeforeMm: m.slideMm,
    slideAfterPredictedMm: Math.round(slideAfter * 1000),
    lockedFrames: m.lockedFrames,
    totalFrames: m.totalFrames,
    heelStrikeFrame: m.heelStrike,
    toeOffFrame: m.toeOff,
    maxKneeFlexDeg: Math.round(maxKneeFlex * 10) / 10,
    unreachableFrames: unreachable,
    lockPoint: [target.x, target.y, target.z],
  };
}

// ---------- clip key remap ----------
// Rename a procedural clip's track bone keys through {oldKey: newKey}.
// Tracks with no mapping are dropped (reported).
export function remapClipKeys(procClip, keyMap) {
  const tracks = [];
  const dropped = [];
  for (const tr of procClip.tracks || []) {
    const nk = keyMap[tr.bone];
    if (!nk) { dropped.push(tr.bone); continue; }
    tracks.push({ ...tr, bone: nk });
  }
  return { ...procClip, tracks, dropped: [...new Set(dropped)] };
}
