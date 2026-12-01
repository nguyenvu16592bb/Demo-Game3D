// mocap-skinbind-sample.js — Nhân vật mẫu procedural cho trang
// "Motion Capture + Skin Bind Studio" (tools/mocap-skinbind.html).
//
// Vấn đề nó giải quyết (2026-12-01): khi chưa nhập file nhân vật từ máy,
// toàn bộ quy trình của trang bị khóa (Auto-Rig, Bind, Phát, Audit, Xuất
// đều disabled với lý do "Chưa có nhân vật") và trang không có nút nhân
// vật mẫu. Nút "Dùng nhân vật mẫu" dựng nhân vật này trong trình duyệt —
// KHÔNG tải GLB từ GitHub (quy tắc repo: không đẩy file nhị phân).
//
// Nhân vật: mesh humanoid dựng từ capsule/sphere/box, cao ~1,80 m, Y-up,
// chân ở y=0, mặt hướng +Z, tư thế A-pose nhẹ (tay chếch ra ~10° để tách
// khỏi thân, 2 chân tách nhau ~5 cm để Auto-Rig đo được điểm tách chân).
// Mesh-only (0 xương, 0 skin) để Auto-Rig chạy được; skeleton do Auto-Rig
// tạo ra từ mesh này.
//
// Pure: chỉ dùng THREE, không DOM — dùng được trong Node test (three thật).
import * as THREE from 'three';

export const SAMPLE_CHARACTER_NAME = 'Nhan vat mau (procedural)';
export const SAMPLE_HEIGHT_M = 1.8;

const V = (x, y, z) => new THREE.Vector3(x, y, z);

function capsuleBetween(a, b, r, radialSegs = 16) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const geo = new THREE.CapsuleGeometry(r, Math.max(0.01, len - 2 * r), 6, radialSegs);
  const q = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  geo.applyQuaternion(q);
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  geo.translate(mid.x, mid.y, mid.z);
  return geo;
}

function sphereAt(c, r) {
  const geo = new THREE.SphereGeometry(r, 20, 14);
  geo.translate(c.x, c.y, c.z);
  return geo;
}

function boxAt(c, w, h, d) {
  const geo = new THREE.BoxGeometry(w, h, d);
  geo.translate(c.x, c.y, c.z);
  return geo;
}

