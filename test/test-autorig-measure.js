// test-autorig-measure.js — tests for js/autorig-measure.js (landmark
// measurement for Auto Rig Pro Gen AI: rig WITHOUT guessing bones).
//
// Synthetic meshes are built from code with KNOWN landmarks (capsule /
// sphere / ellipsoid surface samples): a chibi human (1.0 m), a standard
// human (1.8 m) in T-pose / A-pose / arms-down, a bent-elbow + bent-knee
// human, and a quadruped wolf. Every measured landmark must land within
// 20 mm of its known position; landmarks that cannot be measured must be
// flagged fallback-ratio (method + confidence <= 0.5 + unmeasured[] +
// warnings[]), never silently guessed. Z-up input must measure identically
// to Y-up; empty / degenerate input must throw a clear error, not crash
// and not invent numbers.
//
// The arm-direction extension (facing / armBend / armSwing) is checked in
// sections 1, 3-5, 8, 10 and 11: a bent-arm mesh must measure the fold
// direction (down-forward on this mesh), a straight arm must be
// 'straight-rest', a mesh with nose + chest bump must measure facing +Z,
// and a symmetric blob must fall back. The nose/chest-bump mesh is used
// ONLY for the facing checks — it shifts headCenter/chestCenter, so it
// never feeds the landmark-accuracy checks.
//
// Run: node test/test-autorig-measure.js — writes test/test-autorig-measure.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { measureLandmarks, LANDMARK_ROLES } from '../js/autorig-measure.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-autorig-measure.json');
let pass = 0, fail = 0;
const failures = [];
const measuredErrors = {}; // role -> worst error in mm (measured landmarks only)
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
function checkLandmark(result, role, truth, tolM = 0.02) {
  const lm = result.landmarks[role];
  if (!lm) return check(`${role} exists`, false, 'missing from landmarks');
  const err = dist(lm.pos, truth);
  if (lm.method === 'measured') {
    measuredErrors[role] = Math.max(measuredErrors[role] || 0, err * 1000);
  }
  return check(`${role} within ${tolM * 1000} mm (err ${(err * 1000).toFixed(1)} mm, ${lm.method})`,
    err <= tolM, `got [${lm.pos.map((v) => v.toFixed(3)).join(', ')}] want [${truth.map((v) => v.toFixed(3)).join(', ')}]`);
}
function checkFallback(result, role) {
  const lm = result.landmarks[role];
  const flagged = lm && lm.method === 'fallback-ratio' && lm.confidence <= 0.5
    && result.unmeasured.includes(role)
    && result.warnings.some((w) => w.code === `FALLBACK_${role.toUpperCase()}`);
  return check(`${role} flagged as fallback-ratio (conf ${lm ? lm.confidence : '?'}, unmeasured + warning)`, !!flagged,
    lm ? `method=${lm.method} conf=${lm.confidence}` : 'missing');
}

