// videomocap-presets-glb.js — xuất clip preset ra GLB (helper riêng trang
// Video Mocap Presets). GLB chứa skeleton rút gọn 7 khớp dạng node (không
// có mesh) + 1 AnimationClip: xoay từng khớp lấy từ role tracks của clip
// (Euler XYZ độ — đúng quy ước js/mediapipe-map.js / js/clip-tracks.js),
// root có thêm keyframe vị trí (vị trí nghỉ + hips bob). Tự kiểm lại bằng
// GLTFLoader (đếm node/animation trong file vừa xuất).
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { eulerToQuatXYZ } from './clip-tracks.js';

const KEY_TO_BONE = { hips: 'Hips', spine: 'Spine', armL: 'LeftArm', armR: 'RightArm', legL: 'LeftLeg', legR: 'RightLeg', head: 'Head' };

export async function exportPresetClipToGLB(clip, skeleton, { name = 'preset-clip' } = {}) {
  const nodes = new Map();
  const root = new THREE.Group();
  root.name = name;
  for (const j of skeleton) {
    const node = new THREE.Object3D();
    node.name = j.name;
    node.position.set(j.position[0], j.position[1], j.position[2]);
    nodes.set(j.name, node);
    if (j.parent && nodes.has(j.parent)) nodes.get(j.parent).add(node);
    else root.add(node);
  }
  const trackByKey = new Map();
  for (const tr of clip.tracks) trackByKey.set(`${tr.bone}.${tr.axis}.${tr.unit || 'deg'}`, tr);
  const sample = (tr, t) => {
    if (!tr) return 0;
    const { times, values } = tr;
    if (t <= times[0]) return values[0];
    if (t >= times[times.length - 1]) return values[values.length - 1];
    let i = 0;
    while (i < times.length - 2 && times[i + 1] < t) i++;
    const u = (t - times[i]) / (times[i + 1] - times[i] || 1);
    return values[i] + (values[i + 1] - values[i]) * u;
  };
  const n = clip.frames || 0;
  const fps = clip.fps || 24;
  const times = Array.from({ length: n }, (_, i) => i / fps);
  const tracks = [];
  for (const [key, boneName] of Object.entries(KEY_TO_BONE)) {
    const tx = trackByKey.get(`${key}.x.deg`), ty = trackByKey.get(`${key}.y.deg`), tz = trackByKey.get(`${key}.z.deg`);
    if (!tx && !ty && !tz) continue;
    const values = [];
    for (const t of times) {
      const q = eulerToQuatXYZ([sample(tx, t), sample(ty, t), sample(tz, t)]);
      values.push(q[0], q[1], q[2], q[3]);
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${boneName}.quaternion`, times, values));
  }
  // Root position: vị trí nghỉ Hips + hips bob (track 'm', không lẫn với
  // track xoay hips.y đơn vị 'deg').
  const bob = trackByKey.get('hips.y.m');
  const hipsRest = skeleton.find((j) => j.name === 'Hips').position;
  const posValues = [];
  for (const t of times) posValues.push(hipsRest[0], hipsRest[1] + sample(bob, t), hipsRest[2]);
  tracks.push(new THREE.VectorKeyframeTrack('Hips.position', times, posValues));
  const anim = new THREE.AnimationClip(name, -1, tracks);
  const exporter = new GLTFExporter();
  const blob = await new Promise((resolve, reject) => {
    exporter.parse(root, (res) => resolve(new Blob([res], { type: 'model/gltf-binary' })),
      (err) => reject(err), { binary: true, animations: [anim] });
  });
  const check = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      new GLTFLoader().parse(reader.result, '', (gltf) => {
        let nodeCount = 0;
        gltf.scene.traverse(() => { nodeCount++; });
        resolve({ nodes: nodeCount, animations: gltf.animations.length });
      }, (err) => reject(err));
    };
    reader.onerror = () => reject(new Error('không đọc được GLB vừa xuất'));
    reader.readAsArrayBuffer(blob);
  });
  return { blob, bytes: blob.size, ...check };
}
