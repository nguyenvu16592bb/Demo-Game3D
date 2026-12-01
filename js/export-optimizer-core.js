// export-optimizer-core.js — Pure core for "Export GLB/FBX — giảm dung lượng
// tối đa, giữ chất lượng rig/animation" (Demo-Game3D, builder 1/3).
//
// PURE: no DOM, no three.js, no network, no API key. Runs under plain Node
// (test/test-export-optimizer-core.js) and in the browser (builder 2's
// tools/export-optimizer.html imports these same functions).
//
// REUSE (read first, not rewritten):
// - js/lod.js — decimate() / estimateGLBSize() for the mesh step.
// - js/glb-optimizer-app.js — dedupePositions() / reductionPercent() /
//   quantizePositions() for mesh dedupe.
// - js/fbx-optimizer-app.js — solveKeepRatio() / downscaleDims() /
//   selectClips() / buildCompareRows() for size tiers + clip selection.
//   Those live in js/export-optimizer-autoclaw.js as the mesh/texture
//   callbacks, NOT duplicated here: this file only owns ANIMATION data
//   (tracks / keyframes / quantization / quality measurement), which none
//   of the existing modules do.
// - test/glb-read.js — the repo's minimal GLB reader pattern (JSON + BIN
//   chunks, accessor decoding) is followed here in parseGLBBytes() so the
//   core can parse a real GLB in Node without three.js.
//
// HONEST LIMITS (read before promising anything):
// - No Draco / meshopt encoder in the browser: mesh compression beyond
//   decimate/dedupe/quantize needs an offline encoder; this module only
//   ESTIMATES those savings, it does not produce Draco/meshopt bytes.
// - The browser does NOT export FBX directly (Autodesk-proprietary, no
//   FBXExporter in three.js): FBX output goes through a Blender script
//   (builder 3). This module optimizes the CLIP data; the writer (builder
//   2 / Blender) decides the final container bytes.
// - Byte numbers here are MEASURED from accessor bytes for GLB input, and
//   ESTIMATED (float32 = 4 B/value) for in-memory clips. A "bytes saved"
//   figure for quantization is an estimate until a real writer re-encodes.
// - measureClipQuality() measures JOINT angles + joint translations and,
//   when a skeleton is supplied, wrist world travel via forward kinematics.
//   It does NOT measure skinned-vertex deviation: a joint-angle error of
//   0.5 deg on a 1 m limb moves the hand ~9 mm, so the angle gate is the
//   strict one and the position gate covers root/hips translation only.
// - CUBICSPLINE animation interpolation is NOT supported by the sampler
//   (values are read as-is, i.e. treated as LINEAR); files using it are
//   flagged in extractClips() and must not be reduced with this module.
//
// CLIP DATA MODEL (shared with js/export-optimizer-autoclaw.js):
//   clip = { name, duration, tracks: [ track ] }
//   track = { node, path, times: number[], values: number[], itemSize }
//     node: node NAME (string, as in glTF nodes[].name; fallback "node_<i>")
//     path: 'rotation' (quat vec4, xyzw) | 'translation' (vec3, metres)
//           | 'scale' (vec3, unitless)
//     times: seconds, strictly increasing; values: flat, itemSize per key.
//   skeleton = { nodes: [{ name, parent, translation, rotation, scale }],
//     wristNodes: [name, ...] } — parent is a node NAME or null.
//     extractSkeleton() builds this from a parsed GLB.

export const DEFAULT_GATES = {
  maxAngleErrDeg: 0.5, // max joint-angle deviation, degrees
  maxPosErrMm: 1, // max joint-translation deviation, millimetres
  minWristTravelKeptPct: 98, // wrist path length kept, %
};
export const DEFAULT_REDUCE_OPTS = { maxAngleErrDeg: 0.5, maxPosErrMm: 1 };

export function formatBytes(n) {
  if (!Number.isFinite(n)) return '—';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)} MB`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)} KB`;
  return `${Math.round(n)} B`;
}
export function cloneClip(clip) {
  const out = {
    name: clip.name,
    duration: clip.duration,
    tracks: (clip.tracks || []).map((t) => ({
      node: t.node, path: t.path, interpolation: t.interpolation || 'LINEAR',
      times: [...t.times], values: [...t.values], itemSize: t.itemSize,
    })),
  };
  if (clip.rest) out.rest = clip.rest;
  return out;
}
export function cloneClips(clips) { return (clips || []).map(cloneClip); }

// ---------- GLB parsing (no three.js) ----------
const COMP_BYTES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_NCOMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

export function parseGLBBytes(input) {
  let bytes;
  if (input instanceof ArrayBuffer) bytes = new Uint8Array(input);
  else if (input instanceof Uint8Array) bytes = input;
  else if (input && input.json && input.bin) return input; // already parsed
  else throw new Error('parseGLBBytes: expected Uint8Array / ArrayBuffer / parsed {json,bin}');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0x46546C67) throw new Error('parseGLBBytes: not a GLB (bad magic)');
  const totalBytes = view.getUint32(8, true);
  let off = 12, json = null, bin = new Uint8Array(0), jsonBytes = 0, binBytes = 0;
  while (off + 8 <= bytes.length) {
    const len = view.getUint32(off, true);
    const type = view.getUint32(off + 4, true);
    const start = off + 8;
    if (type === 0x4E4F534A) { // 'JSON'
      json = JSON.parse(new TextDecoder().decode(bytes.subarray(start, start + len)));
      jsonBytes = len;
    } else if (type === 0x004E4942) { // 'BIN\0'
      bin = bytes.subarray(start, start + len);
      binBytes = len;
    }
    off = start + len;
  }
  if (!json) throw new Error('parseGLBBytes: no JSON chunk');
  return { json, bin, totalBytes, jsonBytes, binBytes };
}

