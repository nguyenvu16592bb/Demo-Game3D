// auto-rig.js — "Auto Rig" button: one press runs the whole rig pipeline and
// binds REAL THREE bones (THREE.Skeleton + SkinnedMesh) so the skin follows
// the bones when they move. Browser only (imports THREE).
//
// THE GAP IT CLOSES (see docs/TOOLS-ROUND6-RIG-VIEWPORT.md): the old
// "Tạo bộ xương & Skin" button only computed joint positions + skin weights
// in state — no THREE bones existed, so the mesh stood still when a clip
// played. Auto Rig builds the bones, converts the character meshes to
// SkinnedMesh, writes skinIndex/skinWeight from Bone Heat weights
// (js/auto-weights.js), and binds the skeleton — then playback rotates real
// bones and the GPU skinning deforms the mesh. Every step is measured and
// reported (nothing is assumed); the pipeline refuses rather than fakes.
//
// Pipeline steps (see runAutoRigPipeline):
//   1 check      character loaded?
//   2 keep-rig   imported skeleton? keep it, skip to Test Rig
//   2 neck       Neck/Head check; auto-fix (js/neck-autofix.js) if needed
//   3 prebind    bake transforms (Blender Ctrl+A) + joint density check
//   4 generate   generateRig + Bone Heat skin over ALL vertices (chunked)
//   5 bind       BIND MESH — build bones, convert meshes, skeleton.bind()
//   6 verify     rotate a bone 30°, measure real mesh displacement (> 0)
//   7 testrig    Test Rig on the REAL bound skin (js/testrig-measure.js)
//   8 autogen    if score < 70 or poses < 14: autoGenRig rounds + REBIND
//   9 mapping    autoMap 23 roles, report coverage
//   10 smoke     play a clip peak, measure mesh displacement (> 0)
//   11 done      skeleton AVAILABLE, bones visible, report
import * as THREE from 'three';
import { generateRig, generateRigFromDefinition, checkNeckHeadGeometry, detectBodyForm, getBodyFormOverride, getBodyFormDefinition } from './rig.js';
import { getBodyForm, registerBodyForm } from './body-forms.js';
export { registerBodyForm };
import { computeAutoWeights, checkJointDensity, decomposeTransform } from './auto-weights.js';
import {
  computeBindPlan, filterFingerJoints, moveJoint, applyJointOffset,
  buildSkinArrays, verifySkinArrays, applyCalibrateOffset, CALIBRATE_REGIONS,
} from './auto-rig-bind.js';
import { paintWeights, weightsToColors } from './weight-paint.js';
import { computeNeckAutofix, canRigWithoutNeckFix } from './neck-autofix.js';
import { autoGenRig, AUTOGEN_TARGET_SCORE, AUTOGEN_TARGET_POSES } from './rig-autogen.js';
import { measureTestRig } from './testrig-measure.js';
import { scoreTestRig } from './testrig.js';
import { autoMap } from './mapping.js';
import { getClip, generateProceduralClip } from './packs.js';

export const AUTO_RIG_STEPS = [
  'check', 'form', 'neck', 'prebind', 'generate', 'bind', 'verify',
  'testrig', 'autogen', 'mapping', 'smoke', 'done',
];

const yieldUI = () => new Promise((r) => setTimeout(r, 0));

// ---------- character mesh collection ----------
export function collectCharacterMeshes(characterObj) {
  const meshes = [];
  characterObj.updateMatrixWorld(true);
  characterObj.traverse((o) => {
    if ((!o.isMesh && !o.isSkinnedMesh) || !o.geometry) return;
    const g = o.geometry;
    const pos = g.attributes.position;
    if (!pos) return;
    const local = new Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) { local[i * 3] = pos.getX(i); local[i * 3 + 1] = pos.getY(i); local[i * 3 + 2] = pos.getZ(i); }
    const world = new Array(pos.count * 3);
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      world[i * 3] = v.x; world[i * 3 + 1] = v.y; world[i * 3 + 2] = v.z;
    }
    const indices = [];
    if (g.index) { for (let i = 0; i < g.index.count; i++) indices.push(g.index.getX(i)); }
    else { for (let i = 0; i < pos.count; i++) indices.push(i); }
    meshes.push({ mesh: o, local, world, indices, vertCount: pos.count });
  });
  return meshes;
}

export function characterWorldBBox(characterObj) {
  const box = new THREE.Box3().setFromObject(characterObj);
  return {
    min: [box.min.x, box.min.y, box.min.z],
    max: [box.max.x, box.max.y, box.max.z],
    center: [(box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, (box.min.z + box.max.z) / 2],
    size: [box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z],
  };
}

// ---------- pre-bind: bake transforms (Blender Ctrl+A) ----------
// Bake each mesh's transform relative to the character root into its
// geometry, then reset the mesh transform to identity and reparent it
// directly under the character root — so the bind pose is clean and the
// rig joint positions (character-root frame) match the mesh vertices.
// Returns {baked, hadNonIdentity, details[]}.
export function normalizeMeshTransforms(characterObj) {
  characterObj.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(characterObj.matrixWorld).invert();
  const details = [];
  let baked = 0, hadNonIdentity = false;
  const meshes = [];
  characterObj.traverse((o) => { if ((o.isMesh || o.isSkinnedMesh) && o.geometry) meshes.push(o); });
  for (const mesh of meshes) {
    const rel = new THREE.Matrix4().multiplyMatrices(invRoot, mesh.matrixWorld);
    const d = decomposeTransform(rel.elements);
    const isIdentity = !d.needsBake && Math.abs(d.translation[0]) < 1e-6 && Math.abs(d.translation[1]) < 1e-6 && Math.abs(d.translation[2]) < 1e-6;
    details.push({ name: mesh.name || '(mesh)', needsBake: d.needsBake, translation: d.translation.map((v) => +v.toFixed(4)), scale: d.scale.map((v) => +v.toFixed(4)), hasRotation: d.hasRotation });
    if (d.needsBake) hadNonIdentity = true;
    if (!isIdentity) {
      mesh.geometry.applyMatrix4(rel);
      mesh.position.set(0, 0, 0);
      mesh.rotation.set(0, 0, 0);
      mesh.scale.set(1, 1, 1);
      mesh.updateMatrix();
      if (mesh.parent !== characterObj) {
        mesh.parent.remove(mesh);
        characterObj.add(mesh);
      }
      baked++;
    }
  }
  characterObj.updateMatrixWorld(true);
  return { baked, hadNonIdentity, details };
}

// ---------- skin computation (chunked, Bone Heat + fallback) ----------
// Returns per-mesh {mesh, skinIndex, skinWeight, unweighted, maxDev, source}.
// skinIndex/skinWeight are flat arrays (4/vertex) in the mesh's own vertex
// order; bone indices refer to the joints array order (= skeleton order).
export async function computeSkinForCharacter(meshes, joints, opts = {}, onChunk = null) {
  const posByName = {};
  joints.forEach((j) => { posByName[j.name] = j.position; });
  const segments = joints.filter((j) => j.parent && posByName[j.parent])
    .map((j, idx) => ({ a: posByName[j.parent], b: j.position, bone: joints.findIndex((x) => x.name === j.name) ?? idx }));
  const out = [];
  const chunkVerts = opts.chunkVerts || 5000;
  for (const m of meshes) {
    const verts = [];
    for (let i = 0; i < m.vertCount; i++) verts.push([m.world[i * 3], m.world[i * 3 + 1], m.world[i * 3 + 2]]);
    // Chunked: Bone Heat over vertex blocks so the UI can paint progress.
    let allWeights = new Array(m.vertCount);
    let source = 'bone-heat', unweighted = 0, maxDev = 0, smoothed = false;
    for (let start = 0; start < m.vertCount; start += chunkVerts) {
      const block = verts.slice(start, start + chunkVerts);
      const res = computeAutoWeights(block, m.indices, segments, opts);
      for (let i = 0; i < block.length; i++) allWeights[start + i] = res.weights[i];
      source = res.source;
      unweighted += res.unweighted;
      maxDev = Math.max(maxDev, res.maxDev);
      smoothed = smoothed || res.smoothed;
      if (onChunk) onChunk(start + block.length, m.vertCount, m.mesh.name || 'mesh');
      await yieldUI();
    }
    const arrays = buildSkinArrays(allWeights, joints.length);
    out.push({ mesh: m.mesh, skinIndex: arrays.skinIndex, skinWeight: arrays.skinWeight,
      unweighted: arrays.unweighted, maxDev: arrays.maxDev, source, smoothed });
  }
  return out;
}

// ---------- bind: build real THREE bones + SkinnedMesh ----------
// joints: [{name, parent, position}] in CHARACTER-ROOT frame (rig space);
// the caller passes the world offset already applied (see runAutoRigPipeline).
// perMeshSkin: computeSkinForCharacter output (same traversal order).
// Returns {skeleton, bones, skinnedMeshes, stats}.
export function bindRealBones(characterObj, joints, perMeshSkin) {
  const plan = computeBindPlan(joints, [0, 0, 0]);
  const boneByName = new Map();
  for (const b of plan.bones) {
    const bone = new THREE.Bone();
    bone.name = b.name;
    bone.position.set(b.local[0], b.local[1], b.local[2]);
    boneByName.set(b.name, bone);
  }
  for (const b of plan.bones) {
    if (b.parent && boneByName.has(b.parent)) boneByName.get(b.parent).add(boneByName.get(b.name));
  }
  const roots = plan.bones.filter((b) => !b.parent);
  for (const r of roots) characterObj.add(boneByName.get(r.name));
  const bones = plan.bones.map((b) => boneByName.get(b.name));
  characterObj.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  // Convert each mesh to SkinnedMesh (same geometry/material/transform),
  // write the skin attributes, and bind.
  const skinByMesh = new Map(perMeshSkin.map((s) => [s.mesh, s]));
  let skinnedMeshes = 0;
  const converted = [];
  characterObj.traverse((o) => { if ((o.isMesh || o.isSkinnedMesh) && o.geometry) converted.push(o); });
  for (const mesh of converted) {
    const skin = skinByMesh.get(mesh);
    const g = mesh.geometry;
    if (skin) {
      g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(skin.skinIndex), 4));
      g.setAttribute('skinWeight', new THREE.BufferAttribute(new Float32Array(skin.skinWeight), 4));
    }
    let target = mesh;
    if (!mesh.isSkinnedMesh) {
      const sm = new THREE.SkinnedMesh(g, mesh.material);
      sm.name = mesh.name;
      sm.position.copy(mesh.position);
      sm.rotation.copy(mesh.rotation);
      sm.scale.copy(mesh.scale);
      sm.castShadow = mesh.castShadow;
      sm.receiveShadow = mesh.receiveShadow;
      sm.userData = { ...mesh.userData };
      mesh.parent.add(sm);
      // Keep the same child index so traversal order is unchanged.
      const idx = mesh.parent.children.indexOf(sm);
      mesh.parent.children.splice(idx, 1);
      mesh.parent.children.splice(mesh.parent.children.indexOf(mesh), 0, sm);
      mesh.parent.remove(mesh);
      target = sm;
    }
    target.bind(skeleton);
    skinnedMeshes++;
  }
  characterObj.updateMatrixWorld(true);
  skeleton.calculateInverses();
  return { skeleton, bones, skinnedMeshes, stats: { joints: joints.length, roots: roots.length } };
}

