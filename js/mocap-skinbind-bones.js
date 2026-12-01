// mocap-skinbind-bones.js — viewport hiện xương cho trang
// "Motion Capture + Skin Bind Studio" (repo Demo-Game3D).
//
// PURE + WRAPPER MỎNG: hàm pure buildSkeletonOverlayData() không DOM,
// không THREE, không API key — chạy được bằng Node trực tiếp
// (node test/test-mocap-skinbind-bones.js). Lớp BonesOverlay ở cuối file
// chỉ là wrapper mỏng: nhận THREE + scene từ trang, vẽ dữ liệu pure
// bằng InstancedMesh (chấm khớp / cylinder xương) + LineSegments (trục).
//
// NGUYÊN TẮC HIỂN THỊ — XƯƠNG TỐI ĐA, KHÔNG NHÃN CHỮ:
//   - Hiện skeleton đầy đủ: 1 đoạn cylinder nối cha -> con cho MỌI xương,
//     cộng đoạn stub kéo dài cho xương lá (bàn tay, bàn chân, ngón) để
//     xương hiện dài nhất có thể; 1 chấm khớp cho MỌI xương.
//   - TUYỆT ĐỐI KHÔNG vẽ tên xương trong viewport 3D: không text, không
//     sprite, không canvas label, không tooltip chữ nào gắn vào xương.
//     Tên xương CHỈ hiện trong panel/danh sách bên cạnh (HTML).
//     Dữ liệu pure không chứa bất kỳ trường label/text/sprite nào và
//     trả cờ hasTextObjects: false để test khẳng định điều đó.

// ---------- nhóm xương + màu ----------
// Mỗi nhóm 1 màu, chú thích màu nằm trong panel HTML (không trong viewport).
export const BONE_GROUPS = ['root', 'spine', 'arm', 'leg', 'finger'];
export const GROUP_COLORS = {
  root: 0xffd400,   // vàng — gốc / chậu (Hips, Pelvis)
  spine: 0x4da3ff,  // xanh dương — cột sống / ngực / cổ / đầu
  arm: 0x3ecf6e,    // xanh lá — tay (vai, cánh tay, cẳng tay, bàn tay)
  leg: 0xff7a1a,    // cam — chân (đùi, cẳng chân, bàn chân)
  finger: 0xff5ce1, // hồng — ngón tay / ngón chân
};
export const GROUP_LABELS = {
  root: 'Gốc / chậu',
  spine: 'Cột sống / cổ / đầu',
  arm: 'Tay',
  leg: 'Chân',
  finger: 'Ngón tay / ngón chân',
};
export const SELECT_COLOR = 0xffffff; // xương đang chọn: trắng + dày hơn
export const SELECT_THICKNESS_MULT = 2.5;
export const SELECT_RADIUS_MULT = 1.6;
export const GHOST_COLOR = 0x8b93a3; // ghost tư thế nghỉ: xám mờ
export const GHOST_OPACITY = 0.35;
export const AXIS_COLORS = { x: 0xff0000, y: 0x00ff00, z: 0x0000ff };

// Chấm khớp / xương dày theo chiều cao nhân vật (cùng quy ước với
// js/rig-overlay.js: nhân vật 1,0 m -> chấm 12 mm, xương 3,5 mm).
export function jointRadius(height = 1) { return Math.max(0.008, height * 0.012); }
export function boneRadius(height = 1) { return Math.max(0.003, height * 0.0035); }

