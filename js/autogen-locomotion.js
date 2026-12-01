// autogen-locomotion.js — Auto Gen: parametric Walk/Run clips with foot
// planting (pure, no DOM). The clip is IN-PLACE (like every procedural
// clip in the repo: the viewer only applies 'm' tracks to hips Y, and the
// GLB export skips position tracks) — the body walks "on a treadmill" and
// the planting is measured in the body frame, exactly how a treadmill
// mocap take is measured: during stance the foot must move backward
// relative to the body at exactly -speed.
//
// Planting is analytic, not faked: during stance the thigh angle is
// theta(t) = asin(footZ(t) / L) with footZ(t) = +S/2 - speed*tau, so the
// foot's body-frame Z is EXACTLY the planted trajectory (slide ~0 by
// construction, and measureFootSlide verifies it from the generated track
// values, not from the formula). The hips bob compensates the stance leg
// (hipsY = -L*(1-cos theta_stance)) so the stance foot also stays at
// ground height. What the 7-role clip format CANNOT express is knee bend
// (no calf role in playback/export), so the swing foot has ~no clearance —
// that is measured and reported honestly as a format limit, not hidden.
const FPS = 24;
const LEG_LEN_FRAC = 0.46; // hip -> ankle ≈ 0.46H (hip 0.52H, ankle 0.06H)
const STANCE_FRAC = { walk: 0.5, run: 0.4 };

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function smoothstep(p) { return p * p * (3 - 2 * p); }

// Derive the gait numbers from the user's parameters. Stride is clamped
// to what the leg can reach (amp <= 58 deg); speed/stride give the cycle.
export function locomotionParams({ kind = 'walk', speed = 1.2, strideLength = null, height = 1 } = {}) {
  const k = kind === 'run' ? 'run' : 'walk';
  const L = LEG_LEN_FRAC * height;
  const S = strideLength != null ? strideLength : 0.45 * height;
  const maxStride = 2 * L * Math.sin((58 * Math.PI) / 180);
  const stride = Math.min(Math.max(S, 0.1 * height), maxStride);
  const clamped = stride !== S;
  const cycleDur = (2 * stride) / Math.max(speed, 0.1); // 2 steps per cycle
  const ampDeg = (Math.asin(clamp(stride / (2 * L), -1, 1)) * 180) / Math.PI;
  return {
    kind: k, speed, height, legLength: L, strideLength: stride,
    strideClamped: clamped, maxStride,
    cycleDuration: cycleDur, stepsPerMinute: 120 / cycleDur,
    swingAmpDeg: ampDeg, stanceFrac: STANCE_FRAC[k],
    flightLift: k === 'run' ? 0.03 * height : 0,
  };
}

// Thigh angle (deg) for one leg at cycle phase ph in [0,1).
// offset 0 = left leg, 0.5 = right leg. Returns {theta, inStance}.
function legAngleAt(ph, offset, P) {
  const legPh = (((ph + offset) % 1) + 1) % 1;
  const amp = P.swingAmpDeg;
  if (legPh < P.stanceFrac) {
    const p = legPh / P.stanceFrac;
    const stanceDur = P.stanceFrac * P.cycleDuration;
    const footZ = P.strideLength / 2 - P.speed * (p * stanceDur);
    return { theta: (Math.asin(clamp(footZ / P.legLength, -1, 1)) * 180) / Math.PI, inStance: true, stanceP: p };
  }
  const p = (legPh - P.stanceFrac) / (1 - P.stanceFrac);
  // Stance ends with the foot at stride*(0.5 - 2*stanceFrac) behind the hip;
  // the swing must start from exactly that angle, not from -amp, or the
  // clip jumps at lift-off (run: ~12 deg). For walk stanceFrac is 0.5 so
  // the two are identical and walk is unchanged.
  const thetaEnd = (Math.asin(clamp((P.strideLength * (0.5 - 2 * P.stanceFrac)) / P.legLength, -1, 1)) * 180) / Math.PI;
  return { theta: thetaEnd + (amp - thetaEnd) * smoothstep(p), inStance: false, stanceP: null };
}