// Rebind after Auto Gen changed joints/skin: update bone local positions
// from the new joints, rewrite skin attributes from the flat arrays (in
// collectTestRigInput traversal order), recompute inverses. The mesh does
// not move (bind pose preserved).
export function rebindAutoRig(characterObj, joints, skinJoints, skinWeights) {
  const plan = computeBindPlan(joints, [0, 0, 0]);
  const localByName = new Map(plan.bones.map((b) => [b.name, b.local]));
  let skel = null;
  characterObj.traverse((o) => { if (!skel && o.isSkinnedMesh && o.skeleton) skel = o.skeleton; });
  if (!skel) throw new Error('rebindAutoRig: no bound skeleton found');
  for (const b of skel.bones) {
    const loc = localByName.get(b.name);
    if (loc) b.position.set(loc[0], loc[1], loc[2]);
  }
  characterObj.updateMatrixWorld(true);
  if (skinJoints && skinWeights) {
    let offset = 0;
    characterObj.traverse((o) => {
      if ((!o.isMesh && !o.isSkinnedMesh) || !o.geometry) return;
      const g = o.geometry;
      const count = g.attributes.position.count;
      if (o.isSkinnedMesh) {
        const si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
        if (si && sw) {
          for (let i = 0; i < count; i++) {
            si.setXYZW(i, skinJoints[(offset + i) * 4], skinJoints[(offset + i) * 4 + 1], skinJoints[(offset + i) * 4 + 2], skinJoints[(offset + i) * 4 + 3]);
            sw.setXYZW(i, skinWeights[(offset + i) * 4], skinWeights[(offset + i) * 4 + 1], skinWeights[(offset + i) * 4 + 2], skinWeights[(offset + i) * 4 + 3]);
          }
          si.needsUpdate = true; sw.needsUpdate = true;
        }
      }
      offset += count;
    });
  }
  skel.calculateInverses();
  characterObj.updateMatrixWorld(true);
  return { skeleton: skel, joints: joints.length };
}

// ---------- real skin measurement (THREE matrices, same math as the GPU) ----------
// Skinned position of one vertex, using the mesh's own bind matrices and
// the skeleton's boneMatrices (three.js vertex-shader math, on CPU).
function skinnedVertexWorld(mesh, vertIndex, tmp) {
  const g = mesh.geometry;
  const si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
  const p = new THREE.Vector4(g.attributes.position.getX(vertIndex), g.attributes.position.getY(vertIndex), g.attributes.position.getZ(vertIndex), 1);
  p.applyMatrix4(mesh.bindMatrix);
  const skinned = new THREE.Vector4(0, 0, 0, 0);
  const bm = new THREE.Matrix4();
  for (let k = 0; k < 4; k++) {
    const w = sw.getComponent(vertIndex, k);
    if (w <= 0) continue;
    const bi = si.getComponent(vertIndex, k);
    bm.fromArray(mesh.skeleton.boneMatrices, bi * 16);
    tmp.copy(p).applyMatrix4(bm).multiplyScalar(w);
    skinned.add(tmp);
  }
  skinned.applyMatrix4(mesh.bindMatrixInverse);
  const v = new THREE.Vector3(skinned.x, skinned.y, skinned.z);
  v.applyMatrix4(mesh.matrixWorld);
  return v;
}

// Rotate one bone by angleDeg around `axis` (local axis name 'x'|'y'|'z'),
// measure how far the mesh vertices it influences actually move (sampled,
// cap 2000 verts), then restore. Returns {maxDisp, meanDisp, affected, sampled}.
export function measureBoneRotation(characterObj, boneName, axis, angleDeg, sampleCap = 2000) {
  let skel = null, mesh = null;
  characterObj.traverse((o) => {
    if (!skel && o.isSkinnedMesh && o.skeleton) { skel = o.skeleton; mesh = o; }
  });
  if (!skel) throw new Error('measureBoneRotation: no bound skeleton');
  const bone = skel.bones.find((b) => b.name === boneName);
  if (!bone) throw new Error(`measureBoneRotation: bone ${boneName} not found`);
  const boneIdx = skel.bones.indexOf(bone);
  characterObj.updateMatrixWorld(true);
  skel.update();
  // Sample verts influenced by this bone (across all skinned meshes).
  const samples = [];
  characterObj.traverse((o) => {
    if (!o.isSkinnedMesh || !o.geometry) return;
    const g = o.geometry;
    const si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
    if (!si || !sw) return;
    for (let i = 0; i < g.attributes.position.count && samples.length < sampleCap; i++) {
      let w = 0;
      for (let k = 0; k < 4; k++) if (si.getComponent(i, k) === boneIdx) w = Math.max(w, sw.getComponent(i, k));
      if (w > 0.05) samples.push({ mesh: o, vert: i, w });
    }
  });
  if (!samples.length) return { maxDisp: 0, meanDisp: 0, affected: 0, sampled: 0, bone: boneName, restoreErr: 0 };
  const tmp = new THREE.Vector4();
  const rest = samples.map((s) => skinnedVertexWorld(s.mesh, s.vert, tmp));
  const rad = (angleDeg * Math.PI) / 180;
  const before = bone.rotation[axis];
  bone.rotation[axis] = before + rad;
  characterObj.updateMatrixWorld(true);
  skel.update();
  let maxDisp = 0, sum = 0, affected = 0;
  for (let i = 0; i < samples.length; i++) {
    const now = skinnedVertexWorld(samples[i].mesh, samples[i].vert, tmp);
    const d = now.distanceTo(rest[i]);
    sum += d;
    if (d > maxDisp) maxDisp = d;
    if (d > 1e-4) affected++;
  }
  bone.rotation[axis] = before;
  characterObj.updateMatrixWorld(true);
  skel.update();
  // Re-measure after restore: the mesh must return to its rest pose
  // (restoreErr ~ 0 proves the bind is elastic, not a one-way deform).
  let restoreErr = 0;
  for (let i = 0; i < samples.length; i++) {
    const back = skinnedVertexWorld(samples[i].mesh, samples[i].vert, tmp);
    restoreErr = Math.max(restoreErr, back.distanceTo(rest[i]));
  }
  return { maxDisp, meanDisp: samples.length ? sum / samples.length : 0, affected, sampled: samples.length, bone: boneName, restoreErr };
}

// Smoke test: take the clip's strongest rotation track, rotate that bone to
// its peak value, measure mesh displacement. Returns the same stats shape.
// BOSS1-SMOKE-FIX 2026-12-01: the error paths used to fail SILENTLY — an
// unmapped role returned {bone: null, peak} and a null clip crashed
// generateProceduralClip with a bare TypeError, so the pipeline's catch
// stored the error where the UI never showed it and the step printed '?'
// + the false verdict "mesh không cử động". Now every failure THROWS a
// clear message (the pipeline catch records it and the UI shows it);
// only a clip with genuinely no rotation track returns the zero shape,
// and the UI labels that 'skip', not a failure.
export function measurePlaybackDisplacement(characterObj, procClip, roleBoneMap) {
  if (!procClip || !Array.isArray(procClip.tracks) || !procClip.tracks.length) {
    throw new Error('measurePlaybackDisplacement: không có clip để kiểm thử (clip null hoặc không có track)');
  }
  const keyToRole = { hips: 'hips', spine: 'spine', armL: 'upperArmL', armR: 'upperArmR', legL: 'thighL', legR: 'thighR', head: 'head' };
  let best = null;
  for (const tr of procClip.tracks) {
    if (tr.unit === 'm') continue;
    const peak = Math.max(...tr.values.map((v) => Math.abs(v)));
    if (!best || peak > best.peak) best = { track: tr, peak };
  }
  if (!best || best.peak < 1) return { maxDisp: 0, meanDisp: 0, affected: 0, sampled: 0, bone: null, peak: 0 };
  const role = keyToRole[best.track.bone];
  const boneName = role ? roleBoneMap[role] : null;
  if (!boneName) throw new Error(`measurePlaybackDisplacement: vai trò ${role} (track ${best.track.bone}.${best.track.axis}, đỉnh ${best.peak.toFixed(0)}°) chưa map được xương nào — kiểm thử Wave không chạy được`);
  const r = measureBoneRotation(characterObj, boneName, best.track.axis, best.peak);
  return { ...r, peak: best.peak, track: `${best.track.bone}.${best.track.axis}` };
}

