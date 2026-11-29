// mocap-bvh.js — parse BVH motion-capture files into the same parsed-data
// shape js/mocap-import.js consumes ({fileName, animations, restPose,
// sourceBones}), so a BVH clip flows through the same import -> preview ->
// retarget -> export pipeline as FBX/GLB. Pure: no THREE, no DOM — Node +
// browser.
// BVH has no mesh: the clip plays on the target character that already has
// a rig (no new mesh is created).
//
// Format handled (standard BVH):
//   HIERARCHY — ROOT / JOINT / End Site, OFFSET, CHANNELS (any order — the
//   rotation order is read from the CHANNELS line, usually Zrotation
//   Xrotation Yrotation i.e. ZXY, and composed with eulerToQuatOrdered).
//   MOTION — Frames: N, Frame Time: dt, then N rows of channel values.
// Rest pose: the root's rest position is its FIRST FRAME position (the
// standing pose — a BVH root OFFSET is usually 0,0,0, so using it would
// make the hips-bob track hold the full height); every other joint's rest
// position is its OFFSET; all rest orientations are identity (BVH has no
// bind-pose rotations).
// Name matching: exact first (js/mocap-import.js sourceBoneToRole), then
// fuzzy (lowercase, separators stripped, l/r -> left/right expansion, and
// a tiny synonym table for hip joints). Fuzzy matches are reported so the
// UI can show them — pass bvhBoneToRole as importMocap's `boneToRole`
// option to use them in the conversion.
import { eulerToQuatOrdered } from './clip-tracks.js';
import { sourceBoneToRole } from './mocap-import.js';
import { ROLES } from './mapping.js';

const IDENTITY_QUAT = [0, 0, 0, 1];

// ---------- fuzzy bone-name matching ----------
function normalizeBoneName(name) {
  return String(name).toLowerCase().replace(/^mixamorig:?/, '').replace(/[^a-z0-9]/g, '');
}
const ALIAS_BY_NORM = (() => {
  const map = new Map();
  for (const r of ROLES) {
    for (const a of r.aliases) {
      const n = normalizeBoneName(a);
      if (!map.has(n)) map.set(n, r.id);
    }
  }
  return map;
})();
// BVH variants with no exact alias. 'LeftHip'/'RightHip' name the thigh in
// some exports (there is no hip role per side — the hip joint IS the thigh).
const SYNONYMS = { lefthip: 'thighL', righthip: 'thighR' };

export function fuzzyBoneToRole(name) {
  const exact = sourceBoneToRole(name);
  if (exact) return { role: exact, via: 'exact' };
  const norm = normalizeBoneName(name);
  if (SYNONYMS[norm]) return { role: SYNONYMS[norm], via: 'fuzzy' };
  if (ALIAS_BY_NORM.has(norm)) return { role: ALIAS_BY_NORM.get(norm), via: 'fuzzy' };
  // l/r prefix expansion: 'lupleg' -> 'leftupleg', 'rarm' -> 'rightarm'.
  if (/^[lr]/.test(norm)) {
    const expanded = (norm[0] === 'l' ? 'left' : 'right') + norm.slice(1);
    if (ALIAS_BY_NORM.has(expanded)) return { role: ALIAS_BY_NORM.get(expanded), via: 'fuzzy' };
    if (SYNONYMS[expanded]) return { role: SYNONYMS[expanded], via: 'fuzzy' };
  }
  return { role: null, via: null };
}

// Role lookup for importMocap's `boneToRole` option (BVH path only —
// FBX/GLB keep exact matching).
export function bvhBoneToRole(name) {
  return fuzzyBoneToRole(name).role;
}

// ---------- BVH parsing ----------
function tokenize(text) {
  return text.replace(/[{}]/g, (m) => ` ${m} `).split(/\s+/).filter(Boolean);
}

function parseHierarchy(tokens) {
  let i = 0;
  const peek = () => tokens[i];
  const next = () => tokens[i++];
  const expect = (t) => {
    const got = next();
    if (got !== t) throw new Error(`BVH: expected "${t}" but got "${got || 'end of file'}"`);
  };
  // Joint: {name, offset, channels: [{kind, axis, index}], children, parent, isEndSite}
  let channelIndex = 0;
  const parseNode = (kind, name, parent) => {
    const node = { kind, name, parent, offset: [0, 0, 0], channels: [], children: [], isEndSite: kind === 'End Site' };
    expect('{');
    while (peek() !== '}') {
      const t = next();
      if (t === undefined) throw new Error(`BVH: unexpected end of file inside ${kind} ${name}`);
      if (t === 'OFFSET') {
        node.offset = [parseFloat(next()), parseFloat(next()), parseFloat(next())];
        if (node.offset.some((v) => !Number.isFinite(v))) throw new Error(`BVH: bad OFFSET in ${name}`);
      } else if (t === 'CHANNELS') {
        const n = parseInt(next(), 10);
        if (!Number.isFinite(n) || n < 0) throw new Error(`BVH: bad CHANNELS count in ${name}`);
        for (let k = 0; k < n; k++) {
          const ch = next();
          const m = /^(X|Y|Z)(position|rotation)$/.exec(ch || '');
          if (!m) throw new Error(`BVH: bad channel "${ch}" in ${name}`);
          node.channels.push({ kind: m[2].toLowerCase(), axis: m[1].toLowerCase(), index: channelIndex++ });
        }
      } else if (t === 'JOINT') {
        node.children.push(parseNode('JOINT', next(), node));
      } else if (t === 'End' && peek() === 'Site') {
        next();
        node.children.push(parseNode('End Site', `${name}_EndSite`, node));
      } else {
        throw new Error(`BVH: unexpected token "${t}" inside ${kind} ${name}`);
      }
    }
    expect('}');
    return node;
  };
  if (next() !== 'HIERARCHY') throw new Error('BVH: missing HIERARCHY');
  const roots = [];
  while (peek() === 'ROOT') {
    next();
    roots.push(parseNode('ROOT', next(), null));
  }
  if (!roots.length) throw new Error('BVH: no ROOT joint');
  return { roots, totalChannels: channelIndex };
}

