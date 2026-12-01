// export-optimized.js — Xuất tối ưu (GLB + FBX nhẹ hơn, giữ chất lượng).
//
// Luồng: xuất bản ĐẦY ĐỦ trước để lấy bytesBefore thật → tối ưu clip
// (dropConstantTracks + reduceKeyframes RDP + quantizeClip) → tối ưu mesh
// trên BẢN SAO của scene (không bao giờ sửa scene gốc) → đo Test Rig
// trước/sau → xuất bản tối ưu → CỔNG CHẤT LƯỢNG: rớt cổng thì trả lại
// blob đầy đủ + report.fallback, KHÔNG bao giờ giảm chất lượng trong im lặng.
//
// API:
//   exportOptimized({ scene, procClips, roleBoneMap, format, options,
//                     onProgress, signal })
//     format: 'glb' | 'fbx' (mặc định 'glb').
//     options: { rotTolDeg (0.5), maxDeviationDeg (0.6), textureTarget (512),
//                downscaleTexture (true),
//                exportGLB / exportFBX — exporter chèn vào (test seam;
//                mặc định dùng js/export.js / js/export-fbx.js) }.
//     onProgress(frac 0..1, label). signal: AbortSignal → throw Error('cancelled').
//     → Promise<{ blob, filename, report }>
//   buildOptimizedClips(procClips, opts) → { clips, keysBefore, keysAfter,
//     maxDeviationDeg } (pure, không THREE, không DOM).
//   measureDeviationDeg(origClips, optClips, samplesPerClip=30) → số độ lớn
//     nhất (pure).
//   verifyGLBQuantization(arrayBuffer) → kiểm accessor POSITION/NORMAL/
//     TEXCOORD_0 trong GLB đã xuất (pure).
//   optimizeSceneMeshes(scene, opts) → stats (sửa scene truyền vào IN PLACE
//     — exportOptimized luôn truyền bản sao; đừng gọi trực tiếp lên scene gốc).
//   collectTestRigInput(scene, roleBoneMap) → input cho measureTestRigAsync
//     (theo đúng mẫu js/app.js collectTestRigInput).
//
// GIỚI HẠN THẬT (ghi rõ, không phóng đại):
//   * POSITION KHÔNG lượng tử hoá thành Uint16 normalized: accessor
//     normalized trong glTF giải mã về [0,1] (unsigned) / [-1,1] (signed),
//     không có tỉ lệ/offset riêng cho từng accessor nếu không có
//     KHR_mesh_quantization (three không xuất extension này) — lượng tử hoá
//     position như vậy sẽ BIẾN DẠNG toạ độ. Chỉ NORMAL → Int16 normalized
//     (giải mã đúng [-1,1]) và UV → Uint16 normalized (chỉ khi mọi giá trị
//     trong [0,1], giải mã đúng [0,1]) được lượng tử hoá; position giữ
//     Float32. verifyGLBQuantization kiểm lại đúng điều này trên file xuất ra.
//   * FBX v1 (js/export-fbx.js) chưa nhúng texture: bước texture là no-op,
//     ghi rõ lý do trong report.textureNote.
//   * Texture downscale cần canvas 2D (trình duyệt). Dưới Node bước này bỏ
//     qua, report.textureDownscaled=false + lý do.
//   * Test Rig chỉ đo được khi scene có SkinnedMesh + skeleton thật (cần
//     jointPositions). Không đo được → testRigBefore/testRigAfter=null +
//     testRigReason='not-measurable-here', cổng chỉ dùng độ lệch clip.
//   * GLTFExporter (three r160) ở chế độ binary dùng FileReader — trình
//     duyệt có sẵn; test Node cần polyfill nhỏ (xem test/test-export-optimized.js).
//   * Bỏ xương: CHỈ xương lá, 0 weight VÀ không có trong clip nào VÀ không
//     phải tổ tiên của xương đang dùng. Xương không phải lá / xương tổ tiên
//     được giữ lại và ghi vào stats.skippedBones (an toàn hơn là bỏ nhầm).
//
// Data model clip (giống js/export.js): procClip = { name, duration, fps?,
//   tracks: [{ bone: roleKey ('hips'/'armL'/...), axis: 'x'|'y'|'z',
//              unit: 'deg' | 'm', times, values (1 số/key) }] }.
// Tối ưu clip chuyển sang data model của js/model-optimizer-anim.js
// ({bone, axis:'rotation'|'translation', unit:'deg'|'m', times, values
// phẳng 3 số/key}) rồi chuyển ngược về đúng dạng proc — export.js /
// export-fbx.js nhận lại nguyên dạng, không cần sửa exporter.

import * as THREE from 'three';
import { exportCharacterGLB } from './export.js';
import {
  dropConstantTracks, reduceKeyframes, quantizeClip,
} from './model-optimizer-anim.js';
import {
  cleanupZeroWeights, findUnusedBones, downscaleTexture,
} from './model-optimizer-mesh.js';
import { measureTestRigAsync } from './testrig-measure.js';
import { scoreTestRig } from './testrig.js';
import { eulerToQuatXYZ, quatNormalize } from './clip-tracks.js';

// Ánh xạ role-key (procClip) -> role (roleBoneMap), copy đúng js/export.js.
const KEY_TO_ROLE = {
  hips: 'hips', spine: 'spine', armL: 'upperArmL', armR: 'upperArmR',
  legL: 'thighL', legR: 'thighR', head: 'head',
};

const TEXTURE_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap',
  'emissiveMap', 'aoMap', 'bumpMap', 'alphaMap', 'displacementMap', 'envMap'];