// ---------- Weight Paint session (browser glue; math in js/weight-paint.js) ----------
// Pointer-paint on the bound mesh: raycast -> paint weights -> live colour.
// Paint runs at rest pose (raycast uses bind-pose geometry, like Blender).
export function createWeightPaintSession(viewer, getCharacterObj) {
  const session = {
    active: false, boneName: null, boneIndex: -1, radius: 0.05, strength: 0.5, mode: 'add',
    mesh: null, painting: false, origVertexColors: null, totalPainted: 0, lastDelta: 0,
  };
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let handlers = null;

  function meshWorldToLocal(mesh, worldPoint) {
    const inv = new THREE.Matrix4().copy(mesh.matrixWorld).invert();
    return new THREE.Vector3(worldPoint.x, worldPoint.y, worldPoint.z).applyMatrix4(inv);
  }
  function refreshColors() {
    const mesh = session.mesh;
    if (!mesh) return;
    const g = mesh.geometry;
    const colors = weightsToColors(
      Array.from(g.attributes.skinIndex.array), Array.from(g.attributes.skinWeight.array), session.boneIndex);
    let attr = g.attributes.color;
    if (!attr) {
      attr = new THREE.BufferAttribute(new Float32Array(colors), 3);
      g.setAttribute('color', attr);
    } else {
      attr.array.set(colors);
    }
    attr.needsUpdate = true;
  }
  function paintAt(clientX, clientY) {
    const el = viewer.renderer.domElement;
    const rect = el.getBoundingClientRect();
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, viewer.camera);
    const hits = raycaster.intersectObject(session.mesh, false);
    if (!hits.length) return false;
    const hit = hits[0];
    const local = meshWorldToLocal(session.mesh, hit.point);
    const g = session.mesh.geometry;
    const res = paintWeights(
      Array.from(g.attributes.position.array),
      g.attributes.skinIndex.array, g.attributes.skinWeight.array,
      session.boneIndex, [local.x, local.y, local.z], session.radius, session.strength, session.mode);
    if (res.changed) {
      g.attributes.skinWeight.needsUpdate = true;
      refreshColors();
      session.totalPainted += res.changed;
      session.lastDelta = res.maxDelta;
    }
    return res.changed > 0;
  }
  function onDown(e) {
    if (!session.active) return;
    session.painting = true;
    paintAt(e.clientX, e.clientY);
    e.preventDefault();
  }
  function onMove(e) {
    if (!session.active || !session.painting) return;
    paintAt(e.clientX, e.clientY);
  }
  function onUp() { session.painting = false; }

  session.enable = (boneName) => {
    const characterObj = getCharacterObj();
    let skel = null, mesh = null;
    characterObj.traverse((o) => { if (!skel && o.isSkinnedMesh && o.skeleton) { skel = o.skeleton; mesh = o; } });
    if (!skel) throw new Error('Weight Paint: no bound skeleton — run Auto Rig first');
    const idx = skel.bones.findIndex((b) => b.name === boneName);
    if (idx < 0) throw new Error(`Weight Paint: bone ${boneName} not found`);
    session.mesh = mesh;
    session.boneName = boneName;
    session.boneIndex = idx;
    session.active = true;
    session.totalPainted = 0;
    const mat = mesh.material;
    session.origVertexColors = mat.vertexColors;
    mat.vertexColors = true;
    mat.needsUpdate = true;
    refreshColors();
    viewer.controls.enabled = false;
    const el = viewer.renderer.domElement;
    handlers = { down: onDown, move: onMove, up: onUp };
    el.addEventListener('pointerdown', handlers.down);
    window.addEventListener('pointermove', handlers.move);
    window.addEventListener('pointerup', handlers.up);
    return { bone: boneName, index: idx };
  };
  session.disable = () => {
    if (!session.active) return;
    const el = viewer.renderer.domElement;
    if (handlers) {
      el.removeEventListener('pointerdown', handlers.down);
      window.removeEventListener('pointermove', handlers.move);
      window.removeEventListener('pointerup', handlers.up);
      handlers = null;
    }
    if (session.mesh) {
      const g = session.mesh.geometry;
      if (g.attributes.color) g.deleteAttribute('color');
      const mat = session.mesh.material;
      mat.vertexColors = session.origVertexColors;
      mat.needsUpdate = true;
    }
    viewer.controls.enabled = true;
    session.active = false;
    session.painting = false;
    session.mesh = null;
  };
  session.setBone = (boneName) => {
    if (!session.active) return false;
    const characterObj = getCharacterObj();
    let skel = null;
    characterObj.traverse((o) => { if (!skel && o.isSkinnedMesh && o.skeleton) skel = o.skeleton; });
    if (!skel) return false;
    const idx = skel.bones.findIndex((b) => b.name === boneName);
    if (idx < 0) return false;
    session.boneName = boneName;
    session.boneIndex = idx;
    refreshColors();
    return true;
  };
  return session;
}

// ---------- Joint drag session (AccuRIG-style marker dragging) ----------
// Drag the overlay joint dots with the mouse to adjust joint positions
// before Bind. Mirror: dragging a _L/_R joint mirrors its counterpart
// (toggleable). Undo: every drag pushes the pre-drag joints (beyond free
// AccuRIG, which has no Undo). onJointsChanged(joints) is called after
// each move so the app can rebuild the overlay / update bound bones.
export function createJointDragSession(viewer, opts) {
  const session = {
    active: false, mirror: true, dragging: null, history: [],
    originalJoints: null, totalDrags: 0,
  };
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const dragPlane = new THREE.Plane();
  const hitPoint = new THREE.Vector3();
  const proj = new THREE.Vector3();
  let handlers = null;

  // Screen-space picking: overlay joint dots are tiny spheres (hard to
  // raycast precisely), so pick the joint whose projected screen position
  // is nearest the pointer (within 24 px). Joints are world-frame and the
  // overlay sits at scene identity, so project() matches what the user sees.
  function jointIndexFromEvent(e) {
    const joints = opts.getJoints();
    if (!joints || !joints.length) return -1;
    const el = viewer.renderer.domElement;
    const rect = el.getBoundingClientRect();
    const px = e.clientX - rect.left, py = e.clientY - rect.top;
    let best = -1, bestD2 = 24 * 24;
    for (let i = 0; i < joints.length; i++) {
      proj.set(joints[i].position[0], joints[i].position[1], joints[i].position[2]).project(viewer.camera);
      if (proj.z > 1) continue;
      const sx = (proj.x * 0.5 + 0.5) * rect.width;
      const sy = (-proj.y * 0.5 + 0.5) * rect.height;
      const dx = sx - px, dy = sy - py;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) { bestD2 = d2; best = i; }
    }
    return best;
  }
  function planePoint(e, out) {
    const el = viewer.renderer.domElement;
    const rect = el.getBoundingClientRect();
    pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, viewer.camera);
    return raycaster.ray.intersectPlane(dragPlane, out) ? out : null;
  }
  function onDown(e) {
    if (!session.active || !opts.getJoints()) return;
    const idx = jointIndexFromEvent(e);
    if (idx < 0) return;
    const joints = opts.getJoints();
    const joint = joints[idx];
    if (!joint) return;
    // Push pre-drag state for Undo.
    session.history.push(joints.map((j) => ({ ...j, position: [...j.position] })));
    if (session.history.length > 50) session.history.shift();
    const camDir = new THREE.Vector3();
    viewer.camera.getWorldDirection(camDir);
    dragPlane.setFromNormalAndCoplanarPoint(camDir, new THREE.Vector3(joint.position[0], joint.position[1], joint.position[2]));
    session.dragging = { index: idx, name: joint.name };
    viewer.controls.enabled = false;
    e.preventDefault();
  }
  function onMove(e) {
    if (!session.active || !session.dragging) return;
    const pt = planePoint(e, hitPoint);
    if (!pt) return;
    const joints = opts.getJoints();
    // Mirror across the rig's centre line (Root/Pelvis x), not x=0 — the
    // rig is offset onto the mesh bbox centre.
    const root = joints.find((j) => j.name === 'Root' || j.name === 'Hips' || j.name === 'Pelvis');
    const centerX = root ? root.position[0] : 0;
    const res = moveJoint(joints, session.dragging.name, [pt.x, pt.y, pt.z], { mirror: session.mirror, centerX });
    opts.onJointsChanged(res.joints, { moved: res.moved, mirrored: res.mirrored });
  }
  function onUp() {
    if (session.dragging) session.totalDrags++;
    session.dragging = null;
    viewer.controls.enabled = true;
  }
  session.enable = (joints) => {
    session.originalJoints = joints.map((j) => ({ ...j, position: [...j.position] }));
    session.history = [];
    session.active = true;
    const el = viewer.renderer.domElement;
    handlers = { down: onDown, move: onMove, up: onUp };
    el.addEventListener('pointerdown', handlers.down);
    window.addEventListener('pointermove', handlers.move);
    window.addEventListener('pointerup', handlers.up);
  };
  session.disable = () => {
    if (!session.active) return;
    const el = viewer.renderer.domElement;
    if (handlers) {
      el.removeEventListener('pointerdown', handlers.down);
      window.removeEventListener('pointermove', handlers.move);
      window.removeEventListener('pointerup', handlers.up);
      handlers = null;
    }
    session.dragging = null;
    viewer.controls.enabled = true;
    session.active = false;
  };
  session.undo = () => {
    if (!session.history.length) return null;
    const prev = session.history.pop();
    opts.onJointsChanged(prev, { undo: true });
    return prev;
  };
  session.canUndo = () => session.history.length > 0;
  session.resetJoints = () => {
    if (!session.originalJoints) return null;
    const restored = session.originalJoints.map((j) => ({ ...j, position: [...j.position] }));
    opts.onJointsChanged(restored, { reset: true });
    return restored;
  };
  return session;
}

// ---------- Calibrate (AccuRIG-style, reuses Test Rig poses) ----------
// CALIBRATE_REGIONS + applyCalibrateOffset live in js/auto-rig-bind.js
// (pure); they are re-exported here so the wizard can import them from
// this module too.
export { CALIBRATE_REGIONS, applyCalibrateOffset } from './auto-rig-bind.js';