// ---------- phân nhóm theo tên xương ----------
// Nhận mọi quy ước đặt tên: Mixamo (mixamorig:LeftArm), chibi/Blender
// (LeftArm, UpperArm_L, arm.L), UniRig (bone_9... -> rơi về 'spine'
// khi không nhận ra — ghi rõ là fallback, không đoán bừa thành tay/chân).
export function classifyBone(name) {
  const n = String(name || '').replace(/^mixamorig:/i, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!n) return 'spine';
  if (n.includes('finger') || n.includes('thumb') || n.includes('index')
    || n.includes('middle') || n.includes('ring') || n.includes('pinky')
    || n.includes('toe')) return 'finger';
  if (n === 'hips' || n === 'hip' || n.includes('pelvis') || n === 'root') return 'root';
  if (n.includes('spine') || n.includes('chest') || n.includes('neck')
    || n.includes('head') || n.includes('torso')) return 'spine';
  if (n.includes('shoulder') || n.includes('clavicle') || n.includes('arm')
    || n.includes('forearm') || n.includes('elbow') || n.includes('hand')
    || n.includes('wrist')) return 'arm';
  if (n.includes('upleg') || n.includes('thigh') || n.includes('leg')
    || n.includes('calf') || n.includes('knee') || n.includes('foot')
    || n.includes('ankle') || n.includes('shin')) return 'leg';
  return 'spine'; // fallback: tên lạ (vd bone_9 của UniRig) -> nhóm thân
}

// ---------- màu heatmap theo weight ----------
// Cùng thang với weightColor() trong trang: 0 xanh dương -> lá -> vàng -> đỏ.
const HEAT_STOPS = [[0x22, 0x33, 0xff], [0x00, 0xcc, 0x66], [0xff, 0xcc, 0x00], [0xff, 0x33, 0x00]];
export function weightToColorHex(w) {
  const t = Math.max(0, Math.min(1, w)) * (HEAT_STOPS.length - 1);
  const i = Math.min(HEAT_STOPS.length - 2, Math.floor(t)), f = t - i;
  const c = HEAT_STOPS[i].map((v, j) => Math.round(v + (HEAT_STOPS[i + 1][j] - v) * f));
  return (c[0] << 16) | (c[1] << 8) | c[2];
}

// ---------- tiện ích số thuần ----------
// Xoay vector đơn vị bằng quaternion [x,y,z,w] (thuần, không THREE).
function quatRotate(q, v) {
  if (!q || q.length < 4) return [...v];
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [
    v[0] + w * tx + (y * tz - z * ty),
    v[1] + w * ty + (z * tx - x * tz),
    v[2] + w * tz + (x * ty - y * tx),
  ];
}
function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function len(a) { return Math.hypot(a[0], a[1], a[2]); }
function norm(a) { const l = len(a); return l > 1e-9 ? scale(a, 1 / l) : [0, -1, 0]; }

function resolveParent(bone, byName, byIndex) {
  const p = bone.parent;
  if (p == null || p === '') return null;
  if (typeof p === 'number') return byIndex.get(p) || null;
  return byName.get(String(p)) || null;
}

// ---------- options mặc định ----------
// skeleton + chấm khớp: BẬT sẵn khi có nhân vật. Mọi lớp khác: TẮT sẵn,
// user bật bằng checkbox trong panel.
export function defaultBonesOptions() {
  return {
    showSkeleton: true,   // hiện skeleton + chấm khớp
    showJoints: true,     // chấm khớp (tắt thì chỉ còn đường xương)
    showAxes: false,      // trục local XYZ từng xương
    showGhost: false,     // ghost tư thế nghỉ (mờ)
    heatmap: false,       // màu xương theo weight bind
    meshVisible: true,    // false = chỉ hiện xương (ẩn mesh)
    thickness: 1,         // hệ số độ dày xương (slider 0.5–3)
    selectedBone: null,   // tên xương đang chọn (panel bấm) — tô sáng
    visibleGroups: { root: true, spine: true, arm: true, leg: true, finger: true },
    restPose: null,       // snapshot skeleton tư thế nghỉ (cho ghost)
    weightStats: null,    // [{bone, mean, max}] từ boneWeightStats (cho heatmap)
    axisLength: null,     // null = 0.05 * chiều cao
    stubLength: null,     // null = 0.045 * chiều cao
    height: null,         // null = đo từ bbox vị trí xương
  };
}

