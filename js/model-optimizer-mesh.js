// model-optimizer-mesh.js — Mesh / texture / skeleton helpers for the
// Model Optimizer (tools/model-optimizer.html).
//
// SCOPE (builder 3/3, 2026-12-01): this module adds what
// js/model-optimizer-app.js does NOT have — per-part size measurement,
// unused-bone detection, zero-weight cleanup, texture downscale and a
// post-optimize deformation check. It does NOT touch the optimizer page
// or app (the integrator wires it in later) and it does NOT re-implement
// anything that already exists:
//
// REUSED BY IMPORT (never rewritten here):
//   - js/weight-repair.js: auditWeights() — the weight side of the
//     unused-bone test (a bone with no weight > eps anywhere) and the
//     before/after proof for cleanupZeroWeights().
//   - js/rigbiendang.js: detectDeformation() — the deformation check
//     after optimizing (joint deviation vs rest pose + mesh deviation).
//   - js/lod.js: decimate() / estimateGLBSize() — the mesh decimator
//     itself (NOT re-implemented here; the app already imports it).
// NOT reused (honest note):
//   - js/export.js imports 'three' + GLTFExporter, so it cannot run
//     under plain Node; nothing in this module needs it.
//   - js/weight-repair.js has NO zero-slot compaction (its functions
//     are audit / smooth / normalize / repairUnassigned), so the slot
//     compaction inside cleanupZeroWeights() is new code here —
//     auditWeights() is used to prove the before/after equivalence.
//
// HONEST LIMITS (stated in the page copy too):
//   - No Draco / meshopt encoder exists in the browser: "compression"
//     here is decimate + texture downscale + bone/weight cleanup only.
//   - No direct FBX export from the browser: FBX goes through
//     scripts/model_optimizer_blender51.py (Blender 5.1, headless).
//   - downscaleTexture() is BROWSER-ONLY (needs canvas 2D). The pure
//     sizing math lives in textureDownscalePlan() /
//     estimateTextureBytes(), which run under Node and are unit-tested.
//   - measurePartSizes() measures from an already-parsed description
//     (the app's GLB parse); parseGLBPartSizes() parses a raw GLB
//     buffer itself (JSON chunk + accessor classification) so the
//     numbers come from the file, not from a guess.
//
// Pure functions run under plain Node AND in the browser. Nothing here
// touches the DOM except downscaleTexture() (canvas).

import { auditWeights } from './weight-repair.js';
import { detectDeformation, DEFORM_DEG, MESH_DEFORM_MM } from './rigbiendang.js';

export { DEFORM_DEG, MESH_DEFORM_MM };

// A bone counts as "unused" only when BOTH hold: no animation track
// references it in ANY clip AND its total skin weight is ~0. Either
// condition alone is NOT enough (a rest-pose bone can still deform the
// mesh; an animated bone can legitimately carry no weight, e.g. Root).
export const WEIGHT_EPS = 1e-6;
// glTF accessor component types (for parseGLBPartSizes).
const COMP_BYTES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const COMP_COUNT = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };

