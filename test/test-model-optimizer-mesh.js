// test-model-optimizer-mesh.js — Node tests for js/model-optimizer-mesh.js
// (per-part sizes, unused-bone detection, zero-weight cleanup, texture
// downscale plan, post-optimize deformation check).
// Fixtures are SYNTHETIC (small arrays + one hand-built minimal GLB) —
// no user GLB is read. Real-file measurements live in
// ~/workspace/model-optimizer-test/b3-mesh-blender/ (probe script).
// Run: node test/test-model-optimizer-mesh.js
import {
  measurePartSizes,
  parseGLBPartSizes,
  findUnusedBones,
  cleanupZeroWeights,
  textureDownscalePlan,
  estimateTextureBytes,
  downscaleTexture,
  checkDeformationAfterOptimize,
  WEIGHT_EPS,
} from '../js/model-optimizer-mesh.js';

let pass = 0, fail = 0;
const failed = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failed.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const rowSum = (w, v) => w[v * 4] + w[v * 4 + 1] + w[v * 4 + 2] + w[v * 4 + 3];
const totalWeight = (w) => { let s = 0; for (const x of w) s += x; return s; };

// ---------------------------------------------------------------------------
// 1) measurePartSizes — parts add up to the total exactly
// ---------------------------------------------------------------------------
const parts1 = measurePartSizes({
  totalBytes: 1_000_000, jsonBytes: 12_000,
  meshBytes: 600_000, animationBytes: 250_000, textureBytes: 100_000,
});
check('parts: mesh+anim+texture+json+other == total',
  parts1.mesh + parts1.animation + parts1.texture + parts1.json + parts1.other === parts1.total,
  `sum=${parts1.mesh + parts1.animation + parts1.texture + parts1.json + parts1.other} total=${parts1.total}`);
check('parts: unclassified remainder lands in other',
  parts1.other === 38_000, `other=${parts1.other}`);
check('parts: pct adds to 100', approx(parts1.parts.reduce((s, p) => s + p.pct, 0), 100, 1e-9));

const parts2 = measurePartSizes({
  accessors: [
    { bytes: 100, kind: 'mesh' }, { bytes: 50, kind: 'skin' },
    { bytes: 30, kind: 'animation' }, { bytes: 7, kind: 'other' },
  ],
  images: [{ bytes: 500 }, { bytes: 250 }],
  jsonBytes: 40,
});
check('parts: accessor kinds summed (skin counts as mesh)',
  parts2.mesh === 150 && parts2.animation === 30 && parts2.texture === 750 && parts2.other === 7,
  JSON.stringify({ mesh: parts2.mesh, animation: parts2.animation, texture: parts2.texture, other: parts2.other }));
check('parts: total defaults to sum when totalBytes absent',
  parts2.total === 150 + 30 + 750 + 40 + 7, `total=${parts2.total}`);

const parts3 = measurePartSizes({ totalBytes: 500, jsonBytes: 600 });
check('parts: other can absorb an over-large json (total still exact)',
  parts3.mesh + parts3.animation + parts3.texture + parts3.json + parts3.other === 500,
  `other=${parts3.other}`);