// ---------------------------------------------------------------------------
// Helpers thuần (clip)
// ---------------------------------------------------------------------------

function countProcKeys(procClips) {
  let n = 0;
  for (const pc of procClips || []) {
    for (const tr of pc.tracks || []) n += (tr.times || []).length;
  }
  return n;
}

// Nội suy tuyến tính 1 giá trị/key tại thời điểm t (clamp 2 đầu).
function sampleAxisLinear(track, t) {
  const { times, values } = track;
  if (!times.length) return 0;
  if (t <= times[0]) return values[0];
  if (t >= times[times.length - 1]) return values[values.length - 1];
  let lo = 0;
  while (lo < times.length - 2 && times[lo + 1] <= t) lo++;
  const span = times[lo + 1] - times[lo];
  const f = span > 0 ? (t - times[lo]) / span : 0;
  return values[lo] + (values[lo + 1] - values[lo]) * f;
}

function unionTimes(tracks) {
  const all = [];
  for (const tr of tracks) for (const t of tr.times) all.push(t);
  all.sort((a, b) => a - b);
  const out = [];
  for (const t of all) {
    if (!out.length || Math.abs(t - out[out.length - 1]) > 1e-9) out.push(t);
  }
  return out;
}

function groupByBone(tracks, unit) {
  const byBone = new Map();
  for (const tr of tracks || []) {
    if (!tr || !tr.bone || tr.unit !== unit) continue;
    if (!Array.isArray(tr.times) || !Array.isArray(tr.values) || !tr.times.length) continue;
    if (!['x', 'y', 'z'].includes(tr.axis)) continue;
    if (!byBone.has(tr.bone)) byBone.set(tr.bone, []);
    byBone.get(tr.bone).push(tr);
  }
  return byBone;
}

// procClip -> clip data model của model-optimizer-anim.js. Gộp các track
// 1-trục thành 1 track 3-component (rotation 'deg' / translation 'm').
function procClipToAnimClip(pc) {
  const tracks = [];
  for (const [bone, axes] of groupByBone(pc.tracks, 'deg')) {
    const times = unionTimes(axes);
    const values = [];
    for (const t of times) {
      for (const ax of ['x', 'y', 'z']) {
        const tr = axes.find((a) => a.axis === ax);
        values.push(tr ? sampleAxisLinear(tr, t) : 0);
      }
    }
    tracks.push({ bone, axis: 'rotation', unit: 'deg', times, values });
  }
  for (const [bone, axes] of groupByBone(pc.tracks, 'm')) {
    const times = unionTimes(axes);
    const values = [];
    for (const t of times) {
      for (const ax of ['x', 'y', 'z']) {
        const tr = axes.find((a) => a.axis === ax);
        values.push(tr ? sampleAxisLinear(tr, t) : 0);
      }
    }
    tracks.push({ bone, axis: 'translation', unit: 'm', times, values });
  }
  return { name: pc.name, duration: pc.duration, fps: pc.fps, tracks };
}

// Clip anim -> procClip: tách lại thành track 1-trục. Trục nào toàn 0
// (identity: xoay 0° / offset 0 m) thì BỎ — exporter coi trục thiếu là 0,
// nên pose không đổi mà keys giảm thật.
function animClipToProcClip(ac, origPc) {
  const tracks = [];
  for (const tr of ac.tracks || []) {
    if (tr.unit === 'quat') continue; // không xảy ra (chỉ build deg/m), bỏ cho an toàn
    const comps = 3;
    for (let c = 0; c < comps; c++) {
      const values = [];
      let allZero = true;
      for (let i = 0; i < tr.times.length; i++) {
        const v = tr.values[i * comps + c];
        values.push(v);
        if (Math.abs(v) > 1e-9) allZero = false;
      }
      if (allZero) continue;
      tracks.push({
        bone: tr.bone,
        axis: ['x', 'y', 'z'][c],
        unit: tr.axis === 'rotation' ? 'deg' : 'm',
        times: [...tr.times],
        values,
      });
    }
  }
  const out = { name: ac.name, duration: ac.duration, tracks };
  if (ac.fps != null) out.fps = ac.fps;
  if (origPc && typeof origPc.kind === 'string') out.kind = origPc.kind;
  return out;
}

function quatAngleDeg(a, b) {
  const q1 = quatNormalize(a), q2 = quatNormalize(b);
  let d = Math.abs(q1[0] * q2[0] + q1[1] * q2[1] + q1[2] * q2[2] + q1[3] * q2[3]);
  if (d > 1) d = 1;
  return (2 * Math.acos(d)) * (180 / Math.PI);
}

function sampleEulerDeg(tracks, bone, t) {
  const out = [0, 0, 0];
  for (const tr of tracks || []) {
    if (tr.bone !== bone || tr.unit !== 'deg') continue;
    const c = tr.axis === 'x' ? 0 : tr.axis === 'y' ? 1 : tr.axis === 'z' ? 2 : -1;
    if (c >= 0) out[c] = sampleAxisLinear(tr, t);
  }
  return out;
}