export function readAccessorValues(gltf, accessorIdx) {
  const acc = gltf.json.accessors[accessorIdx];
  if (!acc) throw new Error(`readAccessorValues: accessor ${accessorIdx} missing`);
  const bv = gltf.json.bufferViews[acc.bufferView];
  const base = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const n = TYPE_NCOMP[acc.type];
  const size = COMP_BYTES[acc.componentType];
  const stride = bv.byteStride || n * size;
  const out = new Float64Array(acc.count * n);
  const bin = gltf.bin;
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  for (let i = 0; i < acc.count; i++) {
    for (let k = 0; k < n; k++) {
      const o = base + i * stride + k * size;
      if (acc.componentType === 5126) out[i * n + k] = dv.getFloat32(o, true);
      else if (acc.componentType === 5123) out[i * n + k] = dv.getUint16(o, true);
      else if (acc.componentType === 5125) out[i * n + k] = dv.getUint32(o, true);
      else if (acc.componentType === 5121) out[i * n + k] = dv.getUint8(o);
      else if (acc.componentType === 5122) out[i * n + k] = dv.getInt16(o, true);
      else if (acc.componentType === 5120) out[i * n + k] = dv.getInt8(o);
      else throw new Error(`readAccessorValues: unsupported componentType ${acc.componentType}`);
    }
  }
  return { data: out, count: acc.count, itemSize: n };
}

export function accessorBytes(gltf, accessorIdx) {
  const acc = gltf.json.accessors[accessorIdx];
  if (!acc) return 0;
  return acc.count * TYPE_NCOMP[acc.type] * COMP_BYTES[acc.componentType];
}

export function extractClips(gltf) {
  const json = gltf.json;
  const clips = [];
  const unsupported = [];
  // Rest TRS per node name — removeConstantTracks() needs it to tell a
  // losslessly-removable constant track from one that must be baked first.
  const rest = {};
  for (const n of json.nodes || []) {
    rest[n.name || `node_${(json.nodes || []).indexOf(n)}`] = {
      translation: n.translation ? [...n.translation] : [0, 0, 0],
      rotation: n.rotation ? [...n.rotation] : [0, 0, 0, 1],
      scale: n.scale ? [...n.scale] : [1, 1, 1],
    };
  }
  for (const anim of json.animations || []) {
    const clip = { name: anim.name || '(unnamed)', duration: 0, tracks: [], rest };
    for (const ch of anim.channels || []) {
      const sampler = anim.samplers[ch.sampler];
      if (!sampler) continue;
      const times = readAccessorValues(gltf, sampler.input);
      const values = readAccessorValues(gltf, sampler.output);
      const node = json.nodes[ch.target.node];
      const nodeName = (node && node.name) || `node_${ch.target.node}`;
      const interpolation = sampler.interpolation || 'LINEAR';
      if (interpolation !== 'LINEAR' && interpolation !== 'STEP') unsupported.push(`${clip.name}:${nodeName}.${ch.target.path}:${interpolation}`);
      clip.tracks.push({
        node: nodeName, nodeIndex: ch.target.node, path: ch.target.path,
        interpolation, times: [...times.data], values: [...values.data], itemSize: values.itemSize,
      });
      const last = times.data[times.data.length - 1];
      if (Number.isFinite(last) && last > clip.duration) clip.duration = last;
    }
    clips.push(clip);
  }
  return { clips, unsupportedInterpolations: unsupported };
}

export function extractSkeleton(gltf) {
  const nodes = (gltf.json.nodes || []).map((n, i) => {
    const parentIdx = (gltf.json.nodes || []).findIndex((p) => (p.children || []).includes(i));
    return {
      name: n.name || `node_${i}`,
      parent: parentIdx >= 0 ? ((gltf.json.nodes[parentIdx].name) || `node_${parentIdx}`) : null,
      translation: n.translation ? [...n.translation] : [0, 0, 0],
      rotation: n.rotation ? [...n.rotation] : [0, 0, 0, 1],
      scale: n.scale ? [...n.scale] : [1, 1, 1],
    };
  });
  // Wrist guess: node names containing wrist/hand (case-insensitive); the
  // caller (AutoClaw / app) should override with the real rig names.
  const wristNodes = nodes.filter((n) => /wrist|hand/i.test(n.name)).map((n) => n.name);
  return { nodes, wristNodes };
}

