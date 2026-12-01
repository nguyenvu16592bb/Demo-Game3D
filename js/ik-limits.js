// ik-limits.js — joint angle limit table + clamp / violation checks.
// PURE module: no THREE, no DOM — every function here is Node-testable.
// Consumed by js/ik-two-bone.js solves (a solved flexion outside the table
// is a real rig/clip problem, not a solver rounding error).
//
// TABLE (degrees; flexion = 0 means the joint is straight, positive =
// folded toward the body-facing direction — see signedFlexionDeg):
//   elbow  0 .. 145   (forearm folds toward the upper arm)
//   knee   0 .. 140   (calf folds toward the thigh)
//   wrist -70 .. +70  (signed: + = flexion toward the palm side, - = extension)
//   ankle -45 .. +45  (signed: + = dorsiflexion, - = plantarflexion)
// Elbow/knee are ABSOLUTE flexion (0 = the two segments in a straight
// line). Wrist/ankle are DEVIATIONS FROM THE REST POSE: at rest the foot
// already stands ~perpendicular to the leg (absolute calf->toe angle
// 69.4 deg on boss1, 64.0 deg on nv2 — that is normal standing, NOT a
// limit violation), so an absolute-angle limit would false-alarm on
// every standing frame. A wrist/ankle reading of 0 means "same angle as
// the rest pose".
// These are the task-given defaults. They were CHECKED against real
// motion — see ~/workspace/ik-expansion-test/two-bone/measurements.json
// (boss1_rigged_14clips_11_ttih.glb, 14 clips sampled at 12 Hz):
// elbow max 85.5 deg (Attack_Punch), knee max 94.5 deg (Sit),
// wrist 0.0 deg in ALL 14 clips (the hand rotation tracks exist but are
// baked constant — no wrist articulation is authored in these clips),
// ankle -10..+10 deg (only Walk articulates the ankle at all).
// Nothing exceeds any table bound, so the table stands — but note the
// wrist/ankle bounds are UNTESTED by this motion (unexercised, not
// proven): only the elbow/knee ranges are really exercised. If a future
// measurement DOES exceed a bound, checkMeasuredRange() reports it
// instead of silently widening the table.
//
// Sign convention (signedFlexionDeg): the hinge axis follows
// js/autorig-armaxis.js — flexAxis = normalize(cross(distalDir, facing))
// — and positive flexion is the distal segment rotating TOWARD facing
// from the straight line. Verified numerically on a hanging arm bending
// forward vs backward (test/test-ik-limits.js). For a limb whose distal
// segment points along facing the axis is degenerate and the signed
// value falls back to the unsigned flexion (positive).
//
// Angles are degrees. `joint` keys: 'elbow' | 'knee' | 'wrist' | 'ankle'.

export const JOINT_LIMITS = {
  elbow: { min: 0, max: 145, kind: 'hinge', note: '0 = straight, + = flexion' },
  knee: { min: 0, max: 140, kind: 'hinge', note: '0 = straight, + = flexion' },
  wrist: { min: -70, max: 70, kind: 'hinge', note: 'signed: + flexion, - extension' },
  ankle: { min: -45, max: 45, kind: 'hinge', note: 'signed: + dorsiflexion, - plantarflexion' },
};

// The table as given by the task. Anything else (a different rig, a
// non-human joint) must pass its own limits explicitly — never guess.
export function limitFor(joint) {
  const e = JOINT_LIMITS[joint];
  return e ? { ...e } : null;
}

function clampNum(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }

// Clamp one joint angle to its table range.
// Returns { joint, inputDeg, valueDeg, clamped, violationDeg } where
// violationDeg is the signed overshoot (input - limit, 0 when inside).
// Unknown joint: returned unchanged with clamped=false and
// violationDeg=null (callers must not treat "unknown" as "inside").
export function clampJointAngle(joint, deg) {
  const lim = JOINT_LIMITS[joint];
  if (!lim) return { joint, inputDeg: deg, valueDeg: deg, clamped: false, violationDeg: null, unknownJoint: true };
  const valueDeg = clampNum(deg, lim.min, lim.max);
  const clamped = valueDeg !== deg;
  const violationDeg = clamped ? deg - valueDeg : 0;
  return { joint, inputDeg: deg, valueDeg, clamped, violationDeg, unknownJoint: false };
}

