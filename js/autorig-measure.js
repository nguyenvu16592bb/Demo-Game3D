// js/autorig-measure.js — Landmark measurement for "Auto Rig Pro Gen AI"
// (rig WITHOUT guessing bones). Pure module: no 'three', no DOM, runs in
// Node directly (node test/test-autorig-measure.js) and in the browser.
//
// CONTRACT: measureLandmarks(input) with
//   input = { positions: Float32Array|number[] (flat xyz), indices: number[]|null,
//             height?: number, up?: 'y'|'z'|null, form?: string|null,
//             refineJoints?: boolean }
//     refineJoints: when true, the measured wrist/ankle landmarks are
//     refined with refineJointByNarrowestSection (below); default false,
//     so the default measurement is unchanged. Refinements are listed in
//     the returned `refinements` array (empty when the flag is off).
// returns
//   { form: {id, label, kind, confidence 0..1, method:'measured'|'fallback', reason},
//     height, up, bbox:{min,max}, landmarks: {...}, measurements: {...},
//     warnings: [{code,message}], unmeasured: [roleIds],
//     refinements: [{role, shiftMm, method}],
//     facing: {vec, confidence, method, detail},
//     armBendL/R: {dir, angleDeg, confidence, method, detail},
//     armSwingL/R: {axis, confidence, method, detail} (omitted when the arm
//     direction cannot be derived at all, with the reason in warnings[]) }
// Every landmark = { pos:[x,y,z], confidence:0..1, method:'measured'|'fallback-ratio',
//                     detail:string }.
// Spine entries are { pos, confidence, method }.
//
// PRINCIPLE: measure real geometry from the vertex cloud FIRST; height
// ratios (HEIGHT_RATIOS from js/rig.js) are ONLY a fallback when a landmark
// cannot be measured, and every fallback is flagged (method 'fallback-ratio',
// confidence <= 0.5, listed in unmeasured[] + warnings[]). Nothing is
// silently guessed.
//
// MEASUREMENT METHODS (all on the canonical Y-up frame — detectUpAxis +
// canonicalizePositions from js/rig.js, so Z-up files such as boss/monster
// are handled; feet end up at y=0, head at y=H):
//   headTop    — highest vertex of the head region (|x-cx|,|z-cz| < 0.12H,
//                  above the chin); headCenter — centroid of the head vertices.
//   neck       — narrowest horizontal cross-section (min x-extent of central
//                  vertices) between shoulder and chin, same idea as
//                  checkNeckHeadGeometry in js/rig.js; the neck joint is the
//                  centre of the whole contiguous narrow band, not one noisy
//                  slice. Support is cross-checked with neckHeadCounts
//                  (js/testrig-measure.js).
//   shoulderL/R — torso surface at shoulder height: shoulder height from
//                  measureBodyProportions, shoulder x from the torso
//                  cross-section in the [0.58H, 0.72H] band (ellipse-corrected
//                  for torso depth; arm vertices are excluded because the arm
//                  radius is smaller than the torso depth filter). Shoulder
//                  z is the ARM's centreline at the torso edge (median z of
//                  the vertices in the shoulder's x-range at shoulder
//                  height), NOT the body axis cz — a one-sided front
//                  protrusion (chest bump) drags cz forward, and a shoulder
//                  pinned to cz would sit off the arm tube and make a
//                  straight arm read as bent.
//   elbow/wrist — the arm is traced as a chain of thin cross-section
//                  centroids ("follow the tube") starting at the shoulder along
//                  the measured arm direction (measureBodyProportions
//                  armDirFrac; rest pose from detectRestPose when no direction
//                  is measured). The wrist is the chain end minus the hand
//                  allowance 0.08H (same convention as armLen in
//                  measureBodyProportions). The elbow is the point of maximum
//                  deviation from the shoulder->wrist line when the arm bends
//                  (> 0.025H), otherwise the midpoint of the shoulder->wrist
//                  chain (upper arm and forearm are near-equal in length).
//   hipL/R     — top of each leg column: legs are the two clusters below the
//                  groin (groin = hipYFrac from measureBodyProportions); the
//                  leg is traced UPWARD from the ankle as a chain of
//                  cross-section centroids and stops where the cross-section
//                  radius jumps (pelvis/torso). pelvisCenter — midpoint of hips.
//   knee       — same chain idea as the elbow (bend point, else midpoint
//                  of the hip->ankle chain). ankle — centroid of the leg-column
//                  vertices in the [0.03H, 0.09H] band, z taken from the calf
//                  column above (so the forward foot does not pull it).
//   chestCenter — centroid of the torso vertices in the [0.62H, 0.74H] band.
//   spine      — centroids of torso cross-sections at 4 heights between hip
//                  and neck (t = 0.15 / 0.40 / 0.65 / 0.90).
//   Quadruped (form kind 'quadruped'): the body lies along its long
//   horizontal axis; the head end is the end whose top is higher. Front legs
//   give shoulderL/R + elbow + wrist, hind legs give hipL/R + knee + ankle,
//   the spine runs along the body from hindquarters to shoulders, and
//   tailBase is the junction where the narrow rear protrusion meets the
//   body (approximate by construction — a tapered body has no sharp edge).
//   facing       — biped: three front/back-asymmetry cues on the canonical
//                  frame (head band, chest band, foot/toe direction),
//                  combined by weight; the winner needs total weight >= 1.0
//                  and strictly more than the loser, else the fallback is
//                  +Z of the canonical frame, flagged as a guess. A foot
//                  cue alone (0.7) is not enough — feet can turn; a face or
//                  a chest plus the feet is. Quadruped: the long axis toward
//                  the head end (the head end is measured in quadGeometry).
//   armBendL/R   — from the traced arm chain: angleDeg = the angle between
//                  the upper-arm direction (elbow - shoulder) and the
//                  forearm direction (wrist - elbow), 0 = straight, 180 =
//                  fully folded; dir = the forearm's deviation from the
//                  shoulder->wrist line (the component of the forearm
//                  direction perpendicular to that line): the direction the
//                  forearm folds toward. A straight arm at rest has no
//                  measurable bend direction: dir is null and the method is
//                  'straight-rest'. Quadruped front legs use the same
//                  computation.
//   armSwingL/R  — axis = facing x upper-arm direction (shoulder->elbow,
//                  or shoulder->wrist when the elbow is a guess): the axis
//                  the arm should rotate about to swing forward/back. This
//                  is set at build time, not guessed — a Mixamo arm bone's
//                  x-axis is the sideways-swing direction, so a rig that
//                  copies it swings sideways. 'measured' only when the
//                  facing AND the arm landmarks are measured; otherwise
//                  'fallback-ratio'. When the arm direction cannot be
//                  measured at all the field is omitted entirely, with the
//                  reason in warnings[] (ARM_SWING_UNMEASURED).
//
// Read-only imports only: js/rig.js, js/testrig-measure.js, js/body-forms.js.
// No Vietnamese strings in this file (error codes + messages are English;
// the page translates them through t()).
import {
  measureBodyProportions, detectBodyForm, detectUpAxis, canonicalizePositions,
  checkNeckHeadGeometry, countVertsNear, HEIGHT_RATIOS,
  BODY_FORM_DEFINITIONS, getBodyFormDefinition, detectRestPose,
} from './rig.js';
import { neckHeadCounts } from './testrig-measure.js';
import { BODY_FORM_DEFINITIONS as BODY_FORMS } from './body-forms.js';

export const AUTORIG_MEASURE_VERSION = '1.0.0';

// Landmark roles returned in `landmarks` (tailBase only for quadruped).
export const LANDMARK_ROLES = [
  'headTop', 'headCenter', 'neck', 'shoulderL', 'shoulderR',
  'elbowL', 'elbowR', 'wristL', 'wristR', 'pelvisCenter',
  'hipL', 'hipR', 'kneeL', 'kneeR', 'ankleL', 'ankleR',
  'chestCenter', 'spine',
];
export const QUADRUPED_EXTRA_ROLES = ['tailBase'];

// Fallback landmarks never claim more than this confidence.
export const FALLBACK_CONFIDENCE = 0.35;

// Hand allowance along the arm chain: fingertip is ~0.08H past the wrist
// (same convention as armLen in measureBodyProportions).
const HAND_FRAC = 0.08;
// A limb bend only counts as a real bend above this deviation.
const BEND_MIN_FRAC = 0.025;

// ---------------------------------------------------------------------------
// small vector / statistics helpers (pure)
// ---------------------------------------------------------------------------
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale3 = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len3 = (a) => Math.hypot(a[0], a[1], a[2]);
const dist3 = (a, b) => len3(sub3(a, b));
const norm3 = (a) => { const l = len3(a); return l > 1e-12 ? scale3(a, 1 / l) : [0, 0, 0]; };
const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const mid3 = (a, b) => lerp3(a, b, 0.5);

function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}
function percentile(values, q) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[clamp(Math.floor(q * s.length), 0, s.length - 1)];
}
function centroid(pts) {
  if (!pts.length) return null;
  let x = 0, y = 0, z = 0;
  for (const p of pts) { x += p[0]; y += p[1]; z += p[2]; }
  return [x / pts.length, y / pts.length, z / pts.length];
}
function bboxOf(pts) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of pts) {
    for (let k = 0; k < 3; k++) {
      if (p[k] < min[k]) min[k] = p[k];
      if (p[k] > max[k]) max[k] = p[k];
    }
  }
  return { min, max, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] };
}
// 1-D clusters along x (sorted values, split on gaps wider than `gap`).
function clusterByX(pts, gap) {
  const sorted = [...pts].sort((a, b) => a[0] - b[0]);
  const clusters = [];
  let cur = [];
  for (const p of sorted) {
    if (cur.length && p[0] - cur[cur.length - 1][0] > gap) { clusters.push(cur); cur = []; }
    cur.push(p);
  }
  if (cur.length) clusters.push(cur);
  return clusters;
}

// ---------------------------------------------------------------------------
// input validation — degenerate input throws a clear error, never a fake number
// ---------------------------------------------------------------------------
function toTriples(input) {
  if (!input || typeof input !== 'object') {
    throw new Error('measureLandmarks: INVALID_INPUT: input must be an object with positions');
  }
  const raw = input.positions;
  if (raw == null) {
    throw new Error('measureLandmarks: EMPTY_POSITIONS: positions is required (flat xyz array)');
  }
  if (typeof raw.length !== 'number' || raw.length === 0) {
    throw new Error('measureLandmarks: EMPTY_POSITIONS: positions is empty');
  }
  if (raw.length % 3 !== 0) {
    throw new Error(`measureLandmarks: INVALID_POSITIONS: positions length ${raw.length} is not a multiple of 3`);
  }
  const n = raw.length / 3;
  if (n < 20) {
    throw new Error(`measureLandmarks: TOO_FEW_VERTICES: need at least 20 vertices, got ${n}`);
  }
  const triples = new Array(n);
  for (let i = 0; i < n; i++) {
    const x = raw[i * 3], y = raw[i * 3 + 1], z = raw[i * 3 + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      throw new Error(`measureLandmarks: NON_FINITE_POSITION: vertex ${i} is not finite (${x}, ${y}, ${z})`);
    }
    triples[i] = [x, y, z];
  }
  if (input.height != null && (!Number.isFinite(input.height) || input.height <= 0)) {
    throw new Error(`measureLandmarks: INVALID_HEIGHT: height must be a positive number, got ${input.height}`);
  }
  if (input.up != null && input.up !== 'y' && input.up !== 'z') {
    throw new Error(`measureLandmarks: INVALID_UP: up must be 'y' or 'z', got '${input.up}'`);
  }
  const bb = bboxOf(triples);
  const maxSize = Math.max(bb.size[0], bb.size[1], bb.size[2]);
  if (!(maxSize > 1e-6)) {
    throw new Error('measureLandmarks: DEGENERATE_MESH: bounding box has zero size (all vertices coincide)');
  }
  return triples;
}

