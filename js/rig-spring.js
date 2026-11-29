// rig-spring.js — spring (jiggle) bones for ponytails, cloaks, chains.
// Pure, no DOM, no THREE. A spring bone chain hangs from an anchor
// joint (Head for a ponytail, Chest/Spine for a cloak) and lags behind
// the anchor's motion, with stiffness (how fast it follows) and damping
// (how fast the wobble dies). This is a simple verlet mass-spring
// simulation — NOT real cloth/hair simulation: no collisions, no
// self-intersection, one chain at a time.
//
// simulateSpringChain(rootPath, spring, dt): rootPath is the anchor
// position per frame [[x,y,z]...]; each link is a point mass kept at a
// fixed distance from the previous link (distance constraint), pulled
// down by gravity and damped. Returns {tipPath, maxSwing, maxSwingDeg}
// where maxSwing is the largest tip displacement from its rest offset
// and maxSwingDeg the largest swing angle from vertical.

function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function len(a) { return Math.hypot(a[0], a[1], a[2]); }
function norm(a) { const l = len(a); return l < 1e-12 ? [0, 0, 0] : scale(a, 1 / l); }

// Add a spring chain hanging from `anchorName`. direction is the rest
// hang direction (default straight down); each link is `linkLength`
// long. Returns {joints, spring} — joints is a NEW list with the chain
// joints appended (named `<anchor>_Spring01..`), spring is the def for
// simulation: {anchor, joints:[names], stiffness, damping, linkLength}.
export function addSpringChain(joints, anchorName, opts = {}) {
  const count = opts.count || 3;
  const linkLength = opts.linkLength || 0.08;
  const direction = norm(opts.direction || [0, -1, 0]);
  const stiffness = opts.stiffness ?? 0.6; // 0..1, higher = follows faster
  const damping = opts.damping ?? 0.2; // 0..1, higher = wobble dies faster
  const byName = new Map(joints.map((j) => [j.name, j]));
  const anchor = byName.get(anchorName);
  if (!anchor) return { joints, error: 'anchor joint not found: ' + anchorName };
  const out = joints.map((j) => ({ ...j, position: [...j.position] }));
  const names = [];
  let parent = anchorName;
  let pos = [...anchor.position];
  for (let i = 1; i <= count; i++) {
    const name = anchorName + '_Spring' + String(i).padStart(2, '0');
    pos = add(pos, scale(direction, linkLength));
    out.push({ name, parent, position: [...pos] });
    names.push(name);
    parent = name;
  }
  return {
    joints: out,
    spring: { anchor: anchorName, joints: names, stiffness, damping, linkLength, restDirection: [...direction] },
  };
}

// Verlet spring simulation. rootPath: anchor position per frame.
// dt: seconds per frame (default 1/24). gravity: m/s^2 down (default 9.8).
// The anchor is kinematic (follows rootPath exactly); each link keeps
// its distance to the previous link (2 constraint passes per frame).
// stiffness scales how strongly the link is pulled toward the anchor's
// motion (implemented as velocity damping on the anchor delta); damping
// scales the velocity retention (1-damping).
export function simulateSpringChain(rootPath, spring, dt = 1 / 24, gravity = 9.8) {
  const n = spring.joints.length;
  if (!rootPath.length || !n) return { tipPath: [], maxSwing: 0, maxSwingDeg: 0, reason: 'no path or no links' };
  const linkLen = spring.linkLength;
  const damp = Math.max(0, Math.min(1, spring.damping ?? 0.2));
  const stiff = Math.max(0, Math.min(1, spring.stiffness ?? 0.6));
  // Rest offsets: link i hangs linkLen*i along the rest direction.
  const rest = spring.restDirection || [0, -1, 0];
  // State: positions + previous positions (verlet).
  let pos = [rootPath[0]];
  let prev = [rootPath[0]];
  for (let i = 0; i < n; i++) {
    const p = add(rootPath[0], scale(rest, linkLen * (i + 1)));
    pos.push(p);
    prev.push([...p]);
  }
  const tipPath = [];
  let maxSwing = 0, maxSwingDeg = 0;
  for (let f = 0; f < rootPath.length; f++) {
    const anchorPos = rootPath[f];
    // Verlet step for the links (anchor is pinned to the path).
    const next = [anchorPos];
    for (let i = 1; i <= n; i++) {
      const vel = scale(sub(pos[i], prev[i]), (1 - damp));
      let p = add(add(pos[i], vel), [0, -gravity * dt * dt, 0]);
      // Stiffness: pull the link toward where the anchor motion drags it.
      if (f > 0) {
        const anchorDelta = sub(rootPath[f], rootPath[f - 1]);
        p = add(p, scale(anchorDelta, stiff * 0.3));
      }
      next.push(p);
    }
    // Distance constraints (2 passes): each link linkLen from previous.
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 1; i <= n; i++) {
        const dir = sub(next[i], next[i - 1]);
        const l = len(dir) || 1e-9;
        next[i] = add(next[i - 1], scale(dir, linkLen / l));
      }
    }
    prev = pos;
    pos = next;
    const tip = pos[n];
    tipPath.push([...tip]);
    // Swing vs rest: rest tip = anchor + rest * linkLen * n.
    const restTip = add(anchorPos, scale(rest, linkLen * n));
    const swing = len(sub(tip, restTip));
    maxSwing = Math.max(maxSwing, swing);
    const dirNow = norm(sub(tip, anchorPos));
    const cosA = Math.max(-1, Math.min(1, dirNow[0] * rest[0] + dirNow[1] * rest[1] + dirNow[2] * rest[2]));
    maxSwingDeg = Math.max(maxSwingDeg, Math.acos(cosA) * 180 / Math.PI);
  }
  return { tipPath, maxSwing, maxSwingDeg };
}

// Estimate the swing of a spring chain under a simple sinusoidal
// anchor motion (amplitude in metres, frequency in Hz, duration in
// seconds) — used for the preview number without a real clip.
export function estimateSwing(spring, amplitude = 0.1, freqHz = 2, duration = 2, fps = 24) {
  const frames = Math.max(2, Math.round(duration * fps));
  const path = [];
  for (let f = 0; f <= frames; f++) {
    const t = f / fps;
    path.push([amplitude * Math.sin(2 * Math.PI * freqHz * t), 0, 0]);
  }
  return simulateSpringChain(path, spring, 1 / fps);
}