// Minimal hand-built GLB: 1 mesh (POSITION + indices), 1 animation
// (1 sampler), 1 image. BIN holds: positions 3 verts f32 (36 B) +
// indices u16 (6 B) + anim input f32 x2 (8 B) + anim output f32 x3 (12 B)
// + image bytes (10 B) = 72 B payload.
function buildMiniGLB() {
  const gltf = {
    asset: { version: '2.0' },
    scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, skin: 0 }, { name: 'BoneA' }, { name: 'BoneB' }],
    meshes: [{ name: 'M', primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    skins: [{ joints: [1, 2] }],
    animations: [{ name: 'Idle', samplers: [{ input: 2, output: 3 }], channels: [{ sampler: 0, target: { node: 1, path: 'rotation' } }] }],
    images: [{ name: 'tex', mimeType: 'image/png', bufferView: 0 }],
    bufferViews: [
      { buffer: 0, byteOffset: 62, byteLength: 10 }, // image
      { buffer: 0, byteOffset: 0, byteLength: 36 },  // POSITION
      { buffer: 0, byteOffset: 36, byteLength: 6 },  // indices
      { buffer: 0, byteOffset: 42, byteLength: 8 },  // anim input
      { buffer: 0, byteOffset: 50, byteLength: 12 }, // anim output
    ],
    accessors: [
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 2, componentType: 5123, count: 3, type: 'SCALAR' },
      { bufferView: 3, componentType: 5126, count: 2, type: 'SCALAR' },
      { bufferView: 4, componentType: 5126, count: 1, type: 'VEC3' },
    ],
    buffers: [{ byteLength: 72 }],
  };
  const json = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonPad = (4 - (json.length % 4)) % 4;
  const bin = new Uint8Array(72); // content irrelevant for size parsing
  const total = 12 + 8 + json.length + jsonPad + 8 + bin.length;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546C67, true); // glTF
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, json.length + jsonPad, true);
  dv.setUint32(16, 0x4E4F534A, true); // JSON
  out.set(json, 20);
  dv.setUint32(20 + json.length + jsonPad, bin.length, true);
  dv.setUint32(24 + json.length + jsonPad, 0x004E4942, true); // BIN
  out.set(bin, 28 + json.length + jsonPad);
  return out;
}
const mini = parseGLBPartSizes(buildMiniGLB());
check('glb: mesh = POSITION 36 + indices 6', mini.mesh === 42, `mesh=${mini.mesh}`);
check('glb: animation = input 8 + output 12', mini.animation === 20, `animation=${mini.animation}`);
check('glb: texture = image bufferView 10', mini.texture === 10, `texture=${mini.texture}`);
check('glb: json = JSON chunk length', mini.json > 0 && Number.isInteger(mini.json), `json=${mini.json}`);
check('glb: parts sum == file bytes', mini.mesh + mini.animation + mini.texture + mini.json + mini.other === mini.total,
  `sum=${mini.mesh + mini.animation + mini.texture + mini.json + mini.other} total=${mini.total}`);
check('glb: 1 animation listed with 1 channel', mini.animations.length === 1 && mini.animations[0].channels === 1);
check('glb: non-GLB buffer throws', (() => { try { parseGLBPartSizes(new Uint8Array([1, 2, 3])); return false; } catch (e) { return /không phải GLB|quá ngắn/.test(e.message); } })());

// ---------------------------------------------------------------------------
// 2) findUnusedBones — unused ONLY when BOTH conditions hold
// ---------------------------------------------------------------------------
// 4 bones, 3 verts (4 slots each):
//   BoneA: has track + weight      -> USED
//   BoneB: has track, NO weight    -> USED (animated but weightless, e.g. Root)
//   BoneC: NO track, HAS weight    -> USED (deforms mesh at rest)
//   BoneD: NO track, NO weight     -> UNUSED (the only one)
const BONES = ['BoneA', 'BoneB', 'BoneC', 'BoneD'];
const CLIPS = [
  { name: 'Idle', tracks: ['BoneA', { bone: 'BoneB' }, 'BoneA'] },
  { name: 'Run', tracks: [{ node: 'BoneA' }] },
];
const SKIN_J = new Int32Array([
  0, 2, -1, -1,   // v0: A 0.6, C 0.4
  0, 2, -1, -1,   // v1: A 0.5, C 0.5
  2, -1, -1, -1,  // v2: C 1.0
]);
const SKIN_W = new Float32Array([
  0.6, 0.4, 0, 0,
  0.5, 0.5, 0, 0,
  1, 0, 0, 0,
]);
const found = findUnusedBones(BONES, CLIPS, { joints: SKIN_J, weights: SKIN_W, jointCount: 4 });
check('bones: only BoneD is unused', found.unused.length === 1 && found.unused[0].bone === 'BoneD',
  JSON.stringify(found.unused.map((u) => u.bone)));