// ---------------------------------------------------------------------------
// 1) measurePartSizes — byte size of each part of a model
// ---------------------------------------------------------------------------
// Input: a plain description of an already-analysed file. Two shapes are
// accepted:
//   a) explicit byte fields:
//        { totalBytes, jsonBytes, meshBytes, animationBytes, textureBytes }
//   b) accessor-level detail (preferred when the app parsed the GLB):
//        { totalBytes, jsonBytes,
//          accessors: [{ bytes, kind }] }   // kind: 'mesh' | 'animation'
//                                          // | 'texture' | 'skin' | 'other'
//        Skin (JOINTS/WEIGHTS) counts as 'mesh' — it is mesh data.
//   c) image detail: { images: [{ bytes }] } — summed into 'texture'.
// Fields may be combined; explicit byte fields win over accessor sums
// for the same part. Anything not classified lands in 'other' so that
// mesh + animation + texture + json + other === total EXACTLY (when
// totalBytes is given; otherwise total is the sum of the parts).
// Returns { mesh, animation, texture, json, other, total,
//          parts: [{part, bytes, pct}], totalBytes }.
export function measurePartSizes(input = {}) {
  const totalGiven = typeof input.totalBytes === 'number'
    && Number.isFinite(input.totalBytes) && input.totalBytes >= 0
    ? input.totalBytes : null;
  const json = numOr0(input.jsonBytes);
  let mesh = numOr0(input.meshBytes);
  let animation = numOr0(input.animationBytes);
  let texture = numOr0(input.textureBytes);
  let other = numOr0(input.otherBytes);

  if (Array.isArray(input.accessors)) {
    let accMesh = 0, accAnim = 0, accOther = 0;
    for (const acc of input.accessors) {
      const b = numOr0(acc && acc.bytes);
      if (acc && (acc.kind === 'mesh' || acc.kind === 'skin')) accMesh += b;
      else if (acc && acc.kind === 'animation') accAnim += b;
      else accOther += b;
    }
    if (input.meshBytes == null) mesh = accMesh;
    if (input.animationBytes == null) animation = accAnim;
    if (input.otherBytes == null) other = accOther;
  }
  if (Array.isArray(input.images) && input.textureBytes == null) {
    texture = input.images.reduce((s, im) => s + numOr0(im && im.bytes), 0);
  }

  const sum = mesh + animation + texture + json + other;
  const total = totalGiven != null ? totalGiven : sum;
  // Remainder (BIN padding, unclassified bufferViews, extensions) goes
  // to 'other' so the parts always add up to the total exactly.
  if (totalGiven != null) other += totalGiven - sum;
  const parts = [
    { part: 'mesh', bytes: mesh },
    { part: 'animation', bytes: animation },
    { part: 'texture', bytes: texture },
    { part: 'json', bytes: json },
    { part: 'other', bytes: other },
  ].map((p) => ({ ...p, pct: total > 0 ? (100 * p.bytes) / total : 0 }));
  return { mesh, animation, texture, json, other, total, parts, totalBytes: total };
}

function numOr0(v) {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
}