// Check a set of joint angles { elbow, knee, wrist, ankle, ... } (deg).
// Returns { ok, violations: [{joint, inputDeg, limitDeg, overDeg}],
//   clamped: {joint: valueDeg}, unknown: [joint names] }.
// `ok` is false when ANY known joint is outside its range.
export function checkJointAngles(angles) {
  const violations = [];
  const clamped = {};
  const unknown = [];
  for (const [joint, deg] of Object.entries(angles || {})) {
    const r = clampJointAngle(joint, deg);
    clamped[joint] = r.valueDeg;
    if (r.unknownJoint) { unknown.push(joint); continue; }
    if (r.clamped) {
      violations.push({
        joint,
        inputDeg: deg,
        limitDeg: r.violationDeg > 0 ? JOINT_LIMITS[joint].max : JOINT_LIMITS[joint].min,
        overDeg: r.violationDeg,
      });
    }
  }
  return { ok: violations.length === 0, violations, clamped, unknown };
}

// Compare a flexion range actually OBSERVED in real motion (e.g. across
// all frames of a clip) against the table. Returns
// { joint, table: {min, max}, observed: {min, max},
//   withinTable, exceededByDeg }.
// exceededByDeg > 0 means the real motion CONTRADICTS the table — the
// table must be re-examined, not the measurement hidden.
export function checkMeasuredRange(joint, observedMin, observedMax) {
  const lim = JOINT_LIMITS[joint];
  if (!lim) return { joint, table: null, observed: { min: observedMin, max: observedMax }, withinTable: false, exceededByDeg: null, unknownJoint: true };
  const overMax = observedMax - lim.max;
  const underMin = lim.min - observedMin;
  const exceededByDeg = Math.max(overMax, underMin, 0);
  return {
    joint,
    table: { min: lim.min, max: lim.max },
    observed: { min: observedMin, max: observedMax },
    withinTable: exceededByDeg === 0,
    exceededByDeg,
    unknownJoint: false,
  };
}

// ---------- signed flexion from three joint positions ----------
// a, b, c: [x, y, z] positions of (parent joint, hinge joint, child end)
// in the same world frame; facing: body-forward unit-ish vector (e.g.
// [0, 0, 1] for a +z-facing rig). Returns the signed flexion in degrees:
//   0 = straight; positive = the distal segment rotated toward facing
//   from the straight line; negative = rotated away (hyperextension).
// The hinge axis is normalize(cross(distalDir, facing)) — the same
// definition as hingeAxisCheck in js/autorig-armaxis.js (read-only).
// Degenerate when the distal segment points along facing (|cross| ~ 0):
// then the sign is undefined and the unsigned flexion is returned.
function vsub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function vdot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function vcross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function vlen(a) { return Math.hypot(a[0], a[1], a[2]); }
function vnorm(a) { const l = vlen(a); return l < 1e-12 ? [0, 0, 0] : [a[0] / l, a[1] / l, a[2] / l]; }

export function signedFlexionDeg(a, b, c, facing = [0, 0, 1]) {
  const u = vnorm(vsub(a, b)); // joint -> parent
  const v = vnorm(vsub(c, b)); // joint -> child (distal direction)
  if (vlen(u) < 1e-12 || vlen(v) < 1e-12) return 0;
  const cosA = Math.max(-1, Math.min(1, vdot(u, v)));
  const unsignedFlex = 180 - (Math.acos(cosA) * 180) / Math.PI;
  if (unsignedFlex < 1e-9) return 0;
  const axis = vnorm(vcross(v, facing));
  if (vlen(axis) < 1e-12) return unsignedFlex; // distal along facing: sign undefined
  // Signed angle from u to v about the hinge axis. For a hanging limb
  // bending toward facing this angle is NEGATIVE (verified numerically),
  // so the flexion sign is flipped: positive = toward facing.
  const ang = Math.atan2(vdot(vcross(u, v), axis), vdot(u, v));
  return -Math.sign(ang) * unsignedFlex;
}
