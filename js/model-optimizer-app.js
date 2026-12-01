// model-optimizer-app.js — Model Optimizer (browser UI; pure helpers
// below run under plain Node and are unit-tested by test/test-round5c.js
// and test/test-model-optimizer-integration.js).
// Flow: 1. Import GLB/glTF/FBX/OBJ/STL · 2. Chọn mức tối ưu ·
// 3. Áp dụng tối ưu · 4. Xuất GLB. Mọi xử lý chạy local trong trình
// duyệt, không tải lên, không API key, không cloud.
//
// Tối ưu gồm: decimate (edge-collapse), gộp mesh (tùy chọn), quantize
// tọa độ (tùy chọn), prune mesh rỗng (tùy chọn) + (mở rộng b4, 2026-12-01):
// phân tích FBX (rig/clip/texture/chiều cao/đơn vị/scaleFix), bảng dung
// lượng từng phần, tối ưu animation (vòng AutoClaw đo lại + rollback),
// downscale texture, dọn skeleton (xương không dùng đã đo), kiểm biến
// dạng sau tối ưu, xuất GLB GIỮ RIG + CLIP (mặc định).
//
// GHI RÕ — decimation ở đây là edge-collapse gần đúng (js/lod.js: gộp
// cạnh ngắn nhất trước, không dùng quadric error metric), KHÔNG phải
// QuadriFlow / Quadric Edge Collapse chuyên nghiệp: chi tiết mỏng
// (ngón tay, viền áo choàng) có thể mềm đi nhanh hơn. Hãy so sánh
// Bản gốc / Đã tối ưu trong viewport trước khi xuất.
//
// THAY ĐỔI HÀNH VI (b4): trước đây file đã rig xuất thành GLB TĨNH
// (strip skin/xương). Từ bản này, mặc định file đã rig xuất GLB GIỮ RIG
// + CLIP; đường xuất tĩnh vẫn còn — bỏ chọn "Giữ rig + clip khi xuất GLB".
// Morph target không được giữ; file mesh-only xuất như cũ.
//
// GIỚI HẠN THẬT: không có encoder Draco/meshopt trong trình duyệt;
// trình duyệt KHÔNG xuất FBX trực tiếp — muốn FBX thì dùng script Blender
// 5.1 (nút "Tải script Blender 5.1", xem BLENDER_EXPORT_INTERFACE trong
// js/model-optimizer-fbx.js; CLI thật của script, không phải CLI cũ).
// Nhập file dùng js/import.js (loadCharacterFile) cho GLB/FBX — không tự
// viết loader, không sửa js/import.js. OBJ/STL giữ đường loader cũ.
import { decimate, estimateGLBSize } from './lod.js';
import { formatBytes, pctReduction, countTriangles } from './glb-converter-app.js';
import {
  analyzeFBX, estimateFBXPartSizes, blenderExportInterface, remapSkinIndices,
} from './model-optimizer-fbx.js';
import {
  optimizeClipAutoClaw, measureClip, DEFAULT_TOLERANCES, DEFAULT_GATES,
} from './model-optimizer-anim.js';
import {
  parseGLBPartSizes, findUnusedBones, cleanupZeroWeights,
  textureDownscalePlan, downscaleTexture, checkDeformationAfterOptimize,
} from './model-optimizer-mesh.js';

export { decimate, estimateGLBSize, formatBytes, pctReduction, countTriangles };
export { analyzeFBX, estimateFBXPartSizes, blenderExportInterface };
export { optimizeClipAutoClaw, measureClip };
export { parseGLBPartSizes, findUnusedBones, cleanupZeroWeights, textureDownscalePlan, downscaleTexture, checkDeformationAfterOptimize };
export const MAX_BYTES = 100 * 1024 * 1024;

// Gộp nhiều mesh phẳng thành 1 mesh: nối positions, dời indices theo
// offset đỉnh. Mesh không có indices được xem là non-indexed (tuần tự).
// normals/uvs chỉ gộp khi MỌI mesh đều có (không bịa dữ liệu thiếu).
// Số tam giác đích cho decimate: giữ `keep` phần số tam giác GỐC.
// BUG cũ (đã sửa ở vòng b4): tính từ positions.length/3 — với mesh KHÔNG
// có index (điển hình của FBX: mỗi tam giác 3 đỉnh riêng) thì đó là số
// ĐỈNH (150.000) chứ không phải số tam giác (50.000) → target 75.000 ≥
// 50.000 tri thật → decimate trả về nguyên bản, mesh FBX không giảm gì
// (probe boss1fbx: GLB xuất ra vẫn 150.000 đỉnh, 9,19 MB). Mesh có index:
// indices.length/3 = số tri; mesh không index: positions.length/9.
export function decimateTarget(input, keep) {
  const triCount = Math.floor(
    (input.indices ? input.indices.length : input.positions.length / 3) / 3);
  return { triCount, target: Math.max(4, Math.round(triCount * keep)) };
}

export function mergeMeshes(meshes) {
  let verts = 0, tris = 0;
  let hasN = meshes.length > 0, hasUV = meshes.length > 0;
  for (const m of meshes) {
    const n = Math.floor(m.positions.length / 3);
    verts += n;
    tris += Math.floor((m.indices ? m.indices.length : n) / 3);
    if (!m.normals) hasN = false;
    if (!m.uvs) hasUV = false;
  }
  const positions = new Float32Array(verts * 3);
  const indices = new Uint32Array(tris * 3);
  const normals = hasN ? new Float32Array(verts * 3) : null;
  const uvs = hasUV ? new Float32Array(verts * 2) : null;
  let vOff = 0, iOff = 0;
  for (const m of meshes) {
    const n = Math.floor(m.positions.length / 3);
    positions.set(m.positions.subarray(0, n * 3), vOff * 3);
    if (normals) normals.set(m.normals.subarray(0, n * 3), vOff * 3);
    if (uvs) uvs.set(m.uvs.subarray(0, n * 2), vOff * 2);
    const idx = m.indices;
    if (idx) {
      for (let i = 0; i < idx.length; i++) indices[iOff + i] = idx[i] + vOff;
      iOff += idx.length;
    } else {
      for (let i = 0; i < n; i++) indices[iOff + i] = vOff + i;
      iOff += n;
    }
    vOff += n;
  }
  return { name: 'merged', positions, indices, normals, uvs };
}

// Làm tròn tọa độ về `decimals` chữ số thập phân (quantize). decimals
// null/undefined = giữ nguyên (trả về bản sao).
export function quantizePositions(positions, decimals) {
  const out = new Float32Array(positions);
  if (decimals === null || decimals === undefined) return out;
  const f = 10 ** decimals;
  for (let i = 0; i < out.length; i++) out[i] = Math.round(out[i] * f) / f;
  return out;
}

// Thống kê trước/sau từ số tam giác + đỉnh + bytes ước tính.
export function optimizeStats(before, after) {
  return {
    trisBefore: before.tris, trisAfter: after.tris,
    vertsBefore: before.verts, vertsAfter: after.verts,
    bytesBefore: before.bytes, bytesAfter: after.bytes,
    trisReductionPct: pctReduction(before.tris, after.tris),
    bytesReductionPct: pctReduction(before.bytes, after.bytes),
  };
}

export function extOf(name) {
  const m = /\.([A-Za-z0-9]+)$/.exec(name || '');
  return m ? m[1].toLowerCase() : '';
}

// ---------- pure helpers (b4): THREE clip <-> anim data model ----------
// Track THREE: tên "Bone.quaternion" / "Bone.position" / "Bone.scale",
// times/values là mảng (Float32Array hoặc Array thường). Track morph
// ("...morphTargetInfluences[i]") bị BỎ (module anim không xử lý morph)
// và được đếm trong `skippedMorphTracks` để UI ghi rõ, không giấu.
export function threeClipToAnimClip(clip) {
  const tracks = [];
  let skippedMorphTracks = 0;
  let minGap = Infinity;
  let maxTime = 0;
  for (const t of (clip.tracks || [])) {
    const name = t.name || '';
    if (name.includes('morphTargetInfluences')) { skippedMorphTracks++; continue; }
    const dot = name.lastIndexOf('.');
    if (dot <= 0) continue;
    const bone = name.slice(0, dot);
    const prop = name.slice(dot + 1);
    let axis = null, unit = null;
    if (prop === 'quaternion') { axis = 'rotation'; unit = 'quat'; }
    else if (prop === 'position') { axis = 'translation'; unit = 'm'; }
    else if (prop === 'scale') { axis = 'scale'; unit = 'unitless'; }
    else continue; // property lạ — bỏ, không đoán
    const times = Array.from(t.times || []);
    const values = Array.from(t.values || []);
    for (let i = 1; i < times.length; i++) {
      const gap = times[i] - times[i - 1];
      if (gap > 0 && gap < minGap) minGap = gap;
    }
    if (times.length) maxTime = Math.max(maxTime, times[times.length - 1]);
    tracks.push({ bone, axis, unit, times, values });
  }
  const duration = typeof clip.duration === 'number' && clip.duration > 0
    ? clip.duration : maxTime;
  const fps = Number.isFinite(minGap) ? Math.round((1 / minGap) * 100) / 100 : null;
  return {
    name: clip.name || '(không tên)', duration, fps,
    tracks, skippedMorphTracks,
  };
}

// Ngược lại: clip anim thuần -> dữ liệu track để trình duyệt bọc thành
// THREE.KeyframeTrack (không import THREE ở đây để chạy được dưới Node).
// kind: 'quaternion' | 'vector'.
export function animClipToTrackData(clip) {
  return (clip.tracks || []).map((t) => {
    const prop = t.axis === 'rotation' ? 'quaternion'
      : t.axis === 'translation' ? 'position' : 'scale';
    return {
      name: `${t.bone}.${prop}`,
      kind: t.axis === 'rotation' ? 'quaternion' : 'vector',
      // Array.from (không spread): track thật có thể >100k giá trị.
      times: Array.from(t.times),
      values: Array.from(t.values),
    };
  });
}