// Runs the 14 Test Rig poses (already measured) and lists failing poses
// with their worst joint; applyCalibrateOffset nudges a region's joints
// (position offset) and re-binds, then re-measures.

// Cheap live update: move bound bones to new joint positions WITHOUT
// recomputing skin (used while dragging a marker — the skin follows the
// bones on the next "Bind lại"). Returns the number of bones moved.
export function updateBonePositions(characterObj, joints) {
  const plan = computeBindPlan(joints, [0, 0, 0]);
  const localByName = new Map(plan.bones.map((b) => [b.name, b.local]));
  let moved = 0;
  characterObj.traverse((o) => {
    if (!o.isSkinnedMesh || !o.skeleton) return;
    for (const b of o.skeleton.bones) {
      const loc = localByName.get(b.name);
      if (loc) { b.position.set(loc[0], loc[1], loc[2]); moved++; }
    }
  });
  characterObj.updateMatrixWorld(true);
  return moved;
}

// Remove the bound THREE bones from the scene (keeps the meshes + their
// skin attributes). Used before a full rebind when the JOINT LIST changed
// (e.g. finger count), which rebindAutoRig cannot do (it only moves bones).
export function removeBoundSkeleton(characterObj) {
  const bones = [];
  characterObj.traverse((o) => { if (o.isBone) bones.push(o); });
  for (const b of bones) if (b.parent) b.parent.remove(b);
  characterObj.updateMatrixWorld(true);
  return bones.length;
}

// Recompute Bone Heat skin for the CURRENT joints and rebind (positions +
// skin). Used by "Bind lại" after dragging / shoulder / calibrate offsets.
export async function recomputeSkinAndRebind(api, onChunk = null) {
  const { state, characterObj } = api;
  const joints = state.generatedRig.joints;
  const meshes = collectCharacterMeshes(characterObj);
  const perMeshSkin = await computeSkinForCharacter(meshes, joints, { smoothPasses: 2 }, onChunk);
  const skinJoints = perMeshSkin.flatMap((s) => s.skinIndex);
  const skinWeights = perMeshSkin.flatMap((s) => s.skinWeight);
  const res = rebindAutoRig(characterObj, joints, skinJoints, skinWeights);
  const totalUnweighted = perMeshSkin.reduce((a, s) => a + s.unweighted, 0);
  return { ...res, unweighted: totalUnweighted, sources: [...new Set(perMeshSkin.map((s) => s.source))].join(', ') };
}

// Full rebind for a CHANGED joint list (finger count, hand replacement):
// drop the old skeleton, recompute skin, bind fresh bones.
export async function fullRebind(api, joints, onChunk = null) {
  const { state, characterObj, viewer } = api;
  removeBoundSkeleton(characterObj);
  const meshes = collectCharacterMeshes(characterObj);
  const perMeshSkin = await computeSkinForCharacter(meshes, joints, { smoothPasses: 2 }, onChunk);
  const bindRes = bindRealBones(characterObj, joints, perMeshSkin);
  state.generatedRig = { ...state.generatedRig, joints };
  state.autoRigBound = true;
  state.character = { ...state.character, bones: joints.map((j) => j.name), jointCount: joints.length };
  viewer.setSkeletonVisible(true);
  const totalUnweighted = perMeshSkin.reduce((a, s) => a + s.unweighted, 0);
  return { ...bindRes, unweighted: totalUnweighted };
}

// ---------- Bind-only: snapshot / restore (1-time Undo) ----------
// Capture the CURRENT skin in rebindAutoRig traversal order, so Undo can
// restore exactly the previous weights. Also captures the state slice the
// Bind is about to change (generatedRig / bound flag / rig status / bones).
// hadSkeleton=false means there was no bound skeleton before this Bind —
// Undo then removes the skeleton entirely (back to unbound).
export function captureSkinSnapshot(characterObj, state) {
  let hadSkeleton = false;
  const flatIndex = [], flatWeight = [];
  characterObj.traverse((o) => {
    if ((!o.isMesh && !o.isSkinnedMesh) || !o.geometry) return;
    if (o.isSkinnedMesh && o.skeleton) hadSkeleton = true;
    const g = o.geometry;
    const si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
    const count = g.attributes.position.count;
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < 4; k++) {
        flatIndex.push(si ? si.getComponent(i, k) : 0);
        flatWeight.push(sw ? sw.getComponent(i, k) : 0);
      }
    }
  });
  // Joints for the undo rebind: the generated rig when there is one, else
  // the current skeleton's bone world positions (imported rig — the same
  // traversal the pipeline uses for its imported branch).
  let joints = state.generatedRig
    ? state.generatedRig.joints.map((j) => ({ ...j, position: [...j.position] }))
    : null;
  if (!joints) {
    const found = [];
    characterObj.updateMatrixWorld(true);
    characterObj.traverse((o) => {
      if (o.isSkinnedMesh && o.skeleton) {
        for (const b of o.skeleton.bones) {
          const me = b.matrixWorld.elements;
          found.push({ name: b.name, parent: (b.parent && b.parent.isBone) ? b.parent.name : null, position: [me[12], me[13], me[14]] });
        }
      }
    });
    if (found.length) joints = found;
  }
  return {
    hadSkeleton, flatIndex, flatWeight, joints,
    generatedRig: state.generatedRig ? JSON.parse(JSON.stringify(state.generatedRig)) : null,
    autoRigBound: state.autoRigBound, rigStatus: state.rigStatus, rigUsable: state.rigUsable,
    characterBones: [...(state.character?.bones || [])], characterJointCount: state.character?.jointCount || 0,
  };
}

// Restore a snapshot captured by captureSkinSnapshot: previous skin weights
// back on the bones (same joint list), or the skeleton removed when there
// was none before. Returns {restored: 'skin'|'unbound'}.
export function restoreSkinSnapshot(characterObj, snapshot) {
  if (snapshot.hadSkeleton) {
    rebindAutoRig(characterObj, snapshot.joints, snapshot.flatIndex, snapshot.flatWeight);
    return { restored: 'skin' };
  }
  removeBoundSkeleton(characterObj);
  return { restored: 'unbound' };
}

// ---------- phát hiện dạng cơ thể (bước 'form' của pipeline) ----------
// detectCharacterForm(api) -> kết quả detectBodyForm (xem js/rig.js):
// {form, variantId, variantLabel, height, upAxis, proportions, scores,
// reasons, confidence}. Dùng positionsFull (đủ verts) khi có; null khi
// chưa có nhân vật. resolveFormChoice(api, detection): lựa chọn hiệu lực
// — api.bodyFormOverride (wizard) rồi session override (dropdown trang),
// cuối cùng 'auto' = phát hiện. Trả {kind, defId?, adapted?, detection,
// proportions}. buildRigForForm(api, formInfo, height): rig theo dạng —
// 'biped' dùng generateRig(profileId, height, adapted); các kind khác
// dùng generateRigFromDefinition(defId, height, proportions, profileId);
// 'quadruped' ủy quyền cho module đã đăng ký qua registerBodyForm, chưa
// có thì throw 'quadruped-no-module' (không rig bừa bằng profile người).
export function detectCharacterForm(api) {
  const ch = api && api.state ? api.state.character : null;
  if (!ch || !ch.positions || !ch.positions.length) return null;
  return detectBodyForm(ch.positionsFull || ch.positions);
}

export function resolveFormChoice(api, detection) {
  const choice = (api && api.bodyFormOverride) || getBodyFormOverride() || 'auto';
  const props = detection && detection.proportions && detection.proportions.measured ? detection.proportions : null;
  if (choice === 'auto' || choice == null) {
    if (!detection) return { kind: 'biped', adapted: null, detection, proportions: props };
    if (detection.form === 'quadruped') return { kind: 'quadruped', detection, proportions: props };
    const def = detection.variantId ? getBodyFormDefinition(detection.variantId) : null;
    if (def && def.kind !== 'biped' && def.kind !== 'quadruped') return { kind: def.kind, defId: def.id, detection, proportions: props };
    return { kind: 'biped', adapted: detection, detection, proportions: props };
  }
  if (choice === 'quadruped') return { kind: 'quadruped', detection, proportions: props };
  if (choice === 'human') return { kind: 'biped', adapted: 'human', detection, proportions: props };
  const def = getBodyFormDefinition(choice);
  if (!def) return { kind: 'biped', adapted: choice, detection, proportions: props };
  if (def.kind === 'quadruped') return { kind: 'quadruped', detection, proportions: props };
  if (def.kind !== 'biped') return { kind: def.kind, defId: def.id, detection, proportions: props };
  return { kind: 'biped', adapted: choice, detection, proportions: props };
}

export function buildRigForForm(api, formInfo, height) {
  if (formInfo.kind === 'quadruped') {
    const registered = getBodyForm('quadruped');
    if (registered && typeof registered.buildRig === 'function') {
      return registered.buildRig(formInfo.proportions || { height });
    }
    throw new Error('quadruped-no-module: chưa có module thú 4 chân đăng ký qua registerBodyForm(). Xem js/rig-quadruped.js để đăng ký (adapter 5 dòng trong báo cáo).');
  }
  if (formInfo.kind !== 'biped') {
    return generateRigFromDefinition(formInfo.defId, height, formInfo.proportions, api.profileId);
  }
  return generateRig(api.profileId, height, formInfo.adapted ?? null);
}

function formStepDetail(detection, formInfo) {
  const label = detection
    ? `${detection.variantLabel || detection.form} (${detection.form}${detection.confidence ? ', ' + detection.confidence : ''})`
    : 'không đo được — dùng tỉ lệ chuẩn';
  const upNote = detection && detection.upAxis && detection.upAxis !== 'y'
    ? ` Trục đứng ${String(detection.upAxis).toUpperCase()} (file Z-up) — vị trí khớp tính từ world positions đã chuẩn hoá Y-up.`
    : '';
  const kindNote = formInfo.kind !== 'biped' ? ` — kind ${formInfo.kind}` : '';
  return `Dạng: ${label}${kindNote}.${upNote}`;
}

