// export-fbx.js — write a REAL binary FBX 7.4 file (version 7400) in the
// browser, no server, no Blender. Pure module: no DOM access.
//
// API: exportCharacterFBX(scene, procClips, roleBoneMap, opts={}) ->
//   Promise<Blob> (type 'application/octet-stream').
//   opts: { signal?: AbortSignal, onProgress?: (frac 0..1, subLabel?) => void }
//
// The clip input is the SAME shape exportCharacterGLB (js/export.js) takes:
// procClips are the already-accepted procedural clips (the caller filters
// with exportableClips in js/retarget.js), each { name, duration, tracks }
// with tracks { bone: <role key>, axis: 'x'|'y'|'z', unit: 'deg'|'m',
// times, values }. Clip resolution (role key -> real bone name, per-axis
// 'deg' tracks combined to quaternions, relative 'm' tracks resolved to
// absolute positions) intentionally mirrors js/export.js exactly — the
// keyToRole map below is copied verbatim from exportCharacterGLB so the
// FBX and GLB exports animate the same bones (verified against
// js/export.js:100 — armL -> 'upperArmL', armR -> 'upperArmR').
//
// Format notes (verified against a Blender 5.1.2 reference export,
// ~/workspace/animation-export-test/ref.fbx + its dump):
//   - Header: 23-byte magic 'Kaydara FBX Binary  \0\x1a\0' + uint32 version.
//     (The magic is 23 bytes, NOT 21 — the trailing \x1a\0 is part of it.)
//   - Node record (version < 7500): uint32 endOffset, uint32 numProperties,
//     uint32 propertyListLen, uint8 nameLen, name, properties, children,
//     then a 13-byte null record after a node's children (and after the
//     top-level node list). endOffset is absolute, counted from file start.
//   - Property types: Y int16, C bool, I int32, F float32, D float64,
//     L int64, f/d/l/i/b arrays (count, encoding, byteLen, data — encoding
//     0 = uncompressed, always used here: no zlib in the browser), S string,
//     R raw bytes.
//   - Object names use the FBX 'long name' form 'Name\x00\x01Class'.
//   - Time: 46186158000 KTime ticks per second; KeyTime is int64,
//     KeyValueFloat is float32. Linear keys carry KeyAttrFlags 24836
//     (0x6104: linear interpolation + auto tangent), the same value Blender
//     writes.
//   - Units: scene values are metres; GlobalSettings UnitScaleFactor is
//     100.0 (1 file unit = 100 cm = 1 m), so Blender and three.js read a
//     1.80 m character as 1.80 m, not 180 m. Up axis Y, front axis Z.
//   - Rotation animation is Euler XYZ in degrees (the same order
//     quatToEulerXYZ in js/clip-tracks.js produces, and the order
//     three.js FBXLoader recomposes with). Translation animation is
//     absolute (rest position + relative 'm' offset, via
//     buildMetrePositionTracks from js/export.js).
//   - Skin: one Deformer 'Skin' per skinned mesh, one Deformer 'Cluster'
//     per influencing bone, max 4 influences per vertex, weights normalised
//     to sum 1, zero weights dropped. Cluster matrices follow Blender's
//     exporter (column-major, as three.js Matrix4.elements stores them):
//     Transform = boneWorld^-1 @ meshWorld (mesh in bone space),
//     TransformLink = boneWorld, TransformAssociateModel = identity (no
//     separate Armature Null model — the rig root is the scene root).
//   - Material: ONE Lambert material (diffuse colour from the first mesh's
//     three.js material, sRGB). FBX v1 does NOT embed textures — only the
//     Lambert colour is written.
//   - Footer: Blender's layout — 13-byte null record, 16-byte FOOT_ID,
//     4 zero bytes, zero padding to a 16-byte boundary, uint32 version,
//     120 zero bytes, 16-byte closing magic.
//   - A scene with no mesh and no skeleton is REFUSED (throw) instead of
//     writing a header-only file with no geometry.
//
// Limits (honest): no textures, no morph targets, no scale animation,
// no multi-material (first material only), no embedded media. Bone rest
// rotations are stored as XYZ Euler (gimbal-lock poses lose the exact
// quaternion, same as the rotation curves). Leaf-bone display length is
// not stored, so Blender shows leaf bones with its default length on
// re-import (heads, skinning and animation are exact).

import { quatToEulerXYZ, combineAxisTracksToQuats } from './clip-tracks.js';
import { buildMetrePositionTracks } from './export.js';

export const FBX_VERSION = 7400;
export const FBX_KTIME_PER_SECOND = 46186158000;
export const FBX_UNIT_SCALE_FACTOR = 100.0;

// Same map as exportCharacterGLB in js/export.js (see header note).
const KEY_TO_ROLE = {
  hips: 'hips', spine: 'spine', armL: 'upperArmL', armR: 'upperArmR',
  legL: 'thighL', legR: 'thighR', head: 'head',
};

const HEAD_MAGIC = new Uint8Array([
  0x4b, 0x61, 0x79, 0x64, 0x61, 0x72, 0x61, 0x20, 0x46, 0x42, 0x58, 0x20,
  0x42, 0x69, 0x6e, 0x61, 0x72, 0x79, 0x20, 0x20, 0x00, 0x1a, 0x00,
]); // 'Kaydara FBX Binary  \0\x1a\0' (23 bytes)
const FOOT_ID = new Uint8Array([
  0xfa, 0xbc, 0xab, 0x09, 0xd0, 0xc8, 0xd4, 0x66,
  0xb1, 0x76, 0xfb, 0x83, 0x1c, 0xf7, 0x26, 0x7e,
]);
const FOOT_MAGIC = new Uint8Array([
  0xf8, 0x5a, 0x8c, 0x6a, 0xde, 0xf5, 0xd9, 0x7e,
  0xec, 0xe9, 0x0c, 0xe3, 0x75, 0x8f, 0x29, 0x0b,
]);
// Blender's linear-key flag (FBX SDK: eInterpolationLinear 0x4 |
// eTangentAuto 0x100 | eTangentGenericTimeIndependent 0x2000 |
// eTangentBreak 0x4000).
const LINEAR_KEY_FLAGS = 24836;
const ANIM_CURVE_KEY_VER = 4008;

// ---------- small binary writer ----------

const LITTLE_ENDIAN = (() => {
  const b = new Uint8Array(new Uint16Array([1]).buffer);
  return b[0] === 1;
})();

