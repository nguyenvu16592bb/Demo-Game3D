// advanced-animation-rigbiendang.js — adapter Rigbiendang cho trang
// Advanced Animation (browser, dùng THREE + DOM qua S/viewer của trang).
// Tái dùng module có sẵn, không viết lại đo lường:
//   js/testrig-measure.js measureTestRig (+ js/advanced-animation-testrig.js)
//   js/neck-autofix.js checkNeckHeadGeometry
//   js/mapping.js autoMap
// Thu thập dữ liệu từ S.object / S.worldJoints của trang (giống mẫu
// tools/basicrig.html runTestRigFull/runNeckCheck): mesh lớn nhất,
// vị trí world, skin attributes thật (hoặc segments khi chưa có skin),
// jointPositions world từ S.worldJoints, mapping hiện tại của trang.
import * as THREE from 'three';
import { autoMap } from './mapping.js';
import { checkNeckHeadGeometry } from './neck-autofix.js';
import { runTestRigFromInput, runNeckCheckFromPositions } from './advanced-animation-testrig.js';

function largestMesh(S) {
  const meshes = [];
  if (S.object && S.object.traverse) {
    S.object.traverse((o) => { if (o && (o.isSkinnedMesh || o.isMesh)) meshes.push(o); });
  }
  meshes.sort((a, b) => (
    (b.geometry?.attributes?.position?.count || 0)
    - (a.geometry?.attributes?.position?.count || 0)));
  return meshes[0] || null;
}

function collectWorldPositions(S) {
  // Đỉnh mesh ở HỆ RIG (chân y=0, giữa x/z=0) cho Neck Check.
  const out = [];
  if (!S.object) return out;
  const v = new THREE.Vector3();
  S.object.updateMatrixWorld(true);
  S.object.traverse((o) => {
    if (!(o.isMesh || o.isSkinnedMesh) || !o.geometry?.attributes?.position) return;
    const p = o.geometry.attributes.position;
    const step = Math.max(1, Math.floor(p.count / 4000));
    for (let i = 0; i < p.count; i += step) {
      v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld);
      out.push([v.x - S.cx, v.y - S.feetY, v.z - S.cz]);
    }
  });
  return out;
}

function runTestRig(S) {
  if (!S.object || !S.worldJoints || !S.worldJoints.length) return null;
  const mesh = largestMesh(S);
  if (!mesh || !mesh.geometry?.attributes?.position) return null;
  const pos = mesh.geometry.attributes.position;
  const n = pos.count;
  const v = new THREE.Vector3();
  const positions = new Array(n * 3);
  mesh.updateMatrixWorld(true);
  for (let i = 0; i < n; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    positions[i * 3] = v.x; positions[i * 3 + 1] = v.y; positions[i * 3 + 2] = v.z;
  }
  const indices = mesh.geometry.index ? Array.from(mesh.geometry.index.array) : null;
  const si = mesh.geometry.attributes.skinIndex;
  const sw = mesh.geometry.attributes.skinWeight;
  const jointPositions = {};
  for (const j of S.worldJoints) jointPositions[j.name] = [...j.position];
  const jointNames = S.worldJoints.map((j) => j.name);
  let segments = null;
  if (!si || !sw) {
    // Chưa có skin thật (rig vừa bind bằng Bone Heat thì có; rig
    // generated chưa bind thì không) — đo bằng nearest-bone segments.
    const posByName = {};
    for (const j of S.worldJoints) posByName[j.name] = j.position;
    segments = S.worldJoints.filter((j) => j.parent && posByName[j.parent])
      .map((j) => ({ a: posByName[j.parent], b: j.position, joint: j.name }));
  }
  return runTestRigFromInput({
    positions, indices,
    skinJoints: si ? Array.from(si.array) : null,
    skinWeights: sw ? Array.from(sw.array) : null,
    jointNames, jointPositions, segments,
    height: S.height, feetMinY: S.feetY,
    mapping: S.mapping || null,
  });
}

function runNeckCheck(S) {
  if (!S.object || !S.height) return null;
  const rigPos = collectWorldPositions(S);
  if (!rigPos.length) return null;
  return runNeckCheckFromPositions(rigPos, S.height);
}

function runMapping(S) {
  if (S.mapping && typeof S.mapping === 'object') {
    const mapped = Object.values(S.mapping).filter(Boolean).length;
    if (mapped) return { mapped, total: 23, coverage: mapped / 23 };
  }
  const names = S.worldJoints ? S.worldJoints.map((j) => j.name) : [];
  if (!names.length) return null;
  return autoMap(names);
}

export function buildAdvanimRigbiendangAdapter(S, viewer) {
  const quatArr = (q) => [q.x, q.y, q.z, q.w];
  const bones = () => (S.bones && Object.keys(S.bones).length ? S.bones : (S.boneByName || {}));
  return {
    getPose: () => {
      const out = {};
      for (const [n, b] of Object.entries(bones())) if (b && b.quaternion) out[n] = quatArr(b.quaternion);
      return out;
    },
    getRestPose: () => {
      const out = {};
      if (viewer.restPose) {
        for (const [bone, v] of viewer.restPose.entries()) {
          if (bone && bone.name && v && v.quaternion) out[bone.name] = quatArr(v.quaternion);
        }
      }
      return out;
    },
    resetPose: () => viewer.resetPose(),
    setJointPose: (name, restValue) => {
      const b = bones()[name];
      if (!b) return false;
      if (Array.isArray(restValue) && restValue.length === 4) b.quaternion.set(restValue[0], restValue[1], restValue[2], restValue[3]);
      else if (Array.isArray(restValue) && restValue.length === 3) b.quaternion.setFromEuler(new THREE.Euler(restValue[0] * Math.PI / 180, restValue[1] * Math.PI / 180, restValue[2] * Math.PI / 180));
      else return false;
      return true;
    },
    runMapping: () => runMapping(S),
    runNeckCheck: () => runNeckCheck(S),
    runTestRig: () => runTestRig(S),
    getForm: () => (S.rig && (S.rig.profile || S.rig.label)) || null,
    onAutoGenChange: (enabled) => { window.__rigbiendangAutoGen = enabled; },
  };
}