check('bones: BoneD evidence shows both facts', found.unused[0].trackCount === 0 && approx(found.unused[0].weightSum, 0),
  found.unused[0].evidence);
check('bones: BoneB (track, no weight) is USED', found.used.some((u) => u.bone === 'BoneB' && u.trackCount === 1 && approx(u.weightSum, 0)));
check('bones: BoneC (weight, no track) is USED', found.used.some((u) => u.bone === 'BoneC' && u.trackCount === 0 && approx(u.weightSum, 1.9)));
check('bones: BoneA weight sum measured', approx(found.weightSums[0], 1.1, 1e-6), `sumA=${found.weightSums[0]}`);
check('bones: audit cross-check agrees (no auditNote)', found.auditNote == null, String(found.auditNote));

// weightSums input shape + skeleton object shape + empty clips.
const found2 = findUnusedBones({ bones: [{ name: 'X' }, { name: 'Y' }] }, [],
  { weightSums: [0, 2.5] });
check('bones: weightSums shape works, X unused / Y used',
  found2.unused.length === 1 && found2.unused[0].bone === 'X' && found2.used.length === 1);
check('bones: tiny weight <= eps counts as ~0',
  findUnusedBones(['T'], [], { weightSums: [WEIGHT_EPS / 2] }).unused.length === 1);
check('bones: weight just above eps counts as used',
  findUnusedBones(['T'], [], { weightSums: [WEIGHT_EPS * 10] }).unused.length === 0);

// ---------------------------------------------------------------------------
// 3) cleanupZeroWeights — dropping zero slots changes no row sum
// ---------------------------------------------------------------------------
// v0: [A 0.6, B 0, C 0.4, -1] -> [A 0.6, C 0.4, -1, -1]
// v1: [A 0, B 0, C 0, -1]     -> all empty (was already all-zero weight)
// v2: [A 0.5, B 0, -1, -1]    -> [A 0.5, -1, -1, -1]
// v3: [A 0.6, B 0, C 0.3, D 0.1] -> unchanged (no zero slot with a joint;
//      note slot order: A 0.6, B 0, C 0.3, D 0.1 -> B dropped, D shifts up)
const CZ_J = new Int32Array([
  0, 1, 2, -1,
  0, 1, 2, -1,
  0, 1, -1, -1,
  0, 1, 2, 3,
]);
const CZ_W = new Float32Array([
  0.6, 0, 0.4, 0,
  0, 0, 0, 0,
  0.5, 0, 0, 0,
  0.6, 0, 0.3, 0.1,
]);
const czBefore = totalWeight(CZ_W);
const cz = cleanupZeroWeights({ joints: CZ_J, weights: CZ_W, jointCount: 4 });
check('cleanup: total weight of remaining verts unchanged',
  approx(totalWeight(cz.weights), czBefore, 1e-6), `before=${czBefore} after=${totalWeight(cz.weights)}`);
check('cleanup: every row sum unchanged',
  [0, 1, 2, 3].every((v) => approx(rowSum(cz.weights, v), rowSum(CZ_W, v), 1e-6)));
check('cleanup: removedSlots counts joint slots with ~0 weight',
  cz.removedSlots === 6, `removed=${cz.removedSlots}`); // v0:1 + v1:3 + v2:1 + v3:1
check('cleanup: v0 compacted to [A 0.6, C 0.4, -1, -1]',
  cz.joints[0] === 0 && approx(cz.weights[0], 0.6) && cz.joints[1] === 2 && approx(cz.weights[1], 0.4) && cz.joints[2] === -1);
check('cleanup: v3 keeps all non-zero joints, D shifts up',
  cz.joints[12] === 0 && cz.joints[13] === 2 && cz.joints[14] === 3 && approx(cz.weights[14], 0.1));
check('cleanup: audit before/after agree (unassigned unchanged)',
  cz.before.unassigned === cz.after.unassigned && cz.before.unassigned === 1,
  `before=${cz.before.unassigned} after=${cz.after.unassigned}`);