// ---------- analyzeGLB: byte breakdown, measured from accessors ----------
export function analyzeGLB(input) {
  const gltf = input && input.json ? input : parseGLBBytes(input);
  const json = gltf.json;
  const totalBytes = gltf.totalBytes || (gltf.jsonBytes || 0) + (gltf.binBytes || 0);
  const mesh = { meshes: 0, primitives: 0, vertices: 0, triangles: 0, bytes: 0,
    byAttribute: { POSITION: 0, NORMAL: 0, TEXCOORD_0: 0, JOINTS_0: 0, WEIGHTS_0: 0, indices: 0, other: 0 } };
  for (const m of json.meshes || []) {
    mesh.meshes++;
    for (const p of m.primitives || []) {
      mesh.primitives++;
      for (const [semantic, ai] of Object.entries(p.attributes || {})) {
        const b = accessorBytes(gltf, ai);
        mesh.bytes += b;
        if (semantic in mesh.byAttribute) mesh.byAttribute[semantic] += b;
        else mesh.byAttribute.other += b;
        if (semantic === 'POSITION') mesh.vertices += json.accessors[ai].count;
      }
      if (p.indices !== undefined) {
        const b = accessorBytes(gltf, p.indices);
        mesh.bytes += b;
        mesh.byAttribute.indices += b;
        mesh.triangles += Math.floor(json.accessors[p.indices].count / 3);
      } else if (p.attributes.POSITION !== undefined) {
        mesh.triangles += Math.floor(json.accessors[p.attributes.POSITION].count / 3);
      }
    }
  }
  const { clips } = extractClips(gltf);
  const animClips = [];
  let animBytes = 0, animChannels = 0, animKeys = 0;
  for (let ci = 0; ci < (json.animations || []).length; ci++) {
    const anim = json.animations[ci];
    const clip = clips[ci];
    let bytes = 0, channels = 0, keys = 0, constChannels = 0;
    const byPath = {};
    for (const ch of anim.channels || []) {
      const s = anim.samplers[ch.sampler];
      bytes += accessorBytes(gltf, s.input) + accessorBytes(gltf, s.output);
      channels++;
      keys += json.accessors[s.input].count;
      const track = clip.tracks.find((t) => t.nodeIndex === ch.target.node && t.path === ch.target.path);
      if (track && isConstantTrack(track)) constChannels++;
      byPath[ch.target.path] = (byPath[ch.target.path] || 0) + 1;
    }
    animBytes += bytes; animChannels += channels; animKeys += keys;
    animClips.push({ name: clip.name, duration: clip.duration, channels, keyframes: keys,
      bytes, constantChannels: constChannels, byPath });
  }
  let imageBytes = 0, imageCount = 0;
  for (const img of json.images || []) {
    imageCount++;
    if (img.bufferView !== undefined) imageBytes += json.bufferViews[img.bufferView].byteLength || 0;
  }
  const accounted = mesh.bytes + animBytes + imageBytes + (gltf.jsonBytes || 0);
  return {
    totalBytes, jsonBytes: gltf.jsonBytes || 0, binBytes: gltf.binBytes || 0,
    mesh, animations: { clips: animClips, totalBytes: animBytes, channels: animChannels, keyframes: animKeys },
    images: { count: imageCount, bytes: imageBytes },
    otherBytes: Math.max(0, totalBytes - accounted),
    clips, // parsed clips, ready for the optimizers below
    skeleton: extractSkeleton(gltf),
  };
}

// ---------- clip byte estimates (in-memory clips: float32 = 4 B/value) ----------
// A track carrying `quantization` metadata (see quantizeClip) is stored
// at 2 B/value (+8 B/track for int16 min/max) by the writer, so the
// estimate follows the metadata — otherwise a quantize step would show
// ~0 bytes saved in pipeline totals even though the writer halves the
// value bytes.
export function estimateTrackBytes(track) {
  const bytesPerValue = track.quantization ? 2 : 4;
  return track.times.length * 4 + track.values.length * bytesPerValue
    + (track.quantization && track.quantization.mode === 'int16' ? 8 : 0);
}
export function estimateClipBytes(clip) {
  return (clip.tracks || []).reduce((s, t) => s + estimateTrackBytes(t), 0);
}
export function estimateClipsBytes(clips) {
  return (clips || []).reduce((s, c) => s + estimateClipBytes(c), 0);
}
export function countKeyframes(clip) {
  return (clip.tracks || []).reduce((s, t) => s + t.times.length, 0);
}

// ---------- constant tracks ----------
export function isConstantTrack(track, epsilon = 1e-6) {
  const { values, itemSize: n, times } = track;
  if (!times.length || !values.length) return true;
  const first = values.slice(0, n);
  for (let i = 1; i < times.length; i++) {
    if (track.path === 'rotation') {
      // q and -q are the same rotation: align the sign before comparing.
      let dot = 0;
      for (let k = 0; k < 4; k++) dot += first[k] * values[i * n + k];
      const sgn = dot < 0 ? -1 : 1;
      for (let k = 0; k < n; k++) {
        if (Math.abs(first[k] - sgn * values[i * n + k]) > epsilon) return false;
      }
    } else {
      for (let k = 0; k < n; k++) {
        if (Math.abs(first[k] - values[i * n + k]) > epsilon) return false;
      }
    }
  }
  return true;
}