class BinWriter {
  constructor() { this.chunks = []; this.len = 0; }
  push(u8) { this.chunks.push(u8); this.len += u8.length; return this; }
  raw(bytes) { return this.push(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)); }
  u8(v) { const b = new Uint8Array(1); b[0] = v & 0xff; return this.push(b); }
  i16(v) { const b = new Uint8Array(2); new DataView(b.buffer).setInt16(0, v, true); return this.push(b); }
  i32(v) { const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, v, true); return this.push(b); }
  u32(v) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v >>> 0, true); return this.push(b); }
  f32(v) { const b = new Uint8Array(4); new DataView(b.buffer).setFloat32(0, v, true); return this.push(b); }
  f64(v) { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v, true); return this.push(b); }
  i64(v) { const b = new Uint8Array(8); new DataView(b.buffer).setBigInt64(0, BigInt(v), true); return this.push(b); }
  bytes() {
    const out = new Uint8Array(this.len);
    let off = 0;
    for (const c of this.chunks) { out.set(c, off); off += c.length; }
    return out;
  }
}

const textEncoder = new TextEncoder();
function utf8(s) { return textEncoder.encode(s); }

// A property: { t: type code, v: value }. Array values are JS arrays or
// typed arrays; 'l' values may be numbers (converted to BigInt).
function propSize(p) {
  switch (p.t) {
    case 'Y': return 1 + 2;
    case 'C': return 1 + 1;
    case 'I': return 1 + 4;
    case 'F': return 1 + 4;
    case 'D': return 1 + 8;
    case 'L': return 1 + 8;
    case 'S': return 1 + 4 + utf8(p.v).length;
    case 'R': return 1 + 4 + p.v.length;
    case 'f': return 1 + 12 + p.v.length * 4;
    case 'd': return 1 + 12 + p.v.length * 8;
    case 'l': return 1 + 12 + p.v.length * 8;
    case 'i': return 1 + 12 + p.v.length * 4;
    case 'b': return 1 + 12 + p.v.length;
    default: throw new Error(`exportCharacterFBX: unknown FBX property type '${p.t}'`);
  }
}

function writeProp(w, p) {
  w.u8(p.t.charCodeAt(0));
  switch (p.t) {
    case 'Y': w.i16(p.v); break;
    case 'C': w.u8(p.v ? 1 : 0); break;
    case 'I': w.i32(p.v); break;
    case 'F': w.f32(p.v); break;
    case 'D': w.f64(p.v); break;
    case 'L': w.i64(p.v); break;
    case 'S': { const b = utf8(p.v); w.u32(b.length); w.raw(b); break; }
    case 'R': w.u32(p.v.length); w.raw(p.v); break;
    case 'f': case 'd': case 'i': case 'l': case 'b': {
      const arr = p.v;
      const elemSize = { f: 4, d: 8, l: 8, i: 4, b: 1 }[p.t];
      w.u32(arr.length); w.u32(0); w.u32(arr.length * elemSize); // encoding 0
      if (!LITTLE_ENDIAN) {
        // Slow path for a (practically never seen) big-endian host.
        const dv = new DataView(new ArrayBuffer(arr.length * elemSize));
        for (let i = 0; i < arr.length; i++) {
          if (p.t === 'f') dv.setFloat32(i * 4, arr[i], true);
          else if (p.t === 'd') dv.setFloat64(i * 8, arr[i], true);
          else if (p.t === 'l') dv.setBigInt64(i * 8, BigInt(arr[i]), true);
          else if (p.t === 'i') dv.setInt32(i * 4, arr[i], true);
          else dv.setUint8(i, arr[i] ? 1 : 0);
        }
        w.raw(new Uint8Array(dv.buffer));
        break;
      }
      if (p.t === 'f') w.raw(new Uint8Array(Float32Array.from(arr).buffer));
      else if (p.t === 'd') w.raw(new Uint8Array(Float64Array.from(arr).buffer));
      else if (p.t === 'i') w.raw(new Uint8Array(Int32Array.from(arr).buffer));
      else if (p.t === 'l') {
        const b = new BigInt64Array(arr.length);
        for (let i = 0; i < arr.length; i++) b[i] = BigInt(arr[i]);
        w.raw(new Uint8Array(b.buffer));
      } else w.raw(Uint8Array.from(arr, (v) => (v ? 1 : 0)));
      break;
    }
    default: throw new Error(`exportCharacterFBX: unknown FBX property type '${p.t}'`);
  }
}

// Node tree node: { name, props: [prop], children: [node] }.
function node(name, props = [], children = []) { return { name, props, children }; }
const I = (v) => ({ t: 'I', v });
const D = (v) => ({ t: 'D', v });
const L = (v) => ({ t: 'L', v });
const S = (v) => ({ t: 'S', v });
const C = (v) => ({ t: 'C', v });
const arrD = (v) => ({ t: 'd', v });
const arrF = (v) => ({ t: 'f', v });
const arrI = (v) => ({ t: 'i', v });
const arrL = (v) => ({ t: 'l', v });

// A Properties70 'P' entry: [name, type label, type flags, anim flags, values...]
function P(name, typeLabel, typeFlags, animFlags, values) {
  return node('P', [S(name), S(typeLabel), S(typeFlags), S(animFlags), ...values]);
}
const pInt = (n, v) => P(n, 'int', 'Integer', '', [I(v)]);
const pDouble = (n, v) => P(n, 'double', 'Number', '', [D(v)]);
const pNumber = (n, v, anim = '') => P(n, 'Number', '', anim, [D(v)]);
const pEnum = (n, v) => P(n, 'enum', '', '', [I(v)]);
const pString = (n, v) => P(n, 'KString', '', '', [S(v)]);
const pKTime = (n, v) => P(n, 'KTime', 'Time', '', [L(v)]);
const pColor = (n, v) => P(n, 'ColorRGB', 'Color', '', [D(v[0]), D(v[1]), D(v[2])]);
const pLcl = (kind, v, anim = 'A') => P(kind, kind, '', anim, [D(v[0]), D(v[1]), D(v[2])]);
const pNoValue = (n, typeLabel) => P(n, typeLabel, '', '', []);
function properties70(entries) { return node('Properties70', [], entries); }

function nodeByteSize(n) {
  const nameLen = utf8(n.name).length;
  let size = 13 + nameLen;
  for (const p of n.props) size += propSize(p);
  for (const c of n.children) size += nodeByteSize(c);
  if (n.children.length) size += 13; // trailing null record
  return size;
}