// Độ lệch góc lớn nhất giữa 2 bộ clip proc: sample đều mỗi clip, so góc
// quaternion từng xương. Clip giống hệt -> 0. Trả về số độ (number).
export function measureDeviationDeg(origClips, optClips, samplesPerClip = 30) {
  let maxDeg = 0;
  const optByName = new Map((optClips || []).map((c) => [c.name, c]));
  (origClips || []).forEach((orig, idx) => {
    const opt = optByName.get(orig.name) || optClips[idx] || { tracks: [] };
    const dur = Math.max(orig.duration || 0, opt.duration || 0);
    if (!(dur > 0)) return;
    const n = Math.max(1, Math.floor(samplesPerClip) || 30);
    const bones = new Set();
    for (const tr of [...(orig.tracks || []), ...(opt.tracks || [])]) {
      if (tr.unit === 'deg') bones.add(tr.bone);
    }
    for (let s = 0; s < n; s++) {
      const t = n === 1 ? 0 : (dur * s) / (n - 1);
      for (const bone of bones) {
        const eo = sampleEulerDeg(orig.tracks, bone, t);
        const oo = sampleEulerDeg(opt.tracks, bone, t);
        maxDeg = Math.max(maxDeg,
          quatAngleDeg(eulerToQuatXYZ(eo), eulerToQuatXYZ(oo)));
      }
    }
  });
  return maxDeg;
}

// Tối ưu clip: dropConstantTracks -> reduceKeyframes RDP -> quantizeClip.
// Không resample (ghi chú trong model-optimizer-anim.js: resample sau RDP
// có thể TĂNG keys vì lưới đều dày hơn các key thưa còn lại).
export function buildOptimizedClips(procClips, opts = {}) {
  const {
    rotTolDeg = 0.5, posTolMm = 1, rotBits = 16, posBits = 16,
  } = opts;
  const clips = (procClips || []).map((pc) => {
    const anim = procClipToAnimClip(pc);
    const dropped = dropConstantTracks(anim);
    const reduced = reduceKeyframes(dropped.clip, { rotTolDeg, posTolMm });
    const quantized = quantizeClip(reduced.clip, { rotBits, posBits });
    return animClipToProcClip(quantized.clip, pc);
  });
  return {
    clips,
    keysBefore: countProcKeys(procClips),
    keysAfter: countProcKeys(clips),
    maxDeviationDeg: measureDeviationDeg(procClips, clips, 30),
  };
}

// ---------------------------------------------------------------------------
// GLB: kiểm lượng tử hoá trên file đã xuất (pure)
// ---------------------------------------------------------------------------

export function verifyGLBQuantization(arrayBuffer) {
  const bytes = arrayBuffer instanceof Uint8Array
    ? arrayBuffer : new Uint8Array(arrayBuffer);
  if (bytes.length < 20) return { checked: false, note: 'buffer quá ngắn, không phải GLB' };
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== 0x46546C67) {
    return { checked: false, note: 'magic không phải glTF' };
  }
  const jsonLen = dv.getUint32(12, true);
  let gltf;
  try {
    gltf = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen)));
  } catch (e) {
    return { checked: false, note: `không parse được JSON chunk: ${e.message}` };
  }
  const accessors = gltf.accessors || [];
  const pick = (attrName) => {
    const out = [];
    for (const mesh of gltf.meshes || []) {
      for (const prim of mesh.primitives || []) {
        const idx = prim.attributes && prim.attributes[attrName];
        if (typeof idx === 'number' && accessors[idx]) {
          out.push({
            componentType: accessors[idx].componentType,
            normalized: !!accessors[idx].normalized,
          });
        }
      }
    }
    return out;
  };
  const positions = pick('POSITION');
  const normals = pick('NORMAL');
  const uvs = pick('TEXCOORD_0');
  const quantizedNormals = normals.length > 0
    && normals.every((a) => a.componentType === 5122 && a.normalized);
  const quantizedUVs = uvs.length > 0
    && uvs.every((a) => a.componentType === 5123 && a.normalized);
  const positionsFloat32 = positions.length > 0
    && positions.every((a) => a.componentType === 5126);
  return {
    checked: true,
    positions, normals, uvs,
    quantizedNormals, quantizedUVs, positionsFloat32,
    note: positionsFloat32
      ? 'POSITION giữ Float32 (đúng: lượng tử hoá position sang normalized int sẽ sai toạ độ khi không có KHR_mesh_quantization).'
      : 'POSITION KHÔNG còn Float32 — kiểm lại, có thể toạ độ đã sai!',
  };
}

// ---------------------------------------------------------------------------
// Mesh: dedupe / zero-weight / bỏ xương / lượng tử hoá (sửa IN PLACE)
// ---------------------------------------------------------------------------

function resolveRoleKeyToBone(roleKey, roleBoneMap) {
  const role = KEY_TO_ROLE[roleKey];
  if (!role) return null;
  const name = (roleBoneMap || {})[role];
  return typeof name === 'string' && name ? name : null;
}