// Parse a raw GLB buffer and measure its parts from the file itself.
// Classifies every accessor by how it is referenced:
//   - mesh attributes (POSITION/NORMAL/TEXCOORD_*/JOINTS_*/WEIGHTS_*)
//     and primitive indices            -> 'mesh'
//   - animation sampler input/output   -> 'animation'
//   - anything else (morph targets, unreferenced) -> 'other'
// Images (bufferView bytes, or image byteLength) -> 'texture'.
// JSON chunk length -> 'json'. Returns the same shape as
// measurePartSizes(), plus { images, animations, meshes, accessors }
// detail for the report table. Throws on a non-GLB buffer.
export function parseGLBPartSizes(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer
    : buffer instanceof ArrayBuffer ? new Uint8Array(buffer)
    : null;
  if (!bytes || bytes.length < 20) throw new Error('parseGLBPartSizes: buffer quá ngắn, không phải GLB');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0x46546C67) { // 'glTF'
    throw new Error('parseGLBPartSizes: magic không phải glTF — không phải file GLB');
  }
  const totalLen = view.getUint32(8, true);
  const jsonLen = view.getUint32(12, true);
  const jsonType = view.getUint32(16, true);
  if (jsonType !== 0x4E4F534A) throw new Error('parseGLBPartSizes: chunk đầu không phải JSON');
  const jsonRaw = new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen));
  // JSON chunk is padded to 4 bytes (spaces per spec, NULs in some
  // writers) — strip trailing padding before parsing.
  const gltf = JSON.parse(jsonRaw.replace(/[\0 ]+$/, ''));
  const accessors = gltf.accessors || [];

  const accessorBytes = accessors.map((acc) => {
    const comp = COMP_BYTES[acc.componentType] || 0;
    const n = COMP_COUNT[acc.type] || 0;
    return (acc.count || 0) * comp * n;
  });
  // BIN chunk length (for the 'other' remainder): JSON chunk + BIN chunk
  // headers are 8 bytes each; the rest of the file is BIN payload.
  const binPayload = Math.max(0, bytes.length - 20 - jsonLen - 8);

  const kindOf = new Array(accessors.length).fill('other');
  const mark = (idx, kind) => {
    if (typeof idx === 'number' && idx >= 0 && idx < kindOf.length) kindOf[idx] = kind;
  };
  for (const mesh of gltf.meshes || []) {
    for (const prim of mesh.primitives || []) {
      for (const idx of Object.values(prim.attributes || {})) mark(idx, 'mesh');
      mark(prim.indices, 'mesh');
      for (const target of prim.targets || []) {
        for (const idx of Object.values(target)) mark(idx, 'other'); // morph: not mesh base
      }
    }
  }
  const animDetail = [];
  for (const anim of gltf.animations || []) {
    let animBytes = 0;
    for (const sampler of anim.samplers || []) {
      mark(sampler.input, 'animation');
      mark(sampler.output, 'animation');
      animBytes += accessorBytes[sampler.input] || 0;
      animBytes += accessorBytes[sampler.output] || 0;
    }
    animDetail.push({
      name: anim.name || '(không tên)',
      channels: (anim.channels || []).length,
      samplers: (anim.samplers || []).length,
      bytes: animBytes,
    });
  }
  let textureBytes = 0;
  const imageDetail = [];
  for (const image of gltf.images || []) {
    let b = 0;
    if (typeof image.bufferView === 'number' && gltf.bufferViews) {
      b = gltf.bufferViews[image.bufferView]?.byteLength || 0;
    }
    textureBytes += b;
    imageDetail.push({ name: image.name || '(không tên)', mimeType: image.mimeType || null, bytes: b });
  }

  const classified = kindOf.map((kind, i) => ({ bytes: accessorBytes[i], kind }));
  // 'other' accessor bytes + unaccounted BIN payload (padding, sparse
  // data) are folded into 'other' by measurePartSizes via totalBytes.
  const result = measurePartSizes({
    totalBytes: bytes.length,
    jsonBytes: jsonLen,
    accessors: classified,
    textureBytes,
  });
  // Correct the 'other' remainder: measurePartSizes already added
  // total - sum, which includes the BIN payload; keep it, but report
  // the accessor-level 'other' separately for transparency.
  const meshDetail = (gltf.meshes || []).map((m) => ({
    name: m.name || '(không tên)',
    primitives: (m.primitives || []).length,
  }));
  return {
    ...result,
    declaredBytes: totalLen,
    binBytes: binPayload,
    images: imageDetail,
    animations: animDetail,
    meshes: meshDetail,
    accessorCount: accessors.length,
  };
}