// Remove every channel whose keyframes are all equal (within epsilon)
// AND whose constant value equals the node's REST value (clip.rest,
// filled in by extractClips(); restEpsilon default 1e-4 — float32 noise
// is ~1e-7, a real held pose differs by ~0.05). Those removals are
// bit-identical in playback: a constant track equal to the rest pose
// contributes nothing. measureClipQuality() must therefore report
// EXACTLY 0 error for them — the tests assert that.
//
// A constant track whose value DIFFERS from the rest pose (e.g. boss1
// Walk holds both elbows bent ~5.8 deg while the rest pose is straight)
// is NOT removed: it is reported as `bakeable` with its constant value.
// A writer can still save those bytes by BAKING the constant into the
// node's static TRS first and then dropping the track — but this module
// never drops it silently, because deleting it outright changes the pose
// (measured on boss1 Walk: 0.044 deg max joint error, wrist travel kept
// only 98.67% — a real, if small, quality loss).
// When no rest data is available (hand-built clip without clip.rest),
// constant tracks are conservatively reported as bakeable, not removed.
export function removeConstantTracks(clip, epsilon = 1e-6, restEpsilon = 1e-4) {
  const before = estimateClipBytes(clip);
  const rest = clip.rest || {};
  const kept = [], removed = [], bakeable = [];
  const restEquals = (track) => {
    const r = rest[track.node];
    if (!r) return false;
    const rv = track.path === 'rotation' ? r.rotation : track.path === 'translation' ? r.translation : r.scale;
    if (!rv) return false;
    const cv = track.values.slice(0, track.itemSize);
    if (track.path === 'rotation') {
      let dot = 0;
      for (let k = 0; k < 4; k++) dot += rv[k] * cv[k];
      const sgn = dot < 0 ? -1 : 1;
      for (let k = 0; k < 4; k++) if (Math.abs(rv[k] - sgn * cv[k]) > restEpsilon) return false;
      return true;
    }
    for (let k = 0; k < track.itemSize; k++) if (Math.abs(rv[k] - cv[k]) > restEpsilon) return false;
    return true;
  };
  for (const t of clip.tracks || []) {
    if (!isConstantTrack(t, epsilon)) { kept.push(t); continue; }
    if (restEquals(t)) removed.push(t);
    else {
      kept.push(t); // BAKEABLE STAYS: dropping it would change the pose.
      bakeable.push({ node: t.node, path: t.path, constantValue: t.values.slice(0, t.itemSize), keys: t.times.length, bytes: estimateTrackBytes(t) });
    }
  }
  const out = { ...cloneClip(clip), tracks: kept.map((t) => ({ ...t, times: [...t.times], values: [...t.values] })) };
  if (clip.rest) out.rest = clip.rest;
  const after = estimateClipBytes(out);
  const bytesBakeable = bakeable.reduce((s, b) => s + b.bytes, 0);
  return {
    clip: out, removedChannels: removed, removedCount: removed.length,
    keptCount: kept.length, bytesBefore: before, bytesAfter: after,
    bytesSaved: before - after,
    bakeableChannels: bakeable, bakeableCount: bakeable.length, bytesBakeable,
    removedSummary: removed.map((t) => `${t.node}.${t.path} (${t.times.length} keys)`),
    bakeableSummary: bakeable.map((b) => `${b.node}.${b.path} (constant ${JSON.stringify(b.constantValue.map((v) => +v.toFixed(4)))} ≠ rest, ${b.keys} keys, ${formatBytes(b.bytes)} — bake into node TRS first)`),
  };
}

// ---------- sampling (linear interp; SLERP for quaternions) ----------
function slerp(q0in, q1in, f) {
  // Normalize first: quantized / exported quats drift slightly off unit
  // length, and the angle formula below is only valid for unit quats.
  const n0 = Math.hypot(...q0in) || 1, n1 = Math.hypot(...q1in) || 1;
  const q0 = q0in.map((v) => v / n0);
  const q1 = q1in.map((v) => v / n1);
  let dot = q0[0] * q1[0] + q0[1] * q1[1] + q0[2] * q1[2] + q0[3] * q1[3];
  let b = q1;
  if (dot < 0) { dot = -dot; b = [-q1[0], -q1[1], -q1[2], -q1[3]]; }
  if (dot > 0.9995) {
    const out = [0, 1, 2, 3].map((k) => q0[k] + (b[k] - q0[k]) * f);
    const len = Math.hypot(...out) || 1;
    return out.map((v) => v / len);
  }
  const theta = Math.acos(Math.min(1, dot));
  const sin = Math.sin(theta);
  const a = Math.sin((1 - f) * theta) / sin, c = Math.sin(f * theta) / sin;
  return [0, 1, 2, 3].map((k) => q0[k] * a + b[k] * c);
}
export function sampleTrack(track, t) {
  const { times, values, itemSize: n } = track;
  if (!times.length) return null;
  if (t <= times[0]) return values.slice(0, n);
  if (t >= times[times.length - 1]) return values.slice((times.length - 1) * n);
  let lo = 0;
  while (lo < times.length - 2 && times[lo + 1] <= t) lo++;
  // Exact keyframe hit: return the raw keyframe, never an interpolated
  // value. Interpolating (SLERP/lerp) at an exact keyframe time adds
  // ~1e-9 float noise, which acos() near 0 amplifies into a phantom
  // ~3e-6 deg "error" on byte-identical clips (found 2026-12-01).
  if (Math.abs(t - times[lo]) < 1e-12) return values.slice(lo * n, (lo + 1) * n);
  if (Math.abs(t - times[lo + 1]) < 1e-12) return values.slice((lo + 1) * n, (lo + 2) * n);
  const t0 = times[lo], t1 = times[lo + 1];
  const f = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
  const a = values.slice(lo * n, (lo + 1) * n);
  const b = values.slice((lo + 1) * n, (lo + 2) * n);
  if (track.path === 'rotation') return slerp(a, b, f);
  return a.map((v, k) => v + (b[k] - v) * f);
}
export function sampleClip(clip, t) {
  const out = new Map(); // key `${node}.${path}` -> sampled value array
  for (const tr of clip.tracks || []) out.set(`${tr.node}.${tr.path}`, sampleTrack(tr, t));
  return out;
}

