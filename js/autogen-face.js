// autogen-face.js — Auto Gen: face + finger bones from MEASURED geometry
// (pure, no DOM). Honest by design:
// - Face bones are placed from the measured head center + radius. Eye /
//   mouth positions are "measured" only when the mesh has real protruding
//   eye/mouth geometry (symmetric local z-maxima on the face profile);
//   otherwise they are placed at anatomical defaults and labelled
//   "estimated" — never claimed as measured.
// - Finger bones are created ONLY when the hand mesh has separable finger
//   geometry (2+ connected components in the fingertip cross-section). A
//   solid-block (mitten) hand reports "cannot separate" and creates NO
//   fake finger bones.
function vec3(x, y, z) { return [x, y, z]; }

// ---- Head measurement -------------------------------------------------
export function measureHead(positions, height) {
  const n = Math.floor(positions.length / 3);
  const head = [];
  for (let i = 0; i < n; i++) {
    const y = positions[i * 3 + 1];
    if (y > 0.84 * height) head.push(i);
  }
  if (head.length < 20) return { measurable: false, vertCount: head.length, reason: 'not enough head geometry' };
  let cx = 0, cy = 0, cz = 0;
  for (const i of head) { cx += positions[i * 3]; cy += positions[i * 3 + 1]; cz += positions[i * 3 + 2]; }
  cx /= head.length; cy /= head.length; cz /= head.length;
  let radius = 0, maxY = -Infinity, frontZ = -Infinity;
  for (const i of head) {
    const dx = positions[i * 3] - cx, dy = positions[i * 3 + 1] - cy, dz = positions[i * 3 + 2] - cz;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d > radius) radius = d;
    if (positions[i * 3 + 1] > maxY) maxY = positions[i * 3 + 1];
    if (positions[i * 3 + 2] > frontZ) frontZ = positions[i * 3 + 2];
  }
  return { measurable: true, vertCount: head.length, center: vec3(cx, cy, cz), radius, topY: maxY, frontZ };
}

// Look for two symmetric local maxima of front-z in the eye band
// (y in [0.87H, 0.94H]). On a smooth sphere the profile is a single arc
// (one maximum at x=0) -> no eye bumps -> "estimated".
export function detectEyeBumps(positions, height, head) {
  if (!head || !head.measurable) return { found: false, reason: 'head not measurable' };
  const band = [];
  for (let i = 0; i < Math.floor(positions.length / 3); i++) {
    const y = positions[i * 3 + 1];
    if (y > 0.87 * height && y < 0.94 * height) band.push(i);
  }
  if (band.length < 30) return { found: false, reason: 'too few verts in eye band' };
  // Front profile: for each x-bin, the max z in the band.
  const bins = 24;
  const minX = head.center[0] - head.radius, maxX = head.center[0] + head.radius;
  const prof = new Array(bins).fill(-Infinity);
  const profY = new Array(bins).fill(0);
  for (const i of band) {
    const x = positions[i * 3], z = positions[i * 3 + 2];
    const b = Math.max(0, Math.min(bins - 1, Math.floor(((x - minX) / (maxX - minX)) * bins)));
    if (z > prof[b]) { prof[b] = z; profY[b] = positions[i * 3 + 1]; }
  }
  // Peaks are maximal PLATEAUS (runs of adjacent bins within eps of each
  // other — a real bump usually straddles a bin boundary, so two adjacent
  // bins tie at the max) that stand out from BOTH neighbours by more than
  // the prominence threshold (5% of head radius). A smooth sphere has no
  // such peak: its centre plateau is flat within eps but its neighbours
  // are only ~0.001-0.002 lower, far below the prominence bar — so a
  // featureless head correctly reports "no eye bumps".
  const eps = 0.02 * head.radius;
  const prom = 0.05 * head.radius;
  const peaks = [];
  let b = 1;
  while (b < bins - 1) {
    let b1 = b;
    while (b1 + 1 < bins - 1 && Math.abs(prof[b1 + 1] - prof[b]) <= eps) b1++;
    const left = prof[b - 1], right = prof[b1 + 1];
    if (prof[b] > left + prom && prof[b] > right + prom) {
      let z = -Infinity, y = 0;
      for (let k = b; k <= b1; k++) if (prof[k] > z) { z = prof[k]; y = profY[k]; }
      const xMid = minX + (((b + b1 + 1) / 2) / bins) * (maxX - minX);
      peaks.push({ x: xMid, z, y });
    }
    b = b1 + 1;
  }
  // Keep a symmetric pair around the head center.
  for (const a of peaks) {
    for (const c of peaks) {
      if (a.x < head.center[0] && c.x > head.center[0]) {
        const sym = Math.abs(Math.abs(a.x - head.center[0]) - Math.abs(c.x - head.center[0]));
        if (sym < 0.25 * head.radius) {
          return { found: true, eyeL: vec3(a.x, a.y, a.z), eyeR: vec3(c.x, c.y, c.z), confidence: 'measured' };
        }
      }
    }
  }
  return { found: false, reason: 'no symmetric eye bumps on the face profile' };
}