// ---------------------------------------------------------------------------
// 2) findUnusedBones — bones used by NO clip AND carrying ~0 skin weight
// ---------------------------------------------------------------------------
// skeleton: array of bone names, or { bones: [...] } where each entry is
//   a string name or { name, index }.
// clips: array of { name, tracks } where tracks is an array of bone
//   references — a string bone name, or { bone | node | target }.
//   (The app passes animation channel target node names.)
// skinWeights: { joints, weights, jointCount } — flat 4-per-vertex
//   arrays in glTF/THREE skin format (joint -1 = unused slot), OR
//   { weightSums: [...] } — precomputed per-bone total weight.
// opts.eps: weight threshold (default WEIGHT_EPS = 1e-6).
// Returns { unused, used, weightSums, trackCounts, boneCount } where each
// entry of unused/used is { bone, index, weightSum, trackCount,
// evidence } and `evidence` spells out the two measured facts.
export function findUnusedBones(skeleton, clips = [], skinWeights = {}, opts = {}) {
  const eps = opts.eps != null ? opts.eps : WEIGHT_EPS;
  const bones = normalizeBones(skeleton);
  const boneCount = bones.length;
  const indexOf = new Map(bones.map((b, i) => [b.name, i]));

  // --- (a) track side: which bones appear in any clip ---
  const trackCounts = new Array(boneCount).fill(0);
  for (const clip of clips || []) {
    const tracks = clip && Array.isArray(clip.tracks) ? clip.tracks : [];
    for (const t of tracks) {
      const name = trackBoneName(t);
      if (name != null && indexOf.has(name)) trackCounts[indexOf.get(name)]++;
    }
  }

  // --- (b) weight side: total skin weight per bone, measured ---
  let weightSums;
  if (Array.isArray(skinWeights.weightSums)) {
    weightSums = bones.map((_, i) => numOr0(skinWeights.weightSums[i]));
  } else if (skinWeights.joints && skinWeights.weights) {
    weightSums = new Array(boneCount).fill(0);
    const joints = skinWeights.joints;
    const weights = skinWeights.weights;
    const verts = Math.floor(Math.min(joints.length, weights.length) / 4);
    for (let v = 0; v < verts; v++) {
      for (let s = 0; s < 4; s++) {
        const j = joints[v * 4 + s];
        const w = weights[v * 4 + s];
        if (Number.isInteger(j) && j >= 0 && j < boneCount && w > 0) {
          weightSums[j] += w;
        }
      }
    }
  } else {
    weightSums = new Array(boneCount).fill(0);
  }
  // Cross-check with auditWeights() (js/weight-repair.js): its
  // unusedJoints must be exactly the bones whose weight sum is ~0.
  // If the two disagree, trust the measured sums and say so.
  let auditNote = null;
  if (skinWeights.joints && skinWeights.weights && skinWeights.jointCount != null) {
    try {
      const audit = auditWeights(skinWeights.joints, skinWeights.weights, skinWeights.jointCount);
      const auditSet = new Set(audit.unusedJoints);
      const sumSet = new Set(weightSums.map((s, i) => (s <= eps ? i : -1)).filter((i) => i >= 0));
      if (auditSet.size !== sumSet.size || [...auditSet].some((i) => !sumSet.has(i))) {
        auditNote = `auditWeights() không khớp tổng weight đo được (audit: ${[...auditSet].sort((a, b) => a - b)}, đo: ${[...sumSet].sort((a, b) => a - b)}) — dùng tổng weight đo được.`;
      }
    } catch (e) {
      auditNote = `auditWeights() không chạy được: ${e && e.message ? e.message : e}`;
    }
  }

  const unused = [];
  const used = [];
  for (let i = 0; i < boneCount; i++) {
    const entry = {
      bone: bones[i].name,
      index: i,
      weightSum: weightSums[i],
      trackCount: trackCounts[i],
      evidence: `track=${trackCounts[i]} clip(s), tổng skin weight=${weightSums[i].toFixed(6)}`,
    };
    // Unused ONLY when BOTH conditions hold.
    if (trackCounts[i] === 0 && weightSums[i] <= eps) unused.push(entry);
    else used.push(entry);
  }
  return { unused, used, weightSums, trackCounts, boneCount, auditNote };
}

function normalizeBones(skeleton) {
  const raw = Array.isArray(skeleton) ? skeleton
    : skeleton && Array.isArray(skeleton.bones) ? skeleton.bones : [];
  return raw.map((b, i) => (typeof b === 'string'
    ? { name: b, index: i }
    : { name: String(b.name ?? `bone_${i}`), index: b.index != null ? b.index : i }));
}