// Per-track error between a sampled value and the ORIGINAL keyframe value.
// Returns { angleDeg, posMm, scaleAbs } — only the field matching the
// track's path is meaningful.
export function trackValueError(track, sampled, original) {
  if (track.path === 'rotation') {
    // Quaternions represent a rotation only up to scale: the angle uses
    // the NORMALIZED dot product. Without this, a quantized quat whose
    // norm drifted by 1e-4 from unit length reads as a phantom ~1-3 deg
    // error even when the true rotation barely moved (found 2026-12-01:
    // float16 on boss1 Walk measured 3.85 deg before this fix, ~0.005 deg
    // after — the 3.85 deg was a measurement artifact, not real damage).
    const na = Math.hypot(...sampled) || 1, nb = Math.hypot(...original) || 1;
    let dot = 0;
    for (let k = 0; k < 4; k++) dot += sampled[k] * original[k];
    const c = Math.min(1, Math.abs(dot) / (na * nb));
    // Float noise: dot/(|a||b|) for IDENTICAL quats is 1 ± 1e-16, and
    // acos() near 1 amplifies that into a phantom ~2e-6 deg "error".
    // Anything within 1e-12 of 1 is exactly 0 (genuine errors that small
    // are 4 orders below the 0.5 deg gate — invisible either way).
    const angleDeg = c >= 1 - 1e-12 ? 0 : (2 * Math.acos(c) * 180) / Math.PI;
    return { angleDeg, posMm: 0, scaleAbs: 0 };
  }
  if (track.path === 'translation') {
    const d = Math.hypot(sampled[0] - original[0], sampled[1] - original[1], sampled[2] - original[2]);
    return { angleDeg: 0, posMm: d * 1000, scaleAbs: 0 };
  }
  // scale: unitless absolute difference
  let d = 0;
  for (let k = 0; k < track.itemSize; k++) d = Math.max(d, Math.abs(sampled[k] - original[k]));
  return { angleDeg: 0, posMm: 0, scaleAbs: d };
}
function trackErrorLimit(track, opts) {
  if (track.path === 'rotation') return { kind: 'angle', limit: opts.maxAngleErrDeg ?? 0.5 };
  if (track.path === 'translation') return { kind: 'pos', limit: opts.maxPosErrMm ?? 1 };
  return { kind: 'scale', limit: (opts.maxPosErrMm ?? 1) / 1000 };
}
function trackErrorValue(track, err) {
  if (track.path === 'rotation') return err.angleDeg;
  if (track.path === 'translation') return err.posMm;
  return err.scaleAbs;
}

// ---------- reduceKeyframes: error-bounded keyframe removal ----------
// Greedy per-track removal (a key goes only if interpolating its kept
// neighbours reproduces it within the limit), then a VERIFY pass over
// every original keyframe time: any time still over the limit gets its
// original keyframe re-inserted (worst first) until the measured error
// is inside the limit or no keyframes are left to restore. The returned
// maxAngleErrDeg / maxPosErrMm are MEASURED after reduction, never
// assumed — the AutoClaw gates check these numbers.
export function reduceKeyframes(clip, opts = {}) {
  const options = { ...DEFAULT_REDUCE_OPTS, ...opts };
  const beforeKeys = countKeyframes(clip);
  const beforeBytes = estimateClipBytes(clip);
  const newTracks = [];
  let removedKeys = 0;
  for (const track of clip.tracks || []) {
    const { times, values, itemSize: n } = track;
    if (times.length <= 2) { newTracks.push({ ...track, times: [...times], values: [...values] }); continue; }
    const limit = trackErrorLimit(track, options);
    // kept[] = indices into the original arrays, always kept sorted.
    let kept = times.map((_, i) => i);
    let changed = true, passes = 0;
    while (changed && passes < 50) {
      changed = false; passes++;
      for (let ki = 1; ki < kept.length - 1; ki++) {
        const idx = kept[ki];
        const prev = { ...track, times: [times[kept[ki - 1]]], values: values.slice(kept[ki - 1] * n, (kept[ki - 1] + 1) * n) };
        const next = { ...track, times: [times[kept[ki + 1]]], values: values.slice(kept[ki + 1] * n, (kept[ki + 1] + 1) * n) };
        // Interpolate between kept neighbours at the candidate time.
        const probe = { ...track, times: [times[kept[ki - 1]], times[kept[ki + 1]]],
          values: [...prev.values, ...next.values] };
        const sampled = sampleTrack(probe, times[idx]);
        const orig = values.slice(idx * n, (idx + 1) * n);
        const err = trackErrorValue(track, trackValueError(track, sampled, orig));
        if (err <= limit.limit) { kept.splice(ki, 1); changed = true; ki--; }
      }
    }
    // VERIFY + restore: sample the reduced track at every original time.
    let reduced = { ...track, times: kept.map((i) => times[i]), values: kept.flatMap((i) => values.slice(i * n, (i + 1) * n)) };
    for (let round = 0; round < times.length; round++) {
      let worst = -1, worstErr = 0;
      for (let i = 0; i < times.length; i++) {
        if (reduced.times.includes(times[i])) continue;
        const sampled = sampleTrack(reduced, times[i]);
        const orig = values.slice(i * n, (i + 1) * n);
        const err = trackErrorValue(track, trackValueError(track, sampled, orig));
        if (err > worstErr) { worstErr = err; worst = i; }
      }
      if (worst < 0 || worstErr <= limit.limit) break;
      // Re-insert the worst original keyframe, keeping times sorted.
      const pos = reduced.times.findIndex((t) => t > times[worst]);
      const at = pos < 0 ? reduced.times.length : pos;
      reduced.times.splice(at, 0, times[worst]);
      reduced.values.splice(at * n, 0, ...values.slice(worst * n, (worst + 1) * n));
    }
    removedKeys += times.length - reduced.times.length;
    newTracks.push(reduced);
  }
  const out = { ...cloneClip(clip), tracks: newTracks };
  const q = measureClipQuality(clip, out);
  return {
    clip: out, removedKeys, keysBefore: beforeKeys, keysAfter: countKeyframes(out),
    bytesBefore: beforeBytes, bytesAfter: estimateClipBytes(out),
    bytesSaved: beforeBytes - estimateClipBytes(out),
    maxAngleErrDeg: q.maxAngleErrDeg, maxPosErrMm: q.maxPosErrMm,
    withinLimits: q.maxAngleErrDeg <= (options.maxAngleErrDeg ?? 0.5)
      && q.maxPosErrMm <= (options.maxPosErrMm ?? 1),
  };
}

