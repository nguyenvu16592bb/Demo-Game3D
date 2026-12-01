// import.js — load GLB/FBX locally via FileReader (no server upload). Browser only.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
// BOSS1-DECODER-FIX (lỗi 12): GLB nén meshopt/Draco nhập thất bại vì GLTFLoader
// trần không có decoder nào ("setMeshoptDecoder must be called before loading
// compressed files"). MeshoptDecoder là module JS cùng bundle three; DRACOLoader
// tải wasm/js từ CDN three 0.160.0 (cùng version với import map của các trang).
// KTX2 texture: CHƯA hỗ trợ (không gắn KTX2Loader) — file dùng KTX2 vẫn lỗi.
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

// GLTFLoader dùng chung, cấu hình decoder MỘT lần trước mọi lần parse.
// (Không tạo loader mới mỗi lần nhập: DRACOLoader tạo worker pool riêng.)
let _gltfLoader = null;
export function getConfiguredGLTFLoader() {
  if (_gltfLoader) return _gltfLoader;
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const draco = new DRACOLoader();
  draco.setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/libs/draco/');
  loader.setDRACOLoader(draco);
  _gltfLoader = loader;
  return loader;
}

export async function loadCharacterFile(file) {
  const buf = await file.arrayBuffer();
  let obj, animations = [];
  if (/\.glb$/i.test(file.name) || /\.gltf$/i.test(file.name)) {
    const res = await getConfiguredGLTFLoader().parseAsync(buf, '');
    obj = res.scene;
    animations = res.animations || [];
  } else if (/\.fbx$/i.test(file.name)) {
    obj = new FBXLoader().parse(buf, '');
    animations = obj.animations || [];
  } else {
    throw new Error('Only .glb / .fbx are accepted (GLB · FBX · local files stay in your browser).');
  }
  obj.updateMatrixWorld(true);
  const stats = analyzeCharacter(obj, file);
  stats.animations = animations.map((a) => ({ name: a.name || '(unnamed)', duration: a.duration }));
  stats.originalFile = file;
  return { object: obj, stats, animations };
}

function analyzeCharacter(obj, file) {
  let meshes = 0, skinnedMeshes = 0, tris = 0, verts = 0;
  const bones = [];
  const positions = [];
  const positionsFull = [];
  obj.traverse((o) => {
    if (o.isMesh || o.isSkinnedMesh) {
      meshes++;
      if (o.isSkinnedMesh) skinnedMeshes++;
      const g = o.geometry;
      if (g) {
        const pos = g.attributes.position;
        if (pos) {
          verts += pos.count;
          tris += (g.index ? g.index.count : pos.count) / 3;
          const step = Math.max(1, Math.floor(pos.count / 4000));
          const v = new THREE.Vector3();
          for (let i = 0; i < pos.count; i++) {
            v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
            positionsFull.push([v.x, v.y, v.z]);
            if (i % step === 0) positions.push([v.x, v.y, v.z]);
          }
        }
      }
    }
    if (o.isBone) bones.push(o.name);
  });
  const box = new THREE.Box3().setFromObject(obj);
  const size = box.getSize(new THREE.Vector3());
  const height = size.y || 1;
  return {
    name: file.name, size: file.size,
    meshes, skinnedMeshes,
    tris: Math.round(tris), verts,
    bones, jointCount: bones.length,
    height, feetMinY: box.min.y,
    positions, // sampled world positions (for Neck/Head geometry check)
    positionsFull, // ALL world positions — the neck check/fix MUST use these:
    // the ~4000-vert sample falsely refuses sparse crowns (measured on
    // nhanvat3_1: 13/1024 hidden-test failures sampled vs 4/1024 full).
    rigUsable: skinnedMeshes > 0 && bones.length >= 15,
  };
}