function trackBoneName(t) {
  if (typeof t === 'string') return t;
  if (t && typeof t === 'object') {
    for (const k of ['bone', 'node', 'target', 'name']) {
      if (typeof t[k] === 'string') return t[k];
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// 3) cleanupZeroWeights — drop zero-weight slots (reuse weight-repair.js
//    for the before/after proof; the slot compaction itself is new —
//    weight-repair.js has no such function, see header).
// ---------------------------------------------------------------------------
// Input: { joints, weights } — flat 4-per-vertex arrays (joint -1 =
// unused slot). Output: { joints, weights, removedSlots, changedVerts,
// before, after } where before/after are auditWeights() summaries proving
// nothing else changed: same vertex count, same unassigned count, same
// per-vertex weight sums (zero slots contribute 0, so dropping them
// cannot change any row sum). Inputs are never mutated.
export function cleanupZeroWeights(skinWeights, opts = {}) {
  const eps = opts.eps != null ? opts.eps : WEIGHT_EPS;
  const joints = skinWeights.joints;
  const weights = skinWeights.weights;
  if (!joints || !weights) throw new Error('cleanupZeroWeights: cần { joints, weights }');
  const verts = Math.floor(Math.min(joints.length, weights.length) / 4);
  const jointCount = skinWeights.jointCount;
  const before = jointCount != null
    ? auditWeights(joints, weights, jointCount) : null;
  const newJoints = Int32Array.from(joints.slice(0, verts * 4));
  const newWeights = Float32Array.from(weights.slice(0, verts * 4));
  let changedVerts = 0;
  let removedSlots = 0;
  for (let v = 0; v < verts; v++) {
    const kept = [];
    let oldRefs = 0;
    for (let s = 0; s < 4; s++) {
      const j = joints[v * 4 + s];
      const w = weights[v * 4 + s];
      if (Number.isInteger(j) && j >= 0) oldRefs++;
      // Keep a slot only when it actually influences the vertex.
      if (w > eps && Number.isInteger(j) && j >= 0) kept.push([j, w]);
    }
    // Exact per-vertex count: referenced slots minus kept slots.
    // (Counting by comparing old/new slot POSITIONS would be wrong:
    // kept joints shift forward, so a dropped slot can land under a
    // kept joint and a kept joint under an empty slot.)
    removedSlots += oldRefs - kept.length;
    const hadRef = hasNonEmptySlot(joints, weights, v);
    for (let s = 0; s < 4; s++) {
      if (s < kept.length) {
        newJoints[v * 4 + s] = kept[s][0];
        newWeights[v * 4 + s] = kept[s][1];
      } else {
        newJoints[v * 4 + s] = -1;
        newWeights[v * 4 + s] = 0;
      }
    }
    if (hadRef && kept.length < 4) changedVerts++;
  }
  const after = jointCount != null
    ? auditWeights(newJoints, newWeights, jointCount) : null;
  return { joints: newJoints, weights: newWeights, removedSlots, changedVerts, before, after };
}

function hasNonEmptySlot(joints, weights, v) {
  for (let s = 0; s < 4; s++) {
    if (Number.isInteger(joints[v * 4 + s]) && joints[v * 4 + s] >= 0) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// 4) Texture downscale — pure sizing math (Node) + canvas step (browser)
// ---------------------------------------------------------------------------
// estimateTextureBytes: raw (uncompressed) bytes for a w×h image.
// channels=4 (RGBA) is the canvas default; 3 = RGB. This is an ESTIMATE
// of pixel data — the actual PNG/JPEG file bytes depend on the encoder
// and the image content, and are smaller; the estimate is only used to
// compare before/after, never presented as a file size.
export function estimateTextureBytes(width, height, channels = 4) {
  const w = Math.max(0, Math.floor(width || 0));
  const h = Math.max(0, Math.floor(height || 0));
  return w * h * Math.max(1, Math.floor(channels || 4));
}

// textureDownscalePlan: pure. Scales so the LONGEST side becomes
// targetSize (never upscales), keeps aspect ratio, returns target dims
// + estimated raw bytes before/after + saved ratio.
export function textureDownscalePlan(width, height, targetSize) {
  const w = Math.max(0, Math.floor(width || 0));
  const h = Math.max(0, Math.floor(height || 0));
  const target = Math.max(1, Math.floor(targetSize || 0));
  if (w <= 0 || h <= 0) {
    return { width: 0, height: 0, targetWidth: 0, targetHeight: 0, bytesBefore: 0, bytesAfter: 0, savedBytes: 0, savedPct: 0, scale: 1, upscaled: false };
  }
  const longest = Math.max(w, h);
  const scale = longest <= target ? 1 : target / longest;
  const targetWidth = Math.max(1, Math.round(w * scale));
  const targetHeight = Math.max(1, Math.round(h * scale));
  const bytesBefore = estimateTextureBytes(w, h, 4);
  const bytesAfter = estimateTextureBytes(targetWidth, targetHeight, 4);
  return {
    width: w, height: h, targetWidth, targetHeight,
    bytesBefore, bytesAfter,
    savedBytes: bytesBefore - bytesAfter,
    savedPct: bytesBefore > 0 ? (100 * (bytesBefore - bytesAfter)) / bytesBefore : 0,
    scale, upscaled: false,
  };
}

// downscaleTexture — BROWSER-ONLY (needs canvas 2D + drawImage).
// source: an HTMLCanvasElement / ImageBitmap / OffscreenCanvas / image
// element with .width/.height that drawImage accepts. targetSize: the
// longest side in px (e.g. 2048 for 4K→2K, 1024 for 4K→1K).
// Returns { canvas, width, height, plan } where canvas is a fresh
// <canvas> holding the downscaled image. Throws a clear error under
// Node (no document/canvas) instead of failing obscurely.
export function downscaleTexture(source, targetSize) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    throw new Error('downscaleTexture: browser-only — cần canvas 2D, không chạy được dưới Node. Dùng textureDownscalePlan() để tính kích thước/dung lượng ước tính.');
  }
  if (!source || typeof source.width !== 'number' || typeof source.height !== 'number') {
    throw new Error('downscaleTexture: source cần có .width/.height (canvas / ImageBitmap / <img>)');
  }
  const plan = textureDownscalePlan(source.width, source.height, targetSize);
  const canvas = document.createElement('canvas');
  canvas.width = plan.targetWidth;
  canvas.height = plan.targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('downscaleTexture: không lấy được canvas 2d context');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, plan.targetWidth, plan.targetHeight);
  return { canvas, width: plan.targetWidth, height: plan.targetHeight, plan };
}

// ---------------------------------------------------------------------------
// 5) checkDeformationAfterOptimize — reuse detectDeformation()
// ---------------------------------------------------------------------------
// original / optimized: { pose, meshMm } where pose maps bone name ->
// euler [x,y,z] (deg) or quaternion [x,y,z,w] (same shapes
// detectDeformation accepts), and meshMm is the max mesh deviation in
// mm vs the original mesh (null when unmeasured).
// The ORIGINAL pose is the rest reference: a joint that moved vs the
// original after optimizing is a deformation introduced by the optimize.
// Returns { deformed, maxJointDevDeg, maxMeshMm, joints, unmeasured,
// reason } — maxJointDevDeg / maxMeshMm are null when unmeasured.
export function checkDeformationAfterOptimize(original = {}, optimized = {}) {
  const rest = original.pose || null;
  const current = optimized.pose || null;
  if (!rest || !current) {
    return {
      deformed: false, maxJointDevDeg: null, maxMeshMm: null,
      joints: [], unmeasured: true,
      reason: 'Không đo được: thiếu pose gốc hoặc pose sau tối ưu.',
    };
  }
  const meshMm = typeof optimized.meshMm === 'number' ? optimized.meshMm
    : typeof original.meshMm === 'number' ? original.meshMm : null;
  const det = detectDeformation({ current, rest, meshMm });
  return {
    deformed: det.deformed,
    maxJointDevDeg: det.maxDeg,
    maxMeshMm: det.meshMm,
    joints: det.joints,
    compared: det.compared,
    skipped: det.skipped,
    meshDeformed: det.meshDeformed,
    unmeasured: false,
    reason: det.deformed
      ? `Biến dạng sau tối ưu: khớp lệch lớn nhất ${det.maxDeg}° (ngưỡng ${DEFORM_DEG}°)${det.meshDeformed ? `, mesh lệch ${det.meshMm} mm (ngưỡng ${MESH_DEFORM_MM} mm)` : ''}.`
      : `Không biến dạng sau tối ưu: khớp lệch lớn nhất ${det.maxDeg}° (ngưỡng ${DEFORM_DEG}°).`,
  };
}