// Mức tối ưu animation. balanced = đúng ngưỡng mặc định của module anim
// (xoay ≤0,5° / vị trí ≤1 mm / 24 fps / 16 bit).
export const ANIM_PRESETS = Object.freeze({
  light: Object.freeze({ rotTolDeg: 0.25, posTolMm: 0.5, targetFps: 30, rotBits: 16, posBits: 16 }),
  balanced: Object.freeze({ rotTolDeg: 0.5, posTolMm: 1, targetFps: 24, rotBits: 16, posBits: 16 }),
  strong: Object.freeze({ rotTolDeg: 1.0, posTolMm: 2, targetFps: 24, rotBits: 12, posBits: 12 }),
});
export function animPreset(id) {
  return ANIM_PRESETS[id] ? { ...ANIM_PRESETS[id] } : { ...ANIM_PRESETS.balanced };
}
export function animPresetDefaults() {
  return { ...DEFAULT_TOLERANCES, gates: { ...DEFAULT_GATES } };
}

// Skeleton info cho measureClip (FK cổ tay): đi trên object duck-typed.
// restOffset = vị trí local của xương (m), restRotation = quaternion local.
// wristBones: tên ngắn (sau ':' cuối) bỏ hậu tố .L/.R rồi kết thúc bằng
// 'hand'/'wrist' (Mixamo: mixamorig:LeftHand; boss1: Hand.L). Rig kiểu
// bone_0..bone_33 (nv2/nv3 v9) không đặt tên theo khớp nên wristBones rỗng
// -> wristTravelM = null (không bịa số, cổng cổ tay được bỏ qua).
export function buildSkeletonInfo(object) {
  const bones = [];
  const walk = (o, parentBone) => {
    const isBone = !!o.isBone;
    const cur = isBone ? (o.name || '') : parentBone;
    if (isBone) {
      const p = o.position || {};
      const q = o.quaternion || {};
      bones.push({
        name: o.name || '',
        parent: parentBone || null,
        restOffset: [
          typeof p.x === 'number' ? p.x : 0,
          typeof p.y === 'number' ? p.y : 0,
          typeof p.z === 'number' ? p.z : 0,
        ],
        restRotation: [
          typeof q.x === 'number' ? q.x : 0,
          typeof q.y === 'number' ? q.y : 0,
          typeof q.z === 'number' ? q.z : 0,
          typeof q.w === 'number' ? q.w : 1,
        ],
      });
    }
    for (const c of (o.children || [])) walk(c, cur);
  };
  if (object) {
    if (typeof object.traverse === 'function') {
      // traverse không cho biết cha là xương nào — dùng parent thật.
      const parentBoneOf = (o) => {
        let p = o.parent || null;
        while (p && !p.isBone) p = p.parent || null;
        return p ? (p.name || '') : null;
      };
      object.traverse((o) => {
        if (!o.isBone) return;
        const p = o.position || {};
        const q = o.quaternion || {};
        bones.push({
          name: o.name || '',
          parent: parentBoneOf(o),
          restOffset: [
            typeof p.x === 'number' ? p.x : 0,
            typeof p.y === 'number' ? p.y : 0,
            typeof p.z === 'number' ? p.z : 0,
          ],
          restRotation: [
            typeof q.x === 'number' ? q.x : 0,
            typeof q.y === 'number' ? q.y : 0,
            typeof q.z === 'number' ? q.z : 0,
            typeof q.w === 'number' ? q.w : 1,
          ],
        });
      });
    } else {
      walk(object, null);
    }
  }
  const wristBones = [];
  for (const b of bones) {
    // GLTFLoader/FBXLoader sanitize tên node lúc nạp ('Hand.L' -> 'HandL',
    // 'mixamorig:LeftHand' -> 'mixamorigLeftHand') nên hậu tố phía có thể
    // là '.L'/'.R' hoặc 'L'/'R' dính liền — bỏ cả hai dạng rồi mới so.
    const short = b.name.slice(b.name.lastIndexOf(':') + 1)
      .replace(/[_\.\- ]?[LR]$/i, '').toLowerCase();
    if ((short.endsWith('hand') || short.endsWith('wrist')) && !wristBones.includes(b.name)) {
      wristBones.push(b.name);
    }
  }
  const rootBone = bones.length ? bones[0].name : null;
  return { bones, wristBones, rootBone };
}

// Gỡ node xương khỏi cây, gắn con của xương bị gỡ lên tổ tiên còn sống
// gần nhất, GIỮ NGUYÊN tư thế thế giới (Object3D.attach). BẮT BUỘC vì
// findUnusedBones chỉ kiểm "không track + weight ~ 0" — một xương không
// dùng vẫn có thể là TỔ TIÊN của xương đang dùng (vd X-Bot: mixamorigSpine
// không track/không weight nhưng là cha của Spine1 + tay). Bản cũ gỡ thẳng
// node (o.parent.remove(o)) làm con bị rời khỏi scene graph: GLTFExporter
// ghi joint null cho xương rời cây, file xuất ra lỗi (GLTFLoader nạp lại
// crash ở _markDefs: isBone trên node undefined) — cổng verify đã bắt
// được ở probe X-Bot. Xử lý sâu trước (con trước, cha sau) để tổ tiên
// tìm được luôn là node còn sống. Trả về tên đã gỡ theo thứ tự xử lý.
// Duck-typed: chỉ cần traverse/attach/remove/parent/children/isBone/name.
export function reparentRemovedBones(target, removedNames) {
  const removedSet = new Set(removedNames || []);
  if (!target || !removedSet.size) return [];
  const toRemove = [];
  target.traverse((o) => { if (o.isBone && removedSet.has(o.name)) toRemove.push(o); });
  const depth = (o) => {
    let d = 0;
    let p = o.parent;
    while (p) { d++; p = p.parent; }
    return d;
  };
  toRemove.sort((a, b) => depth(b) - depth(a));
  const removed = [];
  for (const o of toRemove) {
    let anchor = o.parent;
    while (anchor && anchor.isBone && removedSet.has(anchor.name)) anchor = anchor.parent;
    if (!anchor) anchor = target;
    for (const child of [...(o.children || [])]) anchor.attach(child);
    removed.push(o.name);
    if (o.parent) o.parent.remove(o);
  }
  return removed;
}

// Texture có dữ liệu ảnh hợp lệ để GLTFExporter ghi được không. File FBX
// thường tham chiếu texture trong thư mục .fbm kèm theo — khi user chỉ tải
// lên 1 file .fbx, loader tạo texture với image rỗng (0×0 / chưa tải xong)
// và GLTFExporter throw "No valid image data found" làm xuất thất bại.
// Những texture này phải được gỡ khỏi material trước khi xuất (xem
// dropInvalidTextures), rồi trả lại cho viewport sau khi xuất xong.
export function isValidTextureImage(tex) {
  if (!tex) return false;
  const img = tex.image;
  if (!img) return false;
  if (typeof img.width === 'number' && typeof img.height === 'number') {
    if (img.width === 0 || img.height === 0) return false;
  }
  if (img.complete === false) return false;
  if (typeof img.naturalWidth === 'number' && img.naturalWidth === 0) return false;
  return true;
}
const TEXTURE_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'bumpMap', 'displacementMap', 'alphaMap'];
// Gỡ texture không có dữ liệu ảnh khỏi mọi material (trả về danh sách đã
// gỡ để restoreInvalidTextures trả lại sau khi xuất — viewport không mất
// texture). Duck-typed: chỉ cần traverse + isMesh/isSkinnedMesh + material.
export function dropInvalidTextures(object) {
  const dropped = [];
  if (!object || typeof object.traverse !== 'function') return dropped;
  object.traverse((o) => {
    if (!o.isMesh && !o.isSkinnedMesh) return;
    const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
    for (const m of mats) {
      for (const slot of TEXTURE_SLOTS) {
        const tex = m[slot];
        if (tex && !isValidTextureImage(tex)) {
          dropped.push({ material: m, slot, texture: tex, name: tex.name || slot });
          m[slot] = null;
        }
      }
    }
  });
  return dropped;
}
export function restoreInvalidTextures(dropped) {
  for (const d of dropped || []) { if (d.material) d.material[d.slot] = d.texture; }
}

// Tên xương theo THỨ TỰ SKELETON (skeleton.bones) — KHÁC thứ tự duyệt cây
// (traverse, vd fbxReport.boneNames). skinIndex trong geometry trỏ vào
// skeleton.bones, nên mọi tính toán theo index (findUnusedBones,
// planBoneRemoval, remapSkinIndices) phải dùng đúng thứ tự này. Dùng tên
// theo thứ tự duyệt cây sẽ gán sai tên/index — đã gây lỗi ở X-Bot: lọc
// skel.bones sai, file xuất có joint null (GLTFLoader nạp lại crash).
// Duck-typed: chỉ cần traverse + isSkinnedMesh + skeleton.bones.
export function skeletonBoneNames(object) {
  let names = null;
  if (object && typeof object.traverse === 'function') {
    object.traverse((o) => {
      if (!names && o.isSkinnedMesh && o.skeleton && o.skeleton.bones) {
        names = o.skeleton.bones.map((b) => b.name || '');
      }
    });
  }
  return names || [];
}

// Lọc skeleton.bones/boneInverses theo TÊN xương bị gỡ (không theo index —
// index theo thứ tự duyệt cây khác thứ tự skeleton, xem skeletonBoneNames).
// Giữ nguyên vị trí tương ứng giữa bones và boneInverses.
export function filterSkeletonBones(skeleton, removedNames) {
  const removed = new Set(removedNames || []);
  const keptIdx = [];
  (skeleton.bones || []).forEach((b, i) => { if (!removed.has(b.name || '')) keptIdx.push(i); });
  const inverses = skeleton.boneInverses || [];
  return {
    bones: keptIdx.map((i) => skeleton.bones[i]),
    boneInverses: keptIdx.map((i) => inverses[i]),
  };
}

// Gom skinIndex/skinWeight phẳng của mọi SkinnedMesh (duck-typed) để
// findUnusedBones / cleanupZeroWeights dùng. jointCount = số xương lớn
// nhất của 1 skeleton (mọi mesh trong file thường chung 1 skeleton).
export function collectSkinArrays(object) {
  const joints = [];
  const weights = [];
  let jointCount = 0;
  const perMesh = [];
  if (!object) return { joints, weights, jointCount, perMesh };
  const visit = (o) => {
    if (!o.isSkinnedMesh) return;
    const attrs = (o.geometry && o.geometry.attributes) || {};
    const si = attrs.skinIndex;
    const sw = attrs.skinWeight;
    const skelBones = (o.skeleton && o.skeleton.bones) || [];
    if (skelBones.length > jointCount) jointCount = skelBones.length;
    if (!si || !sw) return;
    const siArr = Array.from(si.array || []);
    const swArr = Array.from(sw.array || []);
    perMesh.push({ meshName: o.name || '(không tên)', joints: siArr, weights: swArr, jointCount: skelBones.length });
    // KHÔNG dùng push(...arr): mảng skin của file thật ~150k phần tử sẽ
    // vượt giới hạn đối số của spread (RangeError: Maximum call stack).
    for (let i = 0; i < siArr.length; i++) joints.push(siArr[i]);
    for (let i = 0; i < swArr.length; i++) weights.push(swArr[i]);
  };
  if (typeof object.traverse === 'function') object.traverse(visit);
  else {
    const rec = (o) => { visit(o); for (const c of (o.children || [])) rec(c); };
    rec(object);
  }
  return { joints, weights, jointCount, perMesh };
}