// ---------------------------------------------------------------------------
// limb chain tracing: follow a limb as a tube of thin cross-section centroids.
// start: joint estimate, dir0: unit direction along the limb.
// Returns [{pos, r}] — r is the RMS radius of the slab (cross-section size).
// Stops when a slab has too few vertices, or (with stopOnRadiusJump) when the
// cross-section suddenly widens (the limb entering the torso/pelvis).
//
// The slab is a LOOK-AHEAD window [0.5*step, 1.5*step] ahead of the current
// point, not [0, step]: at a joint two limb segments overlap, and the
// near-plane vertices of the overlap skew a [0, step] centroid backwards
// (measured: advance 0.011 vs 0.018 expected, stopping the leg chain
// mid-calf). A look-ahead window is also immune to curling around a rounded
// tip (hand ball, thigh cap): vertices behind the tip have proj < 0.5*step
// and are never collected, so the chain cannot turn back along the limb.
// When the look-ahead window is empty the chain takes one final short
// window [0, 0.5*step] to catch the tip, then stops.
// POSROT (2026-12-01): the slab centre the chain advances to is the
// GEOMETRIC MEDIAN (Weiszfeld) of the slab vertices: a limb pressed
// against the torso shares its slab with the torso wall, and the plain
// centroid is dragged onto the torso (measured: nv2 arm chain walked
// across the belly, wrist 181 mm off). The geometric median resists the
// one-sided wall (bounded influence) while following a clean tube
// exactly and moving continuously with the slab. (A distance-weighted
// centroid and a 30% radial trim were tried first and both pulled clean
// tubes off by directional inertia, 22-253 mm / 151/179; a
// component-wise median jumped by whole order statistics on the discrete
// rings, bending a straight synthetic leg 210 mm off.)
// ---------------------------------------------------------------------------
function traceChain(pts, start, dir0, { step, tube, maxSteps = 80, maxArc = Infinity, stopOnRadiusJump = false }) {
  const chain = [{ pos: [...start], r: 0 }];
  let pos = [...start];
  let dir = norm3(dir0);
  const radii = [];
  const gaps = [];
  let arc = 0;
  const collect = (lo, hi) => {
    const slab = [];
    for (const p of pts) {
      const vx = p[0] - pos[0], vy = p[1] - pos[1], vz = p[2] - pos[2];
      const proj = vx * dir[0] + vy * dir[1] + vz * dir[2];
      if (proj < lo || proj > hi) continue;
      const px = vx - proj * dir[0], py = vy - proj * dir[1], pz = vz - proj * dir[2];
      if (px * px + py * py + pz * pz > tube * tube) continue;
      slab.push(p);
    }
    return slab;
  };
  for (let s = 0; s < maxSteps && arc <= maxArc; s++) {
    let slab = collect(0.5 * step, 1.5 * step);
    let isTip = false;
    if (slab.length < 3) {
      slab = collect(0, 0.5 * step); // final tip fragment
      if (slab.length < 3) break;
      isTip = true;
    }
    const c = centroid(slab);
    // POSROT (2026-12-01): robust slab centre — the GEOMETRIC MEDIAN
    // (Weiszfeld iteration from the plain centroid, 12 steps). A limb
    // pressed against the torso shares its slab with the torso wall, and
    // the plain centroid is dragged onto the torso — measured on nv2:
    // the arm chain walked off the arm at the elbow and across the
    // belly, putting the wrist 181 mm from the ground truth (and the
    // leg chain across the robe front). The geometric median resists a
    // one-sided contaminating sheet (each vertex pulls with a bounded
    // unit vector, so the wall cannot drag it while the limb's ring is
    // the majority) while staying smooth and axis-free: a
    // distance-weighted centroid was tried first and pulled clean tubes
    // 22-253 mm off by directional inertia; a 30% radial trim did the
    // same (151/179); a component-wise median jumped by whole order
    // statistics on the discrete 20-vertex rings, bending a straight
    // synthetic leg 210 mm off. The geometric median follows a clean
    // tube exactly (the ring is symmetric around it) and moves
    // continuously with the slab. The plain centroid is kept for the
    // radius / angular-gap guards below, which were tuned on it; only
    // the ADVANCE point uses the geometric median. (A core-first
    // variant — median of the inner 0.5*tube core only — was tried and
    // reverted the same day: 161/179, it under-turns at bends because
    // the core is centred on the OLD axis, elbow 289 mm off.)
    let cw = c;
    {
      // Smoothed Weiszfeld weights w = 1/sqrt(d^2 + eps^2) with
      // eps = 0.1*tube: a plain 1/d weight blows up when the estimate
      // lands on a vertex and the iteration oscillates between that
      // vertex and the centre (measured: chibi armBend 8.1 deg on a
      // straight arm). eps caps the dominance of any single vertex.
      const eps = 0.1 * tube;
      let gm = c;
      for (let it = 0; it < 12; it++) {
        let wx = 0, wy = 0, wz = 0, ws = 0;
        for (const p of slab) {
          const d = dist3(p, gm);
          const w = 1 / Math.sqrt(d * d + eps * eps);
          wx += w * p[0]; wy += w * p[1]; wz += w * p[2]; ws += w;
        }
        if (ws < 1e-9) break;
        const next = [wx / ws, wy / ws, wz / ws];
        const moved = dist3(next, gm);
        gm = next;
        if (moved < 1e-6) break;
      }
      cw = gm;
    }
    // The chain must keep ADVANCING along the limb.
    const advance = dot3(sub3(cw, pos), dir);
    if (advance < 0.5 * step && !isTip) break;
    let r2 = 0;
    for (const p of slab) r2 += (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2;
    const r = Math.sqrt(r2 / slab.length);
    // Angular coverage of the slab around the axis: a real limb tube
    // surrounds the axis (max gap ~20-40 deg); a flat surface traced by
    // mistake (torso side, no arm there) sits on one side (gap ~180 deg).
    // This is the guard that tells a torso sheet from an arm tube.
    let gap = 360;
    {
      const up = Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
      const u = norm3(cross3(dir, up));
      const v = cross3(dir, u);
      if (len3(u) > 1e-9) {
        const angs = slab.map((p) => {
          const ox = p[0] - c[0], oy = p[1] - c[1], oz = p[2] - c[2];
          return Math.atan2(ox * v[0] + oy * v[1] + oz * v[2], ox * u[0] + oy * u[1] + oz * u[2]);
        }).sort((a, b) => a - b);
        let maxGap = 0;
        for (let i = 0; i < angs.length; i++) {
          const nxt = angs[(i + 1) % angs.length] + (i === angs.length - 1 ? 2 * Math.PI : 0);
          maxGap = Math.max(maxGap, nxt - angs[i]);
        }
        gap = (maxGap * 180) / Math.PI;
      }
    }
    gaps.push(gap);
    // Left the tube: after three surrounding slabs, a slab that sits on
    // one side (gap > 150 deg) is a neighbouring surface — the body above
    // a leg cap, the pelvis past a thigh — not the limb. Stop before
    // pushing it, or the cap fit reads the body as the joint.
    if (gaps.length >= 4 && gaps.slice(-4, -1).every((g) => g < 90) && gap > 150) break;
    if (stopOnRadiusJump && radii.length >= 4) {
      const med = median(radii);
      if (med != null && r > 1.8 * med) break; // entered the torso/pelvis
    }
    radii.push(r);
    arc += dist3(cw, pos);
    chain.push({ pos: cw, r, gap });
    if (isTip) break;
    const nd = norm3(sub3(cw, pos));
    if (len3(nd) < 1e-9) break;
    dir = norm3(add3(scale3(dir, 0.7), scale3(nd, 0.3)));
    pos = c;
  }
  return chain;
}

function chainArc(chain) {
  const arcs = [0];
  for (let i = 1; i < chain.length; i++) arcs.push(arcs[i - 1] + dist3(chain[i].pos, chain[i - 1].pos));
  return arcs;
}
function pointAtArc(chain, arcs, s) {
  const total = arcs[arcs.length - 1];
  const t = clamp(s, 0, total);
  for (let i = 1; i < chain.length; i++) {
    if (arcs[i] >= t) {
      const f = arcs[i] - arcs[i - 1] > 1e-12 ? (t - arcs[i - 1]) / (arcs[i] - arcs[i - 1]) : 0;
      return lerp3(chain[i - 1].pos, chain[i].pos, clamp(f, 0, 1));
    }
  }
  return [...chain[chain.length - 1].pos];
}
// Point of maximum perpendicular deviation from segment a->b, restricted to
// the middle of the chain (arc fraction [lo, hi]); returns {pos, dev, frac}.
function maxDeviationPoint(chain, arcs, a, b, lo = 0.15, hi = 0.85) {
  const total = arcs[arcs.length - 1];
  const ab = sub3(b, a);
  const ab2 = dot3(ab, ab) || 1e-12;
  let best = null;
  for (let i = 1; i < chain.length - 1; i++) {
    const frac = total > 0 ? arcs[i] / total : 0;
    if (frac < lo || frac > hi) continue;
    const ap = sub3(chain[i].pos, a);
    const t = clamp(dot3(ap, ab) / ab2, 0, 1);
    const closest = add3(a, scale3(ab, t));
    const dev = dist3(chain[i].pos, closest);
    if (!best || dev > best.dev) best = { pos: chain[i].pos, dev, frac };
  }
  return best;
}

// Closest points between two lines; returns their midpoint, or null when
// the lines are (near-)parallel.
function lineIntersect(p1, d1, p2, d2) {
  const r = sub3(p1, p2);
  const a = dot3(d1, d1), b = dot3(d1, d2), c = dot3(d2, d2);
  const d = dot3(d1, r), e = dot3(d2, r);
  const denom = a * c - b * b;
  if (Math.abs(denom) < 1e-9) return null;
  const t = (b * e - c * d) / denom;
  const s = (a * e - b * d) / denom;
  return mid3(add3(p1, scale3(d1, t)), add3(p2, scale3(d2, s)));
}
// Refine a bend point: the traced chain cuts the corner at a kink (each
// slab near the kink mixes both segments), so the raw max-deviation point
// is pulled toward the inside of the bend (measured: elbow z 54 mm short
// on a bent arm). Fit straight lines to the two portions AWAY from the
// kink (0.05H clear) and intersect them — the true joint is where the two
// limb segments meet. Returns the refined point or null (keep the raw one).
function refineBend(chain, arcs, bend, H) {
  const total = arcs[arcs.length - 1];
  const sBend = bend.frac * total;
  const margin = 0.05 * H;
  const upper = [], fore = [];
  for (let i = 0; i < chain.length; i++) {
    if (arcs[i] <= sBend - margin) upper.push(chain[i].pos);
    else if (arcs[i] >= sBend + margin) fore.push(chain[i].pos);
  }
  if (upper.length < 2 || fore.length < 2) return null;
  // Segment direction by total least squares (PCA principal axis): the
  // chain points carry ~2-5 mm of sampling noise, and two single points
  // (15%/85%) let that noise slide the intersection along a shallow kink
  // by tens of mm; the principal axis averages every point in the portion.
  const dirOf = (pts) => {
    const c = centroid(pts);
    let xx = 0, xy = 0, xz = 0, yy = 0, yz = 0, zz = 0;
    for (const p of pts) {
      const dx = p[0] - c[0], dy = p[1] - c[1], dz = p[2] - c[2];
      xx += dx * dx; xy += dx * dy; xz += dx * dz; yy += dy * dy; yz += dy * dz; zz += dz * dz;
    }
    const diag = [xx, yy, zz];
    let v = [0, 0, 0]; v[diag.indexOf(Math.max(...diag))] = 1;
    for (let it = 0; it < 20; it++) {
      const w = [xx * v[0] + xy * v[1] + xz * v[2], xy * v[0] + yy * v[1] + yz * v[2], xz * v[0] + yz * v[1] + zz * v[2]];
      const n = len3(w);
      if (n < 1e-12) return null;
      v = [w[0] / n, w[1] / n, w[2] / n];
    }
    return v;
  };
  const d1 = dirOf(upper), d2 = dirOf(fore);
  if (!d1 || !d2) return null;
  // Near-parallel segments have no well-defined intersection (straight limb).
  if (Math.abs(dot3(d1, d2)) > Math.cos((8 * Math.PI) / 180)) return null;
  const hit = lineIntersect(centroid(upper), d1, centroid(fore), d2);
  if (!hit) return null;
  if (dist3(hit, bend.pos) > 0.06 * H) return null; // sanity: stay near the raw bend
  return hit;
}
// Elbow-bend direction + angle from a traced limb. angleDeg is the angle
// between the upper-arm direction (elbow - shoulder) and the forearm
// direction (wrist - elbow): 0 = straight, 180 = fully folded. dir is the
// forearm's deviation from the shoulder->wrist line — the component of the
// forearm direction perpendicular to that line, normalized: the direction
// the forearm folds toward (for a human elbow, forward). A straight limb
// at rest has no measurable bend direction: dir is null and the method is
// 'straight-rest', stated clearly instead of inventing a direction.
// (The elbow's own offset from the shoulder->wrist line is NOT the fold
// direction: on a bent arm the wrist sits further forward than the elbow,
// so that offset points sideways/up, not forward.)
function armBendFrom(shoulder, elbow, wrist, bendDev, H) {
  const u = norm3(sub3(elbow, shoulder));
  const v = norm3(sub3(wrist, elbow));
  const angleDeg = (Math.acos(clamp(dot3(u, v), -1, 1)) * 180) / Math.PI;
  if (bendDev != null && bendDev > BEND_MIN_FRAC * H) {
    const sw = norm3(sub3(wrist, shoulder));
    const dir = norm3(sub3(v, scale3(sw, dot3(v, sw))));
    return { dir: len3(dir) > 1e-9 ? dir : null, angleDeg, confidence: 0.85, method: 'measured',
      detail: `forearm deviates from the shoulder->wrist line (elbow off the line by ${(bendDev / H).toFixed(3)}H); bend angle ${angleDeg.toFixed(1)} deg` };
  }
  return { dir: null, angleDeg, confidence: 0.8, method: 'straight-rest',
    detail: `arm is straight at rest (no bend above 0.025H); measured bend angle ${angleDeg.toFixed(1)} deg` };
}
function armBendFallback(extra, flagFallback, role, reason) {
  extra[role] = { dir: null, angleDeg: 0, confidence: FALLBACK_CONFIDENCE, method: 'fallback-ratio', detail: reason };
  flagFallback(role, reason);
}

// Body forward direction on the canonical frame (left-right = X,
// front-back = Z, up = Y).
// Biped: three independent front/back-asymmetry cues. Head cue — the head
// band [neck, top]: front extent (maxZ - cz) vs back extent (cz - minZ).
// Chest cue — the torso band [0.62H, 0.74H], torso-only vertices
// (|x - cx| < 0.10H, so the arms cannot vote). Foot cue — the vertices
// below 0.06H outside the leg gap: their mean z vs cz (toes point
// forward). A cue votes when its asymmetry exceeds its threshold; votes
// are combined by weight (head 1.0, chest 1.0, foot 0.7) and the winner
// needs total weight >= 1.0 and strictly more than the loser — a foot cue
// alone is not enough, feet can turn. Confidence 0.85 when >= 2 cues
// agree, 0.7 for a single cue, 0.6 when a cue conflicts (warned).
// Quadruped: the long axis toward the head end (the head end is measured
// in quadGeometry — the end whose top is higher).
// Fallback: +Z of the canonical frame, method 'fallback-ratio', low
// confidence, warned — never silently guessed.
function measureFacing(pts, ctx, landmarks, warn) {
  const { H, feetY, cx, cz, isQuad, qctx } = ctx;
  if (isQuad && qctx) {
    const vec = [0, 0, 0];
    vec[qctx.longAxis] = qctx.frontSign;
    return { vec, confidence: 0.9, method: 'measured',
      detail: 'long body axis toward the head end (the end whose top is higher)' };
  }
  const cues = []; // {sign: +1|-1 (z), weight, name}
  const asymCue = (verts, threshold, weight, name) => {
    if (verts.length < 8) return;
    let z0 = Infinity, z1 = -Infinity;
    for (const p of verts) { if (p[2] < z0) z0 = p[2]; if (p[2] > z1) z1 = p[2]; }
    const asym = (z1 - cz) - (cz - z0);
    if (Math.abs(asym) > threshold) cues.push({ sign: asym > 0 ? 1 : -1, weight, name });
  };
  const neckY = landmarks.neck && landmarks.neck.method === 'measured' ? landmarks.neck.pos[1] : feetY + 0.82 * H;
  const topY = landmarks.headTop ? landmarks.headTop.pos[1] : feetY + H;
  asymCue(pts.filter((p) => p[1] >= neckY && p[1] <= topY && Math.abs(p[0] - cx) < 0.12 * H), 0.015 * H, 1.0, 'head');
  asymCue(pts.filter((p) => { const f = (p[1] - feetY) / H; return f >= 0.62 && f <= 0.74 && Math.abs(p[0] - cx) < 0.10 * H; }), 0.015 * H, 1.0, 'chest');
  {
    const foot = pts.filter((p) => p[1] < feetY + 0.06 * H && Math.abs(p[0] - cx) > 0.015 * H);
    if (foot.length >= 8) {
      const meanZ = foot.reduce((a, p) => a + p[2], 0) / foot.length;
      if (Math.abs(meanZ - cz) > 0.02 * H) cues.push({ sign: meanZ > cz ? 1 : -1, weight: 0.7, name: 'foot' });
    }
  }
  let plus = 0, minus = 0;
  for (const c of cues) { if (c.sign > 0) plus += c.weight; else minus += c.weight; }
  const win = Math.max(plus, minus);
  const lose = Math.min(plus, minus);
  if (win >= 1.0 && win > lose) {
    const nWin = cues.filter((c) => (c.sign > 0) === (plus > minus)).length;
    const conflict = lose > 0;
    if (conflict) warn('FACING_CONFLICT', `facing cues disagree (${cues.map((c) => `${c.name}:${c.sign > 0 ? '+' : '-'}Z`).join(', ')}); using the majority`);
    return { vec: [0, 0, plus > minus ? 1 : -1], confidence: conflict ? 0.6 : (nWin >= 2 ? 0.85 : 0.7), method: 'measured',
      detail: `front/back asymmetry measured (${cues.map((c) => `${c.name} ${c.sign > 0 ? '+' : '-'}Z`).join(', ')})` };
  }
  warn('FACING_FALLBACK', `no front/back asymmetry could be measured (${cues.length ? `only ${cues.map((c) => `${c.name} ${c.sign > 0 ? '+' : '-'}Z`).join(', ')}` : 'head, chest and feet are all symmetric'}); using +Z of the canonical frame as a guess`);
  return { vec: [0, 0, 1], confidence: FALLBACK_CONFIDENCE, method: 'fallback-ratio',
    detail: 'no measurable front/back asymmetry; +Z of the canonical frame (guess)' };
}

function fallbackLandmark(role, ctx) {
  if (ctx.quad) return fallbackLandmarkQuad(role, ctx);
  const { cx, cz, feetY, H, shoulderHalf, hipHalf } = ctx;
  const y = (f) => feetY + f * H;
  const F = {
    headTop: [cx, y(1.0), cz],
    headCenter: [cx, y(0.925), cz],
    neck: [cx, y(0.82), cz],
    shoulderL: [cx + shoulderHalf, y(HEIGHT_RATIOS.shoulder), cz],
    shoulderR: [cx - shoulderHalf, y(HEIGHT_RATIOS.shoulder), cz],
    elbowL: [cx + shoulderHalf + 0.09 * H, y(HEIGHT_RATIOS.elbow), cz],
    elbowR: [cx - shoulderHalf - 0.09 * H, y(HEIGHT_RATIOS.elbow), cz],
    wristL: [cx + shoulderHalf + 0.11 * H, y(HEIGHT_RATIOS.wrist), cz],
    wristR: [cx - shoulderHalf - 0.11 * H, y(HEIGHT_RATIOS.wrist), cz],
    pelvisCenter: [cx, y(HEIGHT_RATIOS.groin), cz],
    hipL: [cx + hipHalf, y(HEIGHT_RATIOS.groin), cz],
    hipR: [cx - hipHalf, y(HEIGHT_RATIOS.groin), cz],
    kneeL: [cx + hipHalf, y(HEIGHT_RATIOS.knee), cz],
    kneeR: [cx - hipHalf, y(HEIGHT_RATIOS.knee), cz],
    ankleL: [cx + hipHalf, y(HEIGHT_RATIOS.ankle), cz],
    ankleR: [cx - hipHalf, y(HEIGHT_RATIOS.ankle), cz],
    chestCenter: [cx, y(0.68), cz],
  };
  return {
    pos: F[role] || [cx, y(0.5), cz],
    confidence: FALLBACK_CONFIDENCE,
    method: 'fallback-ratio',
    detail: `could not be measured from mesh geometry; HEIGHT_RATIOS guess (${role})`,
  };
}

function fallbackLandmarkQuad(role, ctx) {
  const q = ctx.quad;
  const { H, feetY } = ctx;
  const P = (longCoord, y, latSign, latOff) => {
    const p = [0, y, 0];
    p[q.longAxis] = longCoord;
    p[q.latAxis] = q.latC + latSign * latOff;
    return p;
  };
  const frontLegLong = q.frontCoord - q.frontSign * 0.12 * q.L;
  const hindLegLong = q.rearCoord + q.frontSign * 0.12 * q.L;
  const legTopY = q.torsoMidY - 0.10 * H;
  const F = {
    headTop: P(q.frontCoord, feetY + 0.95 * H, 0, 0),
    headCenter: P(q.frontCoord - q.frontSign * 0.10 * q.L, feetY + 0.85 * H, 0, 0),
    neck: P(q.frontCoord - q.frontSign * 0.20 * q.L, q.torsoMidY + 0.10 * H, 0, 0),
    shoulderL: P(frontLegLong, legTopY, q.leftLatSign, 0.14 * H),
    shoulderR: P(frontLegLong, legTopY, -q.leftLatSign, 0.14 * H),
    elbowL: P(frontLegLong, feetY + 0.28 * H, q.leftLatSign, 0.14 * H),
    elbowR: P(frontLegLong, feetY + 0.28 * H, -q.leftLatSign, 0.14 * H),
    wristL: P(frontLegLong, feetY + 0.04 * H, q.leftLatSign, 0.14 * H),
    wristR: P(frontLegLong, feetY + 0.04 * H, -q.leftLatSign, 0.14 * H),
    pelvisCenter: P(hindLegLong, legTopY, 0, 0),
    hipL: P(hindLegLong, legTopY, q.leftLatSign, 0.14 * H),
    hipR: P(hindLegLong, legTopY, -q.leftLatSign, 0.14 * H),
    kneeL: P(hindLegLong, feetY + 0.28 * H, q.leftLatSign, 0.14 * H),
    kneeR: P(hindLegLong, feetY + 0.28 * H, -q.leftLatSign, 0.14 * H),
    ankleL: P(hindLegLong, feetY + 0.04 * H, q.leftLatSign, 0.14 * H),
    ankleR: P(hindLegLong, feetY + 0.04 * H, -q.leftLatSign, 0.14 * H),
    chestCenter: P(q.frontCoord - q.frontSign * 0.17 * q.L, q.torsoMidY, 0, 0),
  };
  return {
    pos: F[role] || P(0, q.torsoMidY, 0, 0),
    confidence: FALLBACK_CONFIDENCE,
    method: 'fallback-ratio',
    detail: `could not be measured from mesh geometry; quadruped ratio guess (${role})`,
  };
}

function fallbackSpine(ctx) {
  if (ctx.quad) {
    const q = ctx.quad;
    const hindLong = q.rearCoord + q.frontSign * 0.15 * q.L;
    const frontLong = q.frontCoord - q.frontSign * 0.15 * q.L;
    return [0.15, 0.40, 0.65, 0.90].map((t) => {
      const p = [0, q.torsoMidY, 0];
      p[q.longAxis] = hindLong + t * (frontLong - hindLong);
      p[q.latAxis] = q.latC;
      return { pos: p, confidence: FALLBACK_CONFIDENCE, method: 'fallback-ratio' };
    });
  }
  const { cx, cz, feetY, H } = ctx;
  const y = (f) => feetY + f * H;
  return [0.56, 0.64, 0.72, 0.78].map((f) => ({
    pos: [cx, y(f), cz], confidence: FALLBACK_CONFIDENCE, method: 'fallback-ratio',
  }));
}

// Head as a ball: centre = top - radius, radius from the lateral extent of
// the head vertices (p02/p98, robust to a few stray vertices); x/z from the
// median head vertex (the ball is symmetric). More accurate than the raw
// centroid when the chin cut includes a few neck vertices, and it also works
// for a quadruped head where the neck overlaps the head region.
function headFromTop(headVerts, topY) {
  const q = (vals, f) => {
    const s = [...vals].sort((a, b) => a - b);
    return s[clamp(Math.floor(f * s.length), 0, s.length - 1)];
  };
  const rX = (q(headVerts.map((p) => p[0]), 0.98) - q(headVerts.map((p) => p[0]), 0.02)) / 2;
  const rZ = (q(headVerts.map((p) => p[2]), 0.98) - q(headVerts.map((p) => p[2]), 0.02)) / 2;
  const r = Math.max(rX, rZ);
  return {
    center: [median(headVerts.map((p) => p[0])), topY - r, median(headVerts.map((p) => p[2]))],
    radius: r,
  };
}

// Quadruped body geometry in the canonical frame: the body lies along its
// long horizontal axis; the head end is the end whose top is higher.
function quadGeometry(pts, bb, H, feetY) {
  const longAxis = bb.size[0] >= bb.size[2] ? 0 : 2; // 0 = x, 2 = z
  const latAxis = longAxis === 0 ? 2 : 0;
  const L = bb.size[longAxis];
  const longMin = bb.min[longAxis], longMax = bb.max[longAxis];
  const latC = (bb.min[latAxis] + bb.max[latAxis]) / 2;
  const longOf = (p) => p[longAxis];
  const endTop = (side) => {
    const lo = side > 0 ? longMax - 0.15 * L : longMin;
    const hi = side > 0 ? longMax : longMin + 0.15 * L;
    const slice = pts.filter((p) => longOf(p) >= lo && longOf(p) <= hi);
    return slice.length ? Math.max(...slice.map((p) => p[1])) : -Infinity;
  };
  const frontSign = endTop(1) >= endTop(-1) ? 1 : -1;
  const frontCoord = frontSign > 0 ? longMax : longMin;
  const rearCoord = frontSign > 0 ? longMin : longMax;
  // Facing the front, the character's left is +90 deg about Y: for a body
  // along x, left is -frontSign on z; for a body along z, +frontSign on x.
  const leftLatSign = longAxis === 0 ? -frontSign : frontSign;
  const midSection = pts.filter((p) => {
    const f = (longOf(p) - longMin) / L;
    return f >= 0.30 && f <= 0.70;
  });
  const backTopY = midSection.length ? percentile(midSection.map((p) => p[1]), 0.90) : feetY + H;
  const torsoMidY = midSection.length ? median(midSection.map((p) => p[1])) : feetY + H * 0.6;
  return { longAxis, latAxis, L, longMin, longMax, latC, frontSign, frontCoord, rearCoord, leftLatSign, backTopY, torsoMidY };
}

// ---------------------------------------------------------------------------
// orientation verification — detectUpAxis is a heuristic (leg-gap) and it
// misfires on meshes without two clear feet (one leg: it flips Y; no arms:
// it picks Z, because the foot-front + torso-back slivers fake a leg gap on
// Z). Verify each of the 6 canonical orientations by MEASUREMENT and keep
// detectUpAxis as the tie-break, not the verdict:
//   (1) neck pinch: an interior slice in the top 45% narrower than 0.7x
//       the widest slice above it (head) and below it (shoulders/body).
//   (2) compact top: the top 8% slice is a small ball (head), not a slab
//       through the body — its larger lateral extent is < 0.35x the height.
//   (3) clusters: the top 8% slice has fewer lateral clusters than the
//       bottom 8% (one head ball vs two feet / four paws).
//   (4) neck/head counts with self-measured proportions (neckHeadCounts),
//       only as a tie-break (it is the most expensive and the least
//       reliable on its own: a big chibi head or a single leg fools it).
//   (5) detectUpAxis result.
// The winning frame is Y-up with feet at y=0 and the torso median centred
// on x=z=0 (median, not bbox centre, so a weapon in one hand cannot shift
// the frame).
// ---------------------------------------------------------------------------
// Radial width of a horizontal slice: the width of the bin (0.01H) holding
// the MOST vertices, doubled. A neck slice is the neck cylinder (one full
// bin) plus arm-cap hemispheres and the torso top at larger radii; an
// x-extent would count those and read the slice ~40 mm too wide. The
// dominant bin is the neck itself: a sparse secondary bin (a head-cap tip,
// ~10 vertices) must not define the width — the smallest-bin rule with a
// 25% floor read the top slice as 0.03H and pulled the neck to the chin.
function neckRingWidth(central, cx, cz, H) {
  const bins = new Map();
  for (const p of central) {
    const rho = Math.hypot(p[0] - cx, p[2] - cz);
    const b = Math.floor(rho / (0.01 * H));
    bins.set(b, (bins.get(b) || 0) + 1);
  }
  let bestB = -1, bestC = 0;
  for (const [b, c] of bins) if (c > bestC) { bestC = c; bestB = b; }
  if (bestB < 0 || bestC < 4) return null;
  return (bestB + 0.5) * 0.01 * H * 2;
}

function clusterCount1D(pts, axis, gap) {
  const vals = [...pts].sort((a, b) => a[axis] - b[axis]);
  let n = 0, cur = 0, prev = null;
  for (const p of vals) {
    if (prev === null || p[axis] - prev > gap) { if (cur >= 5) n++; cur = 1; } else cur++;
    prev = p[axis];
  }
  if (cur >= 5) n++;
  return n;
}
function neckPinchRatio(pts, H) {
  // Widths of horizontal slices in the top 45% of the candidate frame.
  // Width = the SMALLER of the two lateral extents: for a wrong-axis
  // mapping one extent is the true body height and would fake a huge
  // width. A neck is an interior slice narrower than 0.7x the widest slice
  // above it (head) AND below it (shoulders/body) inside the window. The
  // flipped frame fails because the widening below the legs (pelvis) sits
  // below the window. Returns widths[i]/min(aboveW, belowW) or null.
  const th = 0.012 * H;
  const nSlices = Math.ceil((0.45 * H) / th);
  const widths = [];
  for (let s = 0; s < nSlices; s++) {
    const y0 = H - (s + 1) * th, y1 = H - s * th;
    const sl = pts.filter((p) => p[1] >= y0 && p[1] < y1);
    if (sl.length < 8) { widths.push(null); continue; }
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of sl) {
      if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0];
      if (p[2] < z0) z0 = p[2]; if (p[2] > z1) z1 = p[2];
    }
    widths.push(Math.min(x1 - x0, z1 - z0));
  }
  let best = null;
  for (let i = 1; i < widths.length - 1; i++) {
    if (widths[i] == null) continue;
    const above = widths.slice(0, i).filter((w) => w != null);
    const below = widths.slice(i + 1).filter((w) => w != null);
    if (!above.length || !below.length) continue;
    const lim = Math.min(Math.max(...above), Math.max(...below));
    if (widths[i] < 0.7 * lim) {
      const ratio = widths[i] / lim;
      if (best == null || ratio < best) best = ratio;
    }
  }
  return best;
}
function pickOrientation(triples, detected) {
  const maps = {
    'y-max': (p) => [p[0], p[1], p[2]],
    'y-min': (p) => [p[0], -p[1], p[2]],
    'z-max': (p) => [p[0], p[2], -p[1]],
    'z-min': (p) => [p[0], -p[2], p[1]],
    'x-max': (p) => [-p[1], p[0], p[2]],
    'x-min': (p) => [p[1], -p[0], p[2]],
  };
  const detectedKey = `${detected.axis}-${detected.headEnd}`;
  const results = [];
  for (const [key, fn] of Object.entries(maps)) {
    const mapped = triples.map(fn);
    const bb = bboxOf(mapped);
    const Hc = bb.size[1];
    if (!(Hc > 1e-6)) continue;
    // Centre on the body axis (median of horizontal-slice centroids, so a
    // head, tail, arm or weapon cannot pull the frame off the torso).
    const [cx, cz] = bodyAxis(mapped, Hc, bb.min[1]);
    const norm = mapped.map((p) => [p[0] - cx, p[1] - bb.min[1], p[2] - cz]);
    const pinch = neckPinchRatio(norm, Hc);
    // Top/bottom 4% slices: thin enough that a quadruped's body-top sliver
    // (almost as high as its head) cannot pollute the head slice.
    const topSlice = norm.filter((p) => p[1] >= 0.96 * Hc);
    const botSlice = norm.filter((p) => p[1] <= 0.04 * Hc);
    const topExt = (() => {
      if (topSlice.length < 5) return null;
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const p of topSlice) {
        if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0];
        if (p[2] < z0) z0 = p[2]; if (p[2] > z1) z1 = p[2];
      }
      return Math.max(x1 - x0, z1 - z0) / Hc;
    })();
    const latAxis = bb.size[0] >= bb.size[2] ? 0 : 2;
    const cTop = clusterCount1D(topSlice, latAxis, 0.03 * Hc);
    const cBot = clusterCount1D(botSlice, latAxis, 0.03 * Hc);
    const score = (pinch != null ? 1 : 0) + (topExt != null && topExt < 0.35 ? 1 : 0)
      + (cTop < cBot ? 1 : 0) + (cBot >= 2 && cBot <= 6 ? 1 : 0);
    results.push({ key, pts: norm, H: Hc, pinch, topExt, cTop, cBot, score,
      topShare: topSlice.length / Math.max(1, triples.length), bScore: null });
  }
  let best = Math.max(...results.map((r) => r.score));
  let pool = results.filter((r) => r.score === best);
  if (pool.length > 1) {
    // Tie-break: (1) keep only compact tops — a slab through the body is
    // never a head; (2) the head cap holds far more vertices than a hand
    // or tail tip (a 0.08H head ball vs a 0.028H hand ball); (3) adaptive
    // neck/head counts; (4) detectUpAxis.
    const compact = pool.filter((r) => r.topExt != null && r.topExt <= 0.35);
    if (compact.length > 0) pool = compact;
    const maxShare = Math.max(...pool.map((r) => r.topShare ?? 0));
    const byShare = pool.filter((r) => (r.topShare ?? 0) >= 0.7 * maxShare);
    if (byShare.length > 0) pool = byShare;
    if (pool.length > 1) {
      for (const r of pool) {
        try {
          const props = measureBodyProportions(r.pts);
          const c = neckHeadCounts(r.pts.flat(), r.H, props.measured ? props : null);
          r.bScore = c.neckVertsNear + c.headVertsNear;
        } catch (e) { r.bScore = 0; }
      }
      const bestB = Math.max(...pool.map((r) => r.bScore ?? 0));
      if (bestB > 0) pool = pool.filter((r) => (r.bScore ?? 0) === bestB);
    }
  }
  if (pool.length === 1) return { ...pool[0], upAxis: pool[0].key.split('-')[0] };
  return { ...(results.find((r) => r.key === detectedKey) || results[0]), upAxis: detected.axis };
}