function flattenJoints(root) {
  const out = [];
  const walk = (n) => { out.push(n); for (const c of n.children) walk(c); };
  walk(root);
  return out;
}

// Parse BVH text. Returns {parsed, fuzzy, notes}.
// parsed: {fileName, animations: [{name, duration, tracks}], restPose, sourceBones}
// fuzzy: [{bone, role}] — bones that only matched via the fuzzy matcher.
// notes: string observations (e.g. extra ROOTs ignored).
export function parseBVH(text, fileName) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('BVH: empty file');
  const tokens = tokenize(text);
  const { roots, totalChannels } = parseHierarchy(tokens);
  const notes = [];
  if (roots.length > 1) notes.push(`${roots.length} ROOT joints — only the first (${roots[0].name}) is used`);
  const root = roots[0];
  const joints = flattenJoints(root).filter((j) => !j.isEndSite);

  // MOTION section: everything after the token 'MOTION'.
  const mi = tokens.indexOf('MOTION');
  if (mi < 0) throw new Error('BVH: missing MOTION section');
  const motion = tokens.slice(mi + 1);
  let frames = null, frameTime = null, valuesStart = -1;
  for (let k = 0; k < motion.length; k++) {
    if (motion[k] === 'Frames:') frames = parseInt(motion[k + 1], 10);
    else if (motion[k] === 'Frame' && motion[k + 1] === 'Time:') {
      frameTime = parseFloat(motion[k + 2]);
      valuesStart = k + 3;
      break;
    }
  }
  if (!Number.isFinite(frames) || frames < 1) throw new Error('BVH: bad or missing "Frames:" count');
  if (!Number.isFinite(frameTime) || frameTime <= 0) throw new Error('BVH: bad or missing "Frame Time:"');
  if (valuesStart < 0) throw new Error('BVH: bad MOTION section');
  const values = motion.slice(valuesStart).map((v) => parseFloat(v));
  const expected = frames * totalChannels;
  if (values.length < expected) {
    throw new Error(`BVH: motion data short — ${values.length} values for ${frames} frames x ${totalChannels} channels (need ${expected})`);
  }
  if (values.some((v) => !Number.isFinite(v))) throw new Error('BVH: non-numeric motion value');
  if (values.length > expected) notes.push(`${values.length - expected} extra motion values ignored`);

  const times = [];
  for (let f = 0; f < frames; f++) times.push(+(f * frameTime).toFixed(4));
  const duration = (frames - 1) * frameTime;

  // Rest pose: root = first-frame position (standing pose); others = OFFSET.
  const restPose = {};
  for (const j of joints) restPose[j.name] = { quaternion: IDENTITY_QUAT, position: [...j.offset] };
  const rootPosCh = root.channels.filter((c) => c.kind === 'position');
  if (rootPosCh.length) {
    const first = [0, 0, 0];
    for (const c of rootPosCh) first['xyz'.indexOf(c.axis)] = values[c.index];
    restPose[root.name].position = first;
  }

  const tracks = [];
  for (const j of joints) {
    const rotCh = j.channels.filter((c) => c.kind === 'rotation');
    if (rotCh.length) {
      const order = rotCh.map((c) => c.axis);
      const vals = [];
      for (let f = 0; f < frames; f++) {
        const angles = { x: 0, y: 0, z: 0 };
        for (const c of rotCh) angles[c.axis] = values[f * totalChannels + c.index];
        vals.push(...eulerToQuatOrdered(angles, order));
      }
      tracks.push({ name: `${j.name}.quaternion`, times: [...times], values: vals });
    }
    const posCh = j.channels.filter((c) => c.kind === 'position');
    if (posCh.length) {
      const vals = [];
      for (let f = 0; f < frames; f++) {
        const p = [0, 0, 0];
        for (const c of posCh) p['xyz'.indexOf(c.axis)] = values[f * totalChannels + c.index];
        vals.push(p[0], p[1], p[2]);
      }
      tracks.push({ name: `${j.name}.position`, times: [...times], values: vals });
    }
  }

  const fuzzy = [];
  for (const j of joints) {
    const r = fuzzyBoneToRole(j.name);
    if (r.role && r.via === 'fuzzy') fuzzy.push({ bone: j.name, role: r.role });
  }
  const base = String(fileName || 'bvh').replace(/\.bvh$/i, '').split('/').pop();
  return {
    parsed: {
      fileName: fileName || 'motion.bvh',
      animations: [{ name: base || 'BVH', duration, tracks }],
      restPose,
      sourceBones: joints.map((j) => j.name),
    },
    fuzzy,
    notes,
  };
}