// Kế hoạch bỏ xương: oldToNew[i] = chỉ số mới hoặc -1 (đã bỏ).
export function planBoneRemoval(boneNames, unusedIndices) {
  const removed = new Set(unusedIndices || []);
  const oldToNew = [];
  const keptNames = [];
  (boneNames || []).forEach((name, i) => {
    if (removed.has(i)) oldToNew.push(-1);
    else { oldToNew.push(keptNames.length); keptNames.push(name); }
  });
  return { oldToNew, keptNames, removedCount: removed.size };
}

// Pose nghỉ: tên xương -> Euler độ [x, y, z] (rotation local, radian -> độ).
export function poseMapFromObject(object) {
  const pose = {};
  if (!object) return pose;
  const visit = (o) => {
    if (!o.isBone) return;
    const r = o.rotation || {};
    if (typeof r.x === 'number' && typeof r.y === 'number' && typeof r.z === 'number') {
      const d = 180 / Math.PI;
      pose[o.name || ''] = [
        Math.round(r.x * d * 1000) / 1000,
        Math.round(r.y * d * 1000) / 1000,
        Math.round(r.z * d * 1000) / 1000,
      ];
    }
  };
  if (typeof object.traverse === 'function') object.traverse(visit);
  else {
    const rec = (o) => { visit(o); for (const c of (o.children || [])) rec(c); };
    rec(object);
  }
  return pose;
}

// Lệch mesh tối đa (mm) giữa 2 object có cùng cấu trúc mesh: so vị trí
// đỉnh local từng cặp mesh theo thứ tự traverse, chỉ khi số đỉnh bằng nhau.
// Decimate đổi số đỉnh -> cặp đó bị skip, maxMm = null khi không cặp nào
// so được (ghi rõ, không bịa số).
export function measureMeshDeviationMm(beforeObj, afterObj) {
  const collect = (root) => {
    const out = [];
    if (!root) return out;
    const visit = (o) => {
      if (!o.isMesh && !o.isSkinnedMesh) return;
      const pos = o.geometry && o.geometry.attributes && o.geometry.attributes.position;
      out.push({ name: o.name || '(không tên)', positions: pos ? Array.from(pos.array || []) : [] });
    };
    if (typeof root.traverse === 'function') root.traverse(visit);
    else {
      const rec = (o) => { visit(o); for (const c of (o.children || [])) rec(c); };
      rec(root);
    }
    return out;
  };
  const a = collect(beforeObj);
  const b = collect(afterObj);
  let maxMm = 0;
  let compared = 0;
  let skipped = 0;
  const perMesh = [];
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i].positions.length !== b[i].positions.length || a[i].positions.length === 0) {
      skipped++;
      perMesh.push({ name: a[i].name, maxMm: null, reason: 'số đỉnh khác nhau — không so được' });
      continue;
    }
    let m = 0;
    for (let k = 0; k < a[i].positions.length; k += 3) {
      const dx = a[i].positions[k] - b[i].positions[k];
      const dy = a[i].positions[k + 1] - b[i].positions[k + 1];
      const dz = a[i].positions[k + 2] - b[i].positions[k + 2];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) * 1000;
      if (d > m) m = d;
    }
    compared++;
    perMesh.push({ name: a[i].name, maxMm: Math.round(m * 1000) / 1000, reason: '' });
    if (m > maxMm) maxMm = m;
  }
  skipped += Math.abs(a.length - b.length);
  return {
    maxMm: compared ? Math.round(maxMm * 1000) / 1000 : null,
    compared, skipped, perMesh,
  };
}

// Quyết định chế độ xuất (bảng thật, test pin).
export function decideExportMode({ isSkinned, keepRig }) {
  if (!isSkinned) return { stripSkin: false, suffix: '-optimized.glb', label: 'Xuất GLB đã tối ưu' };
  if (keepRig) return { stripSkin: false, suffix: '-optimized.glb', label: 'Xuất GLB đã tối ưu (giữ rig + clip)' };
  return { stripSkin: true, suffix: '-optimized-static.glb', label: 'Xuất GLB tĩnh đã tối ưu' };
}

// Gộp report AutoClaw của nhiều clip thành 1 dòng tổng.
export function mergeAnimReports(reports) {
  let keysBefore = 0, keysAfter = 0, bytesBefore = 0, bytesAfter = 0;
  let worstErrDeg = 0, worstErrMm = 0, worstJointDevDeg = 0;
  let worstWristRetention = null;
  let rolledBack = 0;
  const clips = [];
  for (const r of (reports || [])) {
    const rep = r.report || r;
    const b = rep.baseline || {};
    const f = rep.final || {};
    keysBefore += b.keys || 0;
    keysAfter += f.keys || 0;
    bytesBefore += b.bytesEst || 0;
    bytesAfter += f.bytesEst || 0;
    for (const s of (rep.steps || [])) {
      // Chỉ tính worst trên bước PASS (mô tả file xuất): bước bị rollback
      // là phương án đã LOẠI — sai số của nó (vd resample 39,7° ở nv2)
      // không phải sai số của clip xuất ra. Sai số từng bước bị loại vẫn
      // hiện trong bảng per-clip kèm lý do rollback.
      if (!s.rolledBack) {
        if (s.maxErrDeg > worstErrDeg) worstErrDeg = s.maxErrDeg;
        if (s.maxErrMm > worstErrMm) worstErrMm = s.maxErrMm;
        if (s.maxJointDevDeg > worstJointDevDeg) worstJointDevDeg = s.maxJointDevDeg;
        if (s.wristTravelRetentionPct != null) {
          worstWristRetention = worstWristRetention == null
            ? s.wristTravelRetentionPct : Math.min(worstWristRetention, s.wristTravelRetentionPct);
        }
      }
      if (s.rolledBack) rolledBack++;
    }
    clips.push({
      name: r.name || b.name || '(không tên)',
      keysBefore: b.keys || 0, keysAfter: f.keys || 0,
      bytesBefore: b.bytesEst || 0, bytesAfter: f.bytesEst || 0,
      reductionPct: rep.totalReductionPct || 0,
      wristTravelBeforeM: b.wristTravelM != null ? b.wristTravelM : null,
      wristTravelAfterM: f.wristTravelM != null ? f.wristTravelM : null,
      maxJointRangeDeg: f.maxJointRangeDeg != null ? f.maxJointRangeDeg : null,
      steps: (rep.steps || []).map((s) => ({
        name: s.name, passed: s.passed, rolledBack: s.rolledBack, reason: s.reason || '',
        keysBefore: s.keysBefore, keysAfter: s.keysAfter,
        maxErrDeg: s.maxErrDeg, maxErrMm: s.maxErrMm,
      })),
    });
  }
  return {
    clips, keysBefore, keysAfter, bytesBefore, bytesAfter,
    keysReductionPct: keysBefore > 0 ? +(((keysBefore - keysAfter) / keysBefore) * 100).toFixed(2) : 0,
    bytesReductionPct: bytesBefore > 0 ? +(((bytesBefore - bytesAfter) / bytesBefore) * 100).toFixed(2) : 0,
    worstErrDeg: +worstErrDeg.toFixed(4), worstErrMm: +worstErrMm.toFixed(3),
    worstJointDevDeg: +worstJointDevDeg.toFixed(3),
    worstWristRetentionPct: worstWristRetention,
    rolledBackSteps: rolledBack,
  };
}

// ---------- browser app (dynamic three.js imports only) ----------
const $ = (id) => document.getElementById(id);

let THREE = null, GLTFExporter = null, Viewer = null;
let viewer = null;
let originalObj = null;
let optimizedObj = null;
let fileName = '';
let fileBytes = 0;
let fileExt = '';
let rawBytes = null;
let isSkinnedFile = false;
let applied = false;

// State mới (b4):
let fbxReport = null;        // analyzeFBX(object, name, bytes)
let partsBefore = null;      // {mesh, animation, texture, json, ...}
let partsAfter = null;
let partsBeforeExact = false; // true khi đo từ GLB thật (parseGLBPartSizes)
let animSummary = null;      // mergeAnimReports(...)
let optimizedClips = null;   // THREE.AnimationClip[] đã tối ưu (hoặc null)
let textureEntries = [];     // [{texture, name, w, h, plan, origURL, newURL, applied}]
let unusedBoneInfo = null;   // findUnusedBones(...)
let deformResult = null;     // checkDeformationAfterOptimize(...)
let meshDeviation = null;    // measureMeshDeviationMm(...)
let exportInfo = null;       // {bytes, bones, clips, verified, name}
let restPoseMap = null;
let skeletonInfo = null;
let texDone = false;
let boneCleanupInfo = null;
let weightCleanupInfo = null;
let progressToken = null;
let progressStartMs = 0;

