// mocap-skinbind-preview.js — Skeleton preview từ clip BVH cho trang
// "Motion Capture + Skin Bind Studio" (tools/mocap-skinbind.html).
//
// Vấn đề nó giải quyết (2026-12-01): khi đã nạp clip BVH (vd. CMU Walk)
// mà chưa có nhân vật, viewport chỉ là lưới trống — user không thấy clip
// làm gì và không đo được gì. Module này vẽ skeleton 31 khớp dạng
// stick-figure (đoạn thẳng + chấm khớp) theo đúng tư thế từng frame của
// clip, để scrub/Phát/Audit/Đo tay vung đo được trên skeleton clip trước
// khi có nhân vật.
//
// Thiết kế:
// - parseBvhHierarchy(): chỉ đọc phần HIERARCHY của BVH (tên khớp, cha,
//   OFFSET) — KHÔNG sửa js/mocap-bvh.js (file nhóm khác); phần MOTION
//   tái dùng parseBVH() có sẵn (track quaternion/position từng khớp).
// - Đơn vị BVH không cố định (CMU 02_01 cao ~25 đơn vị) nên tự đo chiều
//   cao tư thế nghỉ rồi scale nhóm về ~1,7 m + dời gốc về tâm viewport.
// - Pure: chỉ dùng THREE, không DOM — dùng được trong Node test.
//
// Không dùng cho clip FBX/GLB (không có text BVH để đọc hierarchy).
import * as THREE from 'three';
import { parseBVH, bvhBoneToRole } from './mocap-bvh.js';

export const PREVIEW_TARGET_HEIGHT_M = 1.7;

// ---------- đọc HIERARCHY ----------
export function parseBvhHierarchy(text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('BVH: empty text');
  const tokens = text.replace(/[{}]/g, (m) => ` ${m} `).split(/\s+/).filter(Boolean);
  const hi = tokens.indexOf('HIERARCHY');
  if (hi < 0) throw new Error('BVH: missing HIERARCHY');
  const mi = tokens.indexOf('MOTION');
  const body = tokens.slice(hi + 1, mi < 0 ? undefined : mi);
  const joints = [];
  const byName = new Map();
  let i = 0;
  function addJoint(name, parent, isEnd) {
    const j = { name, parent: parent || null, offset: [0, 0, 0], isEnd: !!isEnd, children: [] };
    joints.push(j);
    byName.set(name, j);
    if (parent && byName.has(parent)) byName.get(parent).children.push(name);
    return j;
  }
  // Đọc 1 node ROOT/JOINT (đệ quy). body[i] là 'ROOT' hoặc 'JOINT'.
  function parseNode(parentName) {
    const kind = body[i];
    if (kind !== 'ROOT' && kind !== 'JOINT') throw new Error(`BVH: expected ROOT/JOINT, got '${kind}' at token ${i}`);
    const name = body[i + 1];
    if (!name || name === '{') throw new Error('BVH: joint without a name');
    i += 2;
    if (body[i] !== '{') throw new Error(`BVH: expected '{' after ${name}`);
    i++;
    const joint = addJoint(name, parentName, false);
    while (i < body.length && body[i] !== '}') {
      const tok = body[i];
      if (tok === 'OFFSET') {
        joint.offset = [parseFloat(body[i + 1]), parseFloat(body[i + 2]), parseFloat(body[i + 3])];
        i += 4;
      } else if (tok === 'CHANNELS') {
        const n = parseInt(body[i + 1], 10);
        i += 2 + (Number.isFinite(n) ? n : 0);
      } else if (tok === 'JOINT') {
        parseNode(name);
      } else if (tok === 'End') {
        // 'End' 'Site' '{' OFFSET x y z '}'
        i += 2; // bỏ 'End' 'Site'
        if (body[i] !== '{') throw new Error(`BVH: expected '{' after End Site of ${name}`);
        i++;
        let endOffset = [0, 0, 0];
        while (i < body.length && body[i] !== '}') {
          if (body[i] === 'OFFSET') {
            endOffset = [parseFloat(body[i + 1]), parseFloat(body[i + 2]), parseFloat(body[i + 3])];
            i += 4;
          } else i++;
        }
        if (body[i] === '}') i++;
        const end = addJoint(`${name}_End`, name, true);
        end.offset = endOffset;
      } else {
        i++; // token lạ: bỏ qua để không kẹt
      }
    }
    if (body[i] === '}') i++;
    return joint;
  }
  const roots = [];
  while (i < body.length) {
    if (body[i] === 'ROOT' || body[i] === 'JOINT') roots.push(parseNode(null).name);
    else i++;
  }
  if (!joints.length) throw new Error('BVH: no joints in HIERARCHY');
  return { joints, roots, byName };
}

// Chiều cao tư thế nghỉ (maxY - minY, đơn vị BVH) — đi bộ cây hierarchy
// cộng dồn OFFSET từ gốc.
export function previewRestHeight(hierarchy) {
  const { joints, roots, byName } = hierarchy;
  const pos = new Map();
  const walk = (j, parentPos) => {
    const p = [parentPos[0] + j.offset[0], parentPos[1] + j.offset[1], parentPos[2] + j.offset[2]];
    pos.set(j.name, p);
    for (const c of j.children) walk(byName.get(c), p);
  };
  for (const r of roots) walk(byName.get(r), [0, 0, 0]);
  let minY = Infinity, maxY = -Infinity;
  for (const p of pos.values()) {
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  }
  return { height: maxY - minY, minY, maxY, joints: joints.length };
}