// Centre of the body axis.
//   cx: bbox centre along x. The band median is unstable here: a
//   fibSphere-sampled ellipsoid has an arcsine x-marginal (mass at the two
//   ends, empty middle), so on the wolf the band median lands on the tail
//   side (-0.34) while the bbox centre — head tip vs tail tip — is -0.01.
//   (A one-sided weapon would pull it; that is the known limit, shared
//   with rig.js which also centres on the bbox.)
//   cz: median z of the torso COLUMN (|x - cx| < 0.13H) in the torso band
//   [0.55H, 0.75H]. A plain median of the band is dragged forward by the
//   arms (measured +0.10 on a bent-arm mesh: arms 1600 verts vs torso
//   ~350); the column excludes the arms, which start outside it.
function bodyAxis(pts, H, feetY) {
  const band = pts.filter((p) => {
    const f = (p[1] - feetY) / H;
    return f >= 0.55 && f <= 0.75;
  });
  if (band.length < 20) return [0, 0];
  let x0 = Infinity, x1 = -Infinity;
  for (const p of pts) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; }
  const cx = (x0 + x1) / 2;
  // Midhinge (p25+p75)/2 of the column's z, not the median: the column of a
  // fibSphere-sampled ellipsoid holds only the front/back wall points
  // (z ~ +/-0.19, no central mode), so a median lands on whichever wall
  // has one vertex more (measured +0.175 on the wolf); the midhinge of a
  // symmetric distribution is its centre. (A wall-peak histogram was
  // tried and reverted: on grid-sampled surfaces the central bin — the
  // two side segments at z ~ 0 — is taller than either wall peak, so the
  // peaks do not identify the walls.)
  // Known limit: a large one-sided front protrusion in this band (a
  // chest bump) drags cz forward (measured +0.05H). The shoulder
  // landmark does NOT use cz for its z (it is measured from the arm
  // vertices at the torso edge instead), so a biased cz cannot bend a
  // straight arm; other landmarks shift with the frame but stay
  // self-consistent, and the facing cues lose margin (the head cue can
  // drop below threshold) without flipping.
  const col = band.filter((p) => Math.abs(p[0] - cx) < 0.13 * H);
  const zs = (col.length >= 20 ? col : band).map((p) => p[2]);
  const cz = (percentile(zs, 0.25) + percentile(zs, 0.75)) / 2;
  return [cx, cz];
}
//
// measureBodyProportions / detectBodyForm / detectRestPose re-detect the up
// axis internally (rig.js), so on a mesh where detectUpAxis itself is wrong
// (e.g. an armless mesh: the foot-front sliver wins the leg-gap heuristic
// and the frame becomes Z-up with height 0.4 instead of 1.77) their
// fractions are fractions of the WRONG height. Detect that by comparing
// proportions.height / proportions.upAxis against the verified frame and
// re-measure the anchors this module actually needs (chin, shoulder,
// groin, head centre, rest pose) directly on the verified frame.
// ---------------------------------------------------------------------------
function remeasureAnchors(pts, { H, feetY, cx, cz, yf }) {
  const band = (y0f, y1f, test) => pts.filter((p) => {
    const f = yf(p);
    return f >= y0f && f <= y1f && (!test || test(p));
  });
  const central = (p) => Math.abs(p[0] - cx) < 0.12 * H && Math.abs(p[2] - cz) < 0.12 * H;
  // Chin: highest narrow slice in [0.72H, 0.88H] (same idea as rig.js).
  let chinYFrac = 0.84;
  {
    const b90 = band(0.88, 0.94, central);
    const w90 = b90.length >= 10
      ? Math.max(...b90.map((p) => p[0])) - Math.min(...b90.map((p) => p[0])) : null;
    for (let s = 7; s >= 0; s--) {
      const y0 = 0.72 + (s * 0.16) / 8, y1 = y0 + 0.16 / 8;
      const b = band(y0, y1, central);
      if (b.length < 10) continue;
      const w = Math.max(...b.map((p) => p[0])) - Math.min(...b.map((p) => p[0]));
      if (w90 != null && w < 0.85 * w90) { chinYFrac = y0 + 0.01; break; }
    }
  }
  let headCenterYFrac = null, headFrac = null;
  {
    const hb = band(chinYFrac, 1.5);
    if (hb.length >= 10) {
      const topY = Math.max(...hb.map((p) => p[1]));
      const { center, radius } = headFromTop(hb, topY);
      headCenterYFrac = (center[1] - feetY) / H;
      headFrac = (2 * radius) / H;
    }
  }
  // Shoulder: p90 of the y of arm verts (outside the torso, upper body).
  let shoulderYFrac = null;
  {
    const armBand = pts.filter((p) => Math.abs(p[0] - cx) > 0.09 * H && yf(p) >= 0.55 && yf(p) <= 0.95);
    if (armBand.length >= 20) {
      const ys = armBand.map((p) => p[1]).sort((a, b) => a - b);
      shoulderYFrac = (ys[Math.floor(0.90 * (ys.length - 1))] - feetY) / H;
    }
  }
  // Groin: first centre-column band going up with >=3 verts after >=2
  // empty bands (the crotch — the legs separate here).
  let hipYFrac = null;
  {
    const col = (y0, y1) => pts.filter((p) => p[1] >= y0 && p[1] < y1
      && Math.abs(p[0] - cx) < 0.015 * H && Math.abs(p[2] - cz) < 0.08 * H);
    let empty = 0;
    for (let s = 0; s < 60; s++) {
      const y0 = feetY + 0.05 * H + s * 0.01 * H, y1 = y0 + 0.01 * H;
      if (col(y0, y1).length >= 3) { if (empty >= 2) hipYFrac = (y0 + 0.005 * H - feetY) / H; break; }
      empty++;
    }
  }
  // Rest pose: mean y of the 2% most lateral verts (same rule as rig.js).
  let restPose = 'arms-down';
  {
    const sorted = [...pts].sort((a, b) => Math.abs(b[0] - cx) - Math.abs(a[0] - cx));
    const top = sorted.slice(0, Math.max(20, Math.floor(sorted.length * 0.02)));
    const meanY = top.reduce((s, v) => s + (v[1] - feetY) / H, 0) / top.length;
    restPose = meanY >= 0.70 ? 't-pose' : meanY >= 0.56 ? 'a-pose' : 'arms-down';
  }
  return { measured: true, chinYFrac, shoulderYFrac, hipYFrac, headCenterYFrac, headFrac,
    armDirFrac: null, restPose, remeasured: true };
}