function toast(msg) {
  const el = $('toast'); if (!el) return;
  el.textContent = msg; el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 4000);
}
function setStatus(text, ok) {
  const el = $('char-status'); if (!el) return;
  el.textContent = text;
  el.classList.toggle('ok', !!ok);
  el.classList.toggle('bad', !ok);
}
function setStep(n) {
  document.querySelectorAll('#steps .step').forEach((el, i) => {
    el.classList.toggle('done', i < n);
    el.classList.toggle('active', i === n);
  });
  const next = $('next-label');
  if (next) next.textContent = [
    'Tiếp theo: nhập một mô hình (GLB / glTF / FBX / OBJ / STL).',
    'Tiếp theo: chỉnh mức tối ưu rồi bấm “Áp dụng tối ưu”.',
    'Tiếp theo: so sánh Bản gốc / Đã tối ưu, rồi xuất GLB.',
    'Xong — GLB đã tối ưu sẵn sàng để tải xuống.',
  ][n] || '';
}
function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function fmtPct(n) {
  return (n == null || Number.isNaN(n)) ? '—' : `${(+n).toFixed(1)}%`;
}
function fmtSecs(ms) {
  if (ms == null) return '—';
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s`;
}

// ---------- progress bar: % + tên bước + thời gian đã chạy + ETA + Hủy thật ----------
function progressStart(label, total) {
  const bar = $('opt-progress');
  if (!bar) return null;
  progressToken = { cancelled: false, total: Math.max(1, total || 1), done: 0, label };
  progressStartMs = Date.now();
  bar.style.display = 'block';
  $('opt-progress-cancel').style.display = '';
  progressUpdate(0, label);
  return progressToken;
}
function progressUpdate(done, stepName) {
  const bar = $('opt-progress');
  if (!bar || !progressToken) return;
  progressToken.done = done;
  if (stepName) progressToken.step = stepName;
  const total = progressToken.total;
  const frac = Math.min(1, done / total);
  const elapsed = Date.now() - progressStartMs;
  const eta = frac > 0.02 ? elapsed * (1 - frac) / frac : null;
  $('opt-progress-fill').style.width = `${(frac * 100).toFixed(1)}%`;
  $('opt-progress-text').textContent =
    `${progressToken.label} — ${Math.round(frac * 100)}% · ${progressToken.step || ''} · đã chạy ${fmtSecs(elapsed)}${eta != null ? ` · còn ~${fmtSecs(eta)}` : ''}`;
}
function progressDone(msg) {
  const bar = $('opt-progress');
  if (!bar) return;
  if (msg) $('opt-progress-text').textContent = msg;
  $('opt-progress-fill').style.width = '100%';
  $('opt-progress-cancel').style.display = 'none';
  setTimeout(() => { bar.style.display = 'none'; }, 2500);
  progressToken = null;
}
function progressCancel() {
  if (progressToken) progressToken.cancelled = true;
}
function checkCancelled() {
  if (progressToken && progressToken.cancelled) {
    const e = new Error('Đã hủy.');
    e.cancelled = true;
    throw e;
  }
}
const tick = () => new Promise((r) => setTimeout(r, 0));

function meshStats(root) {
  let tris = 0, verts = 0, meshes = 0;
  root.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry;
    if (!g || !g.attributes.position) return;
    meshes++;
    verts += g.attributes.position.count;
    tris += Math.round((g.index ? g.index.count : g.attributes.position.count) / 3);
  });
  return { tris, verts, meshes };
}

function geometryToInput(geo) {
  const posAttr = geo.attributes.position;
  if (!posAttr || posAttr.isInterleavedBufferAttribute) return null;
  const attributes = {};
  for (const [name, attr] of Object.entries(geo.attributes)) {
    if (name === 'position' || attr.isInterleavedBufferAttribute) continue;
    attributes[name] = { array: attr.array, itemSize: attr.itemSize };
  }
  return {
    positions: new Float32Array(posAttr.array),
    indices: geo.index ? new Uint32Array(geo.index.array) : null,
    attributes,
  };
}

function buildGeometryFromDecimated(lv) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(lv.positions, 3));
  if (lv.indices.length) geo.setIndex(new THREE.BufferAttribute(lv.indices, 1));
  for (const [name, attr] of Object.entries(lv.attributes)) {
    const Ctor = name === 'skinIndex' ? THREE.Uint16BufferAttribute : THREE.BufferAttribute;
    geo.setAttribute(name, new Ctor(attr.array, attr.itemSize));
  }
  return geo;
}

async function loadModelLegacy(file) {
  // OBJ/STL: js/import.js chỉ nhận GLB/FBX nên giữ đường loader cũ cho 2
  // định dạng này (dùng loader three.js, không tự viết loader).
  const buf = await file.arrayBuffer();
  const ext = extOf(file.name);
  if (ext === 'obj') {
    const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
    const text = new TextDecoder().decode(new Uint8Array(buf));
    return new OBJLoader().parse(text);
  }
  if (ext === 'stl') {
    const { STLLoader } = await import('three/addons/loaders/STLLoader.js');
    const geo = new STLLoader().parse(buf);
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x9aa0ae }));
    mesh.name = file.name.replace(/\.stl$/i, '');
    const group = new THREE.Group();
    group.add(mesh);
    return group;
  }
  throw new Error('Định dạng không hỗ trợ: chỉ nhận .glb / .gltf / .fbx / .obj / .stl.');
}

async function onImport(file) {
  if (!file) return;
  if (!/^\.(glb|gltf|fbx|obj|stl)$/i.test('.' + extOf(file.name))) { toast('Chỉ nhận GLB / glTF / FBX / OBJ / STL.'); return; }
  if (file.size > MAX_BYTES) { toast(`File vượt giới hạn 100 MB (${formatBytes(file.size)}).`); return; }
  try {
    setStatus('Đang tải…', false);
    rawBytes = await file.arrayBuffer();
    fileExt = extOf(file.name);
    let animations = [];
    if (fileExt === 'glb' || fileExt === 'gltf' || fileExt === 'fbx') {
      // Nhập file DÙNG js/import.js (không tự viết loader).
      const { loadCharacterFile } = await import('./import.js');
      const loaded = await loadCharacterFile(file);
      originalObj = loaded.object;
      animations = loaded.animations || [];
    } else {
      originalObj = await loadModelLegacy(file);
      animations = originalObj.animations || [];
    }
    originalObj.animations = animations;
    originalObj.updateMatrixWorld(true);
    fileName = file.name;
    fileBytes = file.size;
    optimizedObj = null; applied = false; isSkinnedFile = false;
    originalObj.traverse((o) => { if (o.isSkinnedMesh) isSkinnedFile = true; });
    viewer.setObject(originalObj);
    const empty = $('empty-state'); if (empty) empty.style.display = 'none';
    const st = meshStats(originalObj);
    setStatus(`Đã tải: ${file.name} · ${st.tris.toLocaleString('vi-VN')} tris`, true);
    // --- phân tích FBX/rig + dung lượng từng phần ---
    fbxReport = null; partsBefore = null; partsBeforeExact = false;
    animSummary = null; optimizedClips = null; textureEntries = [];
    unusedBoneInfo = null; deformResult = null; meshDeviation = null;
    exportInfo = null; boneCleanupInfo = null; weightCleanupInfo = null;
    restPoseMap = poseMapFromObject(originalObj);
    skeletonInfo = buildSkeletonInfo(originalObj);
    texDone = false;
    try {
      fbxReport = analyzeFBX(originalObj, fileName, rawBytes);
    } catch (e) {
      console.warn('analyzeFBX thất bại:', e);
    }
    try {
      if (fileExt === 'glb' || fileExt === 'gltf') {
        partsBefore = parseGLBPartSizes(rawBytes);
        partsBeforeExact = true;
      } else {
        partsBefore = estimateFBXPartSizes(originalObj);
        partsBeforeExact = false;
      }
    } catch (e) {
      console.warn('đo dung lượng từng phần thất bại:', e);
      partsBefore = estimateFBXPartSizes(originalObj);
      partsBeforeExact = false;
    }
    collectTextures();
    collectUnusedBones();
    $('btn-apply').disabled = false;
    $('btn-anim').disabled = !(animations && animations.length);
    $('btn-tex').disabled = textureEntries.length === 0;
    $('btn-skel').disabled = false;
    $('btn-export').disabled = true;
    const mode = decideExportMode({ isSkinned: isSkinnedFile, keepRig: true });
    $('btn-export').textContent = mode.label;
    const keepRig = $('opt-keep-rig'); if (keepRig) keepRig.checked = isSkinnedFile ? true : keepRig.checked;
    const applyScale = $('opt-apply-scale');
    if (applyScale) applyScale.checked = !!(fbxReport && fbxReport.scaleFix && fbxReport.scaleFix.action === 'scale');
    renderResults(null);
    renderFbxPanel();
    renderPartsPanel();
    renderSkelPanel();
    renderTexPanel();
    renderAnimPanel();
    renderDeformPanel();
    setStep(1);
    toast('Đã tải mô hình — chỉnh mức tối ưu rồi bấm “Áp dụng tối ưu”.');
  } catch (e) {
    console.error(e);
    setStatus('Lỗi tải file', false);
    toast('Không đọc được file: ' + e.message);
  }
}

function collectTextures() {
  textureEntries = [];
  if (!originalObj) return;
  const seen = new Set();
  originalObj.traverse((o) => {
    if (!o.isMesh && !o.isSkinnedMesh) return;
    const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
    for (const m of mats) {
      for (const slot of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'bumpMap', 'alphaMap', 'displacementMap', 'envMap']) {
        const tex = m[slot];
        if (tex && !seen.has(tex)) {
          seen.add(tex);
          const img = tex.image || null;
          const w = img && typeof img.width === 'number' ? img.width : 0;
          const h = img && typeof img.height === 'number' ? img.height : 0;
          textureEntries.push({
            texture: tex, slot, materialName: m.name || '(không tên)',
            name: tex.name || (img && img.src ? String(img.src).split('/').pop() : '(không tên)'),
            w, h, plan: null, origURL: null, newURL: null, applied: false,
          });
        }
      }
    }
  });
}

function collectUnusedBones() {
  unusedBoneInfo = null;
  // Đo trên object ĐANG làm việc (optimizedObj nếu đã apply, còn không thì
  // originalObj) — đo originalObj sau khi đã dọn trên optimizedObj sẽ ra
  // danh sách cũ, bấm dọn lần 2 sẽ gỡ sai xương theo index cũ.
  const obj = optimizedObj || originalObj;
  if (!obj || !fbxReport) return;
  try {
    // Tên xương phải theo THỨ TỰ SKELETON (skinIndex trỏ vào đó), không
    // phải thứ tự duyệt cây của fbxReport.boneNames (xem skeletonBoneNames).
    let boneNames = skeletonBoneNames(obj);
    if (!boneNames.length) boneNames = fbxReport.boneNames || [];
    const clips = (obj.animations || []).map((c) => ({
      name: c.name || '',
      tracks: (c.tracks || []).map((t) => {
        const n = t.name || '';
        const dot = n.lastIndexOf('.');
        return dot > 0 ? n.slice(0, dot) : n;
      }),
    }));
    const skin = collectSkinArrays(obj);
    unusedBoneInfo = findUnusedBones(boneNames, clips, {
      joints: skin.joints, weights: skin.weights, jointCount: skin.jointCount,
    });
  } catch (e) {
    console.warn('findUnusedBones thất bại:', e);
  }
}

function renderResults(stats) {
  const el = $('opt-results');
  if (!el || !originalObj) return;
  const before = meshStats(originalObj);
  const mode = decideExportMode({ isSkinned: isSkinnedFile, keepRig: !!($('opt-keep-rig') && $('opt-keep-rig').checked) });
  let html = `
    ${isSkinnedFile ? `<p class="warn">File đã rig (skinned): ${mode.stripSkin ? 'bạn đã chọn xuất GLB TĨNH — skin và bộ xương sẽ bị bỏ.' : 'mặc định xuất GLB GIỮ rig + clip (đổi so với bản cũ xuất GLB tĩnh). Bỏ chọn “Giữ rig + clip” ở mục ĐẦU RA để xuất tĩnh.'}</p>` : ''}
    <h3>Mô hình gốc</h3>
    <p>${esc(fileName)} · ${formatBytes(fileBytes)} · ${before.meshes} mesh · ${before.tris.toLocaleString('vi-VN')} tam giác · ${before.verts.toLocaleString('vi-VN')} đỉnh</p>
    <p class="warn">Decimation là edge-collapse gần đúng (gộp cạnh ngắn nhất, không dùng quadric metric) — KHÔNG phải QuadriFlow. Chi tiết mỏng có thể mềm đi; hãy so sánh trong viewport trước khi xuất.</p>`;
  if (stats) {
    html += `
    <h3>Trước / Sau tối ưu</h3>
    <div class="scroll-x"><table style="width:100%;font-size:13px;border-collapse:collapse">
      <tr><th align="left"></th><th align="left">Trước</th><th align="left">Sau</th><th align="left">Giảm</th></tr>
      <tr><td>Tam giác</td><td>${stats.trisBefore.toLocaleString('vi-VN')}</td><td>${stats.trisAfter.toLocaleString('vi-VN')}</td><td>−${stats.trisReductionPct.toFixed(1)}%</td></tr>
      <tr><td>Đỉnh</td><td>${stats.vertsBefore.toLocaleString('vi-VN')}</td><td>${stats.vertsAfter.toLocaleString('vi-VN')}</td><td>−${pctReduction(stats.vertsBefore, stats.vertsAfter).toFixed(1)}%</td></tr>
      <tr><td>Dung lượng (ước tính*)</td><td>${formatBytes(stats.bytesBefore)}</td><td>${formatBytes(stats.bytesAfter)}</td><td>−${stats.bytesReductionPct.toFixed(1)}%</td></tr>
    </table></div>
    <p class="muted">*Ước tính từ số tam giác/đỉnh (vị trí + pháp tuyến + UV + chỉ số); dung lượng file xuất thật đo sau khi xuất.</p>`;
  } else {
    html += '<p class="muted">Chưa áp dụng tối ưu — bảng trước/sau sẽ hiện ở đây.</p>';
  }
  if (exportInfo) {
    html += `<h3>File đã xuất</h3><p>${esc(exportInfo.name)} · ${formatBytes(exportInfo.bytes)} · ${exportInfo.bones != null ? `${exportInfo.bones} xương · ` : ''}${exportInfo.clips != null ? `${exportInfo.clips} clip` : ''}${exportInfo.verified ? ' · đã kiểm lại bằng cách nạp lại GLB vừa xuất' : ' · chưa kiểm lại bằng nạp lại'}${exportInfo.droppedTextures && exportInfo.droppedTextures.length ? ` · đã bỏ ${exportInfo.droppedTextures.length} texture không có dữ liệu ảnh (${exportInfo.droppedTextures.map(esc).join(', ')})` : ''}</p>`;
  }
  el.innerHTML = html;
}

function renderFbxPanel() {
  const el = $('fbx-panel');
  if (!el) return;
  if (!fbxReport) { el.innerHTML = '<h3>PHÂN TÍCH FBX / RIG</h3><p class="muted">Chưa phân tích được (file OBJ/STL hoặc lỗi đọc).</p>'; return; }
  const r = fbxReport;
  const warns = (r.warnings || []).map((w) => `<li>[${esc(w.level)}] ${esc(w.message)}</li>`).join('');
  const clips = (r.clips || []).map((c) => `<tr><td>${esc(c.name)}</td><td>${c.duration}s</td><td>${c.tracks}</td><td>${c.keys.toLocaleString('vi-VN')}</td><td>${c.fpsEstimate != null ? c.fpsEstimate + ' fps (ước tính)' : '—'}</td></tr>`).join('');
  const texs = (r.textures || []).map((t) => `<tr><td>${esc(t.name)}</td><td>${t.w}×${t.h}</td><td>${t.bytes != null ? formatBytes(t.bytes) : '—'}</td><td>${esc(t.source)}</td></tr>`).join('');
  el.innerHTML = `
    <h3>PHÂN TÍCH FBX / RIG</h3>
    <p>${esc(r.file.name)} · ${r.file.size != null ? formatBytes(r.file.size) : '—'} · định dạng ${esc(r.file.format || '—')} ${esc(r.file.versionLabel || '')} · đơn vị ${esc(r.file.unitLabel)}${r.file.unitGuessed ? ' (đoán theo bbox — kiểm lại chiều cao)' : ''} · nguồn hệ số: ${esc(r.file.unitFactorSource)}</p>
    <p>Chiều cao: <b>${r.height != null ? r.height + ' m' : '—'}</b> (thô ${r.heightRaw != null ? r.heightRaw : '—'} đơn vị file) · Xương: <b>${r.joints}</b> · Mesh: ${r.meshes} · Tam giác: ${r.triangles.toLocaleString('vi-VN')} · Clip: ${r.clips.length} · Xương không dùng: <b>${r.unusedBoneCount}</b></p>
    <p>ScaleFix: ${esc(r.scaleFix && r.scaleFix.detail ? r.scaleFix.detail : '—')} ${r.scaleFix && r.scaleFix.action === 'scale' ? '(áp ×0,01 vào node gốc lúc xuất GLB nếu bật “Áp scaleFix”)' : ''}</p>
    ${r.clips.length ? `<div class="scroll-x"><table style="width:100%;font-size:13px;border-collapse:collapse"><tr><th align="left">Clip</th><th align="left">Thời lượng</th><th align="left">Track</th><th align="left">Keys</th><th align="left">FPS</th></tr>${clips}</table></div>` : '<p class="muted">Không có clip hoạt ảnh.</p>'}
    ${r.textures.length ? `<div class="scroll-x"><table style="width:100%;font-size:13px;border-collapse:collapse"><tr><th align="left">Texture</th><th align="left">Kích thước</th><th align="left">Bytes (ước tính)</th><th align="left">Nguồn</th></tr>${texs}</table></div>` : '<p class="muted">Không có texture.</p>'}
    ${warns ? `<ul>${warns}</ul>` : ''}`;
}

function partsRows(p) {
  if (!p) return '';
  const row = (label, v) => `<tr><td>${label}</td><td>${formatBytes(v)}</td></tr>`;
  return row('Mesh', p.mesh) + row('Animation', p.animation) + row('Texture', p.texture) + row('JSON', p.json)
    + (p.other != null ? row('Khác', p.other) : '')
    + `<tr><td><b>Tổng</b></td><td><b>${formatBytes(p.total)}</b></td></tr>`;
}

function renderPartsPanel() {
  const el = $('parts-panel');
  if (!el) return;
  if (!partsBefore) { el.innerHTML = '<h3>DUNG LƯỢNG TỪNG PHẦN</h3><p class="muted">Chưa đo được.</p>'; return; }
  el.innerHTML = `
    <h3>DUNG LƯỢNG TỪNG PHẦN ${partsBeforeExact ? '(ĐO TỪ FILE GLB THẬT)' : '(ƯỚC TÍNH)'}</h3>
    <div class="scroll-x"><table style="width:100%;font-size:13px;border-collapse:collapse">
      <tr><th align="left">Phần</th><th align="left">Trước</th>${partsAfter ? '<th align="left">Sau</th><th align="left">Giảm</th>' : ''}</tr>
      ${['mesh', 'animation', 'texture', 'json'].map((k) => {
        const label = { mesh: 'Mesh', animation: 'Animation', texture: 'Texture', json: 'JSON' }[k];
        const b = partsBefore[k] || 0;
        const a = partsAfter ? (partsAfter[k] || 0) : null;
        return `<tr><td>${label}</td><td>${formatBytes(b)}</td>${a != null ? `<td>${formatBytes(a)}</td><td>−${fmtPct(pctReduction(b, a))}</td>` : ''}</tr>`;
      }).join('')}
      <tr><td><b>Tổng</b></td><td><b>${formatBytes(partsBefore.total)}</b></td>${partsAfter ? `<td><b>${formatBytes(partsAfter.total)}</b></td><td><b>−${fmtPct(pctReduction(partsBefore.total, partsAfter.total))}</b></td>` : ''}</tr>
    </table></div>
    <p class="muted">${partsBeforeExact ? 'Số trước đo thật từ chunk JSON/BIN của file GLB (parseGLBPartSizes).' : 'Số trước là ước tính (estimateFBXPartSizes); số thật đo sau khi xuất.'}${partsAfter ? ' Số sau là ước tính từ object đã tối ưu.' : ''}</p>`;
}

function renderAnimPanel() {
  const el = $('anim-panel');
  if (!el) return;
  if (!animSummary) {
    const n = originalObj && originalObj.animations ? originalObj.animations.length : 0;
    el.innerHTML = `<h3>TỐI ƯU ANIMATION</h3><p class="muted">${n ? `${n} clip — chọn mức rồi bấm “Tối ưu animation”. Ngưỡng mặc định: xoay ≤0,5° / vị trí ≤1 mm / 24 fps / 16 bit. Bước nào rớt cổng sẽ rollback và ghi rõ lý do.` : 'File không có clip hoạt ảnh.'}</p>`;
    return;
  }
  const s = animSummary;
  const rows = s.clips.map((c) => `
    <tr><td>${esc(c.name)}</td><td>${c.keysBefore.toLocaleString('vi-VN')} → ${c.keysAfter.toLocaleString('vi-VN')}</td><td>${formatBytes(c.bytesBefore)} → ${formatBytes(c.bytesAfter)}</td><td>−${c.reductionPct.toFixed(1)}%</td></tr>
    ${c.steps.map((st) => `<tr><td class="muted">↳ ${esc(st.name)}</td><td>${st.keysBefore} → ${st.keysAfter}</td><td colspan="2">${st.passed ? 'PASS' : `ROLLBACK — ${esc(st.reason)}`}</td></tr>`).join('')}`).join('');
  el.innerHTML = `
    <h3>TỐI ƯU ANIMATION — KẾT QUẢ</h3>
    <p>Keys: ${s.keysBefore.toLocaleString('vi-VN')} → ${s.keysAfter.toLocaleString('vi-VN')} (−${s.keysReductionPct.toFixed(1)}%) · Bytes (ước tính): ${formatBytes(s.bytesBefore)} → ${formatBytes(s.bytesAfter)} (−${s.bytesReductionPct.toFixed(1)}%)</p>
    <p>Lệch khớp tối đa: ${s.worstJointDevDeg}° (cổng ≤${DEFAULT_GATES.maxJointDevDeg}°) · Lệch key tối đa: ${s.worstErrDeg}° / ${s.worstErrMm} mm · Cổ tay giữ: ${s.worstWristRetentionPct != null ? s.worstWristRetentionPct.toFixed(1) + '%' : 'không đo được (rig không đặt tên cổ tay)'} · Bước rollback: ${s.rolledBackSteps}</p>
    <div class="scroll-x"><table style="width:100%;font-size:13px;border-collapse:collapse"><tr><th align="left">Clip / bước</th><th align="left">Keys</th><th align="left">Bytes</th><th align="left">Giảm</th></tr>${rows}</table></div>`;
}

function renderTexPanel() {
  const el = $('tex-panel');
  if (!el) return;
  if (!textureEntries.length) {
    el.innerHTML = '<h3>TEXTURE — DOWNSCALE</h3><p class="muted">File không có texture.</p>';
    return;
  }
  const rows = textureEntries.map((t, i) => {
    const target = parseInt(($('sel-tex-target') && $('sel-tex-target').value) || '1024', 10);
    const plan = (t.w && t.h) ? textureDownscalePlan(t.w, t.h, Number.isNaN(target) ? 1024 : target) : null;
    return `<tr><td>${esc(t.name)}<br><span class="muted">${esc(t.slot)} · ${esc(t.materialName)}</span></td><td>${t.w}×${t.h}</td><td>${plan ? `${plan.targetWidth}×${plan.targetHeight} (−${plan.savedPct.toFixed(1)}% pixel thô)` : '—'}</td><td>${t.applied ? 'Đã áp dụng' : 'Chưa'}</td></tr>`;
  }).join('');
  const compares = textureEntries.filter((t) => t.origURL && t.newURL).map((t) => `
    <div class="compare-block"><p><b>${esc(t.name)}</b> — gốc ${t.w}×${t.h} vs tối ưu (cạnh dài ${$('sel-tex-target') ? $('sel-tex-target').value : ''}px)</p>
    <div class="compare"><figure><img src="${t.origURL}" alt="Texture gốc"><figcaption>Gốc</figcaption></figure>
    <figure><img src="${t.newURL}" alt="Texture đã tối ưu"><figcaption>Đã tối ưu</figcaption></figure></div></div>`).join('');
  el.innerHTML = `
    <h3>TEXTURE — DOWNSCALE</h3>
    <div class="scroll-x"><table style="width:100%;font-size:13px;border-collapse:collapse"><tr><th align="left">Texture</th><th align="left">Gốc</th><th align="left">Sau downscale</th><th align="left">Trạng thái</th></tr>${rows}</table></div>
    <p class="muted">Downscale bằng canvas 2D (drawImage, smoothing high) — chỉ đổi pixel, không đổi UV. % trên là pixel thô (w×h×4), không phải bytes file nén.</p>
    ${compares}`;
}

function renderSkelPanel() {
  const el = $('skel-panel');
  if (!el) return;
  let html = '<h3>DỌN SKELETON</h3>';
  if (!unusedBoneInfo) {
    html += '<p class="muted">Chưa đo xương không dùng (cần file rig).</p>';
  } else if (unusedBoneInfo.unused.length === 0) {
    html += `<p>Không có xương không dùng: ${unusedBoneInfo.boneCount} xương đều có track hoặc skin weight &gt; 0 — <b>không bỏ xương nào</b>.</p>`;
  } else {
    const rows = unusedBoneInfo.unused.map((u) => `<tr><td>${esc(u.bone)}</td><td>${u.index}</td><td>${esc(u.evidence)}</td></tr>`).join('');
    html += `<p><b>${unusedBoneInfo.unused.length} xương không dùng</b> (không track ở clip nào VÀ tổng skin weight ≈ 0). Chỉ bỏ đúng các xương này:</p>
    <div class="scroll-x"><table style="width:100%;font-size:13px;border-collapse:collapse"><tr><th align="left">Xương</th><th align="left">Chỉ số</th><th align="left">Bằng chứng đã đo</th></tr>${rows}</table></div>`;
  }
  if (boneCleanupInfo) html += `<p>Đã bỏ ${boneCleanupInfo.removedCount} xương: ${boneCleanupInfo.removed.map(esc).join(', ') || '—'} · kiểm lại: còn ${boneCleanupInfo.remainingUnused} xương không dùng.</p>`;
  if (weightCleanupInfo) html += `<p>Dọn weight 0: đã bỏ ${weightCleanupInfo.removedSlots} slot weight 0 trên ${weightCleanupInfo.changedVerts} đỉnh · đỉnh chưa gán giữ nguyên ${weightCleanupInfo.beforeUnassigned} → ${weightCleanupInfo.afterUnassigned}.</p>`;
  if (unusedBoneInfo && unusedBoneInfo.auditNote) html += `<p class="warn">${esc(unusedBoneInfo.auditNote)}</p>`;
  el.innerHTML = html;
}

function renderDeformPanel() {
  const el = $('deform-panel');
  if (!el) return;
  if (!deformResult && !meshDeviation) {
    el.innerHTML = '<h3>KIỂM BIẾN DẠNG SAU TỐI ƯU</h3><p class="muted">Chưa chạy — kiểm sau khi áp dụng tối ưu / tối ưu animation.</p>';
    return;
  }
  let html = '<h3>KIỂM BIẾN DẠNG SAU TỐI ƯU</h3>';
  if (deformResult) {
    html += `<p>${deformResult.unmeasured ? 'Không đo được: ' + esc(deformResult.reason) : (deformResult.deformed ? `<span class="warn"><b>BIẾN DẠNG:</b> ${esc(deformResult.reason)}</span>` : `<b>Không biến dạng:</b> ${esc(deformResult.reason)}`)}</p>`;
  }
  if (meshDeviation) {
    html += `<p>Mesh lệch tối đa: ${meshDeviation.maxMm != null ? meshDeviation.maxMm + ' mm' : 'không đo được (số đỉnh đổi sau decimate)'} · so được ${meshDeviation.compared} mesh, bỏ qua ${meshDeviation.skipped} mesh.</p>`;
  }
  el.innerHTML = html;
}

function runDeformCheck() {
  if (!originalObj || !optimizedObj || !restPoseMap) return;
  const afterPose = poseMapFromObject(optimizedObj);
  meshDeviation = measureMeshDeviationMm(originalObj, optimizedObj);
  deformResult = checkDeformationAfterOptimize(
    { pose: restPoseMap, meshMm: null },
    { pose: afterPose, meshMm: meshDeviation.maxMm },
  );
  renderDeformPanel();
}

async function onApply() {
  if (!originalObj) return;
  const keepPct = parseInt($('opt-keep').value, 10) || 50;
  const keep = keepPct / 100;
  const doMerge = $('opt-merge').checked;
  const quantSel = $('sel-quantize').value;
  const decimals = quantSel === 'off' ? null : parseInt(quantSel, 10);
  const doPrune = $('opt-prune').checked;
  $('btn-apply').disabled = true;
  const token = progressStart('Tối ưu mesh', 3);
  try {
    const { clone } = await import('three/addons/utils/SkeletonUtils.js');
    const work = clone(originalObj);
    const before = meshStats(originalObj);
    // 1) Decimate từng mesh.
    const meshes = [];
    work.traverse((o) => { if (o.isMesh) meshes.push(o); });
    progressUpdate(0, `Decimate ${meshes.length} mesh…`);
    for (let i = 0; i < meshes.length; i++) {
      checkCancelled();
      const o = meshes[i];
      const input = geometryToInput(o.geometry);
      if (!input) continue;
      const { target } = decimateTarget(input, keep);
      const d = decimate(input.positions, input.indices, target, { attributes: input.attributes });
      let positions = d.positions;
      if (decimals !== null) positions = quantizePositions(positions, decimals);
      const lv = { ...d, positions };
      o.geometry.dispose();
      o.geometry = buildGeometryFromDecimated(lv);
      progressUpdate((i + 1) / meshes.length, `Decimate mesh ${i + 1}/${meshes.length} (${esc(o.name || 'mesh')})`);
      await tick();
    }
    // 2) Prune: bỏ mesh rỗng (0 tam giác) sau khi decimate.
    progressUpdate(1, 'Bỏ mesh rỗng…');
    if (doPrune) {
      const empty = [];
      work.traverse((o) => {
        if (!o.isMesh) return;
        const g = o.geometry;
        const tris = g && g.attributes.position ? Math.round((g.index ? g.index.count : g.attributes.position.count) / 3) : 0;
        if (tris === 0) empty.push(o);
      });
      for (const o of empty) if (o.parent) o.parent.remove(o);
    }
    await tick();
    // 3) Merge: gộp các mesh còn lại thành 1 mesh (mất tên mesh riêng).
    let finalObj = work;
    progressUpdate(2, 'Gộp mesh (nếu chọn)…');
    if (doMerge) {
      const parts = [];
      let material = null;
      work.traverse((o) => {
        if (!o.isMesh) return;
        const input = geometryToInput(o.geometry);
        if (!input) return;
        parts.push({ ...input, name: o.name || 'mesh' });
        if (!material && o.material) material = o.material;
      });
      if (parts.length > 1) {
        const merged = mergeMeshes(parts.map((p) => ({
          name: p.name, positions: p.positions, indices: p.indices,
          normals: p.attributes.normal ? p.attributes.normal.array : null,
          uvs: p.attributes.uv ? p.attributes.uv.array : null,
        })));
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(merged.positions, 3));
        if (merged.indices.length) geo.setIndex(new THREE.BufferAttribute(merged.indices, 1));
        if (merged.normals) geo.setAttribute('normal', new THREE.BufferAttribute(merged.normals, 3));
        if (merged.uvs) geo.setAttribute('uv', new THREE.BufferAttribute(merged.uvs, 2));
        const group = new THREE.Group();
        group.add(new THREE.Mesh(geo, material || new THREE.MeshStandardMaterial({ color: 0x9aa0ae })));
        finalObj = group;
      }
    }
    // Giữ clip đã tối ưu (nếu đã chạy tối ưu animation trước) trên object mới.
    if (optimizedClips) finalObj.animations = optimizedClips;
    else finalObj.animations = originalObj.animations || [];
    optimizedObj = finalObj;
    applied = true;
    const after = meshStats(optimizedObj);
    const stats = optimizeStats(
      { tris: before.tris, verts: before.verts, bytes: estimateGLBSize({ triangles: before.tris, vertices: before.verts }) },
      { tris: after.tris, verts: after.verts, bytes: estimateGLBSize({ triangles: after.tris, vertices: after.verts }) },
    );
    try { partsAfter = estimateFBXPartSizes(optimizedObj); } catch (e) { partsAfter = null; }
    renderResults(stats);
    renderPartsPanel();
    runDeformCheck();
    progressUpdate(3, 'Xong');
    $('btn-orig').disabled = false;
    $('btn-opt').disabled = false;
    $('btn-opt').classList.add('on'); $('btn-orig').classList.remove('on');
    $('btn-export').disabled = false;
    viewer.setObject(optimizedObj);
    setStep(2);
    progressDone(`Đã tối ưu mesh: ${before.tris.toLocaleString('vi-VN')} → ${after.tris.toLocaleString('vi-VN')} tris (−${stats.trisReductionPct.toFixed(1)}%).`);
    toast(`Đã tối ưu: ${before.tris.toLocaleString('vi-VN')} → ${after.tris.toLocaleString('vi-VN')} tris (−${stats.trisReductionPct.toFixed(1)}%).`);
  } catch (e) {
    progressDone();
    if (e && e.cancelled) { toast('Đã hủy tối ưu mesh.'); return; }
    console.error(e);
    toast('Tối ưu thất bại: ' + e.message);
  } finally {
    $('btn-apply').disabled = false;
  }
}

function animClipToThreeClip(clip) {
  const tracks = [];
  for (const td of animClipToTrackData(clip)) {
    if (td.kind === 'quaternion') tracks.push(new THREE.QuaternionKeyframeTrack(td.name, td.times, td.values));
    else tracks.push(new THREE.VectorKeyframeTrack(td.name, td.times, td.values));
  }
  return new THREE.AnimationClip(clip.name, clip.duration, tracks);
}

async function onOptimizeAnim() {
  const sourceClips = (optimizedObj || originalObj)?.animations || [];
  if (!originalObj || !sourceClips.length) { toast('File không có clip hoạt ảnh.'); return; }
  const presetId = $('sel-anim-preset') ? $('sel-anim-preset').value : 'balanced';
  let opts;
  if (presetId === 'custom') {
    opts = {
      rotTolDeg: parseFloat($('anim-rot-tol').value) || 0.5,
      posTolMm: parseFloat($('anim-pos-tol').value) || 1,
      targetFps: parseInt($('anim-fps').value, 10) || 24,
      rotBits: parseInt($('anim-rot-bits').value, 10) || 16,
      posBits: parseInt($('anim-pos-bits').value, 10) || 16,
    };
  } else {
    opts = animPreset(presetId);
  }
  const bakeConstants = !!($('anim-bake') && $('anim-bake').checked);
  const btn = $('btn-anim');
  btn.disabled = true;
  const token = progressStart('Tối ưu animation', sourceClips.length);
  try {
    const reports = [];
    const newClips = [];
    for (let i = 0; i < sourceClips.length; i++) {
      checkCancelled();
      const src = sourceClips[i];
      progressUpdate(i, `Clip ${i + 1}/${sourceClips.length}: ${src.name || '(không tên)'}…`);
      const animClip = threeClipToAnimClip(src);
      const { clip, report } = optimizeClipAutoClaw(animClip, skeletonInfo, {}, { ...opts, bakeConstants });
      reports.push({ name: animClip.name, report });
      newClips.push(animClipToThreeClip(clip));
      progressUpdate(i + 1, `Xong clip ${src.name || '(không tên)'}`);
      await tick();
    }
    optimizedClips = newClips;
    animSummary = mergeAnimReports(reports);
    // Gắn clip đã tối ưu lên object đã tối ưu (hoặc clone gốc nếu chưa tối ưu mesh).
    if (!optimizedObj) {
      const { clone } = await import('three/addons/utils/SkeletonUtils.js');
      optimizedObj = clone(originalObj);
      applied = true;
      $('btn-orig').disabled = false;
      $('btn-opt').disabled = false;
      $('btn-export').disabled = false;
      viewer.setObject(optimizedObj);
    }
    optimizedObj.animations = optimizedClips;
    renderAnimPanel();
    runDeformCheck();
    progressDone(`Tối ưu animation xong: keys −${animSummary.keysReductionPct.toFixed(1)}%, bytes (ước tính) −${animSummary.bytesReductionPct.toFixed(1)}%, rollback ${animSummary.rolledBackSteps} bước.`);
    toast(`Tối ưu animation xong: keys −${animSummary.keysReductionPct.toFixed(1)}% (rollback ${animSummary.rolledBackSteps} bước).`);
    setStep(2);
  } catch (e) {
    progressDone();
    if (e && e.cancelled) { toast('Đã hủy tối ưu animation.'); return; }
    console.error(e);
    toast('Tối ưu animation thất bại: ' + e.message);
  } finally {
    btn.disabled = false;
  }
}

function canvasFromImage(img) {
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0);
  return c;
}

async function onDownscaleTextures() {
  if (!textureEntries.length) { toast('File không có texture.'); return; }
  const target = parseInt(($('sel-tex-target') || {}).value || '1024', 10);
  const btn = $('btn-tex');
  btn.disabled = true;
  const token = progressStart('Downscale texture', textureEntries.length);
  try {
    for (let i = 0; i < textureEntries.length; i++) {
      checkCancelled();
      const t = textureEntries[i];
      progressUpdate(i, `Texture ${i + 1}/${textureEntries.length}: ${t.name}…`);
      const img = t.texture.image;
      if (!img || !t.w || !t.h) { t.plan = null; continue; }
      const plan = textureDownscalePlan(t.w, t.h, target);
      t.plan = plan;
      if (plan.scale >= 1) { t.applied = false; continue; } // đã nhỏ hơn đích — giữ nguyên
      try {
        if (!t.origURL) t.origURL = canvasFromImage(img).toDataURL('image/png');
        const { canvas } = downscaleTexture(img, target);
        t.newURL = canvas.toDataURL('image/png');
        t.texture.image = canvas;
        t.texture.needsUpdate = true;
        t.applied = true;
      } catch (e) {
        console.warn('downscale texture thất bại:', t.name, e);
        t.applied = false;
      }
      progressUpdate(i + 1, `Xong ${t.name}`);
      await tick();
    }
    renderTexPanel();
    // Texture đổi thì dung lượng phần texture đổi — đo lại phần sau (ước tính).
    if (optimizedObj) {
      try { partsAfter = estimateFBXPartSizes(optimizedObj); renderPartsPanel(); } catch (e) { /* giữ số cũ */ }
    }
    const done = textureEntries.filter((t) => t.applied).length;
    progressDone(`Downscale texture xong: ${done}/${textureEntries.length} texture đã nhỏ lại.`);
    toast(`Downscale texture xong: ${done}/${textureEntries.length} texture đã nhỏ lại.`);
  } catch (e) {
    progressDone();
    if (e && e.cancelled) { toast('Đã hủy downscale texture.'); return; }
    console.error(e);
    toast('Downscale texture thất bại: ' + e.message);
  } finally {
    texDone = true;
    btn.disabled = false;
  }
}

async function onCleanupSkeleton() {
  if (!originalObj) return;
  const btn = $('btn-skel');
  btn.disabled = true;
  try {
    const target = optimizedObj || originalObj;
    // 1) Dọn slot weight 0 trên từng SkinnedMesh (bằng chứng audit trước/sau).
    let totalRemoved = 0, totalChanged = 0, beforeUnassigned = 0, afterUnassigned = 0;
    const meshes = [];
    target.traverse((o) => { if (o.isSkinnedMesh) meshes.push(o); });
    for (const m of meshes) {
      const attrs = m.geometry.attributes;
      if (!attrs.skinIndex || !attrs.skinWeight) continue;
      const jointCount = (m.skeleton && m.skeleton.bones) ? m.skeleton.bones.length : 0;
      const res = cleanupZeroWeights({
        joints: Array.from(attrs.skinIndex.array),
        weights: Array.from(attrs.skinWeight.array),
        jointCount,
      });
      totalRemoved += res.removedSlots;
      totalChanged += res.changedVerts;
      if (res.before) beforeUnassigned += res.before.unassignedVertices || 0;
      if (res.after) afterUnassigned += res.after.unassignedVertices || 0;
      attrs.skinIndex.array.set(res.joints);
      attrs.skinWeight.array.set(res.weights);
      attrs.skinIndex.needsUpdate = true;
      attrs.skinWeight.needsUpdate = true;
    }
    weightCleanupInfo = {
      removedSlots: totalRemoved, changedVerts: totalChanged,
      beforeUnassigned, afterUnassigned,
    };
    // 2) Bỏ xương không dùng (chỉ khi đã đo được danh sách).
    const removedNames = [];
    if (unusedBoneInfo && unusedBoneInfo.unused.length) {
      // Tên xương theo THỨ TỰ SKELETON (skinIndex trỏ vào đó) — không dùng
      // fbxReport.boneNames (thứ tự duyệt cây, khác thứ tự skeleton).
      let boneNames = skeletonBoneNames(target);
      if (!boneNames.length) boneNames = fbxReport ? (fbxReport.boneNames || []) : [];
      const unusedIdx = unusedBoneInfo.unused.map((u) => u.index);
      const { oldToNew } = planBoneRemoval(boneNames, unusedIdx);
      const removedNameSet = new Set(unusedBoneInfo.unused.map((u) => u.bone));
      for (const m of meshes) {
        const skel = m.skeleton;
        if (!skel) continue;
        const attrs = m.geometry.attributes;
        if (attrs.skinIndex) {
          const remapped = remapSkinIndices(Array.from(attrs.skinIndex.array), oldToNew);
          attrs.skinIndex.array.set(remapped);
          attrs.skinIndex.needsUpdate = true;
        }
        // Lọc skeleton theo TÊN (không theo index — thứ tự skeleton khác
        // thứ tự duyệt cây; lọc theo index đã làm sai 6 xương ở X-Bot).
        const filtered = filterSkeletonBones(skel, [...removedNameSet]);
        skel.bones = filtered.bones;
        skel.boneInverses = filtered.boneInverses;
      }
      // Gỡ node xương đã bỏ khỏi cây — gắn con lên tổ tiên còn sống
      // (reparentRemovedBones), KHÔNG gỡ thẳng: xương không dùng vẫn có
      // thể là tổ tiên của xương đang dùng (vd mixamorigSpine), gỡ thẳng
      // làm con rời cây -> exporter ghi joint null -> file xuất lỗi.
      const removedSet = new Set(unusedBoneInfo.unused.map((u) => u.bone));
      const removedNamesList = reparentRemovedBones(target, [...removedSet]);
      for (const n of removedNamesList) removedNames.push(n);
      // Đo lại để chứng minh còn 0 xương không dùng.
      const skin = collectSkinArrays(target);
      const clips = (target.animations || []).map((c) => ({
        name: c.name || '',
        tracks: (c.tracks || []).map((t) => {
          const n = t.name || '';
          const dot = n.lastIndexOf('.');
          return dot > 0 ? n.slice(0, dot) : n;
        }),
      }));
      const keptNames = boneNames.filter((_, i) => oldToNew[i] !== -1);
      const recheck = findUnusedBones(keptNames, clips, {
        joints: skin.joints, weights: skin.weights, jointCount: keptNames.length,
      });
      boneCleanupInfo = {
        removedCount: removedNames.length, removed: removedNames,
        remainingUnused: recheck.unused.length,
      };
      if (optimizedObj) optimizedObj = target;
      else originalObj = target;
      collectUnusedBones();
    } else {
      boneCleanupInfo = { removedCount: 0, removed: [], remainingUnused: 0 };
    }
    renderSkelPanel();
    runDeformCheck();
    toast(`Dọn skeleton xong: bỏ ${removedNames.length} xương, ${totalRemoved} slot weight 0.`);
  } catch (e) {
    console.error(e);
    toast('Dọn skeleton thất bại: ' + e.message);
  } finally {
    btn.disabled = false;
  }
}

async function onExport() {
  if (!optimizedObj || !applied) return;
  const keepRig = !!($('opt-keep-rig') && $('opt-keep-rig').checked);
  const mode = decideExportMode({ isSkinned: isSkinnedFile, keepRig });
  try {
    $('btn-export').disabled = true;
    const token = progressStart('Xuất GLB', 2);
    progressUpdate(0, 'Chuẩn bị object xuất…');
    let toExport = optimizedObj;
    if (mode.stripSkin) {
      const { stripSkinToStatic } = await import('./static-export.js');
      toExport = stripSkinToStatic(optimizedObj);
    }
    // Áp scaleFix cm→m (nếu file gốc cm): scale node gốc lúc xuất, không
    // đổi object trong viewport. Script Blender không nhận hệ số scale.
    const applyScale = !!($('opt-apply-scale') && $('opt-apply-scale').checked)
      && fbxReport && fbxReport.scaleFix && fbxReport.scaleFix.action === 'scale';
    let exportRoot = toExport;
    if (applyScale) {
      const g = new THREE.Group();
      g.name = 'model-optimizer-scalefix';
      g.scale.setScalar(fbxReport.scaleFix.factor);
      g.add(toExport);
      exportRoot = g;
    }
    const exportClips = optimizedClips || originalObj.animations || [];
    progressUpdate(1, 'GLTFExporter đang ghi GLB…');
    const exporter = new GLTFExporter();
    // Bỏ texture không có dữ liệu ảnh (FBX thiếu thư mục .fbm) trước khi
    // xuất — GLTFExporter throw "No valid image data found" nếu còn.
    // Trả lại cho viewport ngay sau khi ghi xong (finally).
    const droppedTextures = dropInvalidTextures(exportRoot);
    let result;
    try {
      result = await exporter.parseAsync(exportRoot, { binary: true, animations: exportClips });
    } finally {
      restoreInvalidTextures(droppedTextures);
    }
    checkCancelled();
    progressUpdate(2, 'Kiểm lại GLB vừa xuất…');
    const blob = new Blob([result], { type: 'model/gltf-binary' });
    // Kiểm lại: nạp lại GLB vừa xuất, đếm xương/clip (không tin mù).
    let bones = null, clips = null, verified = false;
    try {
      const buf = await blob.arrayBuffer();
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
      const re = await new GLTFLoader().parseAsync(buf, '');
      const boneSet = new Set();
      re.scene.traverse((o) => { if (o.isBone) boneSet.add(o.name); });
      bones = boneSet.size;
      clips = (re.animations || []).length;
      verified = true;
    } catch (e) {
      console.warn('kiểm lại GLB vừa xuất thất bại:', e);
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName.replace(/\.[A-Za-z0-9]+$/, '') + mode.suffix;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    exportInfo = {
      bytes: blob.size, bones, clips, verified, name: a.download,
      droppedTextures: droppedTextures.map((d) => d.name),
    };
    renderResults(null);
    setStep(3);
    const dropNote = droppedTextures.length
      ? ` Đã bỏ ${droppedTextures.length} texture không có dữ liệu ảnh (${droppedTextures.map((d) => d.name).join(', ')}) — file FBX thiếu thư mục texture kèm theo.`
      : '';
    progressDone(`Đã xuất ${a.download} (${formatBytes(blob.size)}).${dropNote}`);
    toast(`Đã xuất ${a.download} (${formatBytes(blob.size)}).${dropNote}`);
  } catch (e) {
    progressDone();
    if (e && e.cancelled) { toast('Đã hủy xuất GLB.'); return; }
    console.error(e);
    toast('Xuất GLB thất bại: ' + e.message);
  } finally {
    $('btn-export').disabled = false;
  }
}

async function onDownloadBlenderScript() {
  try {
    const res = await fetch('../scripts/model_optimizer_blender51.py');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    const blob = new Blob([text], { type: 'text/x-python' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'model_optimizer_blender51.py';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast('Đã tải script Blender 5.1 — xem lệnh CLI trong mục Blender bên dưới.');
  } catch (e) {
    console.error(e);
    toast('Không tải được script Blender: ' + e.message);
  }
}

function getStateSnapshot() {
  return {
    fileName, fileBytes, fileExt, isSkinnedFile, applied,
    fbxReport,
    partsBefore, partsBeforeExact, partsAfter,
    animSummary,
    skeletonInfo: skeletonInfo ? {
      boneNames: skeletonInfo.bones.map((b) => b.name),
      wristBones: skeletonInfo.wristBones,
    } : null,
    texDone,
    textureEntries: textureEntries.map((t) => ({
      name: t.name, slot: t.slot, w: t.w, h: t.h,
      plan: t.plan, applied: t.applied,
      hasOrigURL: !!t.origURL, hasNewURL: !!t.newURL,
    })),
    unusedBoneInfo, boneCleanupInfo, weightCleanupInfo,
    deformResult, meshDeviation, exportInfo,
    blenderCli: blenderExportInterface().cli,
  };
}

async function init() {
  THREE = await import('three');
  ({ GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js'));
  ({ Viewer } = await import('./viewer.js'));
  viewer = new Viewer($('viewport'));
  $('btn-what').onclick = () => $('what-box').classList.toggle('open');
  $('btn-flow').onclick = () => { const d = $('flow-dialog'); if (d) d.showModal(); };
  const closeFlow = $('btn-close-flow'); if (closeFlow) closeFlow.onclick = () => $('flow-dialog').close();
  $('btn-import').onclick = () => $('file-input').click();
  $('btn-import2').onclick = () => $('file-input').click();
  $('btn-upload').onclick = () => $('file-input').click();
  $('file-input').addEventListener('change', (e) => { onImport(e.target.files[0]); e.target.value = ''; });
  $('btn-apply').onclick = onApply;
  $('btn-export').onclick = onExport;
  $('btn-anim').onclick = onOptimizeAnim;
  $('btn-tex').onclick = onDownscaleTextures;
  $('btn-skel').onclick = onCleanupSkeleton;
  $('btn-blender').onclick = onDownloadBlenderScript;
  const cancelBtn = $('opt-progress-cancel');
  if (cancelBtn) cancelBtn.onclick = progressCancel;
  const keepRig = $('opt-keep-rig');
  if (keepRig) keepRig.addEventListener('change', () => {
    const mode = decideExportMode({ isSkinned: isSkinnedFile, keepRig: keepRig.checked });
    $('btn-export').textContent = mode.label;
    renderResults(null);
  });
  const texTarget = $('sel-tex-target');
  if (texTarget) texTarget.addEventListener('change', renderTexPanel);
  const preset = $('sel-anim-preset');
  if (preset) preset.addEventListener('change', () => {
    const custom = preset.value === 'custom';
    for (const id of ['anim-rot-tol', 'anim-pos-tol', 'anim-fps', 'anim-rot-bits', 'anim-pos-bits']) {
      const el = $(id); if (el) el.disabled = !custom;
    }
    if (!custom) {
      const p = animPreset(preset.value);
      $('anim-rot-tol').value = p.rotTolDeg;
      $('anim-pos-tol').value = p.posTolMm;
      $('anim-fps').value = p.targetFps;
      $('anim-rot-bits').value = p.rotBits;
      $('anim-pos-bits').value = p.posBits;
    }
  });
  $('opt-keep').addEventListener('input', (e) => { $('opt-keep-val').textContent = `${e.target.value}%`; });
  $('btn-orig').onclick = () => {
    if (!originalObj) return;
    $('btn-orig').classList.add('on'); $('btn-opt').classList.remove('on');
    viewer.setObject(originalObj);
  };
  $('btn-opt').onclick = () => {
    if (!optimizedObj) return;
    $('btn-opt').classList.add('on'); $('btn-orig').classList.remove('on');
    viewer.setObject(optimizedObj);
  };
  $('opt-wire').addEventListener('change', (e) => viewer.setDisplayMode(e.target.checked ? 'wireframe' : 'material'));
  $('btn-reset-view').onclick = () => viewer.resetCamera();
  // Probe/kiểm tự động: trạng thái JSON cho Playwright đọc.
  window.__modelOptimizer = { getState: getStateSnapshot };
  setStep(0);
}

if (typeof document !== 'undefined') {
  init().catch((e) => { console.error(e); const t = $('toast'); if (t) { t.textContent = 'Không tải được three.js (cần mạng để lấy CDN).'; t.classList.add('show'); } });
}