check('cleanup: inputs not mutated',
  CZ_J[1] === 1 && approx(CZ_W[0], 0.6) && CZ_W[1] === 0);
check('cleanup: clean input removes 0 slots',
  cleanupZeroWeights({ joints: new Int32Array([0, 1, -1, -1]), weights: new Float32Array([0.5, 0.5, 0, 0]), jointCount: 2 }).removedSlots === 0);
check('cleanup: missing arrays throw', (() => { try { cleanupZeroWeights({}); return false; } catch (e) { return /cần/.test(e.message); } })());

// ---------------------------------------------------------------------------
// 4) Texture downscale — pure plan math + browser-only guard
// ---------------------------------------------------------------------------
const plan4k = textureDownscalePlan(4096, 2048, 2048);
check('texture: 4K->2K keeps aspect (2048x1024)',
  plan4k.targetWidth === 2048 && plan4k.targetHeight === 1024, `${plan4k.targetWidth}x${plan4k.targetHeight}`);
check('texture: 4K->2K saves 75% of raw bytes',
  approx(plan4k.savedPct, 75, 1e-9) && plan4k.bytesBefore === 4096 * 2048 * 4 && plan4k.bytesAfter === 2048 * 1024 * 4);
const plan1k = textureDownscalePlan(4096, 4096, 1024);
check('texture: 4K->1K saves 93.75%', approx(plan1k.savedPct, 93.75, 1e-9));
const planSmall = textureDownscalePlan(512, 512, 2048);
check('texture: never upscales', planSmall.targetWidth === 512 && planSmall.scale === 1 && planSmall.savedBytes === 0);
check('texture: estimate bytes RGBA', estimateTextureBytes(1024, 1024, 4) === 1024 * 1024 * 4);
check('texture: downscaleTexture throws browser-only under Node',
  (() => { try { downscaleTexture({ width: 100, height: 100 }, 50); return false; } catch (e) { return /browser-only/.test(e.message); } })());

// ---------------------------------------------------------------------------
// 5) checkDeformationAfterOptimize — reuses detectDeformation()
// ---------------------------------------------------------------------------
const restPose = { Hips: [0, 0, 0], ArmR: [0, 0, 0], LegL: [0, 0, 0] };
const samePose = { Hips: [0, 0, 0], ArmR: [0, 0, 0], LegL: [0, 0, 0] };
const clean = checkDeformationAfterOptimize({ pose: restPose }, { pose: samePose });
check('deform: identical poses -> not deformed, max 0',
  clean.deformed === false && clean.maxJointDevDeg === 0 && clean.unmeasured === false, clean.reason);
const bentPose = { Hips: [0, 0, 0], ArmR: [70, 0, 0], LegL: [0, 0, 0] };
const bent = checkDeformationAfterOptimize({ pose: restPose }, { pose: bentPose });
check('deform: 70° arm deviation -> deformed, maxJointDevDeg ~70',
  bent.deformed === true && approx(bent.maxJointDevDeg, 70, 0.01), `max=${bent.maxJointDevDeg}`);
check('deform: bent joint named in report',
  bent.joints.length === 1 && bent.joints[0].name === 'ArmR');
const meshBad = checkDeformationAfterOptimize({ pose: restPose }, { pose: samePose, meshMm: 120 });
check('deform: mesh 120mm alone -> deformed via mesh',
  meshBad.deformed === true && meshBad.maxMeshMm === 120 && meshBad.meshDeformed === true);
const missing = checkDeformationAfterOptimize({}, { pose: samePose });
check('deform: missing original pose -> unmeasured, not deformed',
  missing.unmeasured === true && missing.deformed === false && missing.maxJointDevDeg == null);

console.log(`\ntest-model-optimizer-mesh: ${pass} passed, ${fail} failed${fail ? ' — FAILED: ' + failed.join(', ') : ''}`);
process.exit(fail ? 1 : 0);