// ---------------------------------------------------------------------------
// New measurement methods (calibration round): narrowest cross-section per
// limb segment + ball-joint (sphere) fit. Both are pure and exported so the
// calibration tests and the page can use them directly.
// ---------------------------------------------------------------------------
const isVec3 = (p) => Array.isArray(p) && p.length === 3 && p.every((v) => Number.isFinite(v));
// Loose triples conversion for the section/sphere helpers: unlike
// toTriples() this does NOT require >= 20 vertices or a non-degenerate
// bbox — a joint region can be a small cloud.
function toTriplesLoose(positions) {
  if (Array.isArray(positions) && positions.length && Array.isArray(positions[0])) {
    for (const p of positions) if (!isVec3(p)) throw new Error('measureNarrowestSection: positions must be a flat xyz array or an array of finite [x, y, z] triples');
    return positions.map((p) => [...p]);
  }
  const raw = positions;
  // An empty cloud is not an error: it has no cross-section (null).
  if (raw && typeof raw.length === 'number' && raw.length === 0) return [];
  if (!raw || typeof raw.length !== 'number' || raw.length % 3 !== 0) {
    throw new Error('measureNarrowestSection: positions must be a flat xyz array (length a multiple of 3) or an array of [x, y, z] triples');
  }
  const out = [];
  for (let i = 0; i < raw.length; i += 3) {
    const p = [raw[i], raw[i + 1], raw[i + 2]];
    if (!p.every(Number.isFinite)) throw new Error(`measureNarrowestSection: vertex ${i / 3} is not finite`);
    out.push(p);
  }
  return out;
}

// measureNarrowestSection(positions, seed, axisDir, opts): scan thin
// cross-sections perpendicular to axisDir around `seed` (a point on the
// limb axis) and return the NARROWEST one — the wrist and ankle sit at the
// narrowest cross-section of their limb segment, so a traced joint that
// lands on a bulge (hand ball, calf) is pulled to the true joint.
// opts: halfLength (scan +/- m, default 0.05), sliceStep (m, default
// 0.005), tubeRadius (max perpendicular distance from the axis, default
// 0.06), minPoints (per slice, default 8). Returns
// { pos, radius, widthMm, slices, method } or null when no slice has
// enough points.
export function measureNarrowestSection(positions, seed, axisDir, opts = {}) {
  if (!isVec3(seed)) throw new Error('measureNarrowestSection: seed must be a finite [x, y, z] array');
  if (!isVec3(axisDir)) throw new Error('measureNarrowestSection: axisDir must be a finite [x, y, z] array');
  const axis = norm3(axisDir);
  if (len3(axis) < 1e-9) throw new Error('measureNarrowestSection: axisDir must not be the zero vector');
  const triples = toTriplesLoose(positions);
  const halfLength = opts.halfLength != null ? opts.halfLength : 0.05;
  const sliceStep = opts.sliceStep != null ? opts.sliceStep : 0.005;
  const tubeRadius = opts.tubeRadius != null ? opts.tubeRadius : 0.06;
  const minPoints = opts.minPoints != null ? opts.minPoints : 8;
  if (!(halfLength > 0) || !(sliceStep > 0) || !(tubeRadius > 0)) {
    throw new Error('measureNarrowestSection: halfLength, sliceStep and tubeRadius must be positive numbers');
  }
  let best = null;
  let slices = 0;
  const cands = [];
  for (let s = -halfLength; s <= halfLength + 1e-12; s += sliceStep) {
    const slab = [];
    for (const p of triples) {
      const along = dot3(sub3(p, seed), axis);
      if (Math.abs(along - s) > sliceStep / 2) continue;
      const perp = sub3(sub3(p, seed), scale3(axis, along));
      if (len3(perp) > tubeRadius) continue;
      slab.push(p);
    }
    if (slab.length < minPoints) continue;
    slices++;
    const ctr = centroid(slab);
    let r2 = 0;
    for (const p of slab) {
      const d = sub3(p, ctr);
      const along = dot3(d, axis);
      const px = d[0] - along * axis[0], py = d[1] - along * axis[1], pz = d[2] - along * axis[2];
      r2 += px * px + py * py + pz * pz;
    }
    const radius = Math.sqrt(r2 / slab.length);
    cands.push({ pos: ctr, radius });
    if (!best || radius < best.radius) best = { pos: ctr, radius };
  }
  if (!best) return null;
  // A waist is a plateau of equally narrow slices: the joint belongs at
  // the CENTRE of the plateau, not at its first (or nearest) edge — so
  // return the centroid of all slices tied at the minimum radius.
  const minR = best.radius;
  const tied = cands.filter((c) => c.radius <= minR + 1e-9);
  const pos = centroid(tied.map((c) => c.pos));
  return { pos, radius: minR, widthMm: 2 * minR * 1000, slices,
    method: 'narrowest-cross-section' };
}