export function previewScaleForHeight(height, target = PREVIEW_TARGET_HEIGHT_M) {
  if (!height || !Number.isFinite(height) || height <= 0) return 1;
  return target / height;
}

// ---------- dựng skeleton + clip ----------
export function buildPreviewSkeleton(THREE_NS, hierarchy, restPose) {
  const T = THREE_NS || THREE;
  const group = new T.Group();
  group.name = 'BvhPreviewSkeleton';
  const jointsByName = new Map();
  for (const j of hierarchy.joints) {
    const o = new T.Object3D();
    o.name = j.name;
    o.position.set(j.offset[0], j.offset[1], j.offset[2]);
    jointsByName.set(j.name, o);
  }
  for (const j of hierarchy.joints) {
    const o = jointsByName.get(j.name);
    if (j.parent) jointsByName.get(j.parent).add(o);
    else group.add(o);
  }
  // Vị trí nghỉ của gốc = vị trí frame đầu (parseBVH.restPose); track
  // position của clip sẽ ghi đè theo từng frame khi phát/scrub.
  if (restPose) {
    for (const r of hierarchy.roots) {
      const rp = restPose[r];
      if (rp && rp.position) jointsByName.get(r).position.set(rp.position[0], rp.position[1], rp.position[2]);
    }
  }
  return { group, jointsByName };
}

export function buildPreviewClip(THREE_NS, parsed) {
  const T = THREE_NS || THREE;
  const anim = parsed.animations && parsed.animations[0];
  if (!anim) throw new Error('BVH: no animation tracks');
  const tracks = [];
  for (const t of anim.tracks || []) {
    if (typeof t.name === 'string' && t.name.endsWith('.quaternion')) {
      tracks.push(new T.QuaternionKeyframeTrack(t.name, t.times, t.values));
    } else if (typeof t.name === 'string' && t.name.endsWith('.position')) {
      // ĐI TẠI CHỖ (2026-12-01, sau khi tự xem ảnh): clip Walk có root
      // motion +Z ~4 m nên skeleton đi ra khỏi khung hình giữa clip —
      // scrub không thấy được tư thế. Đóng băng X/Z của track vị trí gốc
      // ở giá trị frame đầu (gốc đã được dời về tâm viewport), CHỈ GIỮ
      // Y (nhịp nhún dọc của dáng đi). Mọi góc khớp theo frame giữ
      // nguyên; chỉ có số đo tay vung là không còn cộng phần tịnh tiến
      // về trước (đo vung tay quanh thân, không đo quãng đường đi).
      const values = Float32Array.from(t.values);
      const x0 = values[0], z0 = values[2];
      for (let i = 0; i < values.length; i += 3) { values[i] = x0; values[i + 2] = z0; }
      tracks.push(new T.VectorKeyframeTrack(t.name, t.times, values));
    }
  }
  if (!tracks.length) throw new Error('BVH: no usable tracks');
  return new T.AnimationClip(anim.name || 'BVH', anim.duration, tracks);
}

// Một lần gọi duy nhất cho trang: text BVH -> { group, jointsByName,
// hierarchy, clip, duration, jointCount, restHeight, scale }.
export function buildPreviewFromBvh(THREE_NS, bvhText, fileName) {
  const T = THREE_NS || THREE;
  const hierarchy = parseBvhHierarchy(bvhText);
  const { parsed } = parseBVH(bvhText, fileName);
  const { height } = previewRestHeight(hierarchy);
  const scale = previewScaleForHeight(height);
  const { group, jointsByName } = buildPreviewSkeleton(T, hierarchy, parsed.restPose);
  group.scale.setScalar(scale);
  // Dời nhóm để vị trí gốc frame đầu về tâm viewport (x/z) — clip Walk
  // đi từ xa về gần, không dời thì nhân vật đứng lệch khung lúc đầu.
  const rootName = hierarchy.roots[0];
  const rp = parsed.restPose && parsed.restPose[rootName];
  if (rp && rp.position) group.position.set(-rp.position[0] * scale, 0, -rp.position[2] * scale);
  const clip = buildPreviewClip(T, parsed);
  const jointCount = hierarchy.joints.filter((j) => !j.isEnd).length;
  return { group, jointsByName, hierarchy, clip, duration: clip.duration, jointCount, restHeight: height, scale, fileName: fileName || 'BVH' };
}

// Kẹp thời gian sample ngay trước cuối clip — cùng lý do clampSampleTime
// trong trang: LoopRepeat wrap t=duration về frame 0.
export function clampPreviewTime(t, duration) {
  if (!duration || duration <= 0) return Math.max(0, t);
  return Math.min(Math.max(0, t), Math.max(0, duration - 1 / 60));
}