// Generate a locomotion procClip (same shape as generateProceduralClip:
// {id, name, duration, fps, frames, tracks: [{bone, axis, unit, times,
// values}]}). duration defaults to 2 full gait cycles so the clip loops
// seamlessly (last value forced = first value).
export function generateLocomotionClip({ kind = 'walk', speed = 1.2, strideLength = null, height = 1, duration = null, fps = FPS } = {}) {
  const P = locomotionParams({ kind, speed, strideLength, height });
  const dur = duration != null ? duration : 2 * P.cycleDuration;
  const frames = Math.max(2, Math.round(dur * fps));
  const id = `loco-${P.kind}-${String(speed).replace('.', 'p')}-s${Math.round(P.strideLength * 100)}`;
  const tracks = [];
  const mkTrack = (bone, axis, unit, fn) => {
    const times = [], values = [];
    for (let f = 0; f <= frames; f++) {
      const t = (f / frames) * dur;
      times.push(t);
      values.push(fn(t, f));
    }
    values[values.length - 1] = values[0]; // exact loop seam
    tracks.push({ bone, axis, unit, times, values });
  };
  const phaseAt = (t) => ((t / P.cycleDuration) % 1 + 1) % 1;
  // Thighs: analytic planting in stance, smooth swing otherwise.
  mkTrack('legL', 'x', 'deg', (t) => legAngleAt(phaseAt(t), 0, P).theta);
  mkTrack('legR', 'x', 'deg', (t) => legAngleAt(phaseAt(t), 0.5, P).theta);
  // Arms counter-swing the same-side leg.
  mkTrack('armL', 'x', 'deg', (t) => -0.7 * legAngleAt(phaseAt(t), 0, P).theta);
  mkTrack('armR', 'x', 'deg', (t) => -0.7 * legAngleAt(phaseAt(t), 0.5, P).theta);
  // Hips bob: compensate the stance leg so its foot stays on the ground;
  // during run flight windows add the flight lift.
  mkTrack('hips', 'y', 'm', (t) => {
    const ph = phaseAt(t);
    const left = legAngleAt(ph, 0, P);
    const right = legAngleAt(ph, 0.5, P);
    const stance = left.inStance ? left : right.inStance ? right : null;
    if (stance) {
      const th = (stance.theta * Math.PI) / 180;
      return -P.legLength * (1 - Math.cos(th));
    }
    // Flight (run only): rise between the two stance contacts.
    const flightLen = 0.5 - P.stanceFrac; // each flight window is 0.1 of a cycle
    const inFirst = ph >= P.stanceFrac && ph < 0.5;
    const inSecond = ph >= 0.5 + P.stanceFrac && ph < 1;
    let p = null;
    if (inFirst) p = (ph - P.stanceFrac) / flightLen;
    else if (inSecond) p = (ph - (0.5 + P.stanceFrac)) / flightLen;
    if (p == null) return -P.legLength * (1 - Math.cos((P.swingAmpDeg * Math.PI) / 180));
    return -P.legLength * (1 - Math.cos((P.swingAmpDeg * Math.PI) / 180)) + P.flightLift * Math.sin(Math.PI * clamp(p, 0, 1));
  });
  // Spine: constant forward lean (walk 5 deg, run 10 deg).
  mkTrack('spine', 'x', 'deg', () => (P.kind === 'run' ? 10 : 5));
  return {
    id, name: `${P.kind === 'run' ? 'Run' : 'Walk'} ${speed} m/s (stride ${P.strideLength.toFixed(2)} m)`,
    duration: dur, fps, frames, procedural: true, locomotion: true,
    // AUTOGEN-POSROT (2026-12-01): `kind` at the top level, not only in
    // params.kind. adaptClipToRig (js/ba-real.js) reads procClip.kind
    // directly for the elbow-bend injection (walk/run/locomotion), so a
    // kind-less locomotion clip played with straight elbows (foreArm 0 deg)
    // even though addKneeBendTracks already recovered the knees via
    // effectiveClipKind() in js/clip-tracks.js. Keep params.kind as well:
    // effectiveClipKind() prefers .kind and falls back to params.kind.
    kind: P.kind,
    params: { kind: P.kind, speed, strideLength: P.strideLength, height, cycleDuration: P.cycleDuration },
    tracks,
  };
}