// Dedupe đỉnh trùng KHỚP (position+normal+uv+skin+...): 2 đỉnh chỉ gộp khi
// MỌI attribute trùng nhau chính xác — gộp sai sẽ làm lệch skin/UV.
// Bỏ qua geometry interleaved hoặc có morph target (không đụng vào).
function dedupeGeometry(geometry) {
  const pos = geometry.attributes.position;
  if (!pos) return { verticesBefore: 0, verticesAfter: 0, skipped: 'no position' };
  if (geometry.morphAttributes && Object.keys(geometry.morphAttributes).length) {
    return { verticesBefore: pos.count, verticesAfter: pos.count, skipped: 'morph targets' };
  }
  const names = Object.keys(geometry.attributes);
  for (const name of names) {
    if (geometry.attributes[name].isInterleavedBufferAttribute) {
      return { verticesBefore: pos.count, verticesAfter: pos.count, skipped: 'interleaved' };
    }
  }
  const n = pos.count;
  const getters = names.map((name) => {
    const attr = geometry.attributes[name];
    return { name, attr, itemSize: attr.itemSize };
  });
  const keyOf = (vi) => {
    let k = '';
    for (const { attr, itemSize } of getters) {
      for (let c = 0; c < itemSize; c++) {
        const g = ['getX', 'getY', 'getZ', 'getW'][c];
        k += `${attr[g](vi)},`;
      }
      k += '|';
    }
    return k;
  };
  const remap = new Int32Array(n);
  const map = new Map();
  let newCount = 0;
  for (let vi = 0; vi < n; vi++) {
    const k = keyOf(vi);
    let idx = map.get(k);
    if (idx === undefined) { idx = newCount++; map.set(k, idx); }
    remap[vi] = idx;
  }
  if (newCount === n) {
    return { verticesBefore: n, verticesAfter: n, skipped: null };
  }
  for (const { name, attr, itemSize } of getters) {
    const Ctor = attr.array.constructor;
    const out = new Ctor(newCount * itemSize);
    for (let vi = 0; vi < n; vi++) {
      const dst = remap[vi] * itemSize;
      for (let c = 0; c < itemSize; c++) {
        const g = ['getX', 'getY', 'getZ', 'getW'][c];
        out[dst + c] = attr[g](vi);
      }
    }
    const replacement = new THREE.BufferAttribute(out, itemSize);
    replacement.normalized = !!attr.normalized;
    geometry.setAttribute(name, replacement);
  }
  const oldIndex = geometry.index;
  const triCount = oldIndex ? oldIndex.count : n;
  const IndexCtor = newCount < 65536 ? Uint16Array : Uint32Array;
  const newIndex = new IndexCtor(triCount);
  for (let i = 0; i < triCount; i++) {
    const src = oldIndex ? oldIndex.getX(i) : i;
    newIndex[i] = remap[src];
  }
  geometry.setIndex(new THREE.BufferAttribute(newIndex, 1));
  return { verticesBefore: n, verticesAfter: newCount, skipped: null };
}

function quantizeGeometryAttributes(geometry, stats) {
  // NORMAL: Float32 [-1,1] -> Int16 normalized (glTF giải mã đúng [-1,1]).
  const nor = geometry.attributes.normal;
  if (nor && nor.array.constructor === Float32Array) {
    const q = new Int16Array(nor.count * 3);
    for (let i = 0; i < nor.count * 3; i++) {
      const v = nor.array[i];
      q[i] = Math.round(Math.max(-1, Math.min(1, v)) * 32767);
    }
    geometry.setAttribute('normal', new THREE.Int16BufferAttribute(q, 3, true));
    stats.quantizedNormals += nor.count;
  }
  // UV: Float32 -> Uint16 normalized, CHỈ khi mọi giá trị trong [0,1]
  // (ngoài khoảng đó — tiling — lượng tử hoá sẽ cắt, nên giữ nguyên).
  const uv = geometry.attributes.uv;
  if (uv && uv.array.constructor === Float32Array) {
    let inRange = true;
    for (let i = 0; i < uv.count * 2; i++) {
      const v = uv.array[i];
      if (!(v >= 0 && v <= 1)) { inRange = false; break; }
    }
    if (inRange) {
      const q = new Uint16Array(uv.count * 2);
      for (let i = 0; i < uv.count * 2; i++) q[i] = Math.round(uv.array[i] * 65535);
      geometry.setAttribute('uv', new THREE.Uint16BufferAttribute(q, 2, true));
      stats.quantizedUVs += uv.count;
    } else {
      stats.skippedUVs.push('uv ngoài [0,1] (tiling?) — giữ Float32');
    }
  }
  // POSITION: cố ý KHÔNG lượng tử hoá (xem ghi chú đầu file).
}