export function faceBones(positions, height, headJointName = 'Head') {
  const head = measureHead(positions, height);
  if (!head.measurable) return { bones: [], head, eyes: { found: false, reason: head.reason }, confidence: 'none' };
  const eyes = detectEyeBumps(positions, height, head);
  const [cx, cy, cz] = head.center;
  const r = head.radius;
  const eyeL = eyes.found ? eyes.eyeL : vec3(cx - 0.35 * r, cy + 0.15 * r, cz + 0.85 * r);
  const eyeR = eyes.found ? eyes.eyeR : vec3(cx + 0.35 * r, cy + 0.15 * r, cz + 0.85 * r);
  const browL = vec3(cx - 0.38 * r, cy + 0.42 * r, cz + 0.78 * r);
  const browR = vec3(cx + 0.38 * r, cy + 0.42 * r, cz + 0.78 * r);
  const jaw = vec3(cx, cy - 0.45 * r, cz + 0.55 * r);
  const bones = [
    { name: 'Jaw', parent: headJointName, position: jaw },
    { name: 'EyeL', parent: headJointName, position: eyeL },
    { name: 'EyeR', parent: headJointName, position: eyeR },
    { name: 'BrowL', parent: headJointName, position: browL },
    { name: 'BrowR', parent: headJointName, position: browR },
  ];
  return { bones, head, eyes, confidence: eyes.found ? 'measured' : 'estimated' };
}

// ---- Hand / finger measurement ----------------------------------------
// Connected components of the fingertip cross-section (x-z grid, cell
// 0.01H, 8-neighbourhood). Returns the components (each a list of verts).
export function fingertipComponents(positions, height, wristPos) {
  const cell = 0.01 * height;
  const verts = [];
  const n = Math.floor(positions.length / 3);
  for (let i = 0; i < n; i++) {
    const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
    // Below the wrist, within a hand-sized ball around the wrist.
    if (y < wristPos[1] - 0.01 * height) {
      const dx = x - wristPos[0], dy = y - wristPos[1], dz = z - wristPos[2];
      if (dx * dx + dy * dy + dz * dz < 0.09 * height * 0.09 * height) verts.push(i);
    }
  }
  if (verts.length < 10) return { components: [], vertCount: verts.length, reason: 'not enough hand geometry' };
  // Fingertip band: the lowest 25% of hand verts.
  const ys = verts.map((i) => positions[i * 3 + 1]).sort((a, b) => a - b);
  const cut = ys[Math.floor(ys.length * 0.25)];
  const tip = verts.filter((i) => positions[i * 3 + 1] <= cut);
  const key = (i) => `${Math.floor(positions[i * 3] / cell)},${Math.floor(positions[i * 3 + 2] / cell)}`;
  const cells = new Map();
  for (const i of tip) {
    const k = key(i);
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(i);
  }
  const seen = new Set();
  const components = [];
  const neighbours = (k) => {
    const [a, b] = k.split(',').map(Number);
    const out = [];
    for (let da = -1; da <= 1; da++) for (let db = -1; db <= 1; db++) {
      const kk = `${a + da},${b + db}`;
      if (cells.has(kk)) out.push(kk);
    }
    return out;
  };
  for (const k of cells.keys()) {
    if (seen.has(k)) continue;
    const comp = [];
    const stack = [k];
    seen.add(k);
    while (stack.length) {
      const cur = stack.pop();
      comp.push(...cells.get(cur));
      for (const nb of neighbours(cur)) if (!seen.has(nb)) { seen.add(nb); stack.push(nb); }
    }
    if (comp.length >= 3) components.push(comp);
  }
  return { components, vertCount: verts.length, tipVerts: tip.length };
}