function writeNode(w, n, offset) {
  const size = nodeByteSize(n);
  const endOffset = offset + size;
  let propLen = 0;
  for (const p of n.props) propLen += propSize(p);
  w.u32(endOffset); w.u32(n.props.length); w.u32(propLen);
  const nameBytes = utf8(n.name);
  w.u8(nameBytes.length); w.raw(nameBytes);
  for (const p of n.props) writeProp(w, p);
  let childOffset = offset + 13 + nameBytes.length + propLen;
  for (const c of n.children) {
    const childSize = nodeByteSize(c);
    writeNode(w, c, childOffset);
    childOffset += childSize;
  }
  if (n.children.length) w.raw(new Uint8Array(13)); // null record
  return endOffset;
}

// ---------- 4x4 matrices (plain 16-number arrays, column-major — the
// same layout as three.js Matrix4.elements and as FBX stores them) ----------

// out = a @ b (column-major).
function mat4Multiply(a, b) {
  const out = new Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[r + k * 4] * b[k + c * 4];
      out[r + c * 4] = s;
    }
  }
  return out;
}

// General 4x4 inverse (adjugate method, same math as THREE.Matrix4.invert).
// Returns null when the matrix is singular.
function mat4Invert(m) {
  const n11 = m[0], n21 = m[1], n31 = m[2], n41 = m[3];
  const n12 = m[4], n22 = m[5], n32 = m[6], n42 = m[7];
  const n13 = m[8], n23 = m[9], n33 = m[10], n43 = m[11];
  const n14 = m[12], n24 = m[13], n34 = m[14], n44 = m[15];
  const t11 = n23 * n34 * n42 - n24 * n33 * n42 + n24 * n32 * n43 - n22 * n34 * n43 - n23 * n32 * n44 + n22 * n33 * n44;
  const t12 = n14 * n33 * n42 - n13 * n34 * n42 - n14 * n32 * n43 + n12 * n34 * n43 + n13 * n32 * n44 - n12 * n33 * n44;
  const t13 = n13 * n24 * n42 - n14 * n23 * n42 + n14 * n22 * n43 - n12 * n24 * n43 - n13 * n22 * n44 + n12 * n23 * n44;
  const t14 = n14 * n23 * n32 - n13 * n24 * n32 - n14 * n22 * n33 + n12 * n24 * n33 + n13 * n22 * n34 - n12 * n23 * n34;
  const det = n11 * t11 + n21 * t12 + n31 * t13 + n41 * t14;
  if (det === 0) return null;
  const d = 1 / det;
  const t21 = n24 * n33 * n41 - n23 * n34 * n41 - n24 * n31 * n43 + n21 * n34 * n43 + n23 * n31 * n44 - n21 * n33 * n44;
  const t22 = n13 * n34 * n41 - n14 * n33 * n41 + n14 * n31 * n43 - n11 * n34 * n43 - n13 * n31 * n44 + n11 * n33 * n44;
  const t23 = n14 * n23 * n41 - n13 * n24 * n41 - n14 * n21 * n43 + n11 * n24 * n43 + n13 * n21 * n44 - n11 * n23 * n44;
  const t24 = n13 * n24 * n31 - n14 * n23 * n31 + n14 * n21 * n33 - n11 * n24 * n33 - n13 * n21 * n34 + n11 * n23 * n34;
  const t31 = n22 * n34 * n41 - n24 * n32 * n41 + n24 * n31 * n42 - n21 * n34 * n42 - n22 * n31 * n44 + n21 * n32 * n44;
  const t32 = n14 * n32 * n41 - n12 * n34 * n41 - n14 * n31 * n42 + n11 * n34 * n42 + n12 * n31 * n44 - n11 * n32 * n44;
  const t33 = n12 * n24 * n41 - n14 * n22 * n41 + n14 * n21 * n42 - n11 * n24 * n42 - n12 * n21 * n44 + n11 * n22 * n44;
  const t34 = n14 * n22 * n31 - n12 * n24 * n31 - n14 * n21 * n32 + n11 * n24 * n32 + n12 * n21 * n34 - n11 * n22 * n34;
  const t41 = n23 * n32 * n41 - n22 * n33 * n41 - n23 * n31 * n42 + n21 * n33 * n42 + n22 * n31 * n43 - n21 * n32 * n43;
  const t42 = n12 * n33 * n41 - n13 * n32 * n41 + n13 * n31 * n42 - n11 * n33 * n42 - n12 * n31 * n43 + n11 * n32 * n43;
  const t43 = n13 * n22 * n41 - n12 * n23 * n41 - n13 * n21 * n42 + n11 * n23 * n42 + n12 * n21 * n43 - n11 * n22 * n43;
  const t44 = n12 * n23 * n31 - n13 * n22 * n31 + n13 * n21 * n32 - n11 * n23 * n32 - n12 * n21 * n33 + n11 * n22 * n33;
  return [
    t11 * d, t21 * d, t31 * d, t41 * d,
    t12 * d, t22 * d, t32 * d, t42 * d,
    t13 * d, t23 * d, t33 * d, t43 * d,
    t14 * d, t24 * d, t34 * d, t44 * d,
  ];
}

const IDENTITY_16 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

// ---------- name / id helpers ----------

function cleanName(name, fallback) {
  const s = String(name == null ? '' : name).replace(/[\x00-\x1f\x7f]/g, '').trim();
  return s || fallback;
}
// FBX 'long name': 'Name\x00\x01Class'.
function longName(name, cls) { return `${cleanName(name, cls)}\x00\x01${cls}`; }

function makeIdAllocator() {
  let next = 1000000;
  return () => next++;
}

// ---------- geometry extraction ----------

