// mocap-ai-fixer-glb.js — xuất clip đã sửa ra GLB (helper riêng trang
// Mocap AI Fixer). GLB chứa skeleton dạng node (không có mesh) + 1
// AnimationClip: mỗi khớp là 1 node con với vị trí nghỉ = OFFSET BVH,
// keyframe xoay quaternion từng frame (Euler ZXY -> quat), root có thêm
// keyframe vị trí. Không bịa mesh: file GLB không chứa hình khối nhân vật.
// Dùng three + GLTFExporter qua importmap của trang (CDN, có mirror local
// khi kiểm thử). Trả về {blob, bytes, animations, nodes} sau khi tự kiểm
// lại bằng GLTFLoader (đếm node/animation trong file vừa xuất).
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { eulerZXYToQuat } from './mocap-ai-fixer.js';

export async function exportClipToGLB(clip, { name = 'fixed' } = {}) {
  const joints = clip.joints;
  const byName = new Map(joints.map((j) => [j.name, j]));
  const bones = new Map();
  const root = new THREE.Group();
  root.name = name;
  for (const j of joints) {
    const node = new THREE.Object3D();
    node.name = j.name;
    node.position.set(j.offset[0], j.offset[1], j.offset[2]);
    bones.set(j.name, node);
    if (j.parent && bones.has(j.parent)) bones.get(j.parent).add(node);
    else root.add(node);
  }
  const rootJoint = joints.find((j) => !j.parent) || joints[0];
  const rootNode = bones.get(rootJoint.name);
  const times = clip.frames.map((_, i) => i * clip.frameTime);
  const tracks = [];
  for (const j of joints) {
    const values = [];
    for (const f of clip.frames) {
      const q = eulerZXYToQuat(f.euler[j.name] || [0, 0, 0]);
      values.push(q[0], q[1], q[2], q[3]);
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${j.name}.quaternion`, times, values));
  }
  const posValues = [];
  for (const f of clip.frames) posValues.push(f.rootPos[0], f.rootPos[1], f.rootPos[2]);
  tracks.push(new THREE.VectorKeyframeTrack(`${rootJoint.name}.position`, times, posValues));
  const anim = new THREE.AnimationClip(name, -1, tracks);
  const exporter = new GLTFExporter();
  const blob = await new Promise((resolve, reject) => {
    exporter.parse(root, (res) => resolve(new Blob([res], { type: 'model/gltf-binary' })),
      (err) => reject(err), { binary: true, animations: [anim] });
  });
  // Tự kiểm lại: parse GLB vừa xuất, đếm node + animation.
  const check = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      new GLTFLoader().parse(reader.result, '', (gltf) => {
        let nodes = 0;
        gltf.scene.traverse(() => { nodes++; });
        resolve({ nodes, animations: gltf.animations.length });
      }, (err) => reject(err));
    };
    reader.onerror = () => reject(new Error('không đọc được GLB vừa xuất'));
    reader.readAsArrayBuffer(blob);
  });
  return { blob, bytes: blob.size, ...check };
}