// Measure foot slide from the GENERATED track values (not the formula):
// reconstruct the foot's body-frame Z from the thigh angle and check its
// velocity during stance against -speed. Also measures the stance foot's
// vertical error (hips bob compensation) and the swing foot clearance.
// Returns {slideMax, slideP95, verticalMax, stanceFrames, clearanceMin,
// passed} — passed means slideMax <= 0.02 m (the Test Rig bar).
export function measureFootSlide(procClip, { speed, strideLength, height, kind = 'walk' } = {}) {
  const P = locomotionParams({ kind, speed, strideLength, height });
  const legTrack = (bone) => procClip.tracks.find((t) => t.bone === bone && t.axis === 'x' && t.unit !== 'm');
  const hipsTrack = procClip.tracks.find((t) => t.bone === 'hips' && t.axis === 'y' && t.unit === 'm');
  const out = { slideMax: null, slideP95: null, verticalMax: null, stanceFrames: 0, clearanceMin: null, passed: false };
  const legL = legTrack('legL'), legR = legTrack('legR');
  if (!legL || !legR) return { ...out, reason: 'no leg tracks' };
  const fps = procClip.fps || FPS;
  // Sample spacing from the ACTUAL track times, not 1/fps: the clip's
  // frame count is round(duration*fps), so the true step is
  // duration/frames, which differs from 1/fps when duration*fps is not an
  // integer (e.g. run 0.8 s -> 19 frames -> 0.0421 s/step). Using 1/fps
  // here biased the velocity by ~1% (0.032 m/s at 3 m/s).
  const dt = legL.times.length > 1
    ? (legL.times[legL.times.length - 1] - legL.times[0]) / (legL.times.length - 1)
    : 1 / fps;
  const footZ = (thetaDeg) => P.legLength * Math.sin((thetaDeg * Math.PI) / 180);
  const phAt = (tt) => ((tt / P.cycleDuration) % 1 + 1) % 1;
  const slides = [];
  let verticalMax = 0, stanceFrames = 0;
  const clearances = [];
  for (const [track, offset] of [[legL, 0], [legR, 0.5]]) {
    const n = track.times.length;
    const legPhAt = (tt) => (((phAt(tt) + offset) % 1) + 1) % 1;
    for (let f = 1; f < n - 1; f++) {
      const t = track.times[f];
      const legPh = legPhAt(t);
      const inStance = legPh < P.stanceFrac;
      // A central difference is only a stance velocity when the whole
      // [t-dt, t+dt] window sits inside the stance: samples straddling a
      // stance/swing boundary mix the planted foot with the swinging foot
      // and would fake a huge slide. Those transition frames are excluded.
      const windowInStance = inStance
        && legPhAt(track.times[f - 1]) < P.stanceFrac
        && legPhAt(track.times[f + 1]) < P.stanceFrac;
      const z0 = footZ(track.values[f - 1]), z1 = footZ(track.values[f + 1]);
      const v = (z1 - z0) / (2 * dt); // body-frame foot velocity (m/s)
      if (windowInStance) {
        slides.push(Math.abs(v + P.speed)); // stance foot must move at -speed
        stanceFrames++;
        // Vertical: hips bob should cancel the stance leg's arc.
        if (hipsTrack) {
          const th = (track.values[f] * Math.PI) / 180;
          const want = -P.legLength * (1 - Math.cos(th));
          verticalMax = Math.max(verticalMax, Math.abs(hipsTrack.values[f] - want));
        }
      } else if (!inStance) {
        // Swing clearance: foot height above the stance foot's ground
        // level (stance foot sits at footY = -L in this frame).
        if (hipsTrack) {
          const th = (track.values[f] * Math.PI) / 180;
          const footY = hipsTrack.values[f] - P.legLength * Math.cos(th);
          clearances.push(footY + P.legLength);
        }
      }
    }
  }
  slides.sort((a, b) => a - b);
  if (slides.length) {
    out.slideMax = slides[slides.length - 1];
    out.slideP95 = slides[Math.floor(slides.length * 0.95)];
    out.passed = out.slideMax <= 0.02;
  }
  out.verticalMax = verticalMax;
  out.stanceFrames = stanceFrames;
  if (clearances.length) {
    clearances.sort((a, b) => a - b);
    // Clearance = swing foot height minus stance foot height (ground ref).
    out.clearanceMin = clearances[Math.floor(clearances.length * 0.05)];
  }
  return out;
}