// ---------- hàm pure chính ----------
// skeleton: { bones: [{ name, pos: [x,y,z], parent: <tên|index|null>, quat?: [x,y,z,w] }] }
//   — cũng nhận trực tiếp mảng bones.
// opts: xem defaultBonesOptions().
// Trả { joints, segments, axes, ghost, groups, colors, stats, totals,
//        thickness, selectedBone, meshVisible, heatmap, visibleGroups,
//        hasTextObjects: false }.
// KHÔNG có bất kỳ đối tượng text/sprite/label nào trong output.
export function buildSkeletonOverlayData(skeleton, opts = {}) {
  const o = { ...defaultBonesOptions(), ...opts };
  o.visibleGroups = { ...defaultBonesOptions().visibleGroups, ...(opts.visibleGroups || {}) };
  const bones = Array.isArray(skeleton) ? skeleton : (skeleton && skeleton.bones) || [];
  const byName = new Map();
  const byIndex = new Map();
  bones.forEach((b, i) => { if (b && b.name != null) byName.set(String(b.name), b); byIndex.set(i, b); });
  const valid = bones.filter((b) => b && Array.isArray(b.pos) && b.pos.length >= 3
    && b.pos.every((c) => Number.isFinite(c)));

  // Chiều cao: span Y của vị trí xương; fallback opts.height / 1.8 m.
  let height = o.height;
  if (!height || !(height > 0)) {
    if (valid.length) {
      let mn = Infinity, mx = -Infinity;
      for (const b of valid) { if (b.pos[1] < mn) mn = b.pos[1]; if (b.pos[1] > mx) mx = b.pos[1]; }
      height = (mx - mn) > 0.1 ? (mx - mn) : 1.8;
    } else height = 1.8;
  }
  const jr = jointRadius(height);
  const br = boneRadius(height);
  const axisLen = o.axisLength != null ? o.axisLength : 0.05 * height;
  const stubLen = o.stubLength != null ? o.stubLength : 0.045 * height;
  const thickness = Math.max(0.25, Math.min(5, Number(o.thickness) || 1));
  const selected = o.selectedBone != null ? String(o.selectedBone) : null;

  const weightMap = new Map();
  if (o.heatmap && Array.isArray(o.weightStats)) {
    for (const r of o.weightStats) {
      if (r && r.bone != null && Number.isFinite(r.mean)) weightMap.set(String(r.bone), Math.max(0, Math.min(1, r.mean)));
    }
  }
  const colorFor = (boneName, group) => {
    if (weightMap.has(boneName)) return weightToColorHex(weightMap.get(boneName));
    return GROUP_COLORS[group];
  };
  const isVisibleGroup = (g) => o.visibleGroups[g] !== false;

  // Con của mỗi xương (để biết xương lá -> stub).
  const childrenOf = new Map();
  for (const b of valid) {
    const p = resolveParent(b, byName, byIndex);
    if (p) {
      const k = String(p.name);
      if (!childrenOf.has(k)) childrenOf.set(k, []);
      childrenOf.get(k).push(b);
    }
  }

  const joints = [];
  const segments = [];
  const axes = [];
  const perGroup = {};
  for (const g of BONE_GROUPS) perGroup[g] = { joints: 0, segments: 0 };
  let totalJoints = 0, totalSegments = 0;

  for (const b of valid) {
    totalJoints++;
    const group = classifyBone(b.name);
    if (!isVisibleGroup(group)) continue;
    const isSel = selected === String(b.name);
    joints.push({
      name: String(b.name), pos: [...b.pos], group,
      color: isSel ? SELECT_COLOR : colorFor(String(b.name), group),
      radius: jr * (isSel ? SELECT_RADIUS_MULT : 1),
      selected: isSel,
    });
    perGroup[group].joints++;
  }

  const pushSegment = (a, bPos, boneName, group, stub) => {
    totalSegments++;
    if (!isVisibleGroup(group)) return;
    const isSel = selected === String(boneName);
    const d = sub(bPos, a);
    segments.push({
      a: [...a], b: [...bPos], bone: String(boneName), group,
      color: isSel ? SELECT_COLOR : colorFor(String(boneName), group),
      thickness: thickness * (isSel ? SELECT_THICKNESS_MULT : 1),
      radius: br * thickness * (isSel ? SELECT_THICKNESS_MULT : 1),
      length: len(d), selected: isSel, stub: !!stub,
    });
    perGroup[group].segments++;
  };

  for (const b of valid) {
    const group = classifyBone(b.name);
    const p = resolveParent(b, byName, byIndex);
    if (p && Array.isArray(p.pos)) {
      pushSegment(p.pos, b.pos, b.name, group, false);
    }
    // Xương lá (không có con): stub kéo dài theo hướng cha -> xương để
    // xương hiện dài nhất có thể (bàn tay, bàn chân, ngón, đầu).
    const kids = childrenOf.get(String(b.name)) || [];
    if (!kids.length && p && Array.isArray(p.pos)) {
      const dir = norm(sub(b.pos, p.pos));
      pushSegment(b.pos, add(b.pos, scale(dir, stubLen)), b.name, group, true);
    }
  }

  // Trục local XYZ từng xương (màu X đỏ / Y lục / Z lam, độ dài cố định).
  if (o.showAxes) {
    for (const j of joints) {
      const bone = byName.get(j.name);
      const q = bone && bone.quat;
      for (const [axis, unit] of [['x', [1, 0, 0]], ['y', [0, 1, 0]], ['z', [0, 0, 1]]]) {
        const dir = quatRotate(q, unit);
        axes.push({
          bone: j.name, axis, color: AXIS_COLORS[axis],
          origin: [...j.pos], end: add(j.pos, scale(dir, axisLen)),
        });
      }
    }
  }

  // Ghost tư thế nghỉ: cùng skeleton ở tư thế nghỉ, màu xám mờ, hiện
  // CHỒNG lên skeleton hiện tại (không thay thế). Tôn trọng cùng toggle nhóm.
  let ghost = null;
  if (o.showGhost && o.restPose) {
    const g = buildSkeletonOverlayData(o.restPose, {
      ...o, restPose: null, showGhost: false, showAxes: false, heatmap: false,
    });
    const ghostJoints = g.joints.map((j) => ({ ...j, color: GHOST_COLOR, opacity: GHOST_OPACITY, ghost: true }));
    const ghostSegments = g.segments.map((s) => ({ ...s, color: GHOST_COLOR, opacity: GHOST_OPACITY, ghost: true }));
    ghost = { joints: ghostJoints, segments: ghostSegments };
  }

  return {
    joints, segments, axes, ghost,
    groups: Object.fromEntries(BONE_GROUPS.map((g) => [g, {
      color: GROUP_COLORS[g],
      joints: perGroup[g].joints, segments: perGroup[g].segments,
      visible: isVisibleGroup(g),
    }])),
    colors: { ...GROUP_COLORS },
    stats: {
      joints: joints.length, segments: segments.length,
      axes: axes.length,
      ghostJoints: ghost ? ghost.joints.length : 0,
      ghostSegments: ghost ? ghost.segments.length : 0,
      perGroup,
    },
    totals: { joints: totalJoints, segments: totalSegments },
    thickness, selectedBone: selected,
    meshVisible: o.meshVisible !== false,
    heatmap: !!(o.heatmap && weightMap.size > 0),
    visibleGroups: { ...o.visibleGroups },
    showSkeleton: o.showSkeleton !== false,
    showJoints: o.showJoints !== false,
    hasTextObjects: false,
  };
}