function removeUnusedBones(scene, procClips, roleBoneMap, stats) {
  // Nhóm mesh theo skeleton (1 nhân vật thường chỉ có 1 skeleton).
  const groups = new Map();
  const sceneObjects = new Set();
  scene.traverse((o) => sceneObjects.add(o));
  scene.traverse((o) => {
    if (o.isSkinnedMesh && o.skeleton) {
      if (!groups.has(o.skeleton)) groups.set(o.skeleton, []);
      groups.get(o.skeleton).push(o);
    }
  });
  for (const [skeleton, meshes] of groups) {
    const boneNames = skeleton.bones.map((b) => b.name);
    // Skeleton mà xương không nằm trong scene thì KHÔNG đụng vào (không
    // map được xương clone — bỏ xương lúc này có thể gãy skeleton gốc).
    if (!skeleton.bones.every((b) => sceneObjects.has(b))) {
      stats.skippedBones.push({
        bone: '(skeleton)', reason: 'xương không nằm trong scene — không bỏ xương nào',
      });
      continue;
    }
    // (a) tổng skin weight từng xương (đo trên mọi mesh dùng skeleton này).
    const weightSums = new Array(boneNames.length).fill(0);
    for (const m of meshes) {
      const si = m.geometry.attributes.skinIndex;
      const sw = m.geometry.attributes.skinWeight;
      if (!si || !sw) continue;
      for (let v = 0; v < si.count; v++) {
        for (let s = 0; s < 4; s++) {
          const j = si.array[v * 4 + s];
          const w = sw.array[v * 4 + s];
          if (j >= 0 && j < boneNames.length && w > 0) weightSums[j] += w;
        }
      }
    }
    // (b) xương nào có trong clip nào (resolve role-key -> tên xương thật).
    const clipTracks = [];
    for (const pc of procClips || []) {
      for (const tr of pc.tracks || []) {
        const real = resolveRoleKeyToBone(tr.bone, roleBoneMap);
        if (real) clipTracks.push({ bone: real });
      }
    }
    const { unused } = findUnusedBones(
      boneNames, [{ tracks: clipTracks }], { weightSums });
    if (!unused.length) continue;
    // Cây cha trong skeleton (đi lên tới khi gặp xương trong skeleton).
    const parentIdx = new Map();
    skeleton.bones.forEach((b, i) => {
      let p = b.parent;
      while (p && !skeleton.bones.includes(p)) p = p.parent;
      parentIdx.set(i, p ? skeleton.bones.indexOf(p) : -1);
    });
    const usedIdx = new Set(
      boneNames.map((_, i) => i).filter((i) => !unused.some((u) => u.index === i)));
    const isAncestorOfUsed = (i) => {
      for (const u of usedIdx) {
        let cur = parentIdx.get(u);
        while (cur >= 0) {
          if (cur === i) return true;
          cur = parentIdx.get(cur);
        }
      }
      return false;
    };
    const isLeaf = (i) => !skeleton.bones.some((_, j) => parentIdx.get(j) === i);
    // Xử lý từng xương một (index dịch sau mỗi lần bỏ nên resolve lại
    // theo tên mỗi lần).
    for (const u of unused) {
      const idx = skeleton.bones.findIndex((b) => b.name === u.bone);
      if (idx < 0) continue;
      if (isAncestorOfUsed(idx)) {
        stats.skippedBones.push({ bone: u.bone, reason: 'tổ tiên của xương đang dùng' });
        continue;
      }
      if (!isLeaf(idx)) {
        stats.skippedBones.push({ bone: u.bone, reason: 'không phải xương lá (còn xương con)' });
        continue;
      }
      const bone = skeleton.bones[idx];
      if (bone.parent) bone.parent.remove(bone);
      const newBones = skeleton.bones.filter((_, i) => i !== idx);
      const newInverses = (skeleton.boneInverses
        && skeleton.boneInverses.length === skeleton.bones.length)
        ? skeleton.boneInverses.filter((_, i) => i !== idx) : [];
      // Remap skinIndex trên mọi mesh: slot trỏ xương đã bỏ (weight 0)
      // -> 0, slot sau nó -> trừ 1.
      for (const m of meshes) {
        const si = m.geometry.attributes.skinIndex;
        if (!si) continue;
        const arr = si.array;
        for (let k = 0; k < arr.length; k++) {
          if (arr[k] === idx) arr[k] = 0;
          else if (arr[k] > idx) arr[k] -= 1;
        }
        si.needsUpdate = true;
      }
      for (const m of meshes) m.skeleton = new THREE.Skeleton(newBones, newInverses);
      stats.droppedBones.push(u.bone);
    }
  }
}

// Tối ưu mesh trên scene truyền vào (IN PLACE — caller truyền bản sao).
// textures=false (đường FBX): bỏ qua texture, ghi rõ lý do.
export function optimizeSceneMeshes(scene, opts = {}) {
  const {
    procClips = [], roleBoneMap = {}, textureTarget = 512,
    downscaleTexture: wantDownscale = true, textures = true,
  } = opts;
  const stats = {
    verticesBefore: 0, verticesAfter: 0, dedupedVertices: 0,
    zeroWeightSlotsRemoved: 0, droppedBones: [], skippedBones: [],
    quantizedNormals: 0, quantizedUVs: 0, skippedUVs: [],
    texturesDownscaled: 0, textureDownscaled: false, textureNote: '',
  };
  scene.traverse((o) => {
    if ((o.isMesh || o.isSkinnedMesh) && o.geometry) {
      const d = dedupeGeometry(o.geometry);
      stats.verticesBefore += d.verticesBefore;
      stats.verticesAfter += d.verticesAfter;
      stats.dedupedVertices += d.verticesBefore - d.verticesAfter;
      // Zero-weight slots (chỉ khi có skeleton để audit).
      const si = o.geometry.attributes.skinIndex;
      const sw = o.geometry.attributes.skinWeight;
      if (o.isSkinnedMesh && si && sw && o.skeleton
        && o.skeleton.bones.length > 0 && o.skeleton.bones.length < 65536) {
        const res = cleanupZeroWeights({
          joints: si.array, weights: sw.array, jointCount: o.skeleton.bones.length,
        });
        if (res.removedSlots > 0) {
          // cleanupZeroWeights đánh dấu slot đã dọn bằng -1 (Int32);
          // slot đó luôn có weight 0 nên đổi về 0 là an toàn — Uint16
          // không chứa được -1 (-1 wrap thành 65535: joint index ngoài
          // khoảng, gãy skin khi xuất GLB).
          const jointsU16 = new Uint16Array(res.joints.length);
          for (let i = 0; i < res.joints.length; i++) {
            jointsU16[i] = res.joints[i] < 0 ? 0 : res.joints[i];
          }
          o.geometry.setAttribute('skinIndex',
            new THREE.Uint16BufferAttribute(jointsU16, 4));
          o.geometry.setAttribute('skinWeight',
            new THREE.Float32BufferAttribute(new Float32Array(res.weights), 4));
          stats.zeroWeightSlotsRemoved += res.removedSlots;
        }
      }
      quantizeGeometryAttributes(o.geometry, stats);
    }
  });
  removeUnusedBones(scene, procClips, roleBoneMap, stats);
  // Texture: browser-only (canvas). FBX v1: no-op có lý do.
  if (!textures) {
    stats.textureNote = 'FBX v1 chưa nhúng texture — bước texture là no-op.';
  } else if (!wantDownscale) {
    stats.textureNote = 'downscaleTexture=false — không chạm texture.';
  } else if (typeof document === 'undefined'
    || typeof document.createElement !== 'function') {
    stats.textureNote = 'Node: không có canvas — bỏ qua downscale texture (chỉ chạy trong trình duyệt).';
  } else {
    let examined = 0;
    scene.traverse((o) => {
      if (!o.material) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const mat of mats) {
        for (const slot of TEXTURE_SLOTS) {
          const tex = mat[slot];
          if (!tex || !tex.image) continue;
          const img = tex.image;
          if (typeof img.width !== 'number' || typeof img.height !== 'number') continue;
          examined++;
          if (Math.max(img.width, img.height) <= textureTarget) continue;
          try {
            const { canvas } = downscaleTexture(img, textureTarget);
            const next = tex.clone();
            next.image = canvas;
            next.needsUpdate = true;
            mat[slot] = next;
            stats.texturesDownscaled++;
          } catch (e) {
            stats.textureNote = `downscale texture lỗi ở slot ${slot}: ${e.message}`;
          }
        }
      }
    });
    stats.textureDownscaled = stats.texturesDownscaled > 0;
    if (!stats.textureNote) {
      stats.textureNote = stats.texturesDownscaled > 0
        ? `Đã downscale ${stats.texturesDownscaled} texture về cạnh dài ≤ ${textureTarget}px.`
        : `Không có texture nào vượt ${textureTarget}px (đã xét ${examined} texture).`;
    }
  }
  return stats;
}