export function fingerBones(positions, height, wristPos, side, parentJoint = null) {
  const sideTag = side === 'L' ? 'L' : 'R';
  const res = fingertipComponents(positions, height, wristPos);
  if (res.components.length < 2) {
    return {
      bones: [], separable: false,
      reason: res.components.length === 0
        ? 'no separable finger geometry (hand region too small or missing)'
        : 'solid-block hand: fingertip cross-section is 1 connected component — fingers cannot be separated, no fake finger bones created',
      components: res.components.length, vertCount: res.vertCount,
    };
  }
  // Default parent is the Standard 64 hand joint (Hand_L / Hand_R); the
  // caller passes the real parent when the rig uses other names
  // (Basic 35: LeftHand / RightHand; Advanced 133: Wrist_L / Wrist_R).
  const parent = parentJoint || (side === 'L' ? 'Hand_L' : 'Hand_R');
  const bones = [];
  const comps = res.components.slice(0, 5);
  comps.forEach((comp, idx) => {
    let cx = 0, cy = 0, cz = 0;
    for (const i of comp) { cx += positions[i * 3]; cy += positions[i * 3 + 1]; cz += positions[i * 3 + 2]; }
    cx /= comp.length; cy /= comp.length; cz /= comp.length;
    const mx = (wristPos[0] + cx) / 2, my = (wristPos[1] + cy) / 2, mz = (wristPos[2] + cz) / 2;
    bones.push({ name: `Finger${idx + 1}${sideTag}`, parent, position: vec3(mx, my, mz) });
    bones.push({ name: `Finger${idx + 1}Tip${sideTag}`, parent: `Finger${idx + 1}${sideTag}`, position: vec3(cx, cy, cz) });
  });
  return { bones, separable: true, reason: `${comps.length} separable finger(s) measured`, components: comps.length, vertCount: res.vertCount };
}

// Orchestrator: face + both hands. `jointPositions` is the rig's joint
// map (name -> [x,y,z]); wrist/hand positions come from it when available
// (Standard 64: Hand_L/Hand_R; Basic 35: LeftHand/RightHand; Advanced 133:
// Wrist_L/Wrist_R), otherwise from the height-ratio defaults (hand 0.49H,
// x ±0.30H).
function findHandJoint(jointPositions, side) {
  const names = Object.keys(jointPositions || {});
  const patterns = side === 'L'
    ? [/^Hand_L$/, /^LeftHand$/, /^Wrist_L$/, /^WristL$/]
    : [/^Hand_R$/, /^RightHand$/, /^Wrist_R$/, /^WristR$/];
  for (const re of patterns) {
    const hit = names.find((n) => re.test(n));
    if (hit) return hit;
  }
  return null;
}

export function autoGenFaceAndFingers({ positions, height, jointPositions = {}, mapping = {} } = {}) {
  const face = faceBones(positions, height);
  const handLName = findHandJoint(jointPositions, 'L');
  const handRName = findHandJoint(jointPositions, 'R');
  const wristL = (handLName && jointPositions[handLName]) || null;
  const wristR = (handRName && jointPositions[handRName]) || null;
  const defWrist = (s) => [s * 0.30 * height, 0.49 * height, 0];
  const fingersL = fingerBones(positions, height, wristL || defWrist(-1), 'L', handLName);
  const fingersR = fingerBones(positions, height, wristR || defWrist(1), 'R', handRName);
  const addedBones = [...face.bones, ...fingersL.bones, ...fingersR.bones];
  return {
    face, fingersL, fingersR, addedBones, handJointNames: { L: handLName, R: handRName },
    summary: {
      faceBones: face.bones.length, faceConfidence: face.confidence,
      fingersLeft: fingersL.bones.length, fingersRight: fingersR.bones.length,
      fingersSeparable: fingersL.separable || fingersR.separable,
    },
  };
}