// ---------- wrapper THREE mỏng (browser) ----------
// Chỉ vẽ dữ liệu pure: InstancedMesh chấm khớp + cylinder xương +
// LineSegments trục + ghost mờ. Không tạo Sprite/Text/CanvasTexture.
const MAX_INSTANCES = 512;

export class BonesOverlay {
  // scene: viewer.scene (THREE.Scene); THREE: namespace three đã import ở trang.
  constructor(scene, THREE) {
    this.scene = scene;
    this.THREE = THREE;
    this.options = defaultBonesOptions();
    this.bones = [];       // THREE.Object3D xương đang theo dõi
    this.charObj = null;   // root nhân vật (để ẩn mesh khi chỉ hiện xương)
    this.restSnapshot = null;
    this.data = null;
    this.lastKey = '';
    this.group = new THREE.Group();
    this.group.name = 'MocapSkinbindBones';
    this.group.renderOrder = 999;
    this.scene.add(this.group);

    const sphere = new THREE.SphereGeometry(1, 12, 8);
    const cyl = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);
    const mkInst = (geo, mat) => {
      const inst = new THREE.InstancedMesh(geo, mat, MAX_INSTANCES);
      inst.frustumCulled = false;
      inst.renderOrder = 999;
      inst.count = 0;
      return inst;
    };
    this.jointInst = mkInst(sphere, new THREE.MeshBasicMaterial({ depthTest: false }));
    this.boneInst = mkInst(cyl, new THREE.MeshBasicMaterial({ depthTest: false }));
    this.ghostJointInst = mkInst(sphere, new THREE.MeshBasicMaterial({ depthTest: false, transparent: true, opacity: GHOST_OPACITY }));
    this.ghostBoneInst = mkInst(cyl, new THREE.MeshBasicMaterial({ depthTest: false, transparent: true, opacity: GHOST_OPACITY }));
    this.group.add(this.jointInst, this.boneInst, this.ghostJointInst, this.ghostBoneInst);