// Đặt tư thế preview tại t (giờ). Cùng pattern samplePoseAt của trang:
// play(); paused=false; setTime(t) — KHÔNG pause (action paused làm
// mixer.setTime luôn đánh giá ở t=0 trên three r160).
export function samplePreviewPose(mixer, action, duration, t) {
  const tc = clampPreviewTime(t, duration);
  action.play();
  action.paused = false;
  mixer.setTime(tc);
  return tc;
}

// Góc tại b (độ) từ 3 điểm {x,y,z} — dùng cho audit trên skeleton preview.
export function jointAngleDeg(a, b, c) {
  if (!a || !b || !c) return null;
  const v1x = a.x - b.x, v1y = a.y - b.y, v1z = a.z - b.z;
  const v2x = c.x - b.x, v2y = c.y - b.y, v2z = c.z - b.z;
  const l1 = Math.hypot(v1x, v1y, v1z), l2 = Math.hypot(v2x, v2y, v2z);
  if (l1 < 1e-9 || l2 < 1e-9) return null;
  const d = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y + v1z * v2z) / (l1 * l2)));
  return (Math.acos(d) * 180) / Math.PI;
}

// Role (23 vai trò mapping) -> khớp preview, từ tên khớp BVH.
export function previewRoleMap(jointsByName, boneToRoleFn) {
  const fn = boneToRoleFn || bvhBoneToRole;
  const map = new Map();
  for (const [name, obj] of jointsByName) {
    if (name.endsWith('_End')) continue;
    let r = null;
    try { r = fn(name); } catch (_) { r = null; }
    // bvhBoneToRole trả về STRING role (vd. 'handL'); có hàm khác có thể
    // trả {role} — nhận cả hai dạng.
    const role = typeof r === 'string' ? r : (r && r.role);
    if (role && !map.has(role)) map.set(role, obj);
  }
  return map;
}

// Vẽ stick-figure: đoạn thẳng cha -> con + chấm khớp. Cập nhật mỗi frame
// từ vị trí world của khớp (đã gồm scale nhóm + tư thế clip).
export class PreviewOverlay {
  constructor(scene, THREE_NS) {
    this.THREE = THREE_NS || THREE;
    this.scene = scene;
    this.group = new this.THREE.Group();
    this.group.name = 'BvhPreviewOverlay';
    this.lineGeo = new this.THREE.BufferGeometry();
    this.pointGeo = new this.THREE.BufferGeometry();
    this.lineMat = new this.THREE.LineBasicMaterial({ color: 0x4da3ff });
    this.pointMat = new this.THREE.PointsMaterial({ color: 0xffffff, size: 0.03, sizeAttenuation: true });
    this.lines = null;
    this.points = null;
    this.joints = [];
    this.jointObjs = [];
    this.tmp = new this.THREE.Vector3();
    this.group.visible = true;
    scene.add(this.group);
  }
  setSkeleton(jointsByName, hierarchy) {
    this.joints = [];
    for (const j of hierarchy.joints) {
      if (!j.parent) continue;
      const child = jointsByName.get(j.name);
      const parent = jointsByName.get(j.parent);
      if (child && parent) this.joints.push({ child, parent });
    }
    const segCount = this.joints.length;
    this.linePos = new Float32Array(segCount * 6);
    this.lineGeo.setAttribute('position', new this.THREE.BufferAttribute(this.linePos, 3));
    if (this.lines) this.group.remove(this.lines);
    this.lines = new this.THREE.LineSegments(this.lineGeo, this.lineMat);
    this.lines.frustumCulled = false;
    this.group.add(this.lines);
    this.jointObjs = [...jointsByName.values()];
    const pts = new Float32Array(this.jointObjs.length * 3);
    this.pointGeo.setAttribute('position', new this.THREE.BufferAttribute(pts, 3));
    if (this.points) this.group.remove(this.points);
    this.points = new this.THREE.Points(this.pointGeo, this.pointMat);
    this.points.frustumCulled = false;
    this.group.add(this.points);
    this.update();
  }
  update() {
    if (!this.lines || !this.points) return;
    const v = this.tmp;
    let k = 0;
    for (const { child, parent } of this.joints) {
      child.getWorldPosition(v);
      const cx = v.x, cy = v.y, cz = v.z;
      parent.getWorldPosition(v);
      this.linePos[k++] = v.x; this.linePos[k++] = v.y; this.linePos[k++] = v.z;
      this.linePos[k++] = cx; this.linePos[k++] = cy; this.linePos[k++] = cz;
    }
    this.lineGeo.attributes.position.needsUpdate = true;
    const arr = this.pointGeo.attributes.position.array;
    let p = 0;
    for (const o of this.jointObjs) {
      o.getWorldPosition(v);
      arr[p++] = v.x; arr[p++] = v.y; arr[p++] = v.z;
    }
    this.pointGeo.attributes.position.needsUpdate = true;
  }
  setVisible(v) { this.group.visible = !!v; }
  dispose() {
    if (this.scene) this.scene.remove(this.group);
    this.lineGeo.dispose();
    this.pointGeo.dispose();
    this.lineMat.dispose();
    this.pointMat.dispose();
  }
}