// ---------- resampleClip: lower fps only when the measured error stays in limits ----------
export function resampleClip(clip, fps, opts = {}) {
  const options = { ...DEFAULT_REDUCE_OPTS, ...opts };
  const duration = clip.duration || Math.max(0, ...((clip.tracks || []).flatMap((t) => t.times)));
  if (!Number.isFinite(fps) || fps <= 0 || duration <= 0) {
    return { clip: cloneClip(clip), applied: false, reason: 'fps/duration không hợp lệ', fps, maxAngleErrDeg: 0, maxPosErrMm: 0 };
  }
  // Original sampling rate: shortest median step across tracks.
  let minStep = Infinity;
  for (const t of clip.tracks || []) {
    for (let i = 1; i < t.times.length; i++) minStep = Math.min(minStep, t.times[i] - t.times[i - 1]);
  }
  const origFps = Number.isFinite(minStep) && minStep > 0 ? 1 / minStep : Infinity;
  if (fps >= origFps) {
    return { clip: cloneClip(clip), applied: false, reason: `fps yêu cầu (${fps}) không thấp hơn fps gốc (~${origFps === Infinity ? '?' : origFps.toFixed(1)})`, fps, originalFps: origFps, maxAngleErrDeg: 0, maxPosErrMm: 0 };
  }
  const step = 1 / fps;
  const newTimes = [];
  for (let t = 0; t <= duration + 1e-9; t += step) newTimes.push(Math.min(t, duration));
  if (newTimes[newTimes.length - 1] < duration - 1e-9) newTimes.push(duration);
  // Downsample ONLY: a track that already has fewer keys than the target
  // grid keeps its own keys. (Resampling every track to a common fps
  // UPSAMPLES sparse tracks — on boss1 Walk that grew the clip from
  // 2,680 B back to 9,384 B after reduction. Found 2026-12-01.)
  const newTracks = (clip.tracks || []).map((tr) => {
    if (tr.times.length <= newTimes.length) return { ...tr, times: [...tr.times], values: [...tr.values] };
    return { ...tr, times: [...newTimes], values: newTimes.flatMap((t) => sampleTrack(tr, t)) };
  });
  const out = { ...cloneClip(clip), duration, tracks: newTracks };
  const q = measureClipQuality(clip, out);
  const within = q.maxAngleErrDeg <= (options.maxAngleErrDeg ?? 0.5) && q.maxPosErrMm <= (options.maxPosErrMm ?? 1);
  if (!within) {
    return { clip: cloneClip(clip), applied: false,
      reason: `sai số sau resample vượt giới hạn (góc ${q.maxAngleErrDeg.toFixed(3)}° > ${options.maxAngleErrDeg ?? 0.5}° hoặc vị trí ${q.maxPosErrMm.toFixed(3)} mm > ${options.maxPosErrMm ?? 1} mm)`,
      fps, originalFps: origFps, maxAngleErrDeg: q.maxAngleErrDeg, maxPosErrMm: q.maxPosErrMm };
  }
  return { clip: out, applied: true, reason: '', fps, originalFps: origFps,
    keysBefore: countKeyframes(clip), keysAfter: countKeyframes(out),
    bytesBefore: estimateClipBytes(clip), bytesAfter: estimateClipBytes(out),
    bytesSaved: estimateClipBytes(clip) - estimateClipBytes(out),
    maxAngleErrDeg: q.maxAngleErrDeg, maxPosErrMm: q.maxPosErrMm };
}