    // Trục XYZ: 1 LineSegments, buffer đủ cho MAX_INSTANCES khớp x 3 trục.
    const axisGeo = new THREE.BufferGeometry();
    axisGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_INSTANCES * 3 * 2 * 3), 3));
    axisGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(MAX_INSTANCES * 3 * 2 * 3), 3));
    this.axisLines = new THREE.LineSegments(axisGeo, new THREE.LineBasicMaterial({
      vertexColors: true, depthTest: false, transparent: true, opacity: 0.95,
    }));
    this.axisLines.frustumCulled = false;
    this.axisLines.renderOrder = 999;
    this.group.add(this.axisLines);
  }

  // Gắn xương mới (sau import / Auto-Rig): chụp snapshot tư thế nghỉ
  // (vị trí thế giới lúc này) để làm ghost, rồi vẽ ngay.
  setBones(boneObjects, charObj) {
    this.bones = (boneObjects || []).filter((b) => b && b.isBone);
    this.charObj = charObj || null;
    if (this.charObj) this.charObj.updateMatrixWorld(true);
    this.restSnapshot = this.bones.length ? { bones: this._snapshot() } : null;
    this.lastKey = '';
    this.update();
  }

  _snapshot() {
    const THREE = this.THREE;
    return this.bones.map((b) => {
      const wp = new THREE.Vector3();
      b.getWorldPosition(wp);
      const wq = new THREE.Quaternion();
      b.getWorldQuaternion(wq);
      const parent = b.parent && b.parent.isBone ? b.parent.name : null;
      return { name: b.name, pos: [wp.x, wp.y, wp.z], parent, quat: [wq.x, wq.y, wq.z, wq.w] };
    });
  }

  setOptions(partial) {
    Object.assign(this.options, partial || {});
    if (partial && 'visibleGroups' in partial) {
      this.options.visibleGroups = { ...this.options.visibleGroups, ...partial.visibleGroups };
    }
    if (this.charObj && partial && 'meshVisible' in partial) {
      this.charObj.visible = !!partial.meshVisible;
    }
    this.update();
  }

  setWeightStats(rows) {
    this.options.weightStats = Array.isArray(rows) ? rows : null;
    this.update();
  }

  selectBone(name) {
    const found = this.bones.some((b) => b.name === name);
    this.options.selectedBone = found ? name : null;
    this.update();
    return found;
  }

  setVisible(v) { this.group.visible = !!v; }
  getData() { return this.data; }

  // Vẽ lại từ vị trí xương hiện tại. Bỏ qua khi key (vị trí + options)
  // không đổi — onTick gọi mỗi frame nhưng idle thì không vẽ lại.
  update() {
    if (!this.bones.length) {
      this.data = buildSkeletonOverlayData({ bones: [] }, this.options);
      this.jointInst.count = 0; this.boneInst.count = 0;
      this.ghostJointInst.count = 0; this.ghostBoneInst.count = 0;
      this.axisLines.geometry.setDrawRange(0, 0);
      return this.data;
    }
    if (this.charObj) this.charObj.updateMatrixWorld(true);
    const live = { bones: this._snapshot() };
    const data = buildSkeletonOverlayData(live, {
      ...this.options, restPose: this.restSnapshot,
    });
    const key = JSON.stringify(live.bones.map((b) => b.pos.map((c) => c.toFixed(4))))
      + '|' + JSON.stringify([this.options.showSkeleton, this.options.showJoints, this.options.showAxes,
        this.options.showGhost, this.options.heatmap, this.options.thickness,
        this.options.selectedBone, this.options.visibleGroups, this.options.meshVisible,
        this.options.weightStats ? this.options.weightStats.length : 0]);
    if (key === this.lastKey) { this.data = data; return data; }
    this.lastKey = key;
    this.data = data;
    this._draw(data);
    return data;
  }

  _draw(data) {
    const THREE = this.THREE;
    const show = data.showSkeleton !== false;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    const p = new THREE.Vector3(), col = new THREE.Color();
    const up = new THREE.Vector3(0, 1, 0);
    const a = new THREE.Vector3(), b = new THREE.Vector3(), dir = new THREE.Vector3(), mid = new THREE.Vector3();

    const drawJoints = (inst, joints) => {
      const n = Math.min(joints.length, MAX_INSTANCES);
      inst.count = show ? n : 0;
      for (let i = 0; i < n; i++) {
        const j = joints[i];
        p.set(j.pos[0], j.pos[1], j.pos[2]);
        m.compose(p, q.identity(), s.set(j.radius, j.radius, j.radius));
        inst.setMatrixAt(i, m);
        inst.setColorAt(i, col.setHex(j.color));
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    };
    const drawBones = (inst, segments) => {
      const n = Math.min(segments.length, MAX_INSTANCES);
      inst.count = show ? n : 0;
      for (let i = 0; i < n; i++) {
        const sg = segments[i];
        a.set(sg.a[0], sg.a[1], sg.a[2]);
        b.set(sg.b[0], sg.b[1], sg.b[2]);
        dir.subVectors(b, a);
        const length = Math.max(dir.length(), 1e-6);
        mid.addVectors(a, b).multiplyScalar(0.5);
        q.setFromUnitVectors(up, dir.normalize());
        m.compose(mid, q, s.set(sg.radius, length, sg.radius));
        inst.setMatrixAt(i, m);
        inst.setColorAt(i, col.setHex(sg.color));
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    };

    drawJoints(this.jointInst, data.showJoints !== false ? data.joints : []);
    drawBones(this.boneInst, data.segments);
    if (data.ghost) {
      drawJoints(this.ghostJointInst, data.showJoints !== false ? data.ghost.joints : []);
      drawBones(this.ghostBoneInst, data.ghost.segments);
    } else {
      this.ghostJointInst.count = 0;
      this.ghostBoneInst.count = 0;
    }

    // Trục XYZ: ghi vị trí + màu từng đầu mút vào buffer có sẵn.
    const posAttr = this.axisLines.geometry.attributes.position;
    const colAttr = this.axisLines.geometry.attributes.color;
    const n = show ? Math.min(data.axes.length, MAX_INSTANCES * 3) : 0;
    for (let i = 0; i < n; i++) {
      const ax = data.axes[i];
      posAttr.setXYZ(i * 2, ax.origin[0], ax.origin[1], ax.origin[2]);
      posAttr.setXYZ(i * 2 + 1, ax.end[0], ax.end[1], ax.end[2]);
      col.setHex(ax.color);
      colAttr.setXYZ(i * 2, col.r, col.g, col.b);
      colAttr.setXYZ(i * 2 + 1, col.r, col.g, col.b);
    }
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    this.axisLines.geometry.setDrawRange(0, n * 2);
  }

  dispose() {
    this.scene.remove(this.group);
    this.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
    this.bones = [];
    this.charObj = null;
  }
}