// Solve a small dense linear system (Gaussian elimination with partial
// pivoting). Returns the solution or null when the matrix is singular.
function solveLinear(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    if (Math.abs(M[piv][col]) < 1e-12) return null;
    if (piv !== col) { const tmp = M[col]; M[col] = M[piv]; M[piv] = tmp; }
    for (let r = col + 1; r < n; r++) {
      const f = M[r][col] / M[col][col];
      for (let k = col; k <= n; k++) M[r][k] -= f * M[col][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = M[i][n];
    for (let k = i + 1; k < n; k++) s -= M[i][k] * x[k];
    x[i] = s / M[i][i];
  }
  return x;
}

// fitBallJoint(points): fit a sphere to a cloud of points around a joint
// (a ball joint — shoulder, hip — is a ball in a socket, so its centre is
// the centre of the best-fit sphere through the joint surface). Algebraic
// (Kasa) least-squares fit: 2x*cx + 2y*cy + 2z*cz + d = x^2+y^2+z^2 with
// d = R^2 - |c|^2. Returns { center, radius, rmsMm, n } or null when the
// points do not determine a sphere (< 4 points, or a singular system).
export function fitBallJoint(points) {
  if (!Array.isArray(points) || points.length < 4) return null;
  for (const p of points) if (!isVec3(p)) return null;
  // Normal equations for the 4 unknowns [cx, cy, cz, d].
  const AtA = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  const Atb = [0, 0, 0, 0];
  for (const p of points) {
    const row = [2 * p[0], 2 * p[1], 2 * p[2], 1];
    const rhs = p[0] * p[0] + p[1] * p[1] + p[2] * p[2];
    for (let i = 0; i < 4; i++) {
      Atb[i] += row[i] * rhs;
      for (let j = 0; j < 4; j++) AtA[i][j] += row[i] * row[j];
    }
  }
  const sol = solveLinear(AtA, Atb);
  if (!sol) return null;
  const center = [sol[0], sol[1], sol[2]];
  const r2 = sol[3] + dot3(center, center);
  if (!(r2 > 0) || !center.every(Number.isFinite)) return null;
  const radius = Math.sqrt(r2);
  let se = 0;
  for (const p of points) se += (dist3(p, center) - radius) ** 2;
  return { center, radius, rmsMm: Math.sqrt(se / points.length) * 1000, n: points.length };
}

// Refine one joint with the narrowest cross-section around it: search
// +/-0.04H along the limb axis for the narrowest slice and move the joint
// there when it is within 0.03H of the traced position (a further move is
// not a refinement, it is a different joint — the original is kept).
// Returns { pos, refined, shiftMm, reason }.
export function refineJointByNarrowestSection(positions, jointPos, axisDir, heightM, opts = {}) {
  if (!isVec3(jointPos)) throw new Error('refineJointByNarrowestSection: jointPos must be a finite [x, y, z] array');
  const H = Number(heightM);
  if (!Number.isFinite(H) || H <= 0) throw new Error(`refineJointByNarrowestSection: heightM must be a positive number, got ${heightM}`);
  const halfLength = opts.halfLength != null ? opts.halfLength : 0.04 * H;
  const maxShift = opts.maxShift != null ? opts.maxShift : 0.03 * H;
  const sec = measureNarrowestSection(positions, jointPos, axisDir, {
    halfLength,
    sliceStep: opts.sliceStep != null ? opts.sliceStep : 0.005 * H,
    tubeRadius: opts.tubeRadius != null ? opts.tubeRadius : 0.06 * H,
  });
  if (!sec) return { pos: [...jointPos], refined: false, shiftMm: 0, reason: 'no cross-section found near the joint' };
  const shift = dist3(sec.pos, jointPos);
  if (shift > maxShift) {
    return { pos: [...jointPos], refined: false, shiftMm: shift * 1000,
      reason: 'narrowest section is further than 0.03H from the joint; keeping the traced position' };
  }
  return { pos: sec.pos, refined: true, shiftMm: shift * 1000, radiusMm: sec.widthMm / 2,
    reason: 'narrowest cross-section' };
}

export function measureLandmarks(input) {
  const triples = toTriples(input);
  const warnings = [];
  const unmeasured = [];
  const warn = (code, message) => {
    if (!warnings.some((w) => w.code === code)) warnings.push({ code, message });
  };
  const flagFallback = (role, reason) => {
    if (!unmeasured.includes(role)) unmeasured.push(role);
    warn(`FALLBACK_${role.toUpperCase()}`, `${role}: ${reason}; using HEIGHT_RATIOS guess`);
  };

  // --- canonical Y-up frame ---
  // With an explicit caller hint ('y'/'z'), trust it. Otherwise detectUpAxis
  // is only a first guess: verify all six orientations by measurement
  // (pickOrientation) and keep the detector as the tie-break. The measured
  // proportions/form/rest pose below are then computed on the canonical
  // frame (their rig.js internals re-detect the up axis, which is correct
  // once the frame is already head-up) instead of the raw triples, so a
  // mis-detected raw axis cannot flip the proportions too.
  let pts, up;
  if (input.up === 'y' || input.up === 'z') {
    const canon = canonicalizePositions(triples, { axis: input.up, headEnd: 'max' });
    pts = canon.positions;
    up = canon.upAxis;
  } else {
    const detected = detectUpAxis(triples);
    const picked = pickOrientation(triples, detected);
    pts = picked.pts;
    up = picked.upAxis;
    if (picked.key !== `${detected.axis}-${detected.headEnd}`) {
      warn('UP_AXIS_CORRECTED', `up axis ${detected.axis}-${detected.headEnd} contradicted by measured geometry (bulkiest slice / head-vs-feet clusters); using ${picked.key}`);
    }
    if (detected.confidence === 'low') {
      warn('UP_AXIS_LOW_CONFIDENCE', `up axis detection is low-confidence (${detected.reason || 'no clear leg gap'}); verified by measurement as ${picked.key}`);
    }
  }
  const bb = bboxOf(pts);
  const H = bb.size[1];
  if (!(H > 1e-6)) {
    throw new Error('measureLandmarks: DEGENERATE_MESH: canonical height is zero');
  }
  const feetY = bb.min[1];
  // Body axis (median of horizontal-slice centroids — a plain median is
  // pulled off-axis by bent limbs, a bbox centre by a weapon in one hand).
  const [cx, cz] = bodyAxis(pts, H, feetY);
  const yf = (p) => (p[1] - feetY) / H;
  const flatCanon = [];
  for (const p of pts) flatCanon.push(p[0], p[1], p[2]);

  // --- proportions / form / rest pose (measured, from js/rig.js) ---
  // rig.js re-detects the up axis internally, so on a mesh where that
  // detection is wrong its fractions are fractions of the wrong height.
  // Verify against the frame pickOrientation just verified; if the height
  // or axis disagrees, re-measure the anchors on the verified frame.
  let proportions = null;
  try { proportions = measureBodyProportions(pts); } catch (e) { proportions = null; }
  let remeasured = false;
  if (proportions && proportions.measured
    && (Math.abs(proportions.height - H) > 0.02 * H || proportions.upAxis !== 'y')) {
    warn('PROPORTIONS_WRONG_FRAME',
      `measureBodyProportions used up axis ${proportions.upAxis} (height ${(+proportions.height).toFixed(3)}) but the verified frame is Y-up (height ${H.toFixed(3)}); re-measuring anchors on the verified frame`);
    proportions = remeasureAnchors(pts, { H, feetY, cx, cz, yf });
    remeasured = true;
  }
  let det = null;
  try { det = detectBodyForm(pts); } catch (e) { det = null; }
  let rest = null;
  if (remeasured) {
    rest = { restPose: proportions.restPose, handYFrac: null, confidence: 'medium',
      reason: 're-measured on the verified frame (rig.js rest pose used the wrong up axis)' };
  } else {
    try { rest = detectRestPose(pts, proportions && proportions.measured ? proportions : null); } catch (e) { rest = null; }
  }

  // Quadruped check on the VERIFIED frame (same rule as rig.js: length /
  // height > 1.2, or > 1.1 with 4 ground quadrants). detectBodyForm
  // re-detects the up axis internally and can be fooled the same way
  // detectUpAxis is — an armless mesh reads as 4.48x long in the Z frame
  // and becomes a "quadruped" there.
  const myRatio = Math.max(bb.size[0], bb.size[2]) / H;
  let myQuadrants = 0;
  {
    const yGround = feetY + 0.25 * H;
    const quads = new Set();
    for (const p of pts) {
      if (p[1] > yGround) continue;
      quads.add((p[0] >= cx ? 'R' : 'L') + (p[2] >= cz ? 'F' : 'B'));
    }
    myQuadrants = quads.size;
  }
  const myIsQuad = myRatio > 1.2 || (myRatio > 1.1 && myQuadrants >= 4);

  // Fallback x-offsets start at plain human ratios (0.11H shoulders, 0.06H
  // hips). The biped branch refines them from measured geometry (torso edge
  // for shoulders, leg-cluster centres for hips) before any limb fallback
  // can use them — the raw proportions widths are NOT used here, because
  // shoulderWidth in T-pose is the arm span, not the torso.
  const ctx = { cx, cz, feetY, H, shoulderHalf: 0.11 * H, hipHalf: 0.06 * H };

  // --- form ---
  let form;
  const forcedDef = input.form ? (getBodyFormDefinition(input.form) || BODY_FORMS[input.form] || null) : null;
  if (input.form && !forcedDef) {
    warn('FORM_UNKNOWN', `requested form '${input.form}' is not a known body form; detecting from geometry instead`);
  }
  if (forcedDef) {
    form = { id: forcedDef.id, label: forcedDef.label, kind: forcedDef.kind || 'biped',
      confidence: 0.6, method: 'fallback', reason: 'caller-specified form override; not re-detected from geometry' };
  } else if (det && det.form && det.form !== 'unknown') {
    const def = getBodyFormDefinition(det.variantId) || null;
    const confByLevel = { high: 0.9, medium: 0.7, low: 0.4 };
    form = {
      id: det.variantId || det.form,
      label: det.variantLabel || (def ? def.label : det.form),
      kind: def ? (def.kind || 'biped') : (det.form === 'quadruped' ? 'quadruped' : 'biped'),
      confidence: confByLevel[det.confidence] ?? 0.7,
      method: 'measured',
      reason: (det.reasons || []).join('; ') || `detected ${det.form}`,
    };
  } else {
    form = { id: 'standard', label: 'Standard human', kind: 'biped',
      confidence: 0.3, method: 'fallback',
      reason: (det && det.reasons ? det.reasons.join('; ') : 'body form could not be detected from geometry') + '; using standard-human ratios' };
    warn('FORM_FALLBACK', 'body form could not be detected; assuming standard human');
  }
  // Override when rig.js disagrees with the verified-frame measurement
  // (its internal up-axis detection can call a human a quadruped, or a
  // quadruped a human — the verified frame decides, never the heuristic).
  if (!forcedDef && ((myIsQuad && form.kind !== 'quadruped') || (!myIsQuad && form.kind === 'quadruped'))) {
    warn('FORM_CORRECTED',
      `detectBodyForm reported ${form.id} but the verified frame measures length/height ${myRatio.toFixed(2)} with ${myQuadrants}/4 ground quadrants; using ${myIsQuad ? 'quadruped' : 'standard human'}`);
    if (myIsQuad) {
      const qdef = getBodyFormDefinition('quadruped') || null;
      form = { id: 'quadruped', label: qdef ? qdef.label : 'Quadruped', kind: 'quadruped',
        confidence: 0.7, method: 'measured',
        reason: `length/height ${myRatio.toFixed(2)} on the verified Y-up frame → quadruped` };
    } else {
      form = { id: 'standard', label: 'Standard human', kind: 'biped',
        confidence: 0.7, method: 'measured',
        reason: `length/height ${myRatio.toFixed(2)} on the verified Y-up frame → human, not quadruped` };
    }
  }
  const isQuad = myIsQuad;
  if (isQuad) ctx.quad = quadGeometry(pts, bb, H, feetY);

  // --- neck/head support cross-check (same candidates as checkNeckHeadGeometry) ---
  let neckSupport = null;
  try {
    const counts = neckHeadCounts(flatCanon, H, proportions && proportions.measured ? proportions : null);
    neckSupport = counts;
    // Also run the full geometry check once so a hollow neck/head is visible.
    const geo = checkNeckHeadGeometry(flatCanon, H, proportions && proportions.measured ? proportions : null);
    if (!geo.usable) warn('NECK_HEAD_NO_GEOMETRY', geo.error || 'neck/head have no surrounding geometry');
  } catch (e) { /* support check is advisory only */ }

  const landmarks = {};
  const extra = {}; // facing / armBendL/R / armSwingL/R (extension fields)
  const setMeasured = (role, pos, confidence, detail) => {
    landmarks[role] = { pos: [...pos], confidence: clamp(confidence, 0, 1), method: 'measured', detail };
  };
  const setFallback = (role, reason) => {
    landmarks[role] = fallbackLandmark(role, ctx);
    flagFallback(role, reason);
  };

  if (isQuad) measureQuadruped(pts, { H, feetY, cx, cz, yf, bb, proportions, det, landmarks, setMeasured, setFallback, warn, flagFallback, ctx, qctx: ctx.quad, extra });
  else measureBiped(pts, { H, feetY, cx, cz, yf, bb, proportions, rest, neckSupport, landmarks, setMeasured, setFallback, warn, flagFallback, ctx, extra });

  // --- spine fallback if the branch produced none ---
  if (!landmarks.spine) {
    landmarks.spine = fallbackSpine(ctx);
    flagFallback('spine', 'no torso cross-section could be measured');
  }

  // --- measurements (distances between landmarks, in metres) ---
  const L = landmarks;
  const d = (a, b) => (L[a] && L[b] ? dist3(L[a].pos, L[b].pos) : null);
  const chinY = proportions && proportions.chinYFrac != null ? feetY + proportions.chinYFrac * H : feetY + 0.84 * H;
  const measurements = {
    // Head height = ball diameter (top - centre, doubled). Falls back to
    // top - chin when the head centre itself is a ratio guess.
    headHeight: L.headTop && L.headCenter && L.headCenter.method === 'measured'
      ? 2 * (L.headTop.pos[1] - L.headCenter.pos[1])
      : (L.headTop ? L.headTop.pos[1] - chinY : null),
    torsoLength: d('neck', 'pelvisCenter'),
    shoulderWidth: d('shoulderL', 'shoulderR'),
    hipWidth: d('hipL', 'hipR'),
    upperArmL: d('shoulderL', 'elbowL'),
    upperArmR: d('shoulderR', 'elbowR'),
    foreArmL: d('elbowL', 'wristL'),
    foreArmR: d('elbowR', 'wristR'),
    thighL: d('hipL', 'kneeL'),
    thighR: d('hipR', 'kneeR'),
    calfL: d('kneeL', 'ankleL'),
    calfR: d('kneeR', 'ankleR'),
  };

  // --- facing + arm swing (need the landmarks first) ---
  const facing = measureFacing(pts, { H, feetY, cx, cz, isQuad, qctx: ctx.quad }, landmarks, warn);
  extra.facing = facing;
  // armBend is written by the branches; guarantee the fields exist even
  // if a branch path forgot one.
  for (const sL of ['L', 'R']) {
    if (!extra[`armBend${sL}`]) armBendFallback(extra, flagFallback, `armBend${sL}`, 'arm bend was not computed');
  }
  // Arm swing axis = facing x upper-arm direction: the axis the arm should
  // rotate about to swing forward/back. 'measured' only when the facing AND
  // the arm landmarks are measured. When the arm direction cannot be
  // measured at all the field is omitted entirely, with the reason in
  // warnings[] — a swing axis from a guessed arm would be a guess.
  for (const sL of ['L', 'R']) {
    const shoulder = landmarks[`shoulder${sL}`];
    const elbow = landmarks[`elbow${sL}`];
    const wrist = landmarks[`wrist${sL}`];
    let upper = null;
    if (shoulder && elbow && elbow.method === 'measured') upper = norm3(sub3(elbow.pos, shoulder.pos));
    else if (shoulder && wrist && wrist.method === 'measured') upper = norm3(sub3(wrist.pos, shoulder.pos));
    if (!upper || len3(upper) < 1e-9) {
      warn('ARM_SWING_UNMEASURED', `arm swing axis ${sL} cannot be derived: the ${sL} arm direction was not measured`);
      continue;
    }
    const axis = norm3(cross3(facing.vec, upper));
    if (len3(axis) < 1e-9) {
      warn('ARM_SWING_UNMEASURED', `arm swing axis ${sL} cannot be derived: the facing is parallel to the ${sL} arm`);
      continue;
    }
    const measured = facing.method === 'measured' && elbow && elbow.method === 'measured';
    extra[`armSwing${sL}`] = { axis, confidence: measured ? 0.85 : FALLBACK_CONFIDENCE, method: measured ? 'measured' : 'fallback-ratio',
      detail: measured ? 'facing x upper-arm direction (both measured)'
        : 'facing or elbow is a ratio guess; axis follows the measured arm direction but the facing is guessed' };
  }

  // Optional refinement (input.refineJoints === true only — the default
  // measurement is unchanged): pull each measured wrist/ankle to the
  // narrowest cross-section of its limb segment. A traced joint that
  // lands on a bulge (hand ball, calf) is corrected to the true joint;
  // a joint whose narrowest section is further than 0.03H away is left
  // alone (that is a different joint, not a refinement).
  const refinements = [];
  if (input.refineJoints === true) {
    const refineOne = (role, fromRole, toRole) => {
      const lm = landmarks[role];
      if (!lm || lm.method !== 'measured') return;
      const a = landmarks[fromRole], b = landmarks[toRole];
      let dir = null;
      if (a && b) dir = norm3(sub3(b.pos, a.pos));
      else if (role.startsWith('ankle')) dir = [0, 1, 0]; // leg axis is vertical
      if (!dir || len3(dir) < 1e-9) return;
      const r = refineJointByNarrowestSection(pts, lm.pos, dir, H);
      if (r.refined) {
        landmarks[role] = { ...lm, pos: r.pos,
          detail: lm.detail + `; refined by narrowest cross-section (shift ${r.shiftMm.toFixed(1)} mm)` };
        refinements.push({ role, shiftMm: Math.round(r.shiftMm * 10) / 10, method: 'narrowest-cross-section' });
      }
    };
    refineOne('wristL', 'elbowL', 'wristL');
    refineOne('wristR', 'elbowR', 'wristR');
    refineOne('ankleL', 'kneeL', 'ankleL');
    refineOne('ankleR', 'kneeR', 'ankleR');
  }

  return {
    form,
    height: H,
    up,
    bbox: { min: [...bb.min], max: [...bb.max] },
    landmarks,
    measurements,
    warnings,
    unmeasured,
    refinements,
    facing: extra.facing,
    armBendL: extra.armBendL,
    armBendR: extra.armBendR,
    ...(extra.armSwingL ? { armSwingL: extra.armSwingL } : {}),
    ...(extra.armSwingR ? { armSwingR: extra.armSwingR } : {}),
  };
}

// ---------------------------------------------------------------------------
// biped branch
// ---------------------------------------------------------------------------
function measureBiped(pts, env) {
  const { H, feetY, cx, cz, yf, proportions, rest, neckSupport } = env;
  const { landmarks, setMeasured, setFallback, warn, flagFallback, ctx, extra } = env;
  const band = (y0f, y1f, test) => pts.filter((p) => {
    const f = yf(p);
    return f >= y0f && f <= y1f && (!test || test(p));
  });

  const chinFrac = proportions && proportions.chinYFrac != null ? proportions.chinYFrac : 0.84;
  const shoulderFrac = proportions && proportions.shoulderYFrac != null ? proportions.shoulderYFrac : HEIGHT_RATIOS.shoulder;
  const groinFrac = proportions && proportions.hipYFrac != null ? proportions.hipYFrac : HEIGHT_RATIOS.groin;
  let shoulderY = feetY + shoulderFrac * H;
  let shoulderFracM = shoulderFrac; // measured shoulder height (fraction)
  let shoulderX = null; // measured torso half-width at shoulder height
  let shoulderZ = cz; // measured arm centreline z at the torso edge (below)
  const groinY = feetY + groinFrac * H;

  // --- head: top = highest central vertex; centre = top - radius ---
  // The measured chin (head centre - head radius) is captured here: the
  // proportions chin reads too high on a chibi (0.83H for a 0.75H chin),
  // which would bias the neck band upward.
  let chinFracM = chinFrac;
  const headVerts = band(chinFrac, 1.5);
  if (headVerts.length >= 10) {
    const central = headVerts.filter((p) => Math.abs(p[0] - cx) < 0.12 * H && Math.abs(p[2] - cz) < 0.12 * H);
    const topY = central.length ? Math.max(...central.map((p) => p[1])) : Math.max(...headVerts.map((p) => p[1]));
    const { center: hc, radius: headR } = headFromTop(headVerts, topY);
    const chinM = (hc[1] - headR - feetY) / H;
    if (chinM > 0.60 && chinM < 0.95) chinFracM = chinM;
    setMeasured('headTop', [hc[0], topY, hc[2]], 0.9, `highest central head vertex (${headVerts.length} head vertices)`);
    setMeasured('headCenter', hc, 0.9, `head ball centre = top - radius (${(headR / H).toFixed(3)}H) from ${headVerts.length} head vertices`);
  } else {
    setFallback('headTop', 'too few vertices above the chin');
    setFallback('headCenter', 'too few vertices above the chin');
  }

  // --- shoulder: the ARM ATTACHMENT point (shoulder ball), measured ---
  // POSROT (2026-12-01): the shoulder landmark is the point where the arm
  // attaches (the shoulder ball), NOT the clavicle and NOT the torso
  // surface at shoulder height. The old definition read the torso edge
  // (p90 of the ellipse-corrected shoulder-band estimates) at the
  // proportions shoulder height (p90 of the "arm" verts): on an
  // arms-down character the band holds the hanging arm, so p90 read the
  // arm (nv2: 0.191H vs a 0.114H torso), and the height read the
  // head/hat/horns (nv2: 0.796H vs the ball at 0.70H) — the landmark was
  // 175 mm from the clavicle ground truth and 102 mm from the ball.
  // The ball is measured directly for a steep arm (arms-down / A-pose):
  // the shoulder cap is a hemisphere centred on the ball, so its topmost
  // vertex sits directly above the ball: ball = (top-cluster centre,
  // capTopY - rArm). For a horizontal arm (T-pose) the cap's top ridge
  // runs the whole arm, so the ball is instead the torso edge at
  // shoulder height — which the old method already reads well there
  // (X-Bot: 18 mm from the ball). The torso half-width is the MODE
  // (histogram peak, 0.01H bins) of the ellipse-corrected band
  // estimates: the torso wall is the dominant surface in the band,
  // the arm is a thin tail (p90 read the arm; the median reads the arm
  // on boss1, where the arms-out cross the band).
  // (Before the neck scan: the neck band is shoulder..chin, and a biased
  // shoulder height biases the neck, the shoulders and the arm trace.)
  let torsoHalf = null; // measured torso half-width at shoulder height
  let ballCapTopY = null; // cap-top height per side, for the rArm refinement
  let ballCapG = null; // cap-top geometric factor g per side (see the ball block)
  {
    const torsoBand = band(0.58, 0.72);
    if (torsoBand.length >= 20) {
      const rz = Math.max(...torsoBand.map((p) => Math.abs(p[2] - cz)));
      const ests = [];
      for (const p of torsoBand) {
        if (Math.abs(p[2] - cz) < 0.04 * H) continue; // arm vertices are shallower than this
        if (!(rz > 1e-6)) continue;
        const q = clamp(1 - (p[2] - cz) ** 2 / (rz * rz), 0.05, 1);
        ests.push(Math.abs(p[0] - cx) / Math.sqrt(q));
      }
      // Histogram mode (0.01H bins): the torso wall is a sharp peak, the
      // arm a spread tail. POSROT: reject a mode below 0.05H — that is
      // the near-midline garbage bin, not the wall (the ellipse
      // correction divides a tiny |x-cx| by sqrt(q) for front/back
      // surface verts, and those dominate the histogram on some meshes:
      // measured mode 0.035H on X-Bot, which dragged the shoulder
      // landmark and the arm-chain seed 100 mm low and broke the
      // T-pose elbow by 240 mm). A rejected mode falls back to the
      // median, which reads the true edge on those meshes (nv2 p50 =
      // 0.114H). The mode is kept when it is plausible — the blob needs
      // it (the median alone breaks the blob's right arm).
      if (ests.length >= 20) {
        const bins = new Map();
        for (const e of ests) {
          const b = Math.floor(e / (0.01 * H));
          bins.set(b, (bins.get(b) || 0) + 1);
        }
        let bestB = -1, bestC = 0;
        for (const [b, c] of bins) if (c > bestC) { bestC = c; bestB = b; }
        if (bestB >= 0) torsoHalf = (bestB + 0.5) * 0.01 * H;
      }
      if (torsoHalf != null && torsoHalf < 0.05 * H) torsoHalf = null; // midline garbage, not the wall
      if (torsoHalf == null) {
        // POSROT: when MOST ests are near-midline garbage (a boxy torso:
        // X-Bot has 76% of ests below 0.05H, so the median is garbage
        // too), the wall is in the UPPER tail, not the centre — p90
        // reads it (X-Bot p90 = 0.075H = the true edge, where the old
        // p90 code put the shoulder 18 mm from the ball). Otherwise the
        // median is the wall (nv2 p50 = 0.114H).
        const fracSmall = ests.length ? ests.filter((e) => e < 0.05 * H).length / ests.length : 0;
        const e = percentile(ests, fracSmall > 0.5 ? 0.9 : 0.5);
        if (e != null) torsoHalf = e;
      }
      if (torsoHalf != null && !(torsoHalf > 0.03 * H && torsoHalf < 0.30 * H)) torsoHalf = null;
    }
    if (torsoHalf == null) {
      torsoHalf = 0.11 * H;
      warn('SHOULDER_EDGE_UNMEASURED', 'torso edge at shoulder height could not be read; using the 0.11H ratio');
    }
    shoulderX = torsoHalf;
    // Steep arm (arms-down / A-pose): the ball from the arm cap top.
    // The head/hat/horns cannot vote: only vertices below the chin.
    let armDirYEst = null, armDirXEst = null;
    if (proportions && proportions.armDirFrac) { armDirXEst = proportions.armDirFrac[0]; armDirYEst = proportions.armDirFrac[1]; }
    else if (rest) {
      armDirXEst = rest.restPose === 't-pose' ? 1 : rest.restPose === 'a-pose' ? 0.7071 : 0.12;
      armDirYEst = rest.restPose === 't-pose' ? 0 : rest.restPose === 'a-pose' ? -0.7071 : -0.9928;
    }
    const steepArm = armDirYEst != null && Math.abs(armDirYEst) > 0.6;
    const chinY = feetY + chinFracM * H;
    const ballBySide = {};
    if (steepArm) {
      for (const side of [1, -1]) {
        const sL = side > 0 ? 'L' : 'R';
        const lat = pts.filter((p) => (p[0] - cx) * side > torsoHalf + 0.005 * H
          && p[1] < chinY && p[1] > feetY + 0.55 * H && Math.abs(p[2] - cz) < 0.15 * H);
        if (lat.length < 20) continue;
        let topY = Math.max(...lat.map((p) => p[1]));
        // Top cluster WITHOUT the lateral cut, anchored at the lateral
        // top: the |x|>torsoHalf filter keeps only the outer half of
        // the cap dome, biasing the median outward by ~r/2 (measured
        // 24-29 mm on the arms-down synthetics). The full dome top is
        // symmetric around the ball, so take all near-top verts on this
        // side (|x-cx| > 0.05H keeps the neck/head centre out).
        // POSROT dome test: the top band must be a DOME (a small patch,
        // x/z spread <= 0.12H), not a broad flat surface. A hat brim
        // (nv2: cap read 0.790H, the hat, 65 mm above the true cap
        // 0.725H) and a trapezius / horn (boss1: cap 0.811H on one side,
        // 0.666H on the other) are wide in x/z at the top band, so the
        // search drops 0.01H at a time (max 0.10H) until the band is a
        // dome with >= 8 verts. A band with too few verts is skipped
        // the same way (the gap between the hat and the cap is empty).
        let top = [];
        let domeDrops = 0;
        for (let drop = 0; drop < 10; drop++) {
          top = pts.filter((p) => (p[0] - cx) * side > 0.05 * H
            && p[1] > topY - 0.01 * H && p[1] <= topY + 0.001 * H
            && p[1] < chinY && Math.abs(p[2] - cz) < 0.15 * H);
          if (top.length >= 8) {
            const sx = Math.max(...top.map((p) => p[0])) - Math.min(...top.map((p) => p[0]));
            const sz = Math.max(...top.map((p) => p[2])) - Math.min(...top.map((p) => p[2]));
            if (sx <= 0.12 * H && sz <= 0.12 * H) break; // a dome
          }
          topY -= 0.01 * H;
          domeDrops = drop + 1;
          if (topY < feetY + 0.55 * H) break;
        }
        if (top.length < 8) continue;
        // The cap tip region is small and centred on the ball for a steep
        // arm; its centroid is the ball's (x, z). The ball's y is the cap
        // top minus rArm * g, where g is the cap-top height above the
        // ball in units of rArm: the dome apex sits at S_y + r*cos(tilt)
        // and the tube's topmost lateral point at S_y + r*sin(tilt), so
        // the lateral top is r*max(cos, sin) above the ball — the dome's
        // top is a broad plateau, so the |x|>torsoHalf cut only shaves
        // it, it does not drop it. (g = 1 read the chibi A-pose 45 deg
        // ball 10 mm low, which alone tilted the upper-arm segment
        // enough to read a 7.9 deg bend on a straight arm; g = 0.707
        // there. An earlier apex-position test for g was too brittle —
        // a 5 mm apex shift swung g from 1 to 0.17 and broke the
        // arms-down shoulder by 24 mm — so g is just the tilt factor.)
        // rArm starts at the 0.03H prior and is refined from the traced
        // arm chain below.
        const ballX = median(top.map((p) => p[0]));
        let g = 1;
        if (armDirXEst != null && armDirYEst != null) {
          g = clamp(Math.max(Math.abs(armDirXEst), Math.abs(armDirYEst)), 0.7, 1);
        }
        ballBySide[sL] = {
          pos: [ballX, topY - 0.03 * H * g, median(top.map((p) => p[2]))],
          capTopY: topY,
          capG: g,
          domeDrops,
        };
      }
    }
    if (ballBySide.L && ballBySide.R) {
      // Both balls measured: the shoulder height for the neck band and the
      // arm trace is the ball height (the mean of the two sides).
      shoulderY = (ballBySide.L.pos[1] + ballBySide.R.pos[1]) / 2;
      shoulderFracM = (shoulderY - feetY) / H;
      shoulderZ = (ballBySide.L.pos[2] + ballBySide.R.pos[2]) / 2;
      ballCapTopY = { L: ballBySide.L.capTopY, R: ballBySide.R.capTopY };
      ballCapG = { L: ballBySide.L.capG, R: ballBySide.R.capG };
      // Stash the per-side balls for the landmark block below.
      ctx.ballBySide = ballBySide;
    } else {
      // T-pose (or no cap found): torso edge at shoulder height, as
      // before. The proportions height is biased high when the arms are
      // not horizontal; the median y of the arm vertices where the arm
      // passes the torso edge corrects the A/T-pose bias. The 40-vertex
      // floor keeps a hanging arm (few vertices at the edge, cap only)
      // from overriding a proportions height that is already right.
      const near = pts.filter((p) => {
        const ax = Math.abs(p[0] - cx);
        return ax > torsoHalf - 0.025 * H && ax < torsoHalf + 0.025 * H
          && Math.abs(p[2] - cz) < 0.05 * H
          && Math.abs(p[1] - shoulderY) < 0.08 * H;
      });
      if (near.length >= 40 && !steepArm) {
        const yM = median(near.map((p) => p[1]));
        if (Math.abs(yM - shoulderY) < 0.10 * H) {
          shoulderY = yM;
          shoulderFracM = (shoulderY - feetY) / H;
        }
      }
      // Shoulder z is the ARM's centreline at the torso edge, not the body
      // axis cz: a one-sided front protrusion (chest bump) drags cz forward,
      // and a shoulder pinned to cz would sit off the arm tube — the traced
      // arm chain then reads as bent (measured 56 deg on a straight arm).
      // No z filter here: the arm and torso-edge vertices in this x-range
      // are symmetric about the arm's centreline (a front bump's vertices
      // sit inside the torso's x-range, outside this edge range), so their
      // median z is the arm's z.
      {
        const edge = pts.filter((p) => {
          const ax = Math.abs(p[0] - cx);
          return ax > torsoHalf - 0.025 * H && ax < torsoHalf + 0.025 * H
            && Math.abs(p[1] - shoulderY) < 0.08 * H;
        });
        if (edge.length >= 40) shoulderZ = median(edge.map((p) => p[2]));
      }
    }
  }

  // --- neck: narrowest cross-section between shoulder and chin ---
  {
    const span = chinFracM - shoulderFracM;
    const slices = [];
    if (span < 0.02) {
      // Thin neck (e.g. chibi, span 0.01H): one slice tall. Measure the
      // whole span as a single band and take its midpoint.
      const central = band(shoulderFracM, chinFracM, (p) => Math.abs(p[0] - cx) < 0.12 * H && Math.abs(p[2] - cz) < 0.12 * H);
      const w = central.length >= 8 ? neckRingWidth(central, cx, cz, H) : null;
      if (central.length >= 8 && w != null) slices.push({ y0: shoulderFracM, y1: chinFracM, w, pts: central });
    } else {
      for (let s = 0; s < 10; s++) {
        const y0 = shoulderFracM + 0.005 + (s * (span - 0.005)) / 10;
        const y1 = y0 + (span - 0.005) / 10;
        const central = band(y0, y1, (p) => Math.abs(p[0] - cx) < 0.12 * H && Math.abs(p[2] - cz) < 0.12 * H);
        if (central.length < 8) continue;
        const w = neckRingWidth(central, cx, cz, H);
        if (w == null) continue;
        slices.push({ y0, y1, w, pts: central });
      }
    }
    if (slices.length) {
      // Reference width = the median of the MIDDLE slices (drop the top
      // 2 and bottom 2 when there are >= 6): the top slices can hold the
      // head's bottom cap / jaw (narrow AND forward — on X-Bot the jaw
      // slices are the narrowest, so a p25 reference picked them and
      // read the neck 106 mm off, z +0.09 forward) and the bottom slices
      // the shoulder caps (wide). The middle slices are the neck itself.
      // (A plain median is dragged up by wide top slices; a p25 is
      // dragged to the jaw — the trimmed median is immune to both.)
      const midWidths = slices.length >= 6
        ? slices.slice(2, slices.length - 2).map((s) => s.w).sort((a, b) => a - b)
        : slices.map((s) => s.w).sort((a, b) => a - b);
      const minW = midWidths[Math.floor(midWidths.length / 2)];
      const narrow = slices.filter((s) => s.w <= 1.15 * minW);
      // Centre from neck-ring vertices only: the arm-cap hemispheres poke
      // above the shoulder at |x| ~ 0.08-0.11H and would pull the centroid
      // sideways if they were counted.
      const ringR = minW / 2;
      const ring = narrow.flatMap((s) => s.pts).filter((p) => Math.hypot(p[0] - cx, p[2] - cz) <= 1.5 * ringR);
      const all = narrow.flatMap((s) => s.pts);
      const c = ring.length >= 8 ? centroid(ring) : centroid(all);
      const midY = narrow.reduce((a, s) => a + (s.y0 + s.y1) / 2, 0) / narrow.length;
      const support = neckSupport ? neckSupport.neckVertsNear : null;
      // POSROT: the neck's z is the torso centreline at shoulder height
      // (shoulderZ), NOT the ring centroid's z — the face/jaw protrudes
      // forward into the neck band and drags any ring centroid forward
      // (nv2 +104 mm, boss1 +214 mm; the jaw is the narrowest thing in
      // the band on a chibi, so the narrowest slices sit on the face).
      // The neck cylinder continues the torso's centreline, and
      // shoulderZ is measured from the torso/balls at the same height,
      // immune to the face. (A component-wise median centre was tried
      // and reverted: the ring on nv2 is mostly face, so its median is
      // forward too, and its x jumped to -0.043.)
      setMeasured('neck', [c[0], feetY + midY * H, shoulderZ], support != null && support > 0 ? 0.9 : 0.75,
        `centre of narrowest radial cross-section (${(minW / H).toFixed(3)}H wide) between shoulder and chin` +
        (support != null ? `; ${support} vertices near neck candidates` : ''));
    } else {
      setFallback('neck', 'no measurable cross-section between shoulder and chin');
    }
  }

  // --- shoulders: the ARM ATTACHMENT point (shoulder ball), measured ---
  // POSROT (2026-12-01): shoulderL/R is the ball, not the clavicle and
  // not the torso surface. When the ball was measured from the arm cap
  // (steep arm) the landmark is the ball directly; for a T-pose it is
  // the torso edge at shoulder height, which reads the ball there.
  // place.js puts UpperArm at this landmark and the Clavicle at the
  // calibrated ratio; the old definition (torso surface) put the
  // shoulder 102 mm from the ball on nv2.
  {
    ctx.shoulderHalf = shoulderX; // limb fallbacks use the measured torso edge
    const ball = ctx.ballBySide;
    const posL = ball && ball.L ? ball.L.pos : [cx + shoulderX, shoulderY, shoulderZ];
    const posR = ball && ball.R ? ball.R.pos : [cx - shoulderX, shoulderY, shoulderZ];
    setMeasured('shoulderL', posL, 0.85,
      ball && ball.L ? `shoulder ball from arm cap top (cap ${(ball.L.capTopY / H).toFixed(3)}H, rArm prior 0.03H${ball.L.domeDrops ? `, dome test dropped ${(ball.L.domeDrops * 0.01).toFixed(2)}H past a broad top (hat/trapezius)` : ''})`
        : `torso surface at shoulder height ${shoulderFracM.toFixed(2)}H (half-width ${(shoulderX / H).toFixed(3)}H)`);
    setMeasured('shoulderR', posR, 0.85,
      ball && ball.R ? `shoulder ball from arm cap top (cap ${(ball.R.capTopY / H).toFixed(3)}H, rArm prior 0.03H${ball.R.domeDrops ? `, dome test dropped ${(ball.R.domeDrops * 0.01).toFixed(2)}H past a broad top (hat/trapezius)` : ''})`
        : `torso surface at shoulder height ${shoulderFracM.toFixed(2)}H (half-width ${(shoulderX / H).toFixed(3)}H)`);
  }

  // --- arms: trace each arm chain from the shoulder ---
  let armDir = null;
  if (proportions && proportions.armDirFrac) {
    armDir = norm3([proportions.armDirFrac[0], proportions.armDirFrac[1], 0]);
    if (len3(armDir) < 1e-6) armDir = null;
  }
  if (!armDir) {
    const pose = rest ? rest.restPose : 'arms-down';
    armDir = pose === 't-pose' ? [1, 0, 0]
      : pose === 'a-pose' ? norm3([0.7071, -0.7071, 0])
      : norm3([0.12, -0.9928, 0]);
    warn('ARM_DIR_FALLBACK', `arm direction not measurable; using rest-pose direction (${pose})`);
  }
  // POSROT: median arm-chain radius per side, for the shoulder-ball
  // height refinement after the loop (ball y = capTopY - rArm).
  const armMedR = {};
  for (const side of [1, -1]) {
    const sL = side > 0 ? 'L' : 'R';
    const shoulder = landmarks[`shoulder${sL}`].pos;
    const dir = [armDir[0] * side, armDir[1], 0];
    const step = 0.02 * H;
    const chain = traceChain(pts, shoulder, dir, { step, tube: 0.055 * H, maxArc: 0.5 * H });
    const arcs = chainArc(chain);
    const totalArc = arcs[arcs.length - 1];
    if (chain.length < 5 || totalArc < 0.12 * H) {
      setFallback(`elbow${sL}`, 'arm chain too short to trace');
      setFallback(`wrist${sL}`, 'arm chain too short to trace');
      armBendFallback(extra, flagFallback, `armBend${sL}`, 'arm chain too short to trace; no bend direction measurable');
      continue;
    }
    // Guard: a trace that follows the torso surface instead of an arm (no
    // arm on this side) has a fat slab radius (~torso radius), while a real
    // arm tube is ~0.03H. Without this the wrist is false-"measured".
    const medChainR = median(chain.slice(1).map((c) => c.r));
    if (medChainR != null && medChainR > 0.045 * H) {
      setFallback(`elbow${sL}`, 'arm trace follows the torso, not an arm (no arm on this side)');
      setFallback(`wrist${sL}`, 'arm trace follows the torso, not an arm (no arm on this side)');
      armBendFallback(extra, flagFallback, `armBend${sL}`, 'arm trace follows the torso, not an arm; no bend direction measurable');
      continue;
    }
    // Guard: a torso sheet traced by mistake does not surround the axis
    // (angular gap ~180 deg); a real arm tube does (gap ~20-40 deg). The
    // radius guard alone misses a sheet that hugs the axis closely, and
    // the median over the whole chain misses it too — the chain slides
    // off the torso side onto the pelvis, whose slabs do surround the
    // axis. So judge the FIRST EIGHT slabs, right after the shoulder,
    // where an arm is a clean tube and a sheet is a sheet. (Eight, not
    // five: a sheet's per-slab gap is noisy — 53 to 176 deg on the blob
    // — and the median of five sat 1 deg under the threshold on one
    // side; eight samples stabilise it. A pressed arm's first slabs
    // reach 107-116 deg but its later slabs are clean, so its median
    // of eight stays well under the 140 threshold.)
    const firstGap = median(chain.slice(1, 9).map((c) => (c.gap != null ? c.gap : 0)));
    // POSROT (2026-12-01): threshold 140, not 150. A real arm tube reads
    // 20-40 deg and even a pressed arm's first slabs only 107-116 deg
    // (nv2), while a torso sheet reads 149-156 deg (blob) — the old 150
    // sat 1 deg above the blob's reading, so a 2.7 mm shoulder-seed
    // shift flipped the guard. 140 keeps >= 24 deg of margin on the
    // worst real arm and catches the sheet on both sides.
    if (firstGap != null && firstGap > 140) {
      setFallback(`elbow${sL}`, 'arm trace follows a flat surface, not a tube (no arm on this side)');
      setFallback(`wrist${sL}`, 'arm trace follows a flat surface, not a tube (no arm on this side)');
      armBendFallback(extra, flagFallback, `armBend${sL}`, 'arm trace follows a flat surface, not a tube; no bend direction measurable');
      continue;
    }
    const wristArc = totalArc - HAND_FRAC * H;
    if (wristArc < 0.08 * H) {
      setFallback(`elbow${sL}`, 'arm chain ends before the wrist');
      setFallback(`wrist${sL}`, 'arm chain ends before the wrist');
      armBendFallback(extra, flagFallback, `armBend${sL}`, 'arm chain ends before the wrist; no bend direction measurable');
      continue;
    }
    const wrist = pointAtArc(chain, arcs, wristArc);
    const wristChain = chain.filter((_, i) => arcs[i] <= wristArc + 1e-9);
    const wristArcs = chainArc(wristChain);
    const bend = maxDeviationPoint(wristChain, wristArcs, shoulder, wrist);
    let elbow, elbowDetail, elbowConf;
    if (bend && bend.dev > BEND_MIN_FRAC * H) {
      const refined = refineBend(wristChain, wristArcs, bend, H);
      elbow = refined || bend.pos; elbowConf = 0.85;
      elbowDetail = `bend point of arm chain (deviation ${(bend.dev / H).toFixed(3)}H from shoulder->wrist line)${refined ? '; refined by intersecting the two fitted segment lines' : ''}`;
    } else {
      elbow = pointAtArc(wristChain, wristArcs, wristArc / 2);
      elbowConf = 0.8;
      elbowDetail = 'midpoint of straight shoulder->wrist chain (no bend above 0.025H)';
    }
    setMeasured(`elbow${sL}`, elbow, elbowConf, elbowDetail);
    // POSROT: lateral guard for the wrist. A pressed arm's chain can
    // walk off the arm and across the torso/robe front, so the chain
    // end (the wrist) lands medial to the elbow or across the midline
    // — impossible for a hanging arm (measured: nv2 wristR at x +0.01
    // while its elbow is at x -0.11, 286 mm off; boss1 wristL at x
    // 0.18 while its elbow is at x 0.35, 471 mm off). A wrist that
    // drifted that far is worse than the calibrated ratio fallback, so
    // it is flagged unmeasured instead of placed directly. The elbow
    // stays measured: the drift happens in the forearm, past the bend
    // point, and the elbow's error stays bounded by the bend geometry.
    const wristLat = Math.abs(wrist[0] - cx);
    const elbowLat = Math.abs(elbow[0] - cx);
    if (wristLat < elbowLat - 0.05 * H || (wrist[0] - cx) * side < 0) {
      setFallback(`wrist${sL}`,
        `arm chain end drifted medial to the elbow (wrist |x-cx| ${(wristLat / H).toFixed(3)}H vs elbow ${(elbowLat / H).toFixed(3)}H); wrist is unmeasured, calibrated ratio fallback applies`);
    } else {
      setMeasured(`wrist${sL}`, wrist, 0.85,
        `arm chain end minus hand allowance ${HAND_FRAC}H (chain length ${(totalArc / H).toFixed(3)}H)`);
    }
    // POSROT: keep the chain's median slab radius — it refines the
    // shoulder ball height (ball = capTopY - rArm) after the loop.
    if (chain.length > 2) armMedR[sL] = median(chain.slice(1).map((c) => c.r));
    // Elbow-bend direction + angle (extension field, for the joint/axis
    // placement module): the direction the forearm folds toward.
    extra[`armBend${sL}`] = armBendFrom(shoulder, elbow, wrist, bend ? bend.dev : null, H);
  }

  // POSROT: refine the shoulder ball height from the traced arm. The
  // provisional ball used the 0.03H rArm prior; the chain's median slab
  // radius is the real arm radius, so ball y = capTopY - rArm * g (g is
  // the cap-top geometric factor for the arm's tilt). The correction is
  // small (a few mm) and the neck band / arm seed already used the
  // provisional height — only the landmark is updated.
  if (ballCapTopY) {
    for (const sL of ['L', 'R']) {
      const rArm = armMedR[sL];
      const capTopY = ballCapTopY[sL];
      const g = ballCapG && ballCapG[sL] != null ? ballCapG[sL] : 1;
      if (rArm == null || capTopY == null) continue;
      const r = clamp(rArm, 0.015 * H, 0.06 * H);
      const lm = landmarks[`shoulder${sL}`];
      if (!lm || lm.method !== 'measured') continue;
      const newY = capTopY - r * g;
      if (Math.abs(newY - lm.pos[1]) > 0.03 * H) continue; // chain radius implausible; keep the prior
      if (Math.abs(newY - lm.pos[1]) < 0.001 * H) continue;
      lm.pos = [lm.pos[0], newY, lm.pos[2]];
      lm.detail = `${lm.detail}; y refined to capTop - rArm*g (${(r / H).toFixed(3)}H from the traced chain, g=${g.toFixed(2)})`;
    }
  }

  // --- legs: clusters below the groin, trace upward from the ankle ---
  const legVerts = band(0.0, Math.max(0.05, groinFrac - 0.02),
    (p) => { const ax = Math.abs(p[0] - cx); return ax >= 0.015 * H && ax <= 0.14 * H; });
  const legClusters = { L: [], R: [] };
  for (const p of legVerts) (p[0] >= cx ? legClusters.L : legClusters.R).push(p);
  {
    // Hip half-width from the measured leg columns (not the pelvis width).
    const xs = [];
    for (const sL of ['L', 'R']) {
      const c = legClusters[sL].length ? centroid(legClusters[sL]) : null;
      if (c) xs.push(Math.abs(c[0] - cx));
    }
    if (xs.length) ctx.hipHalf = xs.reduce((a, b) => a + b, 0) / xs.length;
  }
  // Calf centre (z) per side, from the calf column (no foot in this band).
  const calfZ = {};
  for (const sL of ['L', 'R']) {
    const col = legClusters[sL].filter((p) => yf(p) >= 0.10 && yf(p) <= 0.20);
    calfZ[sL] = col.length >= 5 ? median(col.map((p) => p[2])) : cz;
  }
  // Crotch: first band going up with >= 3 centre-column vertices
  // (|x-cx| < 0.015H, |z-cz| < 0.08H). Below the crotch the column is empty
  // (the gap between the legs); inside the pelvis it is filled. The hip
  // joint sits ~1.25 leg-radii above the crotch.
  // POSROT (2026-12-01): the scan is WINDOWED around the expected groin
  // (proportions hipYFrac +/- [0.12H below, 0.02H above]). The old
  // full-range scan found the first leg-touch bridge, not the groin:
  // nv2's robe/skirt legs touch at 0.19-0.23H (true groin ~0.51H),
  // X-Bot's fat thighs at 0.21H (true 0.54H) — and hip = crotch +
  // 1.25*legR then landed far low (nv2 hip 0.239 vs GT 0.46).
  let crotchY = null;
  {
    const stepY = 0.01 * H;
    const yLo = feetY + Math.max(0.05, groinFrac - 0.12) * H;
    const yHi = feetY + (groinFrac + 0.02) * H;
    for (let y = yLo; y < yHi; y += stepY) {
      const col = pts.filter((p) => Math.abs(p[1] - y) < stepY / 2 && Math.abs(p[0] - cx) < 0.015 * H && Math.abs(p[2] - cz) < 0.08 * H);
      if (col.length >= 3) { crotchY = y; break; }
    }
  }
  for (const sL of ['L', 'R']) {
    const cluster = legClusters[sL];
    if (cluster.length < 10) {
      setFallback(`hip${sL}`, 'no leg cluster below the groin on this side');
      setFallback(`knee${sL}`, 'no leg cluster below the groin on this side');
      setFallback(`ankle${sL}`, 'no leg cluster below the groin on this side');
      continue;
    }
    // Guard: a thin pelvis sliver below the groin (the pelvis ellipsoid
    // bottom falls in the leg band) is not a leg column — a real leg spans
    // ~0.5H of height. Without this a one-legged mesh gets a
    // false-"measured" ankle/hip on the missing side.
    const yExt = Math.max(...cluster.map((p) => p[1])) - Math.min(...cluster.map((p) => p[1]));
    if (yExt < 0.25 * H) {
      setFallback(`hip${sL}`, 'leg cluster is a thin pelvis sliver, not a leg column');
      setFallback(`knee${sL}`, 'leg cluster is a thin pelvis sliver, not a leg column');
      setFallback(`ankle${sL}`, 'leg cluster is a thin pelvis sliver, not a leg column');
      continue;
    }
    // Ankle: leg-column vertices in [0.03H, 0.09H], z from the calf column.
    // (The ankle band's own median z was tried and rejected: the foot's
    // vertices dominate the band and read 0.062 vs the true 0.036. The
    // ankle z is refined from the traced chain below instead.)
    const ankleBand = cluster.filter((p) => yf(p) >= 0.03 && yf(p) <= 0.09 && Math.abs(p[2] - calfZ[sL]) < 0.035 * H);
    let ankle;
    if (ankleBand.length >= 5) {
      ankle = [median(ankleBand.map((p) => p[0])), median(ankleBand.map((p) => p[1])), calfZ[sL]];
      setMeasured(`ankle${sL}`, ankle, 0.85, `centroid of ${ankleBand.length} leg-column vertices in [0.03H, 0.09H]`);
    } else {
      setFallback(`ankle${sL}`, 'too few leg-column vertices near the ankle');
      ankle = landmarks[`ankle${sL}`].pos;
    }
    // Trace the leg upward; stop where the cross-section widens (pelvis).
    const step = 0.02 * H;
    const chain0 = traceChain(pts, ankle, [0, 1, 0], { step, tube: 0.05 * H, maxArc: 0.6 * H, stopOnRadiusJump: true });
    // Truncate where the chain drifts sideways out of the leg column (into
    // the pelvis/torso): a leg stays within ~0.06H of its ankle line.
    let cut = chain0.length;
    for (let i = 1; i < chain0.length; i++) {
      if (Math.abs(chain0[i].pos[0] - ankle[0]) > 0.06 * H || Math.abs(chain0[i].pos[2] - ankle[2]) > 0.06 * H) { cut = i; break; }
    }
    const chain = chain0.slice(0, cut);
    const arcs = chainArc(chain);
    const totalArc = arcs[arcs.length - 1];
    if (chain.length < 5 || totalArc < 0.15 * H) {
      // No traceable leg column under this ankle (e.g. a torso dome whose
      // bottom cap looked like an ankle band): the ankle measured above
      // from that cap is not a leg joint either, so it falls back too —
      // otherwise a limbless mesh keeps a false-"measured" ankle while
      // its hip/knee correctly fall back.
      setFallback(`ankle${sL}`, 'leg chain too short to trace upward (no leg column under this ankle)');
      setFallback(`hip${sL}`, 'leg chain too short to trace upward');
      setFallback(`knee${sL}`, 'leg chain too short to trace upward');
      continue;
    }
    // POSROT (2026-12-01): is this chain a clean leg tube? A chain that
    // drifted across the robe front / into the pelvis has crescent slabs
    // (median angular gap > 90 deg) or a top that left the leg column.
    // Only a clean chain may set the hip from its top or refine the
    // ankle x; otherwise the crotch rule (or the old top rule) applies.
    const chainGaps = chain.slice(1).map((c) => (c.gap != null ? c.gap : 0));
    const chainMedGap = median(chainGaps);
    const chainTop = chain[chain.length - 1];
    const chainClean = chainMedGap != null && chainMedGap < 90
      && Math.abs(chainTop.pos[0] - ankle[0]) < 0.06 * H
      && Math.abs(chainTop.pos[2] - ankle[2]) < 0.06 * H;
    if (chainClean) {
      // Ankle (x, z) from the converged chain: the ankle band is polluted
      // by the robe hem / foot (nv2 ankle x 0.057, 43 mm inside the leg
      // centre ~0.10), and the calf column's median z is the calf's
      // mid-height z, 21 mm off the ankle on a slanted calf (bent
      // synthetic: calfZ 0.057 vs the foot 0.036) — that tilted the
      // ankle->hip line enough to fake a knee bend. The chain's lower
      // slab centres sit on the leg tube. Only a small correction is
      // trusted (< 0.06H per axis).
      const lowPts = chain.slice(1).filter((c) => c.pos[1] < feetY + 0.12 * H);
      if (lowPts.length >= 2) {
        const cxMed = median(lowPts.map((c) => c.pos[0]));
        const czMed = median(lowPts.map((c) => c.pos[2]));
        const dx = Math.abs(cxMed - ankle[0]);
        const dz = Math.abs(czMed - ankle[2]);
        if ((dx > 0.001 * H || dz > 0.001 * H) && dx < 0.06 * H && dz < 0.06 * H) {
          ankle = [cxMed, ankle[1], czMed];
          setMeasured(`ankle${sL}`, ankle, 0.85,
            `centroid of leg-column vertices in [0.03H, 0.09H]; x/z refined from the converged leg chain`);
        }
      }
    }
    // Hip: the leg chain enters the pelvis without a radius jump (the
    // pelvis surface patch inside the tube has the same RMS radius as the
    // leg), so the last-full-radius rule reads ~0.1H too high. Use the
    // crotch instead: hip = crotch + 1.25 x leg radius, at the leg column
    // centre (ankle x, calf z). Fall back to the old rule if no crotch.
    const medR = median(chain.slice(1).map((c) => c.r));
    // Last-full-radius slab, computed once and shared by the chain-top
    // and fallback branches below.
    let hipIdx = chain.length - 1;
    let hipTop = null;
    if (medR != null) {
      for (let i = chain.length - 1; i >= 1; i--) {
        if (chain[i].r >= 0.8 * medR) { hipIdx = i; break; }
      }
      hipTop = add3(chain[hipIdx].pos, [0, step / 2, 0]);
    }
    const groinY = feetY + groinFrac * H;
    let hip, hipChain, hipArcs, hipDetail;
    if (crotchY != null && medR != null) {
      const hipY = crotchY + 1.25 * medR;
      // POSROT: hip z from the chain's upper slab centres, not the calf
      // column: calfZ is the calf's mid-height z (0.057 vs the true hip
      // z 0 on the bent synthetic) and tilts the ankle->hip line
      // forward, so the chain's deviation from the line grew toward the
      // hip and the max-deviation point landed at the pelvis entrance
      // instead of the knee (false bend, knee 217 mm off). The chain's
      // upper centres sit on the leg tube.
      let hipZ = calfZ[sL];
      const topPts = chain.filter((c) => c.pos[1] > hipY - 0.15 * H && c.pos[1] <= hipY + 0.005 * H);
      if (topPts.length >= 3) hipZ = median(topPts.map((c) => c.pos[2]));
      hip = [ankle[0], hipY, hipZ];
      const sub = chain.filter((c) => c.pos[1] <= hipY + 0.005 * H);
      hipChain = sub.length >= 4 ? sub : chain;
      hipArcs = chainArc(hipChain);
      hipDetail = `crotch + 1.25 x leg radius (crotch at ${((crotchY - feetY) / H).toFixed(2)}H, leg radius ${(medR / H).toFixed(3)}H)`;
    } else if (hipTop != null && chainClean && hipTop[1] > groinY - 0.15 * H && hipTop[1] < groinY + 0.10 * H) {
      // POSROT: a clean chain whose top lands near the expected groin
      // reads the hip directly — this is the accurate branch for
      // characters whose crotch scan finds nothing in-window (fat thighs
      // touch below the window: X-Bot chain top 0.887 vs GT 0.976, far
      // better than the old 0.452) and for robed legs once the weighted
      // centroid keeps the chain on the leg. It stays BEHIND the crotch
      // rule so synthetic meshes keep their exact old hip.
      hip = hipTop;
      const sub = chain.filter((c) => c.pos[1] <= hipTop[1] + 0.005 * H);
      hipChain = sub.length >= 4 ? sub : chain;
      hipArcs = chainArc(hipChain);
      hipDetail = `top of clean leg chain (last full-radius slab; groin at ${groinFrac.toFixed(2)}H)`;
    } else {
      hipChain = chain.slice(0, hipIdx + 1);
      hipArcs = chainArc(hipChain);
      hip = hipTop != null ? hipTop : add3(chain[chain.length - 1].pos, [0, step / 2, 0]);
      hipDetail = `top of leg column (last full-radius slab; groin at ${groinFrac.toFixed(2)}H)`;
    }
    const bend = maxDeviationPoint(hipChain, hipArcs, ankle, hip);
    let knee, kneeDetail, kneeConf;
    if (bend && bend.dev > BEND_MIN_FRAC * H) {
      const refined = refineBend(hipChain, hipArcs, bend, H);
      knee = refined || bend.pos; kneeConf = 0.85;
      kneeDetail = `bend point of leg chain (deviation ${(bend.dev / H).toFixed(3)}H from ankle->hip line)${refined ? '; refined by intersecting the two fitted segment lines' : ''}`;
    } else {
      knee = pointAtArc(hipChain, hipArcs, hipArcs[hipArcs.length - 1] / 2);
      kneeConf = 0.8;
      kneeDetail = 'midpoint of straight ankle->hip chain (no bend above 0.025H)';
    }
    setMeasured(`hip${sL}`, hip, 0.75, hipDetail);
    setMeasured(`knee${sL}`, knee, kneeConf, kneeDetail);
  }

  // --- pelvis / chest / spine ---
  if (landmarks.hipL && landmarks.hipR) {
    const pc = mid3(landmarks.hipL.pos, landmarks.hipR.pos);
    const conf = Math.min(landmarks.hipL.confidence, landmarks.hipR.confidence);
    const method = (landmarks.hipL.method === 'measured' && landmarks.hipR.method === 'measured') ? 'measured' : 'fallback-ratio';
    landmarks.pelvisCenter = { pos: pc, confidence: conf, method, detail: 'midpoint of the two hip joints' };
    if (method !== 'measured') flagFallback('pelvisCenter', 'one or both hips are fallbacks');
  } else {
    setFallback('pelvisCenter', 'hips missing');
  }
  {
    // Torso only: the arm-cap hemispheres sit at the chest band's edges
    // (|z| < 0.04H) and pull the centroid up; the torso side walls stay.
    const chestBand = band(0.62, 0.74, (p) => Math.abs(p[0] - cx) < 0.11 * H && Math.abs(p[2] - cz) > 0.04 * H);
    if (chestBand.length >= 10) {
      setMeasured('chestCenter', centroid(chestBand), 0.85, `centroid of ${chestBand.length} torso vertices in [0.62H, 0.74H]`);
    } else {
      setFallback('chestCenter', 'too few torso vertices in the chest band');
    }
  }
  {
    const neckY = landmarks.neck ? landmarks.neck.pos[1] : feetY + 0.82 * H;
    const hipY = landmarks.pelvisCenter ? landmarks.pelvisCenter.pos[1] : groinY;
    const spinePts = [];
    let nFallback = 0;
    for (const t of [0.15, 0.40, 0.65, 0.90]) {
      const y = hipY + t * (neckY - hipY);
      const sb = pts.filter((p) => Math.abs(p[1] - y) <= 0.02 * H && Math.abs(p[0] - cx) < 0.10 * H);
      if (sb.length >= 8) {
        const c = centroid(sb);
        spinePts.push({ pos: [c[0], y, c[2]], confidence: 0.85, method: 'measured' });
      } else {
        spinePts.push({ pos: [cx, y, cz], confidence: FALLBACK_CONFIDENCE, method: 'fallback-ratio' });
        nFallback++;
      }
    }
    landmarks.spine = spinePts;
    if (nFallback >= 3) flagFallback('spine', 'most torso cross-sections could not be measured');
    else if (nFallback > 0) warn('SPINE_PARTIAL_FALLBACK', `${nFallback} of 4 spine points use the ratio fallback`);
  }

  // Cross-check: measured neck/head should have surrounding geometry.
  if (neckSupport) {
    if (landmarks.neck && landmarks.neck.method === 'measured' && neckSupport.neckVertsNear === 0) {
      warn('NECK_NO_SURROUNDING_GEOMETRY', 'measured neck point has 0 vertices within the check radius (hollow neck?)');
    }
    if (landmarks.headCenter && landmarks.headCenter.method === 'measured' && neckSupport.headVertsNear === 0) {
      warn('HEAD_NO_SURROUNDING_GEOMETRY', 'measured head point has 0 vertices within the check radius (hollow head?)');
    }
  }
  void countVertsNear;
  void checkNeckHeadGeometry;
}

// ---------------------------------------------------------------------------
// quadruped branch — body along its long horizontal axis
// ---------------------------------------------------------------------------
function measureQuadruped(pts, env) {
  const { H, feetY, landmarks, setMeasured, setFallback, warn, flagFallback, ctx, qctx, extra } = env;
  const { longAxis, latAxis, L, longMin, longMax, latC, frontSign, frontCoord, rearCoord, leftLatSign, backTopY, torsoMidY } = qctx;
  const longOf = (p) => p[longAxis];
  const latOf = (p) => p[latAxis];

  // --- head / neck (front end) ---
  let headCutLong = null; // long coordinate behind the head ball: the neck
  // lies behind it; without this the narrow-band search reads the head's
  // front cap (smallest area) as the "neck".
  const frontSlice = pts.filter((p) => frontSign > 0
    ? longOf(p) >= frontCoord - 0.18 * L : longOf(p) <= frontCoord + 0.18 * L);
  const headVerts = frontSlice.filter((p) => p[1] > backTopY - 0.03 * H);
  if (headVerts.length >= 8) {
    const topY = Math.max(...headVerts.map((p) => p[1]));
    const { center: hc, radius: headR } = headFromTop(headVerts, topY);
    headCutLong = longOf(hc) - frontSign * 0.5 * headR;
    setMeasured('headTop', [hc[0], topY, hc[2]], 0.85, `highest vertex of the raised head (${headVerts.length} head vertices)`);
    setMeasured('headCenter', hc, 0.85, `head ball centre = top - radius (${(headR / H).toFixed(3)}H) from ${headVerts.length} head vertices`);
  } else {
    setFallback('headTop', 'no raised head vertices at the front end');
    setFallback('headCenter', 'no raised head vertices at the front end');
  }
  {
    // Neck = centre of the contiguous narrow band of long-axis slices in the
    // front 30% of the body (same idea as the biped neck: one noisy slice is
    // not the joint, the whole narrow neck section is).
    const slices = [];
    for (let s = 0; s < 10; s++) {
      const f0 = 0.70 + (s * 0.30) / 10, f1 = f0 + 0.30 / 10;
      const lo = frontSign > 0 ? frontCoord - (1 - f0) * L : rearCoord + f0 * L;
      const hi = frontSign > 0 ? frontCoord - (1 - f1) * L : rearCoord + f1 * L;
      const sl = pts.filter((p) => longOf(p) >= Math.min(lo, hi) && longOf(p) <= Math.max(lo, hi));
      if (sl.length < 8) continue;
      const latExt = Math.max(...sl.map(latOf)) - Math.min(...sl.map(latOf));
      const yExt = Math.max(...sl.map((p) => p[1])) - Math.min(...sl.map((p) => p[1]));
      const c = centroid(sl);
      if (c[1] < torsoMidY + 0.03 * H) continue; // body-tip slice, not neck
      if (headCutLong != null && (frontSign > 0 ? longOf(c) > headCutLong : longOf(c) < headCutLong)) continue; // head ball, not neck
      slices.push({ c, area: latExt * yExt, latExt, n: sl.length, pts: sl });
    }
    if (slices.length) {
      const minArea = Math.min(...slices.map((s) => s.area));
      // Neck joint = mean of the core slices' tube centreline points. The
      // centreline y is the slice's low edge (p05) + the neck radius: the
      // upper neck slice also holds the head ball, whose high-y vertices
      // pull any mean/median of the slice's vertices up by ~40 mm. The low
      // edge is clean — the head sits above the neck, never below it.
      // Core = slices within 1.3x of the smallest lateral extent (the neck
      // is narrow; the head ball behind it is wide).
      const minLat = Math.min(...slices.map((s) => s.latExt));
      const core = slices.filter((s) => s.latExt <= 1.3 * minLat);
      const neckR = minLat / 2;
      const cl = core.map((s) => {
        // POSROT: centreline y from the UPPER verts only (y > torsoMidY).
        // The front legs reach the ground in the same long-axis slices
        // and drag p05 of ALL verts down by ~0.3H (measured 420 mm on
        // soidown, whose GT neck is [0, 0.58, 0.19]). The neck tube sits
        // above torsoMidY; its low edge + neckR is the centreline. Fall
        // back to all verts when the slice has < 8 upper verts (a
        // low-slung neck).
        const up = s.pts.filter((p) => p[1] > torsoMidY);
        const ys = (up.length >= 8 ? up : s.pts).map((p) => p[1]).sort((a, b) => a - b);
        const yLow = ys[Math.floor(0.05 * ys.length)];
        // POSROT: axis-aware point. The old code returned
        // [long, y, lat] as [x, y, z], which swaps x/z when the body
        // runs along Z (soidown: measured neck [0.245, 0.296, 0.0006]
        // vs GT [0, 0.58, 0.19] — 420 mm off, mostly the swap).
        const p = [0, 0, 0];
        p[longAxis] = median(s.pts.map((q) => q[longAxis]));
        p[1] = yLow + neckR;
        p[latAxis] = median(s.pts.map((q) => q[latAxis]));
        return p;
      });
      const c = centroid(cl);
      const n = core.reduce((a, s) => a + s.n, 0);
      setMeasured('neck', c, 0.8,
        `centreline of the narrow long-axis band in the front 30% (${n} vertices, min area ${(minArea / (H * H)).toFixed(3)}H^2)`);
    } else {
      setFallback('neck', 'no measurable slice in the front of the body');
    }
  }

  // --- legs: 4 ground clusters (front/rear x left/right) ---
  const ground = pts.filter((p) => p[1] < feetY + 0.45 * H);
  const longMid = (longMin + longMax) / 2;
  const clusters = { FL: [], FR: [], HL: [], HR: [] };
  for (const p of ground) {
    const isFront = frontSign > 0 ? longOf(p) >= longMid : longOf(p) <= longMid;
    const isLeft = (latOf(p) - latC) * leftLatSign > 0;
    clusters[(isFront ? 'F' : 'H') + (isLeft ? 'L' : 'R')].push(p);
  }
  const legRole = { FL: ['shoulderL', 'elbowL', 'wristL'], FR: ['shoulderR', 'elbowR', 'wristR'],
    HL: ['hipL', 'kneeL', 'ankleL'], HR: ['hipR', 'kneeR', 'ankleR'] };
  const legTops = {};
  for (const key of ['FL', 'FR', 'HL', 'HR']) {
    const [topRole, midRole, pawRole] = legRole[key];
    const isFront = key === 'FL' || key === 'FR'; // front legs are the arms
    const sL = key === 'FL' ? 'L' : 'R';
    const cluster = clusters[key];
    if (cluster.length < 10) {
      setFallback(topRole, `no ${key} leg cluster near the ground`);
      setFallback(midRole, `no ${key} leg cluster near the ground`);
      setFallback(pawRole, `no ${key} leg cluster near the ground`);
      if (isFront) armBendFallback(extra, flagFallback, `armBend${sL}`, `no ${key} leg cluster near the ground; no bend direction measurable`);
      continue;
    }
    const minY = Math.min(...cluster.map((p) => p[1]));
    // Paw band widened to 0.10H: the lowest 0.06H takes only the bottom cap
    // of the paw sphere and reads ~0.02H low.
    const pawBand = cluster.filter((p) => p[1] <= minY + 0.10 * H);
    const paw = centroid(pawBand.length >= 3 ? pawBand : cluster);
    setMeasured(pawRole, paw, 0.85, `centroid of ${pawBand.length} paw vertices in the lowest 0.10H`);
    const step = 0.02 * H;
    const chain0 = traceChain(pts, paw, [0, 1, 0], { step, tube: 0.06 * H, maxArc: 0.6 * H, stopOnRadiusJump: true });
    // Truncate where the chain drifts sideways out of the leg column.
    let cut = chain0.length;
    for (let i = 1; i < chain0.length; i++) {
      if (Math.abs(chain0[i].pos[longAxis] - paw[longAxis]) > 0.06 * H
        || Math.abs(chain0[i].pos[latAxis] - paw[latAxis]) > 0.06 * H) { cut = i; break; }
    }
    const chain = chain0.slice(0, cut);
    const arcs = chainArc(chain);
    const totalArc = arcs[arcs.length - 1];
    if (chain.length < 4 || totalArc < 0.10 * H) {
      setFallback(topRole, `${key} leg chain too short to trace upward`);
      setFallback(midRole, `${key} leg chain too short to trace upward`);
      if (isFront) armBendFallback(extra, flagFallback, `armBend${sL}`, `${key} leg chain too short to trace upward; no bend direction measurable`);
      continue;
    }
    // Top: the leg cap is a hemisphere above the joint. The last
    // full-radius slab overshoots by ~a cap radius, so fit the cap instead:
    // for the first slabs whose radius drops below 0.95x the tube radius,
    // topY = y - sqrt(r^2 - r_i^2). (Debug: 0.473/0.469 vs truth 0.463,
    // vs +0.039 for the old rule.)
    const medR = median(chain.slice(1).map((c) => c.r));
    let top = null, topDetail = null;
    if (medR != null) {
      // The cap slabs are the TOPMOST slabs with a shrunken radius — the
      // paw slabs at the bottom shrink too, so take the last two, near the
      // chain top (taking the first two reads the paw as the joint).
      const topY0 = Math.max(...chain.map((c) => c.pos[1]));
      const caps = chain.filter((c) => c.r < 0.95 * medR && c.pos[1] > topY0 - 0.06 * H).slice(-2);
      if (caps.length) {
        const ys = caps.map((c) => c.pos[1] - Math.sqrt(Math.max(0, medR * medR - c.r * c.r)));
        const topY = ys.reduce((a, b) => a + b, 0) / ys.length;
        const last = chain[chain.length - 1];
        top = [last.pos[0], topY, last.pos[2]];
        topDetail = `leg cap fit (first ${caps.length} cap slabs, tube radius ${(medR / H).toFixed(3)}H)`;
      }
    }
    let topIdx = chain.length - 1;
    if (!top) {
      if (medR != null) {
        for (let i = chain.length - 1; i >= 1; i--) {
          if (chain[i].r >= 0.8 * medR) { topIdx = i; break; }
        }
      }
      top = add3(chain[topIdx].pos, [0, step / 2, 0]);
      topDetail = `top of ${key} leg column (last full-radius slab)`;
    }
    const topChain = chain.filter((c) => c.pos[1] <= top[1] + 0.005 * H);
    const topChain2 = topChain.length >= 4 ? topChain : chain.slice(0, topIdx + 1);
    const topArcs = chainArc(topChain2);
    legTops[key] = top;
    setMeasured(topRole, top, 0.75, topDetail);
    const bend = maxDeviationPoint(topChain2, topArcs, paw, top);
    let midPos;
    if (bend && bend.dev > BEND_MIN_FRAC * H) {
      const refined = refineBend(topChain2, topArcs, bend, H);
      midPos = refined || bend.pos;
      setMeasured(midRole, midPos, 0.85, `bend point of ${key} leg chain (deviation ${(bend.dev / H).toFixed(3)}H)${refined ? '; refined by intersecting the two fitted segment lines' : ''}`);
    } else {
      midPos = pointAtArc(topChain2, topArcs, topArcs[topArcs.length - 1] / 2);
      setMeasured(midRole, midPos, 0.8,
        `midpoint of straight ${key} leg chain (no bend above 0.025H)`);
    }
    // Front legs are the arms: elbow-bend direction + angle (extension
    // field, for the joint/axis placement module).
    if (isFront) extra[`armBend${sL}`] = armBendFrom(top, midPos, paw, bend ? bend.dev : null, H);
  }

  // --- pelvis / chest / spine (along the body) ---
  if (landmarks.hipL && landmarks.hipR) {
    const pc = mid3(landmarks.hipL.pos, landmarks.hipR.pos);
    const conf = Math.min(landmarks.hipL.confidence, landmarks.hipR.confidence);
    const method = (landmarks.hipL.method === 'measured' && landmarks.hipR.method === 'measured') ? 'measured' : 'fallback-ratio';
    landmarks.pelvisCenter = { pos: pc, confidence: conf, method, detail: 'midpoint of the two hind-leg tops' };
    if (method !== 'measured') flagFallback('pelvisCenter', 'one or both hind legs are fallbacks');
  } else {
    setFallback('pelvisCenter', 'hind legs missing');
  }
  {
    // Chest = just behind the front shoulders, at torso mid height.
    const shL = landmarks.shoulderL, shR = landmarks.shoulderR;
    if (shL && shR) {
      const shoulderLong = (longOf(shL.pos) + longOf(shR.pos)) / 2;
      const chest = [0, torsoMidY, 0];
      chest[longAxis] = shoulderLong - frontSign * 0.05 * L;
      chest[latAxis] = latC;
      const conf = Math.min(shL.confidence, shR.confidence);
      const method = (shL.method === 'measured' && shR.method === 'measured') ? 'measured' : 'fallback-ratio';
      landmarks.chestCenter = { pos: chest, confidence: conf, method,
        detail: '0.05 body lengths behind the shoulder line, at torso mid height' };
      if (method !== 'measured') flagFallback('chestCenter', 'one or both front shoulders are fallbacks');
    } else {
      setFallback('chestCenter', 'front shoulders missing');
    }
  }
  {
    const hindLong = landmarks.hipL && landmarks.hipR
      ? (longOf(landmarks.hipL.pos) + longOf(landmarks.hipR.pos)) / 2 : rearCoord + frontSign * 0.15 * L;
    const frontLong = landmarks.shoulderL && landmarks.shoulderR
      ? (longOf(landmarks.shoulderL.pos) + longOf(landmarks.shoulderR.pos)) / 2 : frontCoord - frontSign * 0.15 * L;
    const spinePts = [];
    let nFallback = 0;
    for (const t of [0.15, 0.40, 0.65, 0.90]) {
      const lc = hindLong + t * (frontLong - hindLong);
      // Narrow slice (0.012L) + symmetric y-window around torso mid
      // height: the front-leg vertices fall in the shoulder slice (409 of
      // 552) and drag the centroid down to the legs (measured y 0.34 for
      // a 0.55 spine). The narrow slice ends before the legs' edge; the
      // window keeps the body's cross-section (symmetric around
      // torsoMidY) and cuts the legs out.
      const sl = pts.filter((p) => Math.abs(longOf(p) - lc) <= 0.012 * L && Math.abs(p[1] - torsoMidY) <= 0.20 * H);
      if (sl.length >= 8) {
        const c = centroid(sl);
        const pos = [...c]; pos[longAxis] = lc;
        spinePts.push({ pos, confidence: 0.85, method: 'measured' });
      } else {
        const pos = [0, torsoMidY, 0]; pos[longAxis] = lc; pos[latAxis] = latC;
        spinePts.push({ pos, confidence: FALLBACK_CONFIDENCE, method: 'fallback-ratio' });
        nFallback++;
      }
    }
    landmarks.spine = spinePts;
    if (nFallback >= 3) flagFallback('spine', 'most body cross-sections could not be measured');
    else if (nFallback > 0) warn('SPINE_PARTIAL_FALLBACK', `${nFallback} of 4 spine points use the ratio fallback`);
  }

  // --- tailBase: junction where the narrow rear protrusion meets the body ---
  {
    const slices = [];
    const nSlices = 16;
    for (let s = 0; s < nSlices; s++) {
      const f0 = (s * 0.30) / nSlices, f1 = ((s + 1) * 0.30) / nSlices;
      const lo = frontSign > 0 ? longMin + f0 * L : longMax - f1 * L;
      const hi = frontSign > 0 ? longMin + f1 * L : longMax - f0 * L;
      // Legs are below torsoMidY - 0.10H: without this the rear slices
      // include hind-leg vertices and the junction is picked in the legs.
      const sl = pts.filter((p) => longOf(p) >= lo && longOf(p) <= hi && p[1] > torsoMidY - 0.10 * H);
      if (sl.length < 4) { slices.push(null); continue; }
      const latExt = Math.max(...sl.map(latOf)) - Math.min(...sl.map(latOf));
      slices.push({ c: centroid(sl), latExt, n: sl.length, f0 });
    }
    const tailSlices = slices.filter(Boolean).slice(0, 4);
    const tailExt = tailSlices.length ? median(tailSlices.map((s) => s.latExt)) : null;
    let junction = null;
    if (tailExt != null && tailExt > 1e-6) {
      for (const s of slices) {
        if (!s) continue;
        if (s.latExt > 2.2 * tailExt) { junction = s; break; }
      }
    }
    if (junction) {
      landmarks.tailBase = { pos: junction.c, confidence: 0.6, method: 'measured',
        detail: 'junction where the rear protrusion widens into the body (approximate: a tapered body has no sharp edge)' };
    } else {
      landmarks.tailBase = fallbackTailBase(ctx, longAxis, latAxis, frontSign, rearCoord, latC, torsoMidY, L);
      flagFallback('tailBase', 'no narrow rear protrusion could be measured');
    }
  }
  void ctx;
}

function fallbackTailBase(ctx, longAxis, latAxis, frontSign, rearCoord, latC, torsoMidY, L) {
  const pos = [ctx.cx, torsoMidY, ctx.cz];
  pos[longAxis] = rearCoord + frontSign * 0.02 * L;
  pos[latAxis] = latC;
  return { pos, confidence: FALLBACK_CONFIDENCE, method: 'fallback-ratio',
    detail: 'no narrow rear protrusion measured; rear body end guess' };
}

// Re-export the read-only measurement helpers for the other builders.
export { measureBodyProportions, detectBodyForm, detectUpAxis, canonicalizePositions,
  checkNeckHeadGeometry, countVertsNear, HEIGHT_RATIOS, detectRestPose, neckHeadCounts };
export { BODY_FORM_DEFINITIONS, getBodyFormDefinition };