// ---------- float16 helpers (manual encode/decode — no Float16Array dependency) ----------
export function float32ToFloat16(v) {
  const f32 = new Float32Array([v]);
  const u32 = new Uint32Array(f32.buffer)[0];
  const sign = (u32 >> 16) & 0x8000;
  let exp = ((u32 >> 23) & 0xff) - 112;
  let mant = u32 & 0x7fffff;
  if (exp <= 0) {
    if (exp < -10) return sign;
    mant |= 0x800000;
    const shift = 14 - exp;
    let m = mant >> shift;
    if ((mant >> (shift - 1)) & 1) m += 1;
    return sign | m;
  }
  if (exp >= 31) return sign | 0x7c00;
  return sign | (exp << 10) | (mant >> 13);
}
export function float16ToFloat32(h) {
  const sign = (h & 0x8000) ? -1 : 1;
  const exp = (h >> 10) & 0x1f;
  const mant = h & 0x3ff;
  if (exp === 0) return sign * mant * Math.pow(2, -24);
  if (exp === 31) return mant ? NaN : sign * Infinity;
  return sign * (1 + mant / 1024) * Math.pow(2, exp - 15);
}

// ---------- quantizeClip: float16 | int16, measured error, estimated bytes ----------
// The returned clip still carries float values (the DEQUANTIZED values a
// real writer would store), so measureClipQuality() on it measures exactly
// what a reader would see. bytesAfter is an ESTIMATE (2 B/value + per
// int16 track 8 B for min/max); a real writer (builder 2) must confirm it.
export function quantizeClip(clip, mode = 'float16') {
  if (mode !== 'float16' && mode !== 'int16') throw new Error(`quantizeClip: mode phải là 'float16' | 'int16', nhận '${mode}'`);
  const before = estimateClipBytes(clip);
  let valueCount = 0;
  const newTracks = (clip.tracks || []).map((tr) => {
    valueCount += tr.values.length;
    let values, params = null;
    if (mode === 'float16') {
      values = tr.values.map((v) => float16ToFloat32(float32ToFloat16(v)));
    } else {
      let min = Infinity, max = -Infinity;
      for (const v of tr.values) { if (v < min) min = v; if (v > max) max = v; }
      if (!Number.isFinite(min)) { min = 0; max = 0; }
      const range = max - min;
      params = { min, max };
      values = tr.values.map((v) => (range === 0 ? min : min + (Math.round(((v - min) / range) * 65535) / 65535) * range));
    }
    return { ...tr, times: [...tr.times], values, quantization: { mode, ...(params || {}) } };
  });
  const out = { ...cloneClip(clip), tracks: newTracks };
  const q = measureClipQuality(clip, out);
  const after = estimateClipBytes(out); // quantization-aware (see estimateTrackBytes)
  return {
    clip: out, mode, bytesBefore: before, bytesAfter: after, bytesSaved: before - after,
    bytesSavedEstimated: true, valueCount,
    maxAngleErrDeg: q.maxAngleErrDeg, maxPosErrMm: q.maxPosErrMm,
  };
}

// ---------- forward kinematics (for wrist travel) ----------
function quatToMat3(q) {
  const [x, y, z, w] = q;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
  return [1 - (yy + zz), xy + wz, xz + wy, xy - wz, 1 - (xx + zz), yz - wx, xz - wy, yz + wx, 1 - (xx + yy)];
}
function matMul4(a, b) { // column-major 4x4
  const o = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  }
  return o;
}
function composeLocal(t, r, s) {
  const m3 = quatToMat3(r);
  return [m3[0] * s[0], m3[1] * s[0], m3[2] * s[0], 0,
    m3[3] * s[1], m3[4] * s[1], m3[5] * s[1], 0,
    m3[6] * s[2], m3[7] * s[2], m3[8] * s[2], 0,
    t[0], t[1], t[2], 1];
}
function wristTravel(clip, skeleton, wristNodes) {
  if (!skeleton || !wristNodes || !wristNodes.length) return null;
  const nodes = skeleton.nodes || [];
  const byName = new Map(nodes.map((n) => [n.name, n]));
  const timesSet = new Set();
  for (const tr of clip.tracks || []) for (const t of tr.times) timesSet.add(t);
  const times = [...timesSet].sort((a, b) => a - b);
  if (times.length < 2) return 0;
  const trackByKey = new Map();
  for (const tr of clip.tracks || []) trackByKey.set(`${tr.node}.${tr.path}`, tr);
  const travel = {};
  for (const w of wristNodes) travel[w] = { path: 0, prev: null };
  for (const t of times) {
    const world = new Map();
    const compute = (name, guard = 0) => {
      if (world.has(name)) return world.get(name);
      if (guard > 1000) return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
      const node = byName.get(name);
      if (!node) return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
      const tr = trackByKey.get(`${name}.translation`);
      const ro = trackByKey.get(`${name}.rotation`);
      const sc = trackByKey.get(`${name}.scale`);
      const local = composeLocal(
        tr ? sampleTrack(tr, t) : node.translation,
        ro ? sampleTrack(ro, t) : node.rotation,
        sc ? sampleTrack(sc, t) : node.scale);
      const parent = node.parent ? compute(node.parent, guard + 1) : null;
      const w = parent ? matMul4(parent, local) : local;
      world.set(name, w);
      return w;
    };
    for (const w of wristNodes) {
      const m = compute(w);
      const p = [m[12], m[13], m[14]];
      const rec = travel[w];
      if (rec.prev) rec.path += Math.hypot(p[0] - rec.prev[0], p[1] - rec.prev[1], p[2] - rec.prev[2]);
      rec.prev = p;
    }
  }
  let total = 0;
  for (const w of wristNodes) total += travel[w].path;
  return total;
}