// ---------------------------------------------------------------------------
// synthetic mesh builders (surface point clouds, known landmarks)
// ---------------------------------------------------------------------------
function fibSphere(center, r, n) {
  const pts = [];
  const ga = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (i / (n - 1)) * 2;
    const rad = Math.sqrt(Math.max(0, 1 - y * y));
    const th = ga * i;
    pts.push([center[0] + r * Math.cos(th) * rad, center[1] + r * y, center[2] + r * Math.sin(th) * rad]);
  }
  return pts;
}
function capsule(a, b, r, nAround = 20, nAlong = 24) {
  const pts = [];
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len = Math.hypot(...d);
  if (!(len > 1e-9)) return fibSphere(a, r, 120); // zero-length segment = ball
  const u = d.map((v) => v / len);
  // orthonormal basis perpendicular to u
  const w = Math.abs(u[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const e1 = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
  const e1n = Math.hypot(...e1);
  const e1u = e1.map((v) => v / e1n);
  const e2 = [u[1] * e1u[2] - u[2] * e1u[1], u[2] * e1u[0] - u[0] * e1u[2], u[0] * e1u[1] - u[1] * e1u[0]];
  const ring = (c, rad, k) => {
    for (let j = 0; j < nAround; j++) {
      const th = (j / nAround) * 2 * Math.PI;
      pts.push([c[0] + rad * (Math.cos(th) * e1u[0] + Math.sin(th) * e2[0]),
        c[1] + rad * (Math.cos(th) * e1u[1] + Math.sin(th) * e2[1]),
        c[2] + rad * (Math.cos(th) * e1u[2] + Math.sin(th) * e2[2])]);
    }
  };
  for (let i = 0; i <= nAlong; i++) {
    const t = i / nAlong;
    ring([a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t], r, i);
  }
  // hemisphere caps
  for (const [c, sgn] of [[a, -1], [b, 1]]) {
    for (let i = 1; i <= 5; i++) {
      const phi = (i / 6) * (Math.PI / 2);
      const rr = r * Math.cos(phi), off = r * Math.sin(phi) * sgn;
      ring([c[0] + u[0] * off, c[1] + u[1] * off, c[2] + u[2] * off], rr, i);
    }
  }
  return pts;
}
function ellipsoid(center, rx, ry, rz, n) {
  return fibSphere([0, 0, 0], 1, n).map(([x, y, z]) => [center[0] + x * rx, center[1] + y * ry, center[2] + z * rz]);
}
// Open cylinder (rings only, flat ends, no hemisphere caps): the torso.
// A capped capsule would dome up over the shoulders into the neck band and
// corrupt the narrowest-cross-section neck scan.
function cylinder(a, b, r, nAround = 24, nAlong = 20) {
  const pts = [];
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len = Math.hypot(...d);
  const u = d.map((v) => v / len);
  const w = Math.abs(u[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const e1 = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
  const e1n = Math.hypot(...e1);
  const e1u = e1.map((v) => v / e1n);
  const e2 = [u[1] * e1u[2] - u[2] * e1u[1], u[2] * e1u[0] - u[0] * e1u[2], u[0] * e1u[1] - u[1] * e1u[0]];
  for (let i = 0; i <= nAlong; i++) {
    const t = i / nAlong;
    const c = [a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t];
    for (let j = 0; j < nAround; j++) {
      const th = (j / nAround) * 2 * Math.PI;
      pts.push([c[0] + r * (Math.cos(th) * e1u[0] + Math.sin(th) * e2[0]),
        c[1] + r * (Math.cos(th) * e1u[1] + Math.sin(th) * e2[1]),
        c[2] + r * (Math.cos(th) * e1u[2] + Math.sin(th) * e2[2])]);
    }
  }
  return pts;
}
const flat = (pts) => Float32Array.from(pts.flat());

// Human builder. Arm angle is measured below the horizontal (T=0, A=45,
// arms-down=80). Truth landmarks follow the documented measurement
// definitions: neck = mid-neck, elbow/knee = segment midpoints for straight
// limbs (upper arm ~= forearm, thigh ~= calf), chestCenter = centre of the
// [0.62H, 0.74H] torso band (torso is a constant-radius capsule, so the band
// centroid is exactly the band centre), spine = band centroids.
function buildHuman({
  H = 1.8, headR = 0.08, shoulderYF = 0.78, shoulderXF = 0.11, hipYF = 0.52,
  hipXF = 0.06, armLenF = 0.29, legR = 0.04, armR = 0.03, torsoR = 0.11,
  armAngleDeg = 0, bendElbow = false, bendKnee = false, withArms = true,
  withLegs = ['L', 'R'], nose = false, chestBump = false,
} = {}) {
  const F = (f) => f * H;
  const shoulderY = F(shoulderYF), hipY = F(hipYF), ankleY = F(0.06);
  const headCenterY = H - F(headR);
  const chinY = headCenterY - F(headR);
  const neckY = (shoulderY + chinY) / 2;
  const kneeY = (hipY + ankleY) / 2;
  const pts = [];
  const truth = {};
  pts.push(...fibSphere([0, headCenterY, 0], F(headR), 900));
  pts.push(...capsule([0, shoulderY, 0], [0, chinY, 0], F(0.035)));
  pts.push(...cylinder([0, hipY, 0], [0, shoulderY, 0], F(torsoR)));
  pts.push(...ellipsoid([0, hipY, 0], F(hipXF + legR), F(0.05), F(0.07), 500));
  // Front protrusions (nose + chest bump) — ONLY for the facing tests
  // (section 11). They shift headCenter/chestCenter slightly, so a mesh
  // built with them must never be used for the landmark-accuracy checks.
  if (nose) pts.push(...fibSphere([0, headCenterY - F(0.02), F(0.13)], F(0.06), 200));
  if (chestBump) pts.push(...fibSphere([0, F(0.68), F(0.15)], F(0.08), 260));
  truth.headTop = [0, H, 0];
  truth.headCenter = [0, headCenterY, 0];
  truth.neck = [0, neckY, 0];
  truth.pelvisCenter = [0, hipY, 0];
  truth.chestCenter = [0, F(0.68), 0];
  truth.spine = [0.15, 0.40, 0.65, 0.90].map((t) => [0, hipY + t * (neckY - hipY), 0]);

  const ang = (armAngleDeg * Math.PI) / 180;
  const dirFor = (side) => [side * Math.cos(ang), -Math.sin(ang), 0];
  for (const side of [1, -1]) {
    const sL = side > 0 ? 'L' : 'R';
    const S = [side * F(shoulderXF), shoulderY, 0];
    truth[`shoulder${sL}`] = [...S];
    if (!withArms) continue;
    const dir = dirFor(side);
    const half = (armLenF / 2) * H;
    let E = [S[0] + dir[0] * half, S[1] + dir[1] * half, S[2] + dir[2] * half];
    let W;
    if (bendElbow) {
      E = [E[0], E[1], E[2] + F(0.04)]; // elbow pushed forward
      const dir2 = [dir[0] * 0.55, dir[1] * 0.55 - 0.65, 0.35];
      const dl = Math.hypot(...dir2);
      const d2 = dir2.map((v) => v / dl);
      W = [E[0] + d2[0] * half, E[1] + d2[1] * half, E[2] + d2[2] * half];
    } else {
      W = [S[0] + dir[0] * armLenF * H, S[1] + dir[1] * armLenF * H, S[2] + dir[2] * armLenF * H];
    }
    truth[`elbow${sL}`] = [...E];
    truth[`wrist${sL}`] = [...W];
    pts.push(...capsule(S, E, F(armR)));
    pts.push(...capsule(E, W, F(armR * 0.9)));
    // Hand: sphere whose far tip is exactly 0.08H past the wrist along the
    // forearm direction (the module's documented hand allowance).
    const foreDir = [W[0] - E[0], W[1] - E[1], W[2] - E[2]];
    const fl = Math.hypot(...foreDir);
    const fd = foreDir.map((v) => v / fl);
    const handC = [W[0] + fd[0] * F(0.05), W[1] + fd[1] * F(0.05), W[2] + fd[2] * F(0.05)];
    pts.push(...fibSphere(handC, F(0.028), 260));
  }
  for (const side of [1, -1]) {
    const sL = side > 0 ? 'L' : 'R';
    if (!withLegs.includes(sL)) continue;
    const hip = [side * F(hipXF), hipY, 0];
    let knee = [side * F(hipXF), kneeY, 0];
    let ankle = [side * F(hipXF), ankleY, 0];
    if (bendKnee) {
      knee = [knee[0], knee[1], knee[2] + F(0.04)];
      ankle = [side * F(hipXF), ankleY, F(0.02)];
    }
    truth[`hip${sL}`] = [...hip];
    truth[`knee${sL}`] = [...knee];
    truth[`ankle${sL}`] = [...ankle];
    pts.push(...capsule(hip, knee, F(legR)));
    pts.push(...capsule(knee, ankle, F(legR * 0.9)));
    pts.push(...ellipsoid([side * F(hipXF), ankleY - F(0.02), F(0.05)], F(0.03), F(0.025), F(0.06), 260));
  }
  return normalizeMesh(pts, truth);
}

// Shift a built mesh so its lowest vertex is at y=0 and shift every truth
// landmark by the same amount; H is the true bbox height (the nominal H
// minus the foot thickness below the ankle joint).
function normalizeMesh(pts, truth) {
  let minY = Infinity, maxY = -Infinity;
  for (const p of pts) { if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1]; }
  for (const p of pts) p[1] -= minY;
  for (const v of Object.values(truth)) {
    if (Array.isArray(v) && typeof v[0] === 'number') v[1] -= minY;
    else if (Array.isArray(v)) for (const q of v) q[1] -= minY;
  }
  return { positions: flat(pts), indices: null, truth, H: maxY - minY };
}

function buildWolf() {
  // Body along X (length 1.48 incl. head/tail), height 0.85. Front = +X.
  const H = 0.85;
  const pts = [];
  const truth = {};
  pts.push(...ellipsoid([0, 0.55, 0], 0.45, 0.22, 0.20, 1400)); // torso
  pts.push(...capsule([0.45, 0.58, 0], [0.58, 0.68, 0], 0.07)); // neck
  pts.push(...fibSphere([0.62, 0.72, 0], 0.11, 700)); // head
  pts.push(...capsule([-0.42, 0.58, 0], [-0.70, 0.48, 0], 0.045)); // tail
  truth.headTop = [0.62, 0.83, 0];
  truth.headCenter = [0.62, 0.72, 0];
  truth.neck = [0.515, 0.63, 0];
  truth.tailBase = [-0.42, 0.58, 0];
  // Legs: front x=0.38, hind x=-0.38; left = -Z when facing +X.
  const legs = [
    ['FL', 0.38, -0.12, 'shoulderL', 'elbowL', 'wristL'],
    ['FR', 0.38, 0.12, 'shoulderR', 'elbowR', 'wristR'],
    ['HL', -0.38, -0.12, 'hipL', 'kneeL', 'ankleL'],
    ['HR', -0.38, 0.12, 'hipR', 'kneeR', 'ankleR'],
  ];
  for (const [, lx, lz, topR, midR, pawR] of legs) {
    const top = [lx, 0.45, lz];
    const mid = [lx, 0.245, lz];
    const paw = [lx, 0.03, lz];
    truth[topR] = [...top];
    truth[midR] = [...mid];
    truth[pawR] = [...paw];
    pts.push(...capsule(top, mid, 0.05));
    pts.push(...capsule(mid, paw, 0.045));
    pts.push(...fibSphere(paw, 0.04, 200));
  }
  truth.pelvisCenter = [(-0.38 + -0.38) / 2, 0.45, 0];
  truth.chestCenter = [0.38 - 0.05 * 1.48, 0.55, 0];
  truth.spine = [0.15, 0.40, 0.65, 0.90].map((t) => [-0.38 + t * (0.38 - -0.38), 0.55, 0]);
  return normalizeMesh(pts, truth);
}

// Symmetric blob: torso ellipsoid + head sphere, no limbs, no feet, no
// front/back asymmetry at all. Facing must fall back (nothing to measure),
// and the missing limbs must fall back, never crash.
function buildBlob() {
  const pts = [];
  pts.push(...ellipsoid([0, 0.5, 0], 0.15, 0.3, 0.15, 800)); // torso
  pts.push(...fibSphere([0, 0.85, 0], 0.12, 400)); // head
  const truth = { headTop: [0, 0.97, 0], headCenter: [0, 0.85, 0] };
  return normalizeMesh(pts, truth);
}

function zUp(positions) {
  // Y-up (x, y, z) -> Z-up (x, -z, y): up axis becomes Z.
  const out = new Float32Array(positions.length);
  for (let i = 0; i + 2 < positions.length; i += 3) {
    out[i] = positions[i]; out[i + 1] = -positions[i + 2]; out[i + 2] = positions[i + 1];
  }
  return out;
}

// ---------------------------------------------------------------------------
// 1) standard human 1.8 m, T-pose
// ---------------------------------------------------------------------------
const std = buildHuman({ H: 1.8, armAngleDeg: 0 });
const rStd = measureLandmarks({ positions: std.positions, indices: null });
check('std: height matches bbox height', Math.abs(rStd.height - std.H) < 0.005, `height=${rStd.height} meshH=${std.H}`);
check('std: up is y', rStd.up === 'y', `up=${rStd.up}`);
check('std: form measured, standard family', rStd.form.id.startsWith('standard') && rStd.form.method === 'measured',
  `form=${rStd.form.id} method=${rStd.form.method} conf=${rStd.form.confidence}`);
check('std: no fallback landmarks', rStd.unmeasured.length === 0, `unmeasured=${JSON.stringify(rStd.unmeasured)}`);
for (const role of ['headTop', 'headCenter', 'neck', 'shoulderL', 'shoulderR', 'elbowL', 'elbowR',
  'wristL', 'wristR', 'pelvisCenter', 'hipL', 'hipR', 'kneeL', 'kneeR', 'ankleL', 'ankleR', 'chestCenter']) {
  checkLandmark(rStd, role, std.truth[role]);
}
{
  const errs = std.truth.spine.map((t, i) => dist(rStd.landmarks.spine[i].pos, t));
  check('std: spine points within 20 mm', errs.every((e) => e <= 0.02),
    `errs=${errs.map((e) => (e * 1000).toFixed(1)).join(', ')} mm`);
  check('std: spine entries are measured', rStd.landmarks.spine.every((s) => s.method === 'measured'));
  const m = rStd.measurements;
  const t = std.truth;
  check('std: upperArmL matches truth', Math.abs(m.upperArmL - dist(t.shoulderL, t.elbowL)) < 0.02, `upperArmL=${m.upperArmL}`);
  check('std: thighL matches truth', Math.abs(m.thighL - dist(t.hipL, t.kneeL)) < 0.02, `thighL=${m.thighL}`);
  check('std: shoulderWidth matches truth', Math.abs(m.shoulderWidth - dist(t.shoulderL, t.shoulderR)) < 0.02, `shoulderWidth=${m.shoulderWidth}`);
  check('std: headHeight matches truth (2x head radius)', Math.abs(m.headHeight - 2 * dist(t.headTop, t.headCenter)) < 0.02, `headHeight=${m.headHeight}`);
}
// --- extension: facing / armBend / armSwing. The standard mesh is
// symmetric front/back except for the feet, so the foot cue alone (weight
// 0.7) cannot reach the 1.0 threshold: facing falls back to +Z, and the
// swing axes follow from that fallback facing.
check('std: facing falls back to +Z (only the foot cue votes)',
  rStd.facing.method === 'fallback-ratio' && rStd.facing.vec[2] === 1 && rStd.facing.confidence <= 0.5,
  `facing=${JSON.stringify(rStd.facing)}`);
for (const sL of ['L', 'R']) {
  check(`std: armBend${sL} straight-rest, dir null, small angle`,
    rStd[`armBend${sL}`].method === 'straight-rest' && rStd[`armBend${sL}`].dir === null
    && rStd[`armBend${sL}`].angleDeg < 5,
    `armBend${sL}=${JSON.stringify(rStd[`armBend${sL}`])}`);
  check(`std: armSwing${sL} is +/-Y (T-pose arm, facing +Z), fallback (facing guessed)`,
    rStd[`armSwing${sL}`] && rStd[`armSwing${sL}`].method === 'fallback-ratio'
    && Math.abs(Math.abs(rStd[`armSwing${sL}`].axis[1]) - 1) < 0.05,
    `armSwing${sL}=${JSON.stringify(rStd[`armSwing${sL}`])}`);
}

// ---------------------------------------------------------------------------
// 2) chibi 1.0 m, A-pose — form must detect as chibi, landmarks within 20 mm
// ---------------------------------------------------------------------------
const chibi = buildHuman({ H: 1.0, headR: 0.125, shoulderYF: 0.74, hipYF: 0.48, armLenF: 0.24, armAngleDeg: 45 });
const rChibi = measureLandmarks({ positions: chibi.positions, indices: null });
check('chibi: height matches bbox height', Math.abs(rChibi.height - chibi.H) < 0.005, `height=${rChibi.height} meshH=${chibi.H}`);
check('chibi: form measured, chibi family', rChibi.form.id.startsWith('chibi') && rChibi.form.method === 'measured',
  `form=${rChibi.form.id} method=${rChibi.form.method}`);
check('chibi: no fallback landmarks', rChibi.unmeasured.length === 0, `unmeasured=${JSON.stringify(rChibi.unmeasured)}`);
for (const role of ['headTop', 'headCenter', 'neck', 'shoulderL', 'shoulderR', 'elbowL', 'elbowR',
  'wristL', 'wristR', 'pelvisCenter', 'hipL', 'hipR', 'kneeL', 'kneeR', 'ankleL', 'ankleR', 'chestCenter']) {
  checkLandmark(rChibi, role, chibi.truth[role]);
}
{
  const errs = chibi.truth.spine.map((t, i) => dist(rChibi.landmarks.spine[i].pos, t));
  check('chibi: spine points within 20 mm', errs.every((e) => e <= 0.02),
    `errs=${errs.map((e) => (e * 1000).toFixed(1)).join(', ')} mm`);
}
// --- extension: A-pose arm is straight at rest; facing falls back (+Z).
for (const sL of ['L', 'R']) {
  check(`chibi: armBend${sL} straight-rest, dir null, small angle`,
    rChibi[`armBend${sL}`].method === 'straight-rest' && rChibi[`armBend${sL}`].dir === null
    && rChibi[`armBend${sL}`].angleDeg < 5,
    `armBend${sL}=${JSON.stringify(rChibi[`armBend${sL}`])}`);
  check(`chibi: armSwing${sL} present, fallback-ratio (facing guessed)`,
    rChibi[`armSwing${sL}`] && rChibi[`armSwing${sL}`].method === 'fallback-ratio'
    && Math.abs(Math.hypot(...rChibi[`armSwing${sL}`].axis) - 1) < 0.01,
    `armSwing${sL}=${JSON.stringify(rChibi[`armSwing${sL}`])}`);
}

// ---------------------------------------------------------------------------
// 3) arms-down 1.8 m — rest pose must not break the arm trace
// ---------------------------------------------------------------------------
const down = buildHuman({ H: 1.8, armAngleDeg: 80 });
const rDown = measureLandmarks({ positions: down.positions, indices: null });
check('arms-down: no fallback landmarks', rDown.unmeasured.length === 0, `unmeasured=${JSON.stringify(rDown.unmeasured)}`);
for (const role of ['shoulderL', 'shoulderR', 'elbowL', 'elbowR', 'wristL', 'wristR', 'neck', 'headTop']) {
  checkLandmark(rDown, role, down.truth[role]);
}
// --- extension: hanging arm (nearly vertical), facing falls back +Z, so the
// swing axis is nearly +/-X (cross(+Z, hanging arm) ~ +/-X).
for (const sL of ['L', 'R']) {
  check(`arms-down: armBend${sL} straight-rest, dir null`,
    rDown[`armBend${sL}`].method === 'straight-rest' && rDown[`armBend${sL}`].dir === null
    && rDown[`armBend${sL}`].angleDeg < 5,
    `armBend${sL}=${JSON.stringify(rDown[`armBend${sL}`])}`);
  check(`arms-down: armSwing${sL} axis is +/-X (hanging arm, facing +Z)`,
    rDown[`armSwing${sL}`] && Math.abs(Math.abs(rDown[`armSwing${sL}`].axis[0]) - 1) < 0.1,
    `armSwing${sL}=${JSON.stringify(rDown[`armSwing${sL}`])}`);
}

// ---------------------------------------------------------------------------
// 4) bent elbow + bent knee — bend point, not the straight midpoint
// ---------------------------------------------------------------------------
const bent = buildHuman({ H: 1.8, armAngleDeg: 20, bendElbow: true, bendKnee: true });
const rBent = measureLandmarks({ positions: bent.positions, indices: null });
checkLandmark(rBent, 'elbowL', bent.truth.elbowL);
checkLandmark(rBent, 'elbowR', bent.truth.elbowR);
checkLandmark(rBent, 'kneeL', bent.truth.kneeL);
checkLandmark(rBent, 'kneeR', bent.truth.kneeR);
checkLandmark(rBent, 'wristL', bent.truth.wristL);
checkLandmark(rBent, 'wristR', bent.truth.wristR);
check('bent: elbow detail mentions bend', /bend/.test(rBent.landmarks.elbowL.detail), rBent.landmarks.elbowL.detail);
check('bent: knee detail mentions bend', /bend/.test(rBent.landmarks.kneeL.detail), rBent.landmarks.kneeL.detail);
// --- extension: the forearm is bent down (by the -0.65 y-component) and
// forward (by the +0.35 z-component), so armBend.dir must point
// down-forward: dir[2] > 0 (forward) and dir[1] < -0.5 (mostly downward).
// The angle is the upper-arm/forearm angle (~37 deg on this mesh).
for (const sL of ['L', 'R']) {
  const b = rBent[`armBend${sL}`];
  check(`bent: armBend${sL} measured, bend angle > 5 deg`,
    b.method === 'measured' && b.angleDeg > 5 && b.angleDeg < 90,
    `armBend${sL}=${JSON.stringify(b)}`);
  check(`bent: armBend${sL} dir is a unit vector folding down-forward`,
    b.dir && Math.abs(Math.hypot(...b.dir) - 1) < 0.01 && b.dir[2] > 0 && b.dir[1] < -0.5,
    `dir=${JSON.stringify(b.dir)}`);
  check(`bent: armSwing${sL} axis is mostly Y`,
    rBent[`armSwing${sL}`] && Math.abs(rBent[`armSwing${sL}`].axis[1]) > 0.8,
    `armSwing${sL}=${JSON.stringify(rBent[`armSwing${sL}`])}`);
}
check('bent: armBendL/R dirs mirror in x (left/right symmetry)',
  Math.abs(rBent.armBendL.dir[0] + rBent.armBendR.dir[0]) < 0.05
  && Math.abs(rBent.armBendL.dir[1] - rBent.armBendR.dir[1]) < 0.05
  && Math.abs(rBent.armBendL.dir[2] - rBent.armBendR.dir[2]) < 0.05,
  `L=${JSON.stringify(rBent.armBendL.dir)} R=${JSON.stringify(rBent.armBendR.dir)}`);

// ---------------------------------------------------------------------------
// 5) quadruped wolf — 4 legs, head at the front, tail base
// ---------------------------------------------------------------------------
const wolf = buildWolf();
const rWolf = measureLandmarks({ positions: wolf.positions, indices: null });
check('wolf: form measured quadruped', rWolf.form.id === 'quadruped' && rWolf.form.method === 'measured',
  `form=${rWolf.form.id} method=${rWolf.form.method} kind=${rWolf.form.kind}`);
check('wolf: up is y', rWolf.up === 'y', `up=${rWolf.up}`);
for (const role of ['headTop', 'headCenter', 'neck', 'shoulderL', 'shoulderR', 'elbowL', 'elbowR',
  'wristL', 'wristR', 'pelvisCenter', 'hipL', 'hipR', 'kneeL', 'kneeR', 'ankleL', 'ankleR', 'chestCenter']) {
  checkLandmark(rWolf, role, wolf.truth[role]);
}
{
  const errs = wolf.truth.spine.map((t, i) => dist(rWolf.landmarks.spine[i].pos, t));
  check('wolf: spine points within 20 mm', errs.every((e) => e <= 0.02),
    `errs=${errs.map((e) => (e * 1000).toFixed(1)).join(', ')} mm`);
  const tb = rWolf.landmarks.tailBase;
  check('wolf: tailBase measured near the tail root (<= 80 mm)',
    tb && tb.method === 'measured' && dist(tb.pos, wolf.truth.tailBase) <= 0.08,
    tb ? `err=${(dist(tb.pos, wolf.truth.tailBase) * 1000).toFixed(1)} mm method=${tb.method}` : 'missing');
  check('wolf: front legs are shoulders, hind legs are hips',
    rWolf.landmarks.shoulderL.pos[0] > 0 && rWolf.landmarks.hipL.pos[0] < 0,
    `shoulderL.x=${rWolf.landmarks.shoulderL.pos[0].toFixed(2)} hipL.x=${rWolf.landmarks.hipL.pos[0].toFixed(2)}`);
}
// --- extension: the wolf faces +X (head end of the long body axis);
// the front legs hang straight down, so armBend is straight-rest and
// armSwing is -Z (facing +X x leg -Y = -Z), measured.
check('wolf: facing is measured along +X (head end)',
  rWolf.facing.method === 'measured' && Math.abs(rWolf.facing.vec[0] - 1) < 0.05 && rWolf.facing.confidence >= 0.7,
  `facing=${JSON.stringify(rWolf.facing)}`);
for (const sL of ['L', 'R']) {
  check(`wolf: armBend${sL} straight-rest (front legs straight), dir null`,
    rWolf[`armBend${sL}`].method === 'straight-rest' && rWolf[`armBend${sL}`].dir === null
    && rWolf[`armBend${sL}`].angleDeg < 5,
    `armBend${sL}=${JSON.stringify(rWolf[`armBend${sL}`])}`);
  check(`wolf: armSwing${sL} is -Z, measured`,
    rWolf[`armSwing${sL}`] && rWolf[`armSwing${sL}`].method === 'measured' && rWolf[`armSwing${sL}`].axis[2] < -0.95,
    `armSwing${sL}=${JSON.stringify(rWolf[`armSwing${sL}`])}`);
}

// ---------------------------------------------------------------------------
// 6) Z-up input (same standard mesh, axes permuted) measures identically
// ---------------------------------------------------------------------------
const rZ = measureLandmarks({ positions: zUp(std.positions), indices: null });
check('z-up: detected up is z', rZ.up === 'z', `up=${rZ.up}`);
check('z-up: height matches bbox height', Math.abs(rZ.height - std.H) < 0.005, `height=${rZ.height}`);
check('z-up: form still standard family', rZ.form.id.startsWith('standard'), `form=${rZ.form.id}`);
for (const role of ['headTop', 'neck', 'shoulderL', 'elbowL', 'wristL', 'hipL', 'kneeL', 'ankleL', 'pelvisCenter']) {
  checkLandmark(rZ, role, std.truth[role]);
}
const rZ2 = measureLandmarks({ positions: zUp(std.positions), indices: null, up: 'z' });
check('z-up explicit: headTop within 20 mm', dist(rZ2.landmarks.headTop.pos, std.truth.headTop) <= 0.02);

// ---------------------------------------------------------------------------
// 7) fallback: right leg missing — right-leg landmarks flagged, left measured
// ---------------------------------------------------------------------------
const oneLeg = buildHuman({ H: 1.8, armAngleDeg: 0, withLegs: ['L'] });
const rOneLeg = measureLandmarks({ positions: oneLeg.positions, indices: null });
for (const role of ['hipR', 'kneeR', 'ankleR']) checkFallback(rOneLeg, role);
for (const role of ['hipL', 'kneeL', 'ankleL']) {
  check(`one-leg: ${role} still measured`, rOneLeg.landmarks[role].method === 'measured');
  checkLandmark(rOneLeg, role, oneLeg.truth[role]);
}
check('one-leg: pelvisCenter is fallback (one hip guessed)',
  rOneLeg.landmarks.pelvisCenter.method === 'fallback-ratio'
  && rOneLeg.unmeasured.includes('pelvisCenter'));

// ---------------------------------------------------------------------------
// 8) fallback: no arms — arm landmarks flagged, head/legs still measured
// ---------------------------------------------------------------------------
const noArms = buildHuman({ H: 1.8, armAngleDeg: 0, withArms: false });
const rNoArms = measureLandmarks({ positions: noArms.positions, indices: null });
for (const role of ['elbowL', 'elbowR', 'wristL', 'wristR']) checkFallback(rNoArms, role);
check('no-arms: headTop still measured', rNoArms.landmarks.headTop.method === 'measured');
checkLandmark(rNoArms, 'headTop', noArms.truth.headTop);
check('no-arms: fallback wrist is a ratio guess near the body, not a wild number',
  Math.abs(rNoArms.landmarks.wristL.pos[1] - 0.49 * noArms.H) < 0.02
  && rNoArms.landmarks.wristL.confidence <= 0.5);
// --- extension: armBend is a flagged fallback (dir null, angle 0), and
// armSwing is OMITTED entirely (the arm direction cannot be measured, so
// no axis is guessed) with an ARM_SWING_UNMEASURED warning.
for (const sL of ['L', 'R']) {
  const b = rNoArms[`armBend${sL}`];
  check(`no-arms: armBend${sL} flagged as fallback-ratio (dir null, angle 0, unmeasured + warning)`,
    b && b.method === 'fallback-ratio' && b.confidence <= 0.5 && b.dir === null && b.angleDeg === 0
    && rNoArms.unmeasured.includes(`armBend${sL}`)
    && rNoArms.warnings.some((w) => w.code === `FALLBACK_ARMBEND${sL}`),
    `armBend${sL}=${JSON.stringify(b)}`);
  check(`no-arms: armSwing${sL} omitted (arm direction unmeasurable, not guessed)`,
    !(`armSwing${sL}` in rNoArms),
    `keys=${Object.keys(rNoArms).join(',')}`);
}
check('no-arms: ARM_SWING_UNMEASURED warning present',
  rNoArms.warnings.some((w) => w.code === 'ARM_SWING_UNMEASURED'),
  `warnings=${rNoArms.warnings.map((w) => w.code).join(',')}`);

// ---------------------------------------------------------------------------
// 9) degenerate / empty input throws a clear error (no crash, no fake numbers)
// ---------------------------------------------------------------------------
function throwsClear(name, fn) {
  let err = null;
  try { fn(); } catch (e) { err = e; }
  return check(`${name} throws a clear error`, err instanceof Error && /measureLandmarks: [A-Z_]+: /.test(err.message),
    err ? err.message : 'did NOT throw');
}
throwsClear('empty positions', () => measureLandmarks({ positions: [], indices: null }));
throwsClear('missing positions', () => measureLandmarks({ indices: null }));
throwsClear('null input', () => measureLandmarks(null));
throwsClear('too few vertices', () => measureLandmarks({ positions: [0, 0, 0, 1, 0, 0], indices: null }));
throwsClear('length not multiple of 3', () => measureLandmarks({ positions: [0, 0, 0, 1], indices: null }));
throwsClear('NaN vertex', () => {
  const p = Float32Array.from(std.positions); p[0] = NaN;
  measureLandmarks({ positions: p, indices: null });
});
throwsClear('degenerate (all vertices coincide)', () => {
  const p = new Float32Array(60).fill(0.5);
  measureLandmarks({ positions: p, indices: null });
});
throwsClear('bad up value', () => measureLandmarks({ positions: std.positions, indices: null, up: 'x' }));
throwsClear('bad height value', () => measureLandmarks({ positions: std.positions, indices: null, height: -1 }));

// ---------------------------------------------------------------------------
// 10) contract shape + no Vietnamese strings in the module source
// ---------------------------------------------------------------------------
check('contract: all LANDMARK_ROLES present', LANDMARK_ROLES.every((r) => r in rStd.landmarks),
  `missing=${LANDMARK_ROLES.filter((r) => !(r in rStd.landmarks)).join(',')}`);
check('contract: form/height/up/bbox/landmarks/measurements/warnings/unmeasured present',
  ['form', 'height', 'up', 'bbox', 'landmarks', 'measurements', 'warnings', 'unmeasured'].every((k) => k in rStd));
check('contract: landmark fields are pos/confidence/method/detail',
  Object.values(rStd.landmarks).filter((lm) => !Array.isArray(lm)).every((lm) =>
    Array.isArray(lm.pos) && lm.pos.length === 3 && typeof lm.confidence === 'number'
    && (lm.method === 'measured' || lm.method === 'fallback-ratio') && typeof lm.detail === 'string'));
check('contract: spine entries are {pos, confidence, method}',
  rStd.landmarks.spine.every((s) => Array.isArray(s.pos) && typeof s.confidence === 'number' && typeof s.method === 'string'));
check('contract: measurements are numbers', Object.values(rStd.measurements).every((v) => typeof v === 'number' && Number.isFinite(v)));
check('contract: warnings are {code, message}', rStd.warnings.every((w) => typeof w.code === 'string' && typeof w.message === 'string'));
// --- extension contract: facing/armBendL/armBendR always present;
// armSwing present only when an axis could be derived, otherwise omitted
// with an ARM_SWING_UNMEASURED warning (never a guessed axis).
check('contract: facing/armBendL/armBendR present on the standard result',
  'facing' in rStd && 'armBendL' in rStd && 'armBendR' in rStd);
check('contract: facing is a unit vec + confidence + method',
  Array.isArray(rStd.facing.vec) && rStd.facing.vec.length === 3
  && Math.abs(Math.hypot(...rStd.facing.vec) - 1) < 0.01
  && typeof rStd.facing.confidence === 'number'
  && (rStd.facing.method === 'measured' || rStd.facing.method === 'fallback-ratio')
  && typeof rStd.facing.detail === 'string');
check('contract: armBend fields are dir (or null) + angleDeg + confidence + method',
  ['armBendL', 'armBendR'].every((k) => {
    const b = rStd[k];
    return (b.dir === null || (Array.isArray(b.dir) && b.dir.length === 3 && Math.abs(Math.hypot(...b.dir) - 1) < 0.01))
      && typeof b.angleDeg === 'number' && typeof b.confidence === 'number'
      && ['measured', 'straight-rest', 'fallback-ratio'].includes(b.method)
      && typeof b.detail === 'string';
  }));
check('contract: armSwing, when present, is a unit axis + confidence + method',
  ['armSwingL', 'armSwingR'].every((k) => {
    if (!(k in rStd)) return rStd.warnings.some((w) => w.code === 'ARM_SWING_UNMEASURED');
    const s = rStd[k];
    return Array.isArray(s.axis) && s.axis.length === 3 && Math.abs(Math.hypot(...s.axis) - 1) < 0.01
      && typeof s.confidence === 'number' && ['measured', 'fallback-ratio'].includes(s.method)
      && typeof s.detail === 'string';
  }));
check('contract: no-arms result omits armSwing with a warning (not a guessed axis)',
  !('armSwingL' in rNoArms) && !('armSwingR' in rNoArms)
  && rNoArms.warnings.some((w) => w.code === 'ARM_SWING_UNMEASURED'));
check('contract: facing/armBendL/armBendR present on every result',
  [rChibi, rDown, rBent, rWolf, rOneLeg, rNoArms].every((r) => 'facing' in r && 'armBendL' in r && 'armBendR' in r));
{
  const src = fs.readFileSync(path.join(DIR, '..', 'js', 'autorig-measure.js'), 'utf8');
  // Vietnamese diacritics must not appear in the module (page translates via t()).
  const hasVietnamese = /[àáảãạăắằẳẵặâấầẩẫậèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵđÀÁẢÃẠĂẮẰẲẴẶÂẤẦẨẪẬÈÉẺẼẸÊẾỀỂỄỆÌÍỈĨỊÒÓỎÕỌÔỐỒỔỖỘƠỚỜỞỠỢÙÚỦŨỤƯỨỪỬỮỰỲÝỶỸỴĐ]/.test(src);
  check('module: no hardcoded Vietnamese strings', !hasVietnamese);
  check('module: no three import', !/from\s+['"]three['"]/.test(src) && !/require\(['"]three['"]\)/.test(src));
  check('module: only allowed imports', !/\bfrom\s+['"]\.\/(?!rig\.js|testrig-measure\.js|body-forms\.js)[^'"]+['"]/.test(src));
}

// ---------------------------------------------------------------------------
// 11) extension: facing from a real front (nose + chest bump) and fallback
//     on a symmetric blob; armBend/armSwing on the nose mesh
// ---------------------------------------------------------------------------
// NOTE: the nose mesh is used ONLY for the facing/armBend/armSwing checks
// below — the nose shifts headCenter and the chest bump shifts chestCenter,
// so this mesh never feeds the landmark-accuracy checks.
const nose = buildHuman({ H: 1.8, armAngleDeg: 0, nose: true, chestBump: true });
const rNose = measureLandmarks({ positions: nose.positions, indices: null });
check('nose: facing measured +Z (nose + chest protrude forward)',
  rNose.facing.method === 'measured' && rNose.facing.vec[2] > 0.9 && rNose.facing.confidence >= 0.7,
  `facing=${JSON.stringify(rNose.facing)}`);
for (const sL of ['L', 'R']) {
  check(`nose: armBend${sL} straight-rest (T-pose arms), dir null`,
    rNose[`armBend${sL}`].method === 'straight-rest' && rNose[`armBend${sL}`].dir === null,
    `armBend${sL}=${JSON.stringify(rNose[`armBend${sL}`])}`);
  check(`nose: armSwing${sL} measured, axis +/-Y (T-pose arm, facing +Z)`,
    rNose[`armSwing${sL}`] && rNose[`armSwing${sL}`].method === 'measured'
    && Math.abs(Math.abs(rNose[`armSwing${sL}`].axis[1]) - 1) < 0.05,
    `armSwing${sL}=${JSON.stringify(rNose[`armSwing${sL}`])}`);
}
const blob = buildBlob();
const rBlob = measureLandmarks({ positions: blob.positions, indices: null });
check('blob: facing falls back to +Z (torso + head fully symmetric, no feet)',
  rBlob.facing.method === 'fallback-ratio' && rBlob.facing.vec[2] === 1 && rBlob.facing.confidence <= 0.5,
  `facing=${JSON.stringify(rBlob.facing)}`);
check('blob: does not throw and flags the missing limbs as fallback',
  rBlob.unmeasured.includes('elbowL') && rBlob.unmeasured.includes('wristL')
  && rBlob.unmeasured.includes('hipL') && rBlob.unmeasured.includes('ankleL'),
  `unmeasured=${JSON.stringify(rBlob.unmeasured)}`);
check('blob: armSwing omitted (no arm direction) + warning',
  !('armSwingL' in rBlob) && !('armSwingR' in rBlob)
  && rBlob.warnings.some((w) => w.code === 'ARM_SWING_UNMEASURED'),
  `warnings=${rBlob.warnings.map((w) => w.code).join(',')}`);

const worst = Object.fromEntries(Object.entries(measuredErrors).map(([k, v]) => [k, +v.toFixed(1)]));
fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  module: 'js/autorig-measure.js',
  worstMeasuredErrorMm: worst,
  standard: { form: rStd.form, unmeasured: rStd.unmeasured, warnings: rStd.warnings, measurements: rStd.measurements },
  chibi: { form: rChibi.form, unmeasured: rChibi.unmeasured },
  wolf: { form: rWolf.form, unmeasured: rWolf.unmeasured },
  oneLegUnmeasured: rOneLeg.unmeasured,
  noArmsUnmeasured: rNoArms.unmeasured,
  extension: {
    std: { facing: rStd.facing, armBendL: rStd.armBendL, armSwingL: rStd.armSwingL },
    bent: { facing: rBent.facing, armBendL: rBent.armBendL, armSwingL: rBent.armSwingL },
    wolf: { facing: rWolf.facing, armBendL: rWolf.armBendL, armSwingL: rWolf.armSwingL },
    nose: { facing: rNose.facing, armBendL: rNose.armBendL, armSwingL: rNose.armSwingL },
    blob: { facing: rBlob.facing, unmeasured: rBlob.unmeasured },
  },
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`Worst measured error per landmark (mm): ${JSON.stringify(worst)}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) { console.log('Failures:\n' + failures.join('\n')); process.exit(1); }