function computeCornerNormals(pos, tris) {
  const out = new Float64Array(tris.length * 3);
  for (let f = 0; f < tris.length; f += 3) {
    const a = tris[f] * 3, b = tris[f + 1] * 3, c = tris[f + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    for (let k = 0; k < 3; k++) {
      out[(f + k) * 3] = nx; out[(f + k) * 3 + 1] = ny; out[(f + k) * 3 + 2] = nz;
    }
  }
  return out;
}

// Extract one mesh into FBX-ready arrays. Returns null when the mesh has
// no usable position data.
function extractMesh(mesh) {
  const geo = mesh.geometry;
  if (!geo || !geo.attributes || !geo.attributes.position) return null;
  const posAttr = geo.attributes.position;
  if (!posAttr.count) return null;
  const pos = posAttr.array;
  const indexAttr = geo.index;
  const cornerIndex = indexAttr
    ? Array.from(indexAttr.array)
    : Array.from({ length: posAttr.count }, (_, i) => i);
  if (cornerIndex.length % 3 !== 0) return null;
  const triCount = cornerIndex.length / 3;
  const polyIndex = new Int32Array(cornerIndex.length);
  for (let f = 0; f < triCount; f++) {
    polyIndex[f * 3] = cornerIndex[f * 3];
    polyIndex[f * 3 + 1] = cornerIndex[f * 3 + 1];
    polyIndex[f * 3 + 2] = -(cornerIndex[f * 3 + 2] + 1);
  }
  // Normals per corner (attribute, else flat face normals).
  let normals = null;
  const nAttr = geo.attributes.normal;
  if (nAttr && nAttr.array.length >= posAttr.count * 3) {
    normals = new Float64Array(cornerIndex.length * 3);
    for (let i = 0; i < cornerIndex.length; i++) {
      const s = cornerIndex[i] * 3;
      normals[i * 3] = nAttr.array[s]; normals[i * 3 + 1] = nAttr.array[s + 1]; normals[i * 3 + 2] = nAttr.array[s + 2];
    }
  } else {
    normals = computeCornerNormals(pos, cornerIndex);
  }
  // UVs per corner (attribute only; missing UV just means no UV layer).
  let uvs = null;
  const uvAttr = geo.attributes.uv;
  if (uvAttr && uvAttr.array.length >= posAttr.count * 2) {
    uvs = new Float64Array(cornerIndex.length * 2);
    for (let i = 0; i < cornerIndex.length; i++) {
      const s = cornerIndex[i] * 2;
      uvs[i * 2] = uvAttr.array[s]; uvs[i * 2 + 1] = uvAttr.array[s + 1];
    }
  }
  // Skin: cluster lists per skeleton-bone index.
  let skin = null;
  if (mesh.isSkinnedMesh && mesh.skeleton && geo.attributes.skinIndex && geo.attributes.skinWeight) {
    const si = geo.attributes.skinIndex.array;
    const sw = geo.attributes.skinWeight.array;
    const boneCount = mesh.skeleton.bones.length;
    const perBone = new Map(); // boneIdx -> { indexes: [], weights: [] }
    for (let v = 0; v < posAttr.count; v++) {
      const pairs = [];
      for (let k = 0; k < 4; k++) {
        const w = sw[v * 4 + k];
        const bi = si[v * 4 + k];
        if (w > 0 && bi >= 0 && bi < boneCount) pairs.push([bi, w]);
      }
      if (!pairs.length) continue; // unweighted vertex: stays at bind pose
      pairs.sort((a, b) => b[1] - a[1]);
      const top = pairs.slice(0, 4);
      const sum = top.reduce((s, p) => s + p[1], 0);
      if (!(sum > 0)) continue;
      for (const [bi, w] of top) {
        if (!perBone.has(bi)) perBone.set(bi, { indexes: [], weights: [] });
        const cl = perBone.get(bi);
        cl.indexes.push(v);
        cl.weights.push(w / sum);
      }
    }
    skin = { perBone, boneCount };
  }
  return {
    name: mesh.name,
    vertices: Float64Array.from(pos),
    polyIndex,
    normals,
    uvs,
    vertexCount: posAttr.count,
    skin,
  };
}

// Rest Euler XYZ (degrees) of a three.js Object3D, via its quaternion —
// the same XYZ decomposition the animation curves use.
function restEulerDeg(obj) {
  const q = obj.quaternion;
  return quatToEulerXYZ([q.x, q.y, q.z, q.w]);
}

// Bone display length for the NodeAttribute 'Size': distance to its first
// bone child, else a small default (display-only; Blender re-imports leaf
// bones with its own default length either way).
function boneSize(bone) {
  for (const c of bone.children || []) {
    if (c && c.position) {
      const len = Math.hypot(c.position.x, c.position.y, c.position.z);
      if (len > 0) return len;
    }
  }
  return 0.1;
}

// ---------- clip resolution (mirrors js/export.js) ----------

function resolveClip(pc, roleBoneMap, skeletonBones, scene) {
  const named = [];
  const namedMetre = [];
  for (const tr of pc.tracks || []) {
    const role = KEY_TO_ROLE[tr.bone];
    const boneName = role ? roleBoneMap[role] : null;
    if (!boneName) continue;
    if (tr.unit === 'm') {
      namedMetre.push({ bone: boneName, axis: tr.axis, unit: tr.unit, times: tr.times, values: tr.values });
    } else {
      named.push({ bone: boneName, axis: tr.axis, unit: tr.unit, times: tr.times, values: tr.values });
    }
  }
  const rot = combineAxisTracksToQuats(named);
  let pos = [];
  if (namedMetre.length) {
    const bases = new Map();
    for (const tr of namedMetre) {
      if (bases.has(tr.bone)) continue;
      const nd = skeletonBones.get(tr.bone) || (scene.getObjectByName ? scene.getObjectByName(tr.bone) : null);
      if (nd) bases.set(tr.bone, [nd.position.x, nd.position.y, nd.position.z]);
    }
    pos = buildMetrePositionTracks(namedMetre, bases);
  }
  return { rot, pos };
}

function clipDurationSeconds(pc, resolved) {
  if (typeof pc.duration === 'number' && pc.duration > 0) return pc.duration;
  let max = 0;
  for (const r of resolved.rot) for (const t of r.times) max = Math.max(max, t);
  for (const p of resolved.pos) for (const t of p.times) max = Math.max(max, t);
  return max;
}

const secToTicks = (t) => BigInt(Math.round(t * FBX_KTIME_PER_SECOND));

// ---------- main builder ----------

function buildFbxBytes(scene, procClips, roleBoneMap, opts, onStage) {
  const signal = opts.signal || null;
  const checkAbort = () => {
    if (signal && signal.aborted) throw new DOMException('Export aborted', 'AbortError');
  };
  const newId = makeIdAllocator();
  const now = new Date();

  scene.updateMatrixWorld(true);
  onStage(0.05, 'collect'); checkAbort();

  // --- collect meshes + bones (same rule as export.js: skeleton bones
  // first, so a display node with the same name never shadows a real bone).
  const meshes = [];
  const bones = [];
  const boneSet = new Set();
  const skeletonBones = new Map();
  scene.traverse((o) => {
    if (o.isSkinnedMesh && o.skeleton) {
      for (const b of o.skeleton.bones) {
        if (!skeletonBones.has(b.name)) skeletonBones.set(b.name, b);
        if (!boneSet.has(b)) { boneSet.add(b); bones.push(b); }
      }
    }
  });
  scene.traverse((o) => { if (o.isMesh) meshes.push(o); });
  for (const b of bones) b.updateWorldMatrix(true, false);
  for (const m of meshes) m.updateWorldMatrix(true, false);

  const extracted = [];
  for (const m of meshes) {
    const ex = extractMesh(m);
    if (ex) extracted.push({ mesh: m, ...ex });
  }
  if (!extracted.length && !bones.length) {
    throw new Error('exportCharacterFBX: scene has no mesh geometry and no skeleton — refusing to write a header-only FBX');
  }

  // Unique display names (FBX readers key by id, but duplicate names make
  // the file confusing in Blender's UI).
  const usedNames = new Set();
  const uniqueName = (name, fallback) => {
    let base = cleanName(name, fallback);
    let out = base, n = 2;
    while (usedNames.has(out)) out = `${base}_${n++}`;
    usedNames.add(out);
    return out;
  };

  // --- resolve clips (same rules as the GLB exporter).
  const resolvedClips = [];
  for (const pc of procClips || []) {
    if (!pc || !Array.isArray(pc.tracks)) continue;
    const resolved = resolveClip(pc, roleBoneMap || {}, skeletonBones, scene);
    const hasKeys = resolved.rot.some((r) => r.times.length) || resolved.pos.some((p) => p.times.length);
    if (!hasKeys) continue;
    resolvedClips.push({
      name: cleanName(pc.name, 'Clip'),
      duration: clipDurationSeconds(pc, resolved),
      rot: resolved.rot,
      pos: resolved.pos,
    });
  }
  const maxStopTicks = resolvedClips.reduce(
    (m, c) => (secToTicks(c.duration) > m ? secToTicks(c.duration) : m), 0n);

  onStage(0.15, 'geometry'); checkAbort();

  // --- Objects ---
  const objectsChildren = [];
  const connections = [];
  const counts = {
    NodeAttribute: 0, Geometry: 0, Model: 0, Material: 0, Pose: 0,
    Deformer: 0, AnimationStack: 0, AnimationLayer: 0,
    AnimationCurveNode: 0, AnimationCurve: 0,
  };

  // Material: one Lambert, colour from the first mesh's material (sRGB in
  // the file; three.js stores colour linear, so convert back).
  let diffuse = [0.8, 0.8, 0.8];
  let materialName = 'Material';
  for (const ex of extracted) {
    const mat = Array.isArray(ex.mesh.material) ? ex.mesh.material[0] : ex.mesh.material;
    if (mat && mat.color && typeof mat.color.r === 'number') {
      const c = mat.color;
      const toSrgb = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
      diffuse = [toSrgb(c.r), toSrgb(c.g), toSrgb(c.b)];
      if (mat.name) materialName = mat.name;
      break;
    }
  }
  const materialId = newId();
  counts.Material = 1;
  objectsChildren.push(node('Material', [L(materialId), S(longName(materialName, 'Material')), S('')], [
    node('ShadingModel', [S('Lambert')]),
    node('MultiLayer', [I(0)]),
    properties70([
      pColor('DiffuseColor', diffuse),
      pDouble('DiffuseFactor', 1.0),
      pColor('AmbientColor', [0, 0, 0]),
      pDouble('AmbientFactor', 1.0),
      pColor('SpecularColor', [0, 0, 0]),
      pDouble('SpecularFactor', 1.0),
      pDouble('Shininess', 0.0),
      pDouble('ShininessExponent', 0.0),
      pDouble('Opacity', 1.0),
      pDouble('TransparencyFactor', 0.0),
      pColor('EmissiveColor', [0, 0, 0]),
      pDouble('EmissiveFactor', 1.0),
      pColor('ReflectionColor', [0, 0, 0]),
      pDouble('ReflectionFactor', 1.0),
    ]),
  ]));

  // Geometries + mesh Models.
  const meshInfo = []; // { ex, geometryId, modelId }
  extracted.forEach((ex, i) => {
    const geoName = uniqueName(ex.name, `Mesh_${i}`);
    const geoId = newId();
    const modelId = newId();
    counts.Geometry++;
    counts.Model++;
    const geoChildren = [
      properties70([]),
      node('GeometryVersion', [I(124)]),
      node('Vertices', [arrD(ex.vertices)]),
      node('PolygonVertexIndex', [arrI(ex.polyIndex)]),
    ];
    if (ex.normals) {
      geoChildren.push(node('LayerElementNormal', [I(0)], [
        node('Version', [I(101)]),
        node('Name', [S('')]),
        node('MappingInformationType', [S('ByPolygonVertex')]),
        node('ReferenceInformationType', [S('Direct')]),
        node('Normals', [arrD(ex.normals)]),
      ]));
    }
    if (ex.uvs) {
      geoChildren.push(node('LayerElementUV', [I(0)], [
        node('Version', [I(101)]),
        node('Name', [S('UVMap')]),
        node('MappingInformationType', [S('ByPolygonVertex')]),
        node('ReferenceInformationType', [S('Direct')]),
        node('UV', [arrD(ex.uvs)]),
      ]));
    }
    geoChildren.push(node('LayerElementMaterial', [I(0)], [
      node('Version', [I(101)]),
      // NOTE: the Name child is REQUIRED — Blender's importer asserts on a
      // missing Name here (blen_read_geom_layerinfo / validate_blend_names).
      node('Name', [S('')]),
      node('MappingInformationType', [S('AllSame')]),
      node('ReferenceInformationType', [S('IndexToDirect')]),
      node('Materials', [arrI([0])]),
    ]));
    const layerElements = [];
    if (ex.normals) layerElements.push(node('LayerElement', [], [
      node('Type', [S('LayerElementNormal')]), node('TypedIndex', [I(0)]),
    ]));
    if (ex.uvs) layerElements.push(node('LayerElement', [], [
      node('Type', [S('LayerElementUV')]), node('TypedIndex', [I(0)]),
    ]));
    layerElements.push(node('LayerElement', [], [
      node('Type', [S('LayerElementMaterial')]), node('TypedIndex', [I(0)]),
    ]));
    geoChildren.push(node('Layer', [I(0)], [
      node('Version', [I(100)]),
      ...layerElements,
    ]));
    objectsChildren.push(node('Geometry', [L(geoId), S(longName(geoName, 'Geometry')), S('Mesh')], geoChildren));

    const e = restEulerDeg(ex.mesh);
    objectsChildren.push(node('Model', [L(modelId), S(longName(geoName, 'Model')), S('Mesh')], [
      node('Version', [I(232)]),
      properties70([
        pLcl('Lcl Translation', [ex.mesh.position.x, ex.mesh.position.y, ex.mesh.position.z]),
        pLcl('Lcl Rotation', e),
        pLcl('Lcl Scaling', [ex.mesh.scale.x, ex.mesh.scale.y, ex.mesh.scale.z]),
        pInt('DefaultAttributeIndex', 0),
        pEnum('InheritType', 1),
      ]),
      node('MultiLayer', [I(0)]),
      node('MultiTake', [I(0)]),
      node('Shading', [C(true)]),
      node('Culling', [S('CullingOff')]),
    ]));
    connections.push(node('C', [S('OO'), L(geoId), L(modelId)]));
    connections.push(node('C', [S('OP'), L(materialId), L(modelId), S('Materials')]));
    connections.push(node('C', [S('OO'), L(modelId), L(0)]));
    meshInfo.push({ ex, geometryId: geoId, modelId });
  });

  onStage(0.35, 'skeleton'); checkAbort();

  // Bones: Model (LimbNode) + NodeAttribute (Skeleton).
  const boneInfo = new Map(); // bone object -> { modelId, attrId, name }
  for (const b of bones) {
    const name = uniqueName(b.name, 'Bone');
    const modelId = newId();
    const attrId = newId();
    counts.Model++;
    counts.NodeAttribute++;
    const e = restEulerDeg(b);
    objectsChildren.push(node('Model', [L(modelId), S(longName(name, 'Model')), S('LimbNode')], [
      node('Version', [I(232)]),
      properties70([
        pLcl('Lcl Translation', [b.position.x, b.position.y, b.position.z]),
        pLcl('Lcl Rotation', e),
        pLcl('Lcl Scaling', [b.scale.x, b.scale.y, b.scale.z]),
        pInt('DefaultAttributeIndex', 0),
        pEnum('InheritType', 1),
      ]),
      node('MultiLayer', [I(0)]),
      node('MultiTake', [I(0)]),
      node('Shading', [C(true)]),
      node('Culling', [S('CullingOff')]),
    ]));
    objectsChildren.push(node('NodeAttribute', [L(attrId), S(longName(name, 'NodeAttribute')), S('LimbNode')], [
      node('TypeFlags', [S('Skeleton')]),
      properties70([pDouble('Size', boneSize(b))]),
    ]));
    const parentBone = bones.includes(b.parent) ? b.parent : null;
    connections.push(node('C', [S('OO'), L(modelId), L(parentBone ? boneInfo.get(parentBone).modelId : 0)]));
    connections.push(node('C', [S('OO'), L(attrId), L(modelId)]));
    boneInfo.set(b, { modelId, attrId, name });
  }

  onStage(0.5, 'skin'); checkAbort();

  // Skin + clusters (one Skin per skinned mesh).
  const poseNodes = [];
  for (const { modelId } of meshInfo) poseNodes.push(modelId);
  for (const { modelId } of boneInfo.values()) poseNodes.push(modelId);
  for (const { ex, geometryId } of meshInfo) {
    if (!ex.skin) continue;
    const skinId = newId();
    counts.Deformer++;
    objectsChildren.push(node('Deformer', [L(skinId), S(longName(ex.name, 'Deformer')), S('Skin')], [
      node('Version', [I(101)]),
      node('Link_DeformAcuracy', [D(50.0)]),
    ]));
    connections.push(node('C', [S('OO'), L(skinId), L(geometryId)]));
    const skin = ex.skin;
    const boneByIndex = ex.mesh.skeleton.bones;
    for (const [bi, cl] of [...skin.perBone.entries()].sort((a, b) => a[0] - b[0])) {
      const boneObj = boneByIndex[bi];
      const info = boneInfo.get(boneObj);
      if (!info || !cl.indexes.length) continue;
      // Cluster matrices — Blender's exporter convention (export_fbx_bin.py,
      // "Transform, TransformLink and TransformAssociateModel matrices..."):
      //   Transform              = boneWorld^-1 @ meshWorld (the mesh matrix
      //                          stored IN BONE SPACE — NOT the mesh world
      //                          matrix; the importer rebuilds the mesh world
      //                          matrix as TransformLink @ Transform).
      //   TransformLink          = boneWorld (global, FBX space).
      //   TransformAssociateModel = armature object world matrix. This writer
      //                          has no separate Armature Null model: the rig
      //                          root is the scene root, so it is identity.
      // Writing meshWorld for Transform (a natural first guess) breaks the
      // importer math: it makes the mesh parent-inverse offset by the LAST
      // cluster bone's position (measured +1.5 m on the synth scene).
      const invBoneWorld = mat4Invert(Array.from(boneObj.matrixWorld.elements));
      const transform = invBoneWorld
        ? mat4Multiply(invBoneWorld, Array.from(ex.mesh.matrixWorld.elements))
        : Array.from(ex.mesh.matrixWorld.elements);
      const clusterId = newId();
      counts.Deformer++;
      objectsChildren.push(node('Deformer', [L(clusterId), S(longName(info.name, 'SubDeformer')), S('Cluster')], [
        node('Version', [I(100)]),
        node('UserData', [S(''), S('')]),
        node('Indexes', [arrI(cl.indexes)]),
        node('Weights', [arrD(cl.weights)]),
        node('Transform', [arrD(transform)]),
        node('TransformLink', [arrD(Array.from(boneObj.matrixWorld.elements))]),
        node('TransformAssociateModel', [arrD(IDENTITY_16)]),
      ]));
      connections.push(node('C', [S('OO'), L(clusterId), L(skinId)]));
      connections.push(node('C', [S('OO'), L(info.modelId), L(clusterId)]));
    }
  }

  // Bind pose (rest = current transforms, so the pose matrices are the
  // live world matrices).
  if (poseNodes.length) {
    const poseId = newId();
    counts.Pose = 1;
    const poseName = meshInfo.length ? meshInfo[0].ex.name : 'Scene';
    const poseChildren = [
      node('Type', [S('BindPose')]),
      node('Version', [I(100)]),
      node('NbPoseNodes', [I(poseNodes.length)]),
    ];
    const worldByModel = new Map();
    for (const { ex, modelId } of meshInfo) worldByModel.set(modelId, ex.mesh.matrixWorld.elements);
    for (const [boneObj, info] of boneInfo) worldByModel.set(info.modelId, boneObj.matrixWorld.elements);
    for (const modelId of poseNodes) {
      poseChildren.push(node('PoseNode', [], [
        node('Node', [L(modelId)]),
        node('Matrix', [arrD(Array.from(worldByModel.get(modelId)))]),
      ]));
    }
    objectsChildren.push(node('Pose', [L(poseId), S(longName(poseName, 'Pose')), S('BindPose')], poseChildren));
  }

  onStage(0.65, 'animation'); checkAbort();

  // Animation stacks / layers / curve nodes / curves.
  const takes = [];
  for (const clip of resolvedClips) {
    const stackId = newId();
    const layerId = newId();
    counts.AnimationStack++;
    counts.AnimationLayer++;
    const stopTicks = secToTicks(clip.duration);
    objectsChildren.push(node('AnimationStack', [L(stackId), S(longName(clip.name, 'AnimStack')), S('')], [
      properties70([
        pKTime('LocalStart', 0n),
        pKTime('LocalStop', stopTicks),
        pKTime('ReferenceStart', 0n),
        pKTime('ReferenceStop', stopTicks),
      ]),
    ]));
    objectsChildren.push(node('AnimationLayer', [L(layerId), S(longName(clip.name, 'AnimLayer')), S('')]));
    connections.push(node('C', [S('OO'), L(layerId), L(stackId)]));
    takes.push(node('Take', [S(clip.name)], [
      node('FileName', [S(`${clip.name}.tak`)]),
      node('LocalTime', [L(0n), L(stopTicks)]),
      node('ReferenceTime', [L(0n), L(stopTicks)]),
    ]));

    // AnimCurveNode names MUST be exactly 'T' / 'R' / 'S' (the convention
    // Blender writes): three.js FBXLoader stores each curve node under its
    // attrName and looks up rawTracks.T / .R / .S, so any other name (e.g.
    // 'Spine_R') makes the whole node invisible to it. The bone identity
    // comes from the OP connection to the Model, not from the name.
    const addCurveNode = (channel, defaultValues) => {
      const nodeId = newId();
      counts.AnimationCurveNode++;
      objectsChildren.push(node('AnimationCurveNode', [L(nodeId), S(longName(channel, 'AnimCurveNode')), S('')], [
        properties70([
          pNumber('d|X', defaultValues[0], 'A'),
          pNumber('d|Y', defaultValues[1], 'A'),
          pNumber('d|Z', defaultValues[2], 'A'),
        ]),
      ]));
      connections.push(node('C', [S('OO'), L(nodeId), L(layerId)]));
      return nodeId;
    };
    const addCurve = (curveNodeId, axis, times, values, defaultValue) => {
      const curveId = newId();
      counts.AnimationCurve++;
      const n = times.length;
      const keyTimes = times.map(secToTicks);
      const flags = new Int32Array(n).fill(LINEAR_KEY_FLAGS);
      const dataFloats = new Float32Array(n * 4); // all zero: linear keys
      const refCounts = new Int32Array(n).fill(1);
      objectsChildren.push(node('AnimationCurve', [L(curveId), S(longName('', 'AnimCurve')), S('')], [
        node('Default', [D(defaultValue)]),
        node('KeyVer', [I(ANIM_CURVE_KEY_VER)]),
        node('KeyTime', [arrL(keyTimes)]),
        node('KeyValueFloat', [arrF(values)]),
        node('KeyAttrFlags', [arrI(flags)]),
        node('KeyAttrDataFloat', [arrF(dataFloats)]),
        node('KeyAttrRefCount', [arrI(refCounts)]),
      ]));
      connections.push(node('C', [S('OP'), L(curveId), L(curveNodeId), S(`d|${axis}`)]));
    };

    for (const r of clip.rot) {
      const boneObj = skeletonBones.get(r.bone) || (scene.getObjectByName ? scene.getObjectByName(r.bone) : null);
      if (!boneObj || !boneInfo.has(boneObj)) continue;
      const rest = restEulerDeg(boneObj);
      const curveNodeId = addCurveNode('R', rest);
      connections.push(node('C', [S('OP'), L(curveNodeId), L(boneInfo.get(boneObj).modelId), S('Lcl Rotation')]));
      const xs = [], ys = [], zs = [];
      for (let k = 0; k < r.times.length; k++) {
        const e = quatToEulerXYZ([r.quats[k * 4], r.quats[k * 4 + 1], r.quats[k * 4 + 2], r.quats[k * 4 + 3]]);
        xs.push(e[0]); ys.push(e[1]); zs.push(e[2]);
      }
      addCurve(curveNodeId, 'X', r.times, xs, xs[0]);
      addCurve(curveNodeId, 'Y', r.times, ys, ys[0]);
      addCurve(curveNodeId, 'Z', r.times, zs, zs[0]);
    }
    for (const p of clip.pos) {
      const boneObj = skeletonBones.get(p.bone) || (scene.getObjectByName ? scene.getObjectByName(p.bone) : null);
      if (!boneObj || !boneInfo.has(boneObj)) continue;
      const rest = [boneObj.position.x, boneObj.position.y, boneObj.position.z];
      const curveNodeId = addCurveNode('T', rest);
      connections.push(node('C', [S('OP'), L(curveNodeId), L(boneInfo.get(boneObj).modelId), S('Lcl Translation')]));
      const xs = [], ys = [], zs = [];
      for (let k = 0; k < p.times.length; k++) {
        xs.push(p.values[k * 3]); ys.push(p.values[k * 3 + 1]); zs.push(p.values[k * 3 + 2]);
      }
      addCurve(curveNodeId, 'X', p.times, xs, xs[0]);
      addCurve(curveNodeId, 'Y', p.times, ys, ys[0]);
      addCurve(curveNodeId, 'Z', p.times, zs, zs[0]);
    }
  }

  onStage(0.85, 'serialize'); checkAbort();

  // --- top-level nodes ---
  const pad2 = (v) => String(v).padStart(2, '0');
  const dateStr = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())} ` +
    `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}:${String(now.getMilliseconds()).padStart(3, '0')}`;
  const gmtStr = `${pad2(now.getUTCMonth() + 1)}/${pad2(now.getUTCDate())}/${now.getUTCFullYear()} ` +
    `${pad2(now.getUTCHours())}:${pad2(now.getUTCMinutes())}:${pad2(now.getUTCSeconds())}.${String(now.getUTCMilliseconds()).padStart(3, '0')}`;

  const docId = newId();
  const headerExt = node('FBXHeaderExtension', [], [
    node('FBXHeaderVersion', [I(1003)]),
    node('FBXVersion', [I(FBX_VERSION)]),
    node('EncryptionType', [I(0)]),
    node('CreationTimeStamp', [], [
      node('Version', [I(1000)]),
      node('Year', [I(now.getFullYear())]),
      node('Month', [I(now.getMonth() + 1)]),
      node('Day', [I(now.getDate())]),
      node('Hour', [I(now.getHours())]),
      node('Minute', [I(now.getMinutes())]),
      node('Second', [I(now.getSeconds())]),
      node('Millisecond', [I(now.getMilliseconds())]),
    ]),
    node('Creator', [S('Demo-Game3D FBX Exporter 1.0')]),
    node('SceneInfo', [S('GlobalInfo\x00\x01SceneInfo'), S('UserData')], [
      node('Type', [S('UserData')]),
      node('Version', [I(100)]),
      node('MetaData', [], [
        node('Version', [I(100)]),
        node('Title', [S('')]),
        node('Subject', [S('')]),
        node('Author', [S('')]),
        node('Keywords', [S('')]),
        node('Revision', [S('')]),
        node('Comment', [S('')]),
      ]),
      properties70([
        pString('DocumentUrl', ''),
        P('SrcDocumentUrl', 'KString', 'Url', '', [S('')]),
        pNoValue('Original', 'Compound'),
        pString('Original|ApplicationVendor', 'Demo-Game3D'),
        pString('Original|ApplicationName', 'Demo-Game3D FBX Exporter'),
        pString('Original|ApplicationVersion', '1.0'),
        P('Original|DateTime_GMT', 'DateTime', '', '', [S(gmtStr)]),
        pString('Original|FileName', ''),
      ]),
    ]),
  ]);

  const globalSettings = node('GlobalSettings', [], [
    node('Version', [I(1000)]),
    properties70([
      pInt('UpAxis', 1),
      pInt('UpAxisSign', 1),
      pInt('FrontAxis', 2),
      pInt('FrontAxisSign', 1),
      pInt('CoordAxis', 0),
      pInt('CoordAxisSign', 1),
      pInt('OriginalUpAxis', 1),
      pInt('OriginalUpAxisSign', 1),
      pDouble('UnitScaleFactor', FBX_UNIT_SCALE_FACTOR),
      pDouble('OriginalUnitScaleFactor', FBX_UNIT_SCALE_FACTOR),
      pColor('AmbientColor', [0, 0, 0]),
      pString('DefaultCamera', 'Producer Perspective'),
      pEnum('TimeMode', 11),
      pKTime('TimeSpanStart', 0n),
      pKTime('TimeSpanStop', maxStopTicks),
      pDouble('CustomFrameRate', 24.0),
    ]),
  ]);

  const documents = node('Documents', [], [
    node('Count', [I(1)]),
    node('Document', [L(docId), S('Scene'), S('Scene')], [
      properties70([
        pNoValue('SourceObject', 'object'),
        pString('ActiveAnimStackName', resolvedClips.length ? resolvedClips[0].name : ''),
      ]),
      node('RootNode', [L(0)]),
    ]),
  ]);

  const definitions = node('Definitions', [], [
    node('Version', [I(100)]),
    node('Count', [I(11)]),
    node('ObjectType', [S('GlobalSettings')], [node('Count', [I(1)])]),
    node('ObjectType', [S('NodeAttribute')], [node('Count', [I(counts.NodeAttribute)])]),
    node('ObjectType', [S('Geometry')], [node('Count', [I(counts.Geometry)])]),
    node('ObjectType', [S('Model')], [node('Count', [I(counts.Model)])]),
    node('ObjectType', [S('Material')], [node('Count', [I(counts.Material)])]),
    node('ObjectType', [S('Pose')], [node('Count', [I(counts.Pose)])]),
    node('ObjectType', [S('Deformer')], [node('Count', [I(counts.Deformer)])]),
    node('ObjectType', [S('AnimationStack')], [node('Count', [I(counts.AnimationStack)])]),
    node('ObjectType', [S('AnimationLayer')], [node('Count', [I(counts.AnimationLayer)])]),
    node('ObjectType', [S('AnimationCurveNode')], [node('Count', [I(counts.AnimationCurveNode)])]),
    node('ObjectType', [S('AnimationCurve')], [node('Count', [I(counts.AnimationCurve)])]),
  ]);

  const objects = node('Objects', [], objectsChildren);
  const connectionsNode = node('Connections', [], connections);
  const takesNode = node('Takes', [], [node('Current', [S('')]), ...takes]);

  const topLevel = [
    headerExt,
    node('FileId', [{ t: 'R', v: new Uint8Array(16) }]),
    node('CreationTime', [S(dateStr)]),
    node('Creator', [S('Demo-Game3D FBX Exporter 1.0')]),
    globalSettings,
    documents,
    node('References', []),
    definitions,
    objects,
    connectionsNode,
    takesNode,
  ];

  // --- serialize ---
  const w = new BinWriter();
  w.raw(HEAD_MAGIC);
  w.u32(FBX_VERSION);
  let offset = 27;
  for (const n of topLevel) {
    const size = nodeByteSize(n);
    writeNode(w, n, offset);
    offset += size;
  }
  w.raw(new Uint8Array(13)); // top-level null record
  // Footer (Blender's layout).
  w.raw(FOOT_ID);
  w.u32(0);
  const afterFoot = w.len;
  let pad = ((afterFoot + 15) & ~15) - afterFoot;
  if (pad === 0) pad = 16;
  w.raw(new Uint8Array(pad));
  w.u32(FBX_VERSION);
  w.raw(new Uint8Array(120));
  w.raw(FOOT_MAGIC);

  return {
    bytes: w.bytes(),
    stats: {
      meshes: extracted.length,
      vertices: extracted.reduce((s, e) => s + e.vertexCount, 0),
      bones: bones.length,
      clips: resolvedClips.length,
      curveNodes: counts.AnimationCurveNode,
      curves: counts.AnimationCurve,
    },
  };
}

// ---------- public API ----------

export async function exportCharacterFBX(scene, procClips, roleBoneMap, opts = {}) {
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
  const onStage = (frac, label) => {
    if (opts.signal && opts.signal.aborted) throw new DOMException('Export aborted', 'AbortError');
    if (onProgress) onProgress(frac, label);
  };
  const { bytes, stats } = buildFbxBytes(scene, procClips, roleBoneMap, opts, onStage);
  onStage(1, 'done');
  const blob = new Blob([bytes], { type: 'application/octet-stream' });
  blob.fbxStats = stats; // informational only; not part of the file
  return blob;
}