// ---------------------------------------------------------------------------
// Test Rig: thu input từ scene (theo mẫu js/app.js collectTestRigInput)
// ---------------------------------------------------------------------------

export function collectTestRigInput(scene, roleBoneMap) {
  scene.updateMatrixWorld(true);
  const positions = [];
  const indices = [];
  const skinJoints = [];
  const skinWeights = [];
  let hasSkin = false;
  let vertBase = 0;
  let jointNames = [];
  const jointPositions = {};
  scene.traverse((o) => {
    if ((o.isMesh || o.isSkinnedMesh) && o.geometry) {
      const g = o.geometry;
      const pos = g.attributes.position;
      if (!pos) return;
      const e = o.matrixWorld.elements;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        positions.push(
          e[0] * x + e[4] * y + e[8] * z + e[12],
          e[1] * x + e[5] * y + e[9] * z + e[13],
          e[2] * x + e[6] * y + e[10] * z + e[14]);
      }
      if (g.index) {
        for (let i = 0; i < g.index.count; i++) indices.push(vertBase + g.index.getX(i));
      } else {
        for (let i = 0; i < pos.count; i++) indices.push(vertBase + i);
      }
      const si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
      if (o.isSkinnedMesh && si && sw) {
        hasSkin = true;
        for (let i = 0; i < pos.count; i++) {
          skinJoints.push(si.getX(i), si.getY(i), si.getZ(i), si.getW(i));
          skinWeights.push(sw.getX(i), sw.getY(i), sw.getZ(i), sw.getW(i));
        }
      } else {
        for (let i = 0; i < pos.count; i++) {
          skinJoints.push(0, 0, 0, 0); skinWeights.push(0, 0, 0, 0);
        }
      }
      vertBase += pos.count;
      if (o.isSkinnedMesh && o.skeleton && !jointNames.length) {
        jointNames = o.skeleton.bones.map((b) => b.name);
        for (const b of o.skeleton.bones) {
          const me = b.matrixWorld.elements;
          jointPositions[b.name] = [me[12], me[13], me[14]];
        }
      }
    }
  });
  return {
    positions,
    indices: indices.length ? indices : null,
    skinJoints: hasSkin ? skinJoints : null,
    skinWeights: hasSkin ? skinWeights : null,
    jointNames, jointPositions,
    segments: null,
    mapping: roleBoneMap || null,
  };
}

// Đo điểm Test Rig (0..100) trên 1 scene; không đo được -> {score:null}.
// Không bao giờ throw trừ khi bị cancel (lỗi đo khác được nuốt thành null).
async function measureRigScore(scene, roleBoneMap, signal) {
  const input = collectTestRigInput(scene, roleBoneMap);
  if (!input.positions.length || input.positions.length < 180
    || !Object.keys(input.jointPositions).length) {
    return {
      score: null,
      reason: 'not-measurable-here',
      detail: !input.positions.length
        ? 'scene không có mesh/đỉnh nào'
        : input.positions.length < 180
          ? `chỉ ${Math.floor(input.positions.length / 3)} đỉnh (< 60)`
          : 'không có skeleton/khớp nào để đo (cần SkinnedMesh + skeleton thật)',
    };
  }
  try {
    const m = await measureTestRigAsync(input, { signal });
    const s = scoreTestRig(m);
    return {
      score: s.score, reason: null,
      detail: `score ${s.score}/100, skin=${m.skinSource || 'không có'}`
        + (m.unmeasured && m.unmeasured.length ? `, chưa đo: ${m.unmeasured.join('; ')}` : ''),
    };
  } catch (e) {
    if (e && e.message === 'cancelled') throw e;
    return { score: null, reason: 'not-measurable-here', detail: `lỗi đo: ${e && e.message ? e.message : e}` };
  }
}

// ---------------------------------------------------------------------------
// Clone scene để tối ưu (không sửa scene gốc)
// ---------------------------------------------------------------------------