// Gộp các geometry indexed (position/normal/uv) thành 1 geometry duy nhất.
// Viết tay thay vì BufferGeometryUtils.mergeGeometries để module chỉ import
// 'three' (test Node dùng resolve-hook chỉ map bare 'three').
export function mergeGeometriesSimple(geos) {
  let vCount = 0, iCount = 0;
  for (const g of geos) {
    vCount += g.attributes.position.count;
    iCount += g.index ? g.index.count : g.attributes.position.count;
  }
  const pos = new Float32Array(vCount * 3);
  const nor = new Float32Array(vCount * 3);
  const uv = new Float32Array(vCount * 2);
  const idx = new Uint32Array(iCount);
  let vo = 0, io = 0;
  for (const g of geos) {
    const p = g.attributes.position;
    const n = g.attributes.normal;
    const u = g.attributes.uv;
    pos.set(p.array, vo * 3);
    if (n) nor.set(n.array, vo * 3);
    if (u) uv.set(u.array, vo * 2);
    if (g.index) {
      for (let i = 0; i < g.index.count; i++) idx[io + i] = g.index.array[i] + vo;
      io += g.index.count;
    } else {
      for (let i = 0; i < p.count; i++) idx[io + i] = vo + i;
      io += p.count;
    }
    vo += p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

// Sơ đồ cơ thể (m, H ≈ 1,80): đầu 1,68 · cổ 1,44–1,55 · vai 1,42 ·
// khuỷu 1,16 · cổ tay 0,90 · hông 0,95 · gối 0,52 · cổ chân 0,10 · bàn chân 0.
// Chân ở x=±0,13 (mép trong đùi 0,045 nằm ngoài khe |x|<0,03) để 2 chân tách hẳn.
export function sampleBodyParts() {
  const L = 1, R = -1;
  const parts = [
    capsuleBetween(V(0, 0.98, 0), V(0, 1.44, 0), 0.155), // thân
    sphereAt(V(0, 0.98, 0), 0.15), // chậu
    capsuleBetween(V(0, 1.44, 0), V(0, 1.55, 0), 0.055), // cổ
    sphereAt(V(0, 1.68, 0), 0.115), // đầu
    capsuleBetween(V(0.21 * L, 1.42, 0), V(0.30 * L, 1.16, 0), 0.055), // tay trên L
    capsuleBetween(V(0.21 * R, 1.42, 0), V(0.30 * R, 1.16, 0), 0.055), // tay trên R
    capsuleBetween(V(0.30 * L, 1.16, 0), V(0.335 * L, 0.90, 0), 0.045), // cẳng tay L
    capsuleBetween(V(0.30 * R, 1.16, 0), V(0.335 * R, 0.90, 0), 0.045), // cẳng tay R
    sphereAt(V(0.34 * L, 0.83, 0), 0.05), // bàn tay L
    sphereAt(V(0.34 * R, 0.83, 0), 0.05), // bàn tay R
    // Chân ở x=±0,13: mép trong đùi (0,13−0,085=0,045) nằm ngoài khe giữa
    // (|x|<0,03) nên 2 chân tách hẳn — Auto-Rig đo được điểm tách chân.
    capsuleBetween(V(0.13 * L, 0.95, 0), V(0.13 * L, 0.52, 0), 0.085), // đùi L
    capsuleBetween(V(0.13 * R, 0.95, 0), V(0.13 * R, 0.52, 0), 0.085), // đùi R
    capsuleBetween(V(0.13 * L, 0.52, 0), V(0.13 * L, 0.10, 0), 0.062), // cẳng chân L
    capsuleBetween(V(0.13 * R, 0.52, 0), V(0.13 * R, 0.10, 0), 0.062), // cẳng chân R
    boxAt(V(0.13 * L, 0.03, 0.07), 0.09, 0.06, 0.24), // bàn chân L
    boxAt(V(0.13 * R, 0.03, 0.07), 0.09, 0.06, 0.24), // bàn chân R
  ];
  return parts;
}

function toTriples(posAttr, step = 1) {
  const out = [];
  for (let i = 0; i < posAttr.count; i += step) {
    out.push([posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i)]);
  }
  return out;
}

// Dựng nhân vật mẫu. Trả về { object, stats } với stats cùng hình dạng
// analyzeCharacter() trong js/import.js trả (meshes, skinnedMeshes, tris,
// verts, bones, jointCount, height, feetMinY, positions, positionsFull,
// rigUsable) để trang dùng chung đường loadCharacter/Auto-Rig.
export function buildSampleCharacter(THREE_NS) {
  const T = THREE_NS || THREE;
  const geo = mergeGeometriesSimple(sampleBodyParts());
  geo.computeBoundingBox();
  const box = geo.boundingBox;
  const height = box.max.y - box.min.y;
  const mesh = new T.Mesh(geo, new T.MeshStandardMaterial({ color: 0x8a8f98, roughness: 0.9, metalness: 0 }));
  mesh.name = 'SampleCharacterMesh';
  const group = new T.Group();
  group.name = 'SampleCharacter';
  group.add(mesh);
  const posAttr = geo.attributes.position;
  const verts = posAttr.count;
  const tris = Math.round((geo.index ? geo.index.count : verts) / 3);
  const step = Math.max(1, Math.floor(verts / 4000));
  const stats = {
    name: SAMPLE_CHARACTER_NAME,
    size: 0,
    meshes: 1, skinnedMeshes: 0,
    tris, verts,
    bones: [], jointCount: 0,
    height, feetMinY: box.min.y,
    positions: toTriples(posAttr, step),
    positionsFull: toTriples(posAttr, 1),
    rigUsable: false,
  };
  return { object: group, stats };
}
