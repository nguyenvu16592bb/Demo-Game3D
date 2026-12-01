// autorig-genai-worker.js — Web Worker for the Auto Rig Pro Gen AI page.
// Runs the SLOW pure steps off the main thread so the progress bar stays
// alive and Cancel really stops the work (the page terminates this worker):
//   measure  measureLandmarks on a real mesh: ~4-8 s on 37k verts (Node)
//   place    placeJoints + bindWeights: bindWeights alone is ~5 s on 37k verts
//   verify   verifyRig, maxRounds 3: ~20 s synthetic, ~49 s on nv2_Rigged
//            (Node); onProgress is forwarded as {type:'progress'} messages.
// The clip step (Catmull-Rom + bake + secondary, ~0.2 s) runs on the main
// thread; import/export need THREE and also run on the main thread.
// Protocol (all messages are plain JSON except the transferred skin buffers):
//   in:  { id, type: 'measure'|'place'|'verify', payload }
//   out: { id, type: 'result', result } | { id, type: 'progress', progress }
//        | { id, type: 'error', message }
// No THREE, no DOM, no Vietnamese strings. Pure ES module worker.
import { measureLandmarks } from './autorig-measure.js';
import { placeJoints, bindWeights } from './autorig-place.js';
import { verifyRig } from './autorig-verify.js';

// Role -> landmark key for the verify remeasure lookup (same table the
// Node integration harness uses). Quadruped roles map to the front/hind
// leg landmarks the quadruped branch measures (shoulder/elbow/wrist =
// front leg, hip/knee/ankle = hind leg); paws have no landmark and
// honestly return null.
const ROLE_TO_LANDMARK = {
  shoulderL: 'shoulderL', shoulderR: 'shoulderR',
  upperArmL: 'shoulderL', upperArmR: 'shoulderR',
  foreArmL: 'elbowL', foreArmR: 'elbowR',
  handL: 'wristL', handR: 'wristR',
  thighL: 'hipL', thighR: 'hipR',
  calfL: 'kneeL', calfR: 'kneeR',
  footL: 'ankleL', footR: 'ankleR',
  shoulderFL: 'shoulderL', shoulderFR: 'shoulderR',
  elbowFL: 'elbowL', elbowFR: 'elbowR',
  wristFL: 'wristL', wristFR: 'wristR',
  hipHL: 'hipL', hipHR: 'hipR',
  kneeHL: 'kneeL', kneeHR: 'kneeR',
  ankleHL: 'ankleL', ankleHR: 'ankleR',
};
const DIRECT_LANDMARK = { Hips: 'pelvisCenter', Spine: 'chestCenter', Neck: 'neck', Head: 'headCenter', Pelvis: 'pelvisCenter', Chest: 'chestCenter', Tail01: 'tailBase' };

function toTriples(flat) {
  const out = new Array(flat.length / 3);
  for (let i = 0; i < out.length; i++) out[i] = [flat[i * 3], flat[i * 3 + 1], flat[i * 3 + 2]];
  return out;
}

function doMeasure(p) {
  // The page's geometry is always THREE world space (Y-up: FBXLoader
  // converts Z-up FBX, GLTFLoader is Y-up), so the up axis is given as
  // 'y' — never auto-detected. Auto-detection (pickOrientation) picks
  // the WRONG axis on real meshes: on boss1_original.glb it overrode a
  // high-confidence Y detection with up='z' (height 0.74 m instead of
  // 1.07 m, form 'quadruped' instead of 'horned-humanoid'), and on
  // soidown it collapsed the quadruped measurement to 6/26 measured.
  // With up:'y', boss1 measures horned-humanoid biped (head at the top)
  // and soidown-quad measures 23/26.
  const lm = measureLandmarks({ positions: p.positions, indices: p.indices, up: 'y', ...(p.form ? { form: p.form } : {}) });
  return lm;
}

function doPlace(p) {
  const placed = placeJoints(p.landmarks, { profileId: p.profileId || 'standard64' });
  const triples = toTriples(p.positions);
  const bw = bindWeights(triples, placed.joints);
  // Flatten to typed arrays for the page (skinIndex/skinWeight per vertex,
  // max 4 influences, padded with 0). Transferred, not cloned.
  const n = triples.length;
  const skinIndex = new Uint16Array(n * 4);
  const skinWeight = new Float32Array(n * 4);
  for (let v = 0; v < n; v++) {
    const ws = bw.weights[v] || [];
    const byJoint = new Map();
    for (const { joint, w } of ws) byJoint.set(joint, (byJoint.get(joint) || 0) + w);
    const entries = [...byJoint.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const total = entries.reduce((s, [, w]) => s + w, 0) || 1;
    entries.forEach(([joint, w], k) => {
      const ji = placed.joints.findIndex((j) => j.name === joint);
      skinIndex[v * 4 + k] = ji >= 0 ? ji : 0;
      skinWeight[v * 4 + k] = w / total;
    });
  }
  return { placed, skin: { index: skinIndex, weight: skinWeight, unweighted: bw.unweighted, maxDev: bw.maxDev }, transfer: [skinIndex.buffer, skinWeight.buffer] };
}

function doVerify(p, postProgress) {
  const lm = p.landmarks;
  const joints = p.joints;
  const byName = new Map(joints.map((j) => [j.name, j]));
  const remeasure = (name) => {
    const direct = lm.landmarks && lm.landmarks[name];
    if (direct && direct.pos) return direct.pos;
    const j = byName.get(name);
    if (j && j.role && ROLE_TO_LANDMARK[j.role]) {
      const key = ROLE_TO_LANDMARK[j.role];
      if (lm.landmarks[key] && lm.landmarks[key].pos) return lm.landmarks[key].pos;
    }
    if (DIRECT_LANDMARK[name] && lm.landmarks[DIRECT_LANDMARK[name]]) return lm.landmarks[DIRECT_LANDMARK[name]].pos;
    return null;
  };
  const res = verifyRig(
    { positions: p.positions, indices: p.indices, joints, height: p.height, form: p.form || null },
    {
      maxRounds: p.maxRounds || 3,
      remeasure,
      onProgress: (prog) => postProgress(prog),
    },
  );
  return res;
}

self.onmessage = (ev) => {
  const { id, type, payload } = ev.data || {};
  const postProgress = (progress) => self.postMessage({ id, type: 'progress', progress });
  try {
    if (type === 'measure') {
      self.postMessage({ id, type: 'result', result: doMeasure(payload) });
    } else if (type === 'place') {
      const { placed, skin, transfer } = doPlace(payload);
      self.postMessage({ id, type: 'result', result: { placed, skin: { unweighted: skin.unweighted, maxDev: skin.maxDev, index: skin.index, weight: skin.weight } } }, transfer);
    } else if (type === 'verify') {
      self.postMessage({ id, type: 'result', result: doVerify(payload, postProgress) });
    } else {
      self.postMessage({ id, type: 'error', message: `unknown worker task: ${type}` });
    }
  } catch (e) {
    self.postMessage({ id, type: 'error', message: e && e.message ? String(e.message) : String(e) });
  }
};