function cloneSceneForOptimize(scene) {
  const clone = scene.clone(true);
  // THREE's SkinnedMesh.copy CHIA SẺ skeleton với bản gốc
  // (skeleton.bones vẫn trỏ xương GỐC) — rebind từng SkinnedMesh clone
  // về các xương nằm trong cây clone, kèm geometry/material riêng.
  const origList = [];
  const cloneList = [];
  scene.traverse((o) => origList.push(o));
  clone.traverse((o) => cloneList.push(o));
  const origToClone = new Map();
  origList.forEach((o, i) => origToClone.set(o, cloneList[i]));
  clone.updateMatrixWorld(true);
  clone.traverse((o) => {
    if (o.isMesh || o.isSkinnedMesh) {
      o.geometry = o.geometry.clone();
      if (o.material) {
        o.material = Array.isArray(o.material)
          ? o.material.map((m) => m.clone()) : o.material.clone();
      }
    }
    if (o.isSkinnedMesh && o.skeleton) {
      const bones = o.skeleton.bones.map((b) => origToClone.get(b)).filter(Boolean);
      const inverses = (o.skeleton.boneInverses
        && o.skeleton.boneInverses.length === o.skeleton.bones.length)
        ? o.skeleton.boneInverses.slice() : [];
      if (bones.length === o.skeleton.bones.length) {
        o.skeleton = new THREE.Skeleton(bones, inverses);
      }
    }
  });
  clone.updateMatrixWorld(true);
  return clone;
}

// ---------------------------------------------------------------------------
// Entry chính
// ---------------------------------------------------------------------------

function toBlob(result) {
  if (typeof Blob !== 'undefined' && result instanceof Blob) return result;
  if (result instanceof ArrayBuffer || ArrayBuffer.isView(result)) {
    return new Blob([result]);
  }
  throw new Error(`exportOptimized: exporter không trả Blob (nhận ${typeof result})`);
}