// ---------- measureClipQuality: the shared quality gate ----------
// Compares clipB (optimized) against clipA (original) at every original
// keyframe time. Returns MEASURED numbers only — nothing here is estimated.
// Wrist travel needs a skeleton + wrist node names; without them the
// wrist fields are null and the caller must NOT claim wrist preservation.
export function measureClipQuality(clipA, clipB, opts = {}) {
  const skeleton = opts.skeleton || null;
  const wristNodes = opts.wristNodes || (skeleton ? skeleton.wristNodes : null) || null;
  const timesSet = new Set();
  for (const tr of clipA.tracks || []) for (const t of tr.times) timesSet.add(t);
  for (const tr of clipB.tracks || []) for (const t of tr.times) timesSet.add(t);
  const times = [...timesSet].sort((a, b) => a - b);
  const byKeyB = new Map((clipB.tracks || []).map((t) => [`${t.node}.${t.path}`, t]));
  const perJoint = new Map(); // node -> {maxAngle, sumAngle, nAngle, maxPos, sumPos, nPos}
  let maxAngle = 0, sumAngle = 0, nAngle = 0;
  let maxPos = 0, sumPos = 0, nPos = 0;
  let maxScale = 0;
  for (const trA of clipA.tracks || []) {
    const trB = byKeyB.get(`${trA.node}.${trA.path}`);
    if (!trB) {
      // Track removed entirely: only error-free if it was constant AND the
      // caller kept the rest value. We cannot verify the rest value from
      // clips alone, so a removed non-constant track counts as worst-case
      // unless the caller passes { removedConstantTracks: [...] }.
      const declaredConst = (opts.removedConstantTracks || []).some(
        (r) => r.node === trA.node && r.path === trA.path);
      if (!declaredConst && !isConstantTrack(trA)) {
        // Measure against the track's FIRST value held constant (what a
        // reader sees when the track is gone and the node keeps rest pose
        // is unknowable here — report the deviation from first value as
        // the honest lower bound and flag it).
        for (const t of trA.times) {
          const orig = sampleTrack(trA, t);
          const held = trA.values.slice(0, trA.itemSize);
          const err = trackValueError(trA, held, orig);
          if (trA.path === 'rotation') { maxAngle = Math.max(maxAngle, err.angleDeg); sumAngle += err.angleDeg; nAngle++; }
          if (trA.path === 'translation') { maxPos = Math.max(maxPos, err.posMm); sumPos += err.posMm; nPos++; }
        }
      }
      continue;
    }
    if (!perJoint.has(trA.node)) perJoint.set(trA.node, { node: trA.node, maxAngleErrDeg: 0, sumAngle: 0, nAngle: 0, maxPosErrMm: 0, sumPos: 0, nPos: 0 });
    const pj = perJoint.get(trA.node);
    for (const t of trA.times) {
      const orig = sampleTrack(trA, t);
      const got = sampleTrack(trB, t);
      const err = trackValueError(trA, got, orig);
      if (trA.path === 'rotation') {
        maxAngle = Math.max(maxAngle, err.angleDeg); sumAngle += err.angleDeg; nAngle++;
        pj.maxAngleErrDeg = Math.max(pj.maxAngleErrDeg, err.angleDeg); pj.sumAngle += err.angleDeg; pj.nAngle++;
      } else if (trA.path === 'translation') {
        maxPos = Math.max(maxPos, err.posMm); sumPos += err.posMm; nPos++;
        pj.maxPosErrMm = Math.max(pj.maxPosErrMm, err.posMm); pj.sumPos += err.posMm; pj.nPos++;
      } else {
        maxScale = Math.max(maxScale, err.scaleAbs);
      }
    }
  }
  const travelA = wristTravel(clipA, skeleton, wristNodes);
  const travelB = wristTravel(clipB, skeleton, wristNodes);
  const keptPct = (travelA !== null && travelB !== null && travelA > 0)
    ? (100 * travelB) / travelA : null;
  const perJointArr = [...perJoint.values()].map((p) => ({
    node: p.node,
    maxAngleErrDeg: p.maxAngleErrDeg,
    meanAngleErrDeg: p.nAngle ? p.sumAngle / p.nAngle : 0,
    maxPosErrMm: p.maxPosErrMm,
    meanPosErrMm: p.nPos ? p.sumPos / p.nPos : 0,
  })).sort((a, b) => b.maxAngleErrDeg - a.maxAngleErrDeg);
  return {
    samples: times.length,
    maxAngleErrDeg: maxAngle,
    meanAngleErrDeg: nAngle ? sumAngle / nAngle : 0,
    maxPosErrMm: maxPos,
    meanPosErrMm: nPos ? sumPos / nPos : 0,
    maxScaleErr: maxScale,
    perJoint: perJointArr,
    wristTravelBeforeM: travelA,
    wristTravelAfterM: travelB,
    wristTravelKeptPct: keptPct,
    wristMeasured: travelA !== null,
  };
}