// ---------- the standalone Bind button (AccuRIG-style "Bind Mesh") ----------
// Runs ONLY the Bind step on the current rig + current marker positions:
//   1 check    character loaded?
//   2 form     phát hiện dạng cơ thể (người/quái/thú) + lựa chọn hiệu lực
//   3 rig      generated rig? use it (current marker positions, incl. drags)
//              imported rig? keep its bones, re-skin them
//              no rig? neck check (+auto-fix) -> generateRig -> bind
//   3 prebind  bake transforms (Blender Ctrl+A) + joint density check
//   4 snapshot capture the previous skin (1-time Undo)
//   5 skin     Bone Heat (default) or nearest-bone over ALL vertices
//   6 bind     drop old bones (no duplicates) -> bindRealBones
//   7 verify   rotate UpperArm 30° -> displacement (mm) + restore error (~0)
//   8 done     overlay on, Test Rig + mapping runnable on the bound rig
// The Auto Rig pipeline calls this same step internally (step 5) — Bind is
// the re-runnable version of it, NOT a second pipeline (no Test Rig /
// Auto Gen / mapping inside). Returns a report {ok, steps, ..., snapshot}
// (never throws for a refused bind — the report carries the reason).
export async function runBindOnly(api) {
  const { state, characterObj, viewer } = api;
  const steps = [];
  const weightMode = api.weightMode === 'nearest-bone' ? 'nearest-bone' : 'bone-heat';
  // One row per step in the report: a later rec() for the same id
  // (run -> ok/fail) REPLACES the row instead of appending a duplicate,
  // so the Rig tab shows each step once with its final status.
  const rec = (id, label, status, detail = '') => {
    const s = { id, label, status, detail };
    const i = steps.findIndex((x) => x.id === id);
    if (i >= 0) steps[i] = s; else steps.push(s);
    api.progress(s);
    return s;
  };
  const report = { ok: false, steps, profile: api.profileId, fingerCount: api.fingerCount, weightMode };

  if (!state.character || !characterObj) {
    rec('check', 'Kiểm tra nhân vật', 'fail', 'Chưa tải nhân vật.');
    report.reason = 'no-character';
    return report;
  }
  rec('check', 'Kiểm tra nhân vật', 'ok', `${state.character.name} — ${state.character.verts.toLocaleString()} verts, cao ${state.character.height.toFixed(2)} m.`);
  await yieldUI();

  // --- bước 'form': phát hiện dạng cơ thể + lựa chọn hiệu lực ---
  const detection = detectCharacterForm(api);
  const formInfo = resolveFormChoice(api, detection);
  state.bodyForm = detection;
  const needsNewRig = !state.generatedRig && !(state.character.skinnedMeshes > 0 && state.character.bones.length >= 15);
  if (formInfo.kind === 'quadruped' && needsNewRig && !getBodyForm('quadruped')) {
    rec('form', 'Dạng cơ thể', 'fail', 'Phát hiện thú 4 chân — chưa có module thú đăng ký qua registerBodyForm(). Dùng AI Rig ở trang Basic AI (tự nhận diện 4 chân) hoặc đăng ký module thú (js/rig-quadruped.js).');
    report.reason = 'quadruped-no-module';
    return report;
  }
  rec('form', 'Dạng cơ thể', 'ok', formStepDetail(detection, formInfo));
  await yieldUI();

  // --- joints: generated (current markers) / imported / create new ---
  let joints = null;
  let rigSource = '';
  if (state.generatedRig) {
    joints = state.generatedRig.joints.map((j) => ({ ...j, position: [...j.position] }));
    rigSource = 'generated';
    rec('rig', 'Rig hiện tại', 'ok', `Dùng rig đã tạo (${state.generatedRig.label}, ${joints.length} khớp) ở vị trí marker hiện tại — kéo marker rồi Bind lại thì khớp mới được dùng.`);
  } else if (state.character.skinnedMeshes > 0 && state.character.bones.length >= 15) {
    joints = [];
    characterObj.updateMatrixWorld(true);
    characterObj.traverse((o) => {
      if (o.isSkinnedMesh && o.skeleton) {
        for (const b of o.skeleton.bones) {
          const me = b.matrixWorld.elements;
          joints.push({ name: b.name, parent: (b.parent && b.parent.isBone) ? b.parent.name : null, position: [me[12], me[13], me[14]] });
        }
      }
    });
    rigSource = 'imported';
    rec('rig', 'Giữ xương import', 'ok', `Nhân vật đã rigged sẵn (${joints.length} xương) — giữ nguyên xương, chỉ tính lại da rồi Bind lại.`);
  } else {
    // Neck check on FULL positions (state.character.positions is only a
    // ~4000-vert sample — it falsely refuses sparse crowns: measured on
    // nhanvat3_1, 13/1024 hidden-test failures sampled vs 4/1024 full).
    const neckPos = state.character.positionsFull || state.character.positions;
    let neck = checkNeckHeadGeometry(neckPos, state.character.height, formInfo.proportions);
    state.neckCheck = neck;
    if (!neck.usable) {
      rec('rig', 'Kiểm tra cổ/đầu', 'run', 'Cổ chưa có hình học — đang tự sửa cổ…');
      const res = computeNeckAutofix(neckPos, state.character.height, { check: neck, hasRig: false, bodyForm: detection, proportions: formInfo.proportions });
      if (!res.ok) {
        if (canRigWithoutNeckFix(res)) {
          // Fallback (not a fake fix): the character IS an upright biped,
          // only the added neck geometry cannot be hidden — rig on with
          // height-ratio Neck joints and let the verify + Test Rig steps
          // measure the real deformation instead of dying at step 1.
          rec('rig', 'Kiểm tra cổ/đầu', 'warn', `Không tự sửa được cổ — ${res.reason} Rig tiếp bằng khớp cổ đặt theo tỉ lệ chiều cao; biến dạng cổ có thể không hoàn hảo, Test Rig sẽ đo thật.`);
          report.neckFallback = { status: res.status, reason: res.reason };
        } else {
          rec('rig', 'Kiểm tra cổ/đầu', 'fail', res.reason);
          report.reason = 'neck-autofix-refused';
          return report;
        }
      } else {
        api.applyNeckAutofix(res);
        // Re-check the UPDATED positions (apply appends the fix verts to
        // state.character.positions(Full); the local neckPos is pre-fix and
        // would always fail here).
        neck = checkNeckHeadGeometry(state.character.positionsFull || state.character.positions, state.character.height, formInfo.proportions);
        state.neckCheck = neck;
        if (!neck.usable) {
          rec('rig', 'Kiểm tra cổ/đầu', 'fail', 'Đã sửa nhưng vẫn chưa đủ đỉnh.');
          report.reason = 'neck-still-not-usable';
          return report;
        }
        rec('rig', 'Kiểm tra cổ/đầu', 'ok', 'Đã tự sửa cổ rồi tạo rig.');
      }
    }
    const rig0 = buildRigForForm(api, formInfo, state.character.height);
    const filtered = filterFingerJoints(rig0.joints, api.fingerCount);
    const rig = { ...rig0, joints: filtered.joints, jointCount: filtered.joints.length };
    const bbox = characterWorldBBox(characterObj);
    const rigOffset = [bbox.center[0], bbox.min[1], bbox.center[2]];
    joints = rig.joints.map((j) => ({ ...j, position: [j.position[0] + rigOffset[0], j.position[1] + rigOffset[1], j.position[2] + rigOffset[2]] }));
    state.generatedRig = { ...rig, joints };
    state.rigProfile = api.profileId;
    rigSource = 'new';
    rec('rig', 'Tạo rig mới', 'ok', `${rig.label} — ${rig.jointCount} khớp (chưa có rig nên tự tạo trước rồi Bind).`);
  }
  report.rigSource = rigSource;
  await yieldUI();

  // --- pre-bind checks (Blender Ctrl+A) ---
  const bake = normalizeMeshTransforms(characterObj);
  const meshes0 = collectCharacterMeshes(characterObj);
  const allPos = [];
  for (const m of meshes0) for (let i = 0; i < m.vertCount; i++) allPos.push([m.world[i * 3], m.world[i * 3 + 1], m.world[i * 3 + 2]]);
  const density = checkJointDensity(allPos, joints, 0.05 * state.character.height);
  const sparse = density.filter((d) => !d.ok);
  rec('prebind', 'Chuẩn bị bind (Ctrl+A)', 'ok',
    `Bake transform: ${bake.baked} mesh đã bake${bake.hadNonIdentity ? ' (có scale/rotation lệch)' : ' (đã sạch)'}; khớp khuỷu/gối: ${density.length - sparse.length}/${density.length} đủ đỉnh${sparse.length ? ` — thưa: ${sparse.map((s) => `${s.joint} ${s.count}`).join(', ')} (có thể gấp khúc khi gập)` : ''}.`);
  report.prebind = { bake, density };
  await yieldUI();

  // --- snapshot the previous skin (1-time Undo) ---
  const snapshot = captureSkinSnapshot(characterObj, state);
  report.snapshot = snapshot;
  await yieldUI();

  // --- skin over ALL vertices (chunked) ---
  rec('skin', 'Tính trọng số da', 'run', `Đang tính ${weightMode === 'bone-heat' ? 'Bone Heat' : 'nearest-bone'}…`);
  const meshes = collectCharacterMeshes(characterObj);
  const perMeshSkin = await computeSkinForCharacter(meshes, joints, { smoothPasses: 2, mode: weightMode }, (done, total, name) => {
    api.progress({ id: 'skin', label: 'Tính trọng số da', status: 'run', detail: `Đang tính trọng số: ${done}/${total} verts (${name})…` });
  });
  const totalVerts = meshes.reduce((a, m) => a + m.vertCount, 0);
  const totalUnweighted = perMeshSkin.reduce((a, s) => a + s.unweighted, 0);
  const worstDev = Math.max(...perMeshSkin.map((s) => s.maxDev));
  const sources = [...new Set(perMeshSkin.map((s) => s.source))].join(', ');
  rec('skin', 'Tính trọng số da', 'ok',
    `${weightMode === 'bone-heat' ? 'Bone Heat' : 'nearest-bone'} (${sources}) trên ${totalVerts.toLocaleString()} verts, ${totalUnweighted} đỉnh chưa có trọng số, lệch tổng ${worstDev.toFixed(4)}.`);
  report.skin = { verts: totalVerts, unweighted: totalUnweighted, maxDev: worstDev, sources };
  await yieldUI();

  // --- BIND: drop old bones first (no duplicates), then bind fresh ---
  const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  const hadBones = removeBoundSkeleton(characterObj);
  const bindRes = bindRealBones(characterObj, joints, perMeshSkin);
  const bindMs = Math.round(((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()) - t0);
  const skinCheck = verifySkinArrays(
    perMeshSkin.flatMap((s) => s.skinIndex), perMeshSkin.flatMap((s) => s.skinWeight),
    totalVerts, joints.length);
  state.autoRigBound = true;
  state.rigOverlayOn = true;
  viewer.setSkeletonVisible(true);
  rec('bind', 'Bind Mesh (gắn da vào xương)', skinCheck.ok ? 'ok' : 'fail',
    `Đã thay skin cũ (${hadBones} xương cũ đã gỡ, không nhân đôi) — bind ${bindRes.bones.length} xương THREE thật vào ${bindRes.skinnedMeshes} mesh trong ${bindMs} ms; kiểm tra skin: ${skinCheck.ok ? 'hợp lệ' : skinCheck.issues.join('; ')} (tối đa ${skinCheck.maxInfluences} xương/đỉnh, lệch tổng ${skinCheck.maxDev.toFixed(4)}).`);
  if (!skinCheck.ok) { report.reason = 'skin-invalid'; report.skinCheck = skinCheck; return report; }
  report.bind = { bones: bindRes.bones.length, skinnedMeshes: bindRes.skinnedMeshes, bindMs, removedOldBones: hadBones, skinCheck };
  await yieldUI();

  // --- verify: rotate UpperArm 30°, displacement + restore error ---
  const armBone = (state.mapping && state.mapping.map && state.mapping.map.upperArmR)
    || joints.find((j) => /UpperArm_R/i.test(j.name))?.name
    || joints.find((j) => /Arm/i.test(j.name))?.name;
  let verifyRes = null;
  if (!armBone) {
    rec('verify', 'Kiểm chứng da dính xương', 'fail', 'Không tìm thấy xương tay để thử xoay.');
    report.reason = 'no-arm-bone';
    return report;
  }
  try {
    verifyRes = measureBoneRotation(characterObj, armBone, 'x', 30);
  } catch (e) {
    verifyRes = { maxDisp: 0, meanDisp: 0, affected: 0, sampled: 0, bone: armBone, restoreErr: -1, error: e.message };
  }
  const verifyOk = verifyRes.maxDisp > 0.01 && (verifyRes.restoreErr ?? 1) < 1e-6;
  rec('verify', 'Kiểm chứng da dính xương', verifyOk ? 'ok' : 'fail',
    `Xoay xương ${verifyRes.bone || armBone} 30°: đỉnh mesh dịch tối đa ${(verifyRes.maxDisp * 1000).toFixed(1)} mm, trung bình ${(verifyRes.meanDisp * 1000).toFixed(1)} mm, ${verifyRes.affected}/${verifyRes.sampled} đỉnh bị ảnh hưởng; trả về tư thế gốc sai số ${verifyRes.restoreErr < 0 ? 'không đo được' : (verifyRes.restoreErr * 1000).toFixed(3) + ' mm'} — ${verifyOk ? 'da dính xương, cử động được' : 'DA KHÔNG DÍNH XƯƠNG hoặc không trở về vị trí cũ'}.`);
  report.verify = verifyRes;
  if (!verifyOk) { report.reason = 'skin-not-following'; return report; }
  await yieldUI();

  // --- done: bound rig, Test Rig + mapping runnable ---
  state.character = { ...state.character, bones: joints.map((j) => j.name), jointCount: joints.length, skinnedMeshes: Math.max(state.character.skinnedMeshes || 0, 1) };
  state.rigUsable = true;
  state.rigStatus = 'RIGGED_NEEDS_MAPPING';
  // Refresh the role mapping from the just-bound joints. Bind used to leave
  // the pre-bind mapping in place — on a mesh-only file that mapping is
  // empty (autoMap([]) at import), so preview/retarget played nothing even
  // though the bind succeeded (measured on nv2_1: mapping 0/23 after a
  // 64-bone bind, idle frozen at [0,0,0]). Same pattern as
  // runAutoRigPipeline's mapping step.
  const mapping = autoMap(joints.map((j) => j.name));
  state.mapping = mapping;
  state.mappingComplete = mapping.ready;
  report.mapping = { mapped: mapping.mapped, total: mapping.total, coverage: mapping.coverage };
  rec('done', 'Hoàn tất', 'ok',
    `Bind xong: ${joints.length} xương THREE thật đã bind (${weightMode}), ${totalVerts.toLocaleString()} verts, ${totalUnweighted} đỉnh chưa gán, ${bindMs} ms. Mapping ${mapping.mapped}/${mapping.total} vai trò — chạy Test Rig để kiểm tra tiếp.`);
  report.ok = true;
  report.bones = joints.length;
  return report;
}

// ---------- the Auto Rig pipeline ----------
// api: {state, characterObj, viewer, profileId, fingerCount, progress,
//       collectTestRigInput, applyNeckAutofix, toast}
// progress(step) — step: {id, label, status: 'run'|'ok'|'fail'|'skip',
// detail}. Returns a report {ok, steps, ...} (never throws for a refused
// pipeline — the report carries the reason; unexpected errors still throw).
export async function runAutoRigPipeline(api) {
  const { state, characterObj, viewer } = api;
  const steps = [];
  // Rig-frame -> world-frame offset (bbox centre X/Z, feet Y). All joints
  // stored in state.generatedRig are WORLD-frame, so Test Rig, the overlay,
  // Auto Gen and rebind all read the same coordinates.
  let rigOffset = [0, 0, 0];
  // One row per step in the report: a later rec() for the same id
  // (run -> ok/fail) REPLACES the row instead of appending a duplicate,
  // so the Rig tab shows each step once with its final status.
  const rec = (id, label, status, detail = '') => {
    const s = { id, label, status, detail };
    const i = steps.findIndex((x) => x.id === id);
    if (i >= 0) steps[i] = s; else steps.push(s);
    api.progress(s);
    return s;
  };
  const report = { ok: false, steps, profile: api.profileId, fingerCount: api.fingerCount };

  if (!state.character || !characterObj) {
    rec('check', 'Kiểm tra nhân vật', 'fail', 'Chưa tải nhân vật.');
    report.reason = 'no-character';
    return report;
  }
  rec('check', 'Kiểm tra nhân vật', 'ok', `${state.character.name} — ${state.character.verts.toLocaleString()} verts, cao ${state.character.height.toFixed(2)} m.`);
  await yieldUI();

  // --- imported rig? keep it, skip to Test Rig ---
  const imported = state.character.skinnedMeshes > 0 && state.character.bones.length >= 15;

  // --- bước 'form': phát hiện dạng cơ thể + lựa chọn hiệu lực ---
  // Rig import thì giữ nguyên xương (kể cả quadruped) — chỉ từ chối khi
  // cần tạo rig mới mà chưa có module thú.
  const detection = detectCharacterForm(api);
  const formInfo = resolveFormChoice(api, detection);
  state.bodyForm = detection;
  if (formInfo.kind === 'quadruped' && !imported && !getBodyForm('quadruped')) {
    rec('form', 'Dạng cơ thể', 'fail', 'Phát hiện thú 4 chân — chưa có module thú đăng ký qua registerBodyForm(). Dùng AI Rig ở trang Basic AI (tự nhận diện 4 chân) hoặc đăng ký module thú (js/rig-quadruped.js).');
    report.reason = 'quadruped-no-module';
    return report;
  }
  rec('form', 'Dạng cơ thể', 'ok', formStepDetail(detection, formInfo) + (imported ? ' Giữ xương import.' : ''));
  await yieldUI();

  let joints = null;
  let rig = null;
  let keptRig = false;
  if (imported) {
    rec('neck', 'Giữ xương import', 'ok', `Nhân vật đã rigged sẵn (${state.character.bones.length} xương) — giữ nguyên, không tạo lại.`);
    joints = [];
    characterObj.updateMatrixWorld(true);
    characterObj.traverse((o) => {
      if (o.isSkinnedMesh && o.skeleton) {
        for (const b of o.skeleton.bones) {
          const me = b.matrixWorld.elements;
          joints.push({ name: b.name, parent: (b.parent && b.parent.isBone) ? b.parent.name : null, position: [me[12], me[13], me[14]] });
        }
      }
    });
    state.generatedRig = null;
    state.autoRigBound = true; // the imported skeleton IS the bound skeleton
    keptRig = true;
    report.keptRig = true;
  } else {
    // --- neck check + auto-fix (full positions, see runBindOnly) ---
    const neckPos = state.character.positionsFull || state.character.positions;
    let neck = checkNeckHeadGeometry(neckPos, state.character.height, formInfo.proportions);
    state.neckCheck = neck;
    if (!neck.usable) {
      rec('neck', 'Kiểm tra cổ/đầu', 'run', 'Cổ chưa có hình học — đang tự sửa cổ…');
      const res = computeNeckAutofix(neckPos, state.character.height, { check: neck, hasRig: false, bodyForm: detection, proportions: formInfo.proportions });
      if (!res.ok) {
        if (canRigWithoutNeckFix(res)) {
          // Fallback (not a fake fix): upright biped whose added neck
          // geometry cannot be hidden — rig on with height-ratio Neck
          // joints; verify + Test Rig measure the real deformation.
          rec('neck', 'Kiểm tra cổ/đầu', 'warn', `Không tự sửa được cổ — ${res.reason} Rig tiếp bằng khớp cổ đặt theo tỉ lệ chiều cao; biến dạng cổ có thể không hoàn hảo, Test Rig sẽ đo thật.`);
          report.neckFallback = { status: res.status, reason: res.reason };
        } else {
          rec('neck', 'Kiểm tra cổ/đầu', 'fail', res.reason);
          report.reason = 'neck-autofix-refused';
          report.neckDetail = res;
          return report;
        }
      } else {
        api.applyNeckAutofix(res);
        // Re-check the UPDATED positions (apply appends the fix verts to
        // state.character.positions(Full); the local neckPos is pre-fix and
        // would always fail here).
        neck = checkNeckHeadGeometry(state.character.positionsFull || state.character.positions, state.character.height, formInfo.proportions);
        state.neckCheck = neck;
        if (!neck.usable) {
          rec('neck', 'Kiểm tra cổ/đầu', 'fail', 'Đã sửa nhưng vẫn chưa đủ đỉnh.');
          report.reason = 'neck-still-not-usable';
          return report;
        }
        rec('neck', 'Kiểm tra cổ/đầu', 'ok', `Đã tự sửa cổ: Neck ${Math.max(...res.countsBefore.neck)}→${Math.max(...neck.neck.counts)} đỉnh, Head ${Math.max(...res.countsBefore.head)}→${Math.max(...neck.head.counts)} đỉnh.`);
      }
    } else {
      rec('neck', 'Kiểm tra cổ/đầu', 'ok', `Neck ${neck.neck.max} đỉnh, Head ${neck.head.max} đỉnh — đủ hình học.`);
    }
    await yieldUI();

    // --- pre-bind checks (Blender Ctrl+A) ---
    const bake = normalizeMeshTransforms(characterObj);
    const meshes0 = collectCharacterMeshes(characterObj);
    const allPos = [];
    for (const m of meshes0) for (let i = 0; i < m.vertCount; i++) allPos.push([m.world[i * 3], m.world[i * 3 + 1], m.world[i * 3 + 2]]);
    const rig0 = buildRigForForm(api, formInfo, state.character.height);
    const bbox0 = characterWorldBBox(characterObj);
    rigOffset = [bbox0.center[0], bbox0.min[1], bbox0.center[2]];
    const worldJoints0 = rig0.joints.map((j) => ({ ...j, position: [j.position[0] + rigOffset[0], j.position[1] + rigOffset[1], j.position[2] + rigOffset[2]] }));
    const density = checkJointDensity(allPos, worldJoints0, 0.05 * state.character.height);
    const sparse = density.filter((d) => !d.ok);
    rec('prebind', 'Chuẩn bị bind (Ctrl+A)', 'ok',
      `Bake transform: ${bake.baked} mesh${bake.baked !== 1 ? 'es' : ''} đã bake${bake.hadNonIdentity ? ' (có scale/rotation lệch)' : ' (đã sạch)'}; khớp khuỷu/gối: ${density.length - sparse.length}/${density.length} đủ đỉnh${sparse.length ? ` — thưa: ${sparse.map((s) => `${s.joint} ${s.count}`).join(', ')} (có thể gấp khúc khi gập)` : ''}.`);
    report.prebind = { bake, density };
    await yieldUI();

    // --- generate rig + Bone Heat skin (full vertices, chunked) ---
    rec('generate', 'Tạo xương + da (Bone Heat)', 'run', 'Đang tạo xương…');
    const filtered = filterFingerJoints(rig0.joints, api.fingerCount);
    rig = { ...rig0, joints: filtered.joints, jointCount: filtered.joints.length };
    if (filtered.removed.length) {
      rec('generate', 'Tạo xương + da (Bone Heat)', 'run', `Đã bỏ ${filtered.removed.length} khớp ngón (chọn ${api.fingerCount} ngón)…`);
    }
    const bbox = characterWorldBBox(characterObj);
    rigOffset = [bbox.center[0], bbox.min[1], bbox.center[2]];
    // Joints in world frame for skinning/binding (rig space + bbox offset).
    const worldJoints = rig.joints.map((j) => ({ ...j, position: [j.position[0] + rigOffset[0], j.position[1] + rigOffset[1], j.position[2] + rigOffset[2]] }));
    const meshes = collectCharacterMeshes(characterObj);
    const perMeshSkin = await computeSkinForCharacter(meshes, worldJoints, { smoothPasses: 2 }, (done, total, name) => {
      api.progress({ id: 'generate', label: 'Tạo xương + da (Bone Heat)', status: 'run', detail: `Đang tính trọng số: ${done}/${total} verts (${name})…` });
    });
    const totalUnweighted = perMeshSkin.reduce((a, s) => a + s.unweighted, 0);
    const worstDev = Math.max(...perMeshSkin.map((s) => s.maxDev));
    const sources = [...new Set(perMeshSkin.map((s) => s.source))].join(', ');
    rec('generate', 'Tạo xương + da (Bone Heat)', 'ok',
      `${rig.label} — ${rig.jointCount} khớp (offset ${rigOffset.map((v) => v.toFixed(2)).join('/')}), da Bone Heat (${sources}) trên ${meshes.reduce((a, m) => a + m.vertCount, 0).toLocaleString()} verts, ${totalUnweighted} đỉnh chưa có trọng số, lệch tổng ${worstDev.toFixed(4)}.`);
    report.generate = { joints: rig.jointCount, removedFingers: filtered.removed, offset: rigOffset, unweighted: totalUnweighted, maxDev: worstDev, sources };
    // Store WORLD-frame joints (see the rigOffset note at the top): the
    // bound bones, Test Rig, overlay and Auto Gen all read these.
    state.generatedRig = { ...rig, joints: worldJoints };
    state.rigProfile = api.profileId;
    await yieldUI();

    // --- BIND MESH (AccuRIG-style explicit step) ---
    rec('bind', 'Bind Mesh (gắn da vào xương)', 'run', 'Đang dựng xương THREE + bind…');
    const bindRes = bindRealBones(characterObj, worldJoints, perMeshSkin);
    const skinCheck = verifySkinArrays(
      perMeshSkin.flatMap((s) => s.skinIndex), perMeshSkin.flatMap((s) => s.skinWeight),
      meshes.reduce((a, m) => a + m.vertCount, 0), rig.jointCount);
    state.autoRigBound = true;
    state.rigOverlayOn = true;
    viewer.setSkeletonVisible(true);
    rec('bind', 'Bind Mesh (gắn da vào xương)', skinCheck.ok ? 'ok' : 'fail',
      `Đã bind ${bindRes.bones.length} xương THREE thật vào ${bindRes.skinnedMeshes} mesh (SkinnedMesh + Skeleton); kiểm tra skin: ${skinCheck.ok ? 'hợp lệ' : skinCheck.issues.join('; ')} (tối đa ${skinCheck.maxInfluences} xương/đỉnh, lệch tổng ${skinCheck.maxDev.toFixed(4)}).`);
    if (!skinCheck.ok) { report.reason = 'skin-invalid'; report.skinCheck = skinCheck; return report; }
    report.bind = { bones: bindRes.bones.length, skinnedMeshes: bindRes.skinnedMeshes, skinCheck };
    await yieldUI();

    // --- verify: skin follows bones ---
    // BOSS1-SMOKE-FIX 2026-12-01: state.mapping may still be the STALE map
    // from file load (imported bone names, e.g. 'UpperArmR') while the
    // skeleton just bound uses the GENERATED names (e.g. 'UpperArm_R',
    // or 'RightArm' on basic35) — reading the stale map made verify throw
    // "bone UpperArmR not found" on a good bind. Map the FRESH generated
    // joints first; only fall back to the older map / hardcoded name.
    const armBone = (state.generatedRig
      ? autoMap(state.generatedRig.joints.map((j) => j.name)).map.upperArmR
      : state.mapping?.map?.upperArmR) || 'UpperArm_R';
    let verifyRes;
    try {
      verifyRes = measureBoneRotation(characterObj, armBone, 'x', 30);
    } catch (e) {
      verifyRes = { maxDisp: 0, meanDisp: 0, affected: 0, sampled: 0, bone: armBone, error: e.message };
    }
    const verifyOk = verifyRes.maxDisp > 0.01;
    // BOSS1-SMOKE-FIX 2026-12-01: when the measurement itself errored
    // (verifyRes.error), say so — never conclude "DA KHÔNG DÍNH XƯƠNG"
    // from a failed measurement.
    rec('verify', 'Kiểm chứng da dính xương', verifyOk ? 'ok' : 'fail',
      verifyRes.error
        ? `Kiểm chứng da lỗi: ${verifyRes.error} — chưa kết luận được da có dính xương hay không (lỗi ở phép đo, không phải ở da).`
        : `Xoay xương ${verifyRes.bone || armBone} 30°: đỉnh mesh dịch tối đa ${verifyRes.maxDisp.toFixed(3)} m, trung bình ${verifyRes.meanDisp.toFixed(4)} m, ${verifyRes.affected}/${verifyRes.sampled} đỉnh bị ảnh hưởng — ${verifyOk ? 'da dính xương, cử động được' : 'DA KHÔNG DÍNH XƯƠNG'}.`);
    report.verify = verifyRes;
    if (!verifyOk) { report.reason = 'skin-not-following'; return report; }
    await yieldUI();
  }

  // --- Test Rig (measures the REAL bound skin) ---
  rec('testrig', 'Test Rig', 'run', 'Đang đo Test Rig trên da thật…');
  const input = api.collectTestRigInput();
  const m = measureTestRig(input);
  const tr = scoreTestRig(m);
  state.testRig = tr;
  state.poseChecks = m.poseChecks;
  state.testRigUnmeasured = m.unmeasured;
  state.testRigSkinSource = m.skinSource;
  state.rigAccepted = false;
  rec('testrig', 'Test Rig', tr.passed ? 'ok' : 'run',
    `Test Rig ${tr.score}/100 ${tr.passed ? 'PASS' : 'FAIL'}, tư thế ${m.poseChecks.passed}/${m.poseChecks.total}${!tr.passed ? ' — sẽ chạy Auto Gen' : ''}.`);
  report.testRig = { score: tr.score, passed: tr.passed, poses: m.poseChecks.passed, posesTotal: m.poseChecks.total };
  await yieldUI();

  // --- Auto Gen if needed (re-bind after each kept round) ---
  if (tr.score < AUTOGEN_TARGET_SCORE || m.poseChecks.passed < AUTOGEN_TARGET_POSES) {
    rec('autogen', 'Auto Gen', 'run', 'Test Rig chưa đạt — đang chạy Auto Gen…');
    try {
      const jointsNow = state.generatedRig
        ? state.generatedRig.joints.map((j) => ({ name: j.name, parent: j.parent || null, position: [...j.position] }))
        : joints;
      const res = autoGenRig({ ...input, joints: jointsNow });
      if (res.after.score > tr.score || res.after.poses > m.poseChecks.passed) {
        // Snapshot the pre-Auto Gen skin FIRST: the accept decision below
        // is made on the REAL re-measurement after rebind, and if that is
        // NOT better we roll back to exactly this skin + joint list.
        const preAutogenSkin = captureSkinSnapshot(characterObj, state);
        if (state.generatedRig) {
          state.generatedRig = { ...state.generatedRig, joints: res.joints.map((j) => ({ ...j, position: [...j.position] })) };
          state.character = { ...state.character, bones: res.joints.map((j) => j.name), jointCount: res.joints.length };
          rebindAutoRig(characterObj, res.joints, res.skinJoints, res.skinWeights);
        } else {
          // Imported rig: the existing applyRigToViewer path (app.js) is
          // used by the caller via api.rebindImported — Auto Rig rebinds
          // the imported bones the same way here.
          rebindAutoRig(characterObj, res.joints, res.skinJoints, res.skinWeights);
        }
        const m2 = measureTestRig(api.collectTestRigInput());
        const tr2 = scoreTestRig(m2);
        // Accept ONLY on the real re-measurement after rebind — the
        // autogen's own "after" score is measured on its internal skin and
        // can look better than the rebound skin really is (seen live on the
        // imported rig: after 74/14 but re-measured 71/10, worse than the
        // original 75/13 — the old code kept the worse rig).
        if (tr2.score > tr.score || m2.poseChecks.passed > m.poseChecks.passed) {
          state.autogen = res;
          state.testRig = tr2;
          state.poseChecks = m2.poseChecks;
          state.testRigUnmeasured = m2.unmeasured;
          state.testRigSkinSource = m2.skinSource;
          rec('autogen', 'Auto Gen', 'ok',
            `Auto Gen ${res.rounds.length} vòng: Test Rig ${res.before.score}→${res.after.score}/100, tư thế ${res.before.poses}→${res.after.poses}/14; đã bind lại xương + da theo rig mới (đo lại: ${tr2.score}/100, ${m2.poseChecks.passed}/14).`);
          report.autogen = { rounds: res.rounds.length, before: res.before, after: res.after, remeasured: { score: tr2.score, poses: m2.poseChecks.passed }, kept: true };
        } else {
          // Roll back to the pre-Auto Gen rig + skin, keep the original score.
          restoreSkinSnapshot(characterObj, preAutogenSkin);
          state.generatedRig = preAutogenSkin.generatedRig;
          state.autoRigBound = preAutogenSkin.autoRigBound;
          state.rigStatus = preAutogenSkin.rigStatus;
          state.rigUsable = preAutogenSkin.rigUsable;
          state.character = { ...state.character, bones: preAutogenSkin.characterBones, jointCount: preAutogenSkin.characterJointCount };
          state.testRig = tr;
          state.poseChecks = m.poseChecks;
          state.testRigUnmeasured = m.unmeasured;
          state.testRigSkinSource = m.skinSource;
          rec('autogen', 'Auto Gen', 'ok',
            `Auto Gen ${res.rounds.length} vòng: trên lý thuyết ${res.before.score}→${res.after.score}/100, tư thế ${res.before.poses}→${res.after.poses}/14, nhưng đo lại trên da thật sau khi bind lại thì kém hơn (${tr2.score}/100, ${m2.poseChecks.passed}/14) — đã giữ rig cũ (Test Rig ${tr.score}/100, ${m.poseChecks.passed}/14).`);
          report.autogen = { rounds: res.rounds.length, before: res.before, after: res.after, remeasured: { score: tr2.score, poses: m2.poseChecks.passed }, kept: false, rolledBack: true };
        }
      } else {
        rec('autogen', 'Auto Gen', 'ok', `Auto Gen ${res.rounds.length} vòng không cải thiện — giữ rig cũ (Test Rig ${tr.score}/100, ${m.poseChecks.passed}/14).`);
        report.autogen = { rounds: res.rounds.length, improved: false };
      }
    } catch (e) {
      rec('autogen', 'Auto Gen', 'fail', `Auto Gen lỗi: ${e.message} — giữ rig hiện tại.`);
      report.autogen = { error: e.message };
    }
    await yieldUI();
  } else {
    rec('autogen', 'Auto Gen', 'skip', 'Test Rig đã đạt — không cần tạo lại rig.');
    report.autogen = { skipped: true };
  }

  // --- mapping 23 roles ---
  // BOSS1-SMOKE-FIX 2026-12-01: NEVER map over state.character.bones here
  // for a kept imported rig. "Tạo bộ xương & Skin" (app.js onGenerateRig)
  // replaces state.character.bones with the GENERATED names
  // ('UpperArm_R') while the live THREE skeleton is still the IMPORTED one
  // ('UpperArmR') — mapping over the stale list made smoke look up a bone
  // that does not exist ("bone UpperArm_R not found", UI showed '?').
  // The imported branch collected the TRUE bound names in `joints`
  // (from the live skeleton); map over those. state.character.bones is
  // repaired to the same true list just below.
  const bones = state.generatedRig
    ? state.generatedRig.joints.map((j) => j.name)
    : (joints && joints.length ? joints.map((j) => j.name) : state.character.bones);
  const mapping = autoMap(bones);
  state.mapping = mapping;
  state.mappingComplete = mapping.ready;
  state.character = { ...state.character, bones, jointCount: bones.length, skinnedMeshes: Math.max(state.character.skinnedMeshes || 0, keptRig ? state.character.skinnedMeshes : 1) };
  state.rigUsable = true;
  state.rigStatus = 'RIGGED_NEEDS_MAPPING';
  rec('mapping', 'Mapping 23 vai trò', mapping.ready ? 'ok' : 'run', mapping.summary + (mapping.ready ? '' : ' — cần sửa tay vài vai trò.'));
  report.mapping = { mapped: mapping.mapped, total: mapping.total, coverage: mapping.coverage };
  await yieldUI();

  // --- smoke play: clip peak moves the mesh ---
  let smoke = { maxDisp: 0, meanDisp: 0, affected: 0, sampled: 0, bone: null, peak: 0 };
  try {
    const clip = getClip('basic-states-12', 'basic_wave');
    if (!clip) throw new Error('Không tìm thấy clip basic_wave trong pack basic-states-12 — kiểm thử Wave không chạy được.');
    const procClip = generateProceduralClip(clip);
    smoke = measurePlaybackDisplacement(characterObj, procClip, mapping.map);
  } catch (e) {
    smoke = { ...smoke, error: e.message };
  }
  // BOSS1-SMOKE-FIX 2026-12-01: the step NEVER prints '?' and NEVER
  // concludes "mesh không cử động" when the measurement itself errored.
  // - smoke.error (thrown inside the try above) -> status 'fail' with the
  //   REAL error message, explicitly "not a verdict on the rig".
  // - no rotation track at all (bone null, peak 0, no error) -> 'skip',
  //   stated plainly, not a skin failure.
  // - measured -> real bone name + peak + displacement, no fallbacks.
  if (smoke.error) {
    rec('smoke', 'Phát thử clip', 'fail',
      `Kiểm thử Wave lỗi: ${smoke.error} — chưa kết luận được da có cử động hay không (lỗi ở phép kiểm, không phải ở rig).`);
  } else if (!smoke.bone || !smoke.peak) {
    rec('smoke', 'Phát thử clip', 'skip',
      'Clip Wave không có track xoay để đo — bỏ qua kiểm thử, không phải lỗi da.');
  } else {
    const smokeOk = smoke.maxDisp > 0.01;
    rec('smoke', 'Phát thử clip', smokeOk ? 'ok' : 'fail',
      `Clip Wave: xương ${smoke.bone} xoay tới ${smoke.peak.toFixed(0)}° — đỉnh mesh dịch tối đa ${smoke.maxDisp.toFixed(3)} m, ${smoke.affected}/${smoke.sampled} đỉnh cử động — ${smokeOk ? 'da cử động theo xương' : 'mesh không cử động'}.`);
  }
  report.smoke = smoke;
  await yieldUI();

  // --- done ---
  state.rigOverlayOn = true;
  viewer.setSkeletonVisible(true);
  rec('done', 'Hoàn tất', 'ok',
    `Auto Rig xong: ${bones.length} xương THREE thật đã bind, Test Rig ${state.testRig.score}/100, mapping ${mapping.summary}. Sẵn sàng chọn clip + Retarget.`);
  report.ok = true;
  report.bones = bones.length;
  return report;
}