export async function exportOptimized({
  scene, procClips, roleBoneMap, format = 'glb', options = {},
  onProgress, signal,
} = {}) {
  const opts = {
    rotTolDeg: 0.5, maxDeviationDeg: 0.6, textureTarget: 512,
    downscaleTexture: true, ...options,
  };
  const steps = [];
  const progress = (frac, label) => {
    if (typeof onProgress === 'function') {
      try { onProgress(frac, label); } catch (e) { /* progress không được phá export */ }
    }
  };
  const checkAbort = () => {
    if (signal && signal.aborted) throw new Error('cancelled');
    if (signal && typeof signal.throwIfAborted === 'function') signal.throwIfAborted();
  };
  const timed = async (name, fn) => {
    const start = Date.now();
    const out = await fn();
    const entry = { name, ms: Date.now() - start };
    if (out && out.detail) entry.detail = out.detail;
    steps.push(entry);
    return out;
  };

  if (!scene) throw new Error('exportOptimized: cần scene');
  if (!Array.isArray(procClips)) throw new Error('exportOptimized: procClips phải là mảng');
  const fmt = format === 'fbx' ? 'fbx' : 'glb';
  checkAbort();

  // Resolve exporter: GLB có sẵn; FBX import động (file có thể chưa có —
  // builder khác đang viết; thiếu thì báo rõ thay vì fail khó hiểu).
  const exportGLB = opts.exportGLB || exportCharacterGLB;
  let exportFBX = opts.exportFBX || null;
  if (fmt === 'fbx' && !exportFBX) {
    let mod = null;
    try {
      mod = await import('./export-fbx.js');
    } catch (e) {
      throw new Error(`exportOptimized: js/export-fbx.js chưa có — không xuất được FBX (${e && e.message ? e.message : e})`);
    }
    exportFBX = mod.exportCharacterFBX;
    if (typeof exportFBX !== 'function') {
      throw new Error('exportOptimized: export-fbx.js không export exportCharacterFBX');
    }
  }
  const doExport = fmt === 'glb' ? exportGLB : exportFBX;

  // (a) Xuất bản ĐẦY ĐỦ trước — bytesBefore là số thật, không ước tính.
  progress(0.02, 'Xuất bản đầy đủ…');
  const full = await timed('full-export', async () => {
    const blob = toBlob(await doExport(scene, procClips, roleBoneMap || {},
      fmt === 'fbx' ? {} : undefined));
    return { blob, detail: `${blob.size} B` };
  });
  const bytesBefore = full.blob.size;
  checkAbort();

  // (b) Tối ưu clip.
  progress(0.25, 'Tối ưu clip…');
  const clipRes = await timed('optimize-clips', async () => {
    const r = buildOptimizedClips(procClips, { rotTolDeg: opts.rotTolDeg });
    return {
      ...r,
      detail: `keys ${r.keysBefore} → ${r.keysAfter}, lệch tối đa ${r.maxDeviationDeg.toFixed(3)}°`,
    };
  });
  const optClips = clipRes.clips;
  const maxDeviationDeg = clipRes.maxDeviationDeg;

  // Test Rig TRƯỚC (scene gốc — chưa đụng vào).
  progress(0.45, 'Đo Test Rig (bản gốc)…');
  const rigBefore = await timed('testrig-before', async () => {
    const r = await measureRigScore(scene, roleBoneMap, signal);
    return { ...r, detail: r.score != null ? r.detail : `${r.reason}: ${r.detail}` };
  });
  checkAbort();

  // (c) Tối ưu mesh trên bản sao.
  progress(0.6, 'Tối ưu mesh…');
  const optScene = cloneSceneForOptimize(scene);
  const meshStats = await timed('optimize-mesh', async () => {
    const st = optimizeSceneMeshes(optScene, {
      procClips: optClips, roleBoneMap,
      textureTarget: opts.textureTarget,
      downscaleTexture: opts.downscaleTexture,
      textures: fmt === 'glb',
    });
    return {
      ...st,
      detail: `dedupe ${st.dedupedVertices} đỉnh, bỏ ${st.zeroWeightSlotsRemoved} slot weight 0,`
        + ` bỏ xương [${st.droppedBones.join(', ') || 'không có'}],`
        + ` lượng tử hoá normal ${st.quantizedNormals} đỉnh / uv ${st.quantizedUVs} đỉnh`,
    };
  });
  const textureDownscaled = fmt === 'glb' ? meshStats.texturesDownscaled > 0 : false;
  const textureNote = fmt === 'fbx'
    ? 'FBX v1 chưa nhúng texture — bước texture là no-op.'
    : meshStats.textureNote;
  checkAbort();

  // Test Rig SAU (scene tối ưu).
  progress(0.75, 'Đo Test Rig (bản tối ưu)…');
  const rigAfter = await timed('testrig-after', async () => {
    const r = await measureRigScore(optScene, roleBoneMap, signal);
    return { ...r, detail: r.score != null ? r.detail : `${r.reason}: ${r.detail}` };
  });
  checkAbort();

  // (d) Xuất bản tối ưu.
  progress(0.85, 'Xuất bản tối ưu…');
  const opt = await timed('optimized-export', async () => {
    const blob = toBlob(await doExport(optScene, optClips, roleBoneMap || {},
      fmt === 'fbx' ? {} : undefined));
    return { blob, detail: `${blob.size} B` };
  });
  const bytesAfterOpt = opt.blob.size;

  // Kiểm lại lượng tử hoá GLB trên file thật (chỉ khi dùng exporter thật).
  let quantization = { checked: false, note: 'chưa kiểm' };
  if (fmt === 'glb') {
    if (opts.exportGLB) {
      quantization = { checked: false, note: 'exporter stub — không kiểm được GLB thật' };
    } else {
      try {
        quantization = verifyGLBQuantization(await opt.blob.arrayBuffer());
      } catch (e) {
        quantization = { checked: false, note: `không đọc được GLB đã xuất: ${e.message}` };
      }
    }
  } else {
    quantization = { checked: false, note: 'FBX — không áp dụng kiểm lượng tử hoá GLB' };
  }

  // (e) CỔNG CHẤT LƯỢNG — rớt cổng thì trả lại bản đầy đủ.
  const reasons = [];
  if (maxDeviationDeg > opts.maxDeviationDeg) {
    reasons.push(`lệch tối đa ${maxDeviationDeg.toFixed(3)}° > ngưỡng ${opts.maxDeviationDeg}°`);
  }
  if (rigBefore.score != null && rigAfter.score != null
    && rigAfter.score < rigBefore.score - 5) {
    reasons.push(`Test Rig ${rigBefore.score} → ${rigAfter.score} (giảm > 5 điểm)`);
  }
  const savedPctRaw = bytesBefore > 0
    ? ((bytesBefore - bytesAfterOpt) / bytesBefore) * 100 : 0;
  let blob;
  let bytesAfter;
  let savedPct;
  let fallback = null;
  let note = '';
  if (reasons.length) {
    blob = full.blob;
    bytesAfter = bytesBefore;
    savedPct = 0;
    fallback = {
      reason: reasons.join('; '),
      maxDeviationDeg: +maxDeviationDeg.toFixed(4),
      testRigBefore: rigBefore.score,
      testRigAfter: rigAfter.score,
      attemptedBytesAfter: bytesAfterOpt,
      attemptedSavedPct: +savedPctRaw.toFixed(2),
    };
    note = 'Tối ưu rớt cổng chất lượng — trả lại bản đầy đủ, KHÔNG giảm chất lượng trong im lặng.';
  } else {
    blob = opt.blob;
    bytesAfter = bytesAfterOpt;
    savedPct = +savedPctRaw.toFixed(2);
    note = bytesAfter < bytesBefore
      ? `Đã tối ưu: giảm ${savedPct}% (${bytesBefore} → ${bytesAfter} B).`
      : 'Tối ưu xong nhưng không giảm được dung lượng — vẫn trả bản tối ưu (chất lượng trong ngưỡng).';
  }
  progress(1, 'Xong');

  const testRigMeasurable = rigBefore.score != null && rigAfter.score != null;
  const report = {
    format: fmt,
    bytesBefore,
    bytesAfter,
    savedPct,
    maxDeviationDeg: +maxDeviationDeg.toFixed(4),
    keysBefore: clipRes.keysBefore,
    keysAfter: clipRes.keysAfter,
    testRigBefore: rigBefore.score,
    testRigAfter: rigAfter.score,
    testRigReason: testRigMeasurable ? null : 'not-measurable-here',
    testRigNote: testRigMeasurable ? null : (rigBefore.detail || rigAfter.detail || null),
    textureDownscaled,
    textureNote,
    fallback,
    note,
    steps,
    quantization,
    droppedBones: meshStats.droppedBones,
    skippedBones: meshStats.skippedBones,
    mesh: {
      verticesBefore: meshStats.verticesBefore,
      verticesAfter: meshStats.verticesAfter,
      dedupedVertices: meshStats.dedupedVertices,
      zeroWeightSlotsRemoved: meshStats.zeroWeightSlotsRemoved,
      quantizedNormals: meshStats.quantizedNormals,
      quantizedUVs: meshStats.quantizedUVs,
    },
  };
  return { blob, filename: `character-optimized.${fmt}`, report };
}
