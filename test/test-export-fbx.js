// test-export-fbx.js — real binary FBX 7.4 writer (js/export-fbx.js).
// Builds a synthetic THREE scene (3 bones, 1 skinned mesh, 1 clip with a
// rotation track + a relative 'm' track), exports it, then:
//   (a) checks magic + version 7400,
//   (b) re-parses the file with a minimal FBX-binary node parser written
//       here and asserts the required nodes exist AND the Geometry node
//       actually carries vertices (never a header-only file),
//   (c) checks skin weights: per-vertex sum == 1, <= 4 influences,
//   (d) checks AnimCurve key counts match the source clip,
//   (e) checks the 'm' track became an absolute translation curve,
//   (f) checks UnitScaleFactor == 100,
//   (g) round-trips the bytes through three.js FBXLoader and checks the
//       skeleton, skin, clip, rotation order and heights come back.
// Run: node test/test-export-fbx.js (writes test/test-export-fbx.json).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { register } from 'node:module';
// js/export-fbx.js imports bare 'three' (via js/export.js -> GLTFExporter)
// and 'three/addons/...' (FBXLoader, used below) — resolve via the repo
// hooks; the imports MUST stay dynamic (same pattern as
// test-export-metre.js).
register('./three-resolve-hook.mjs', import.meta.url);
register('./three-addons-hook.mjs', import.meta.url);
const THREE = await import('three');
const { exportCharacterFBX, FBX_VERSION, FBX_KTIME_PER_SECOND } = await import('../js/export-fbx.js');
const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-export-fbx.json');
let pass = 0, fail = 0; const failures = [];
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log(`PASS ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail++; failures.push(name); console.log(`FAIL ${name}${extra ? ' — ' + extra : ''}`); }
}
const close = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const arrClose = (a, b, eps = 1e-6) => a.length === b.length && a.every((v, i) => close(v, b[i], eps));

// ---------- minimal FBX binary parser (node records only) ----------
const MAGIC = new Uint8Array([
  0x4b, 0x61, 0x79, 0x64, 0x61, 0x72, 0x61, 0x20, 0x46, 0x42, 0x58, 0x20,
  0x42, 0x69, 0x6e, 0x61, 0x72, 0x79, 0x20, 0x20, 0x00, 0x1a, 0x00,
]);
const dec = new TextDecoder();
function parseProps(dv, off, len) {
  const props = [];
  const end = off + len;
  while (off < end) {
    const t = String.fromCharCode(dv.getUint8(off)); off += 1;
    if (t === 'Y') { props.push(dv.getInt16(off, true)); off += 2; }
    else if (t === 'C') { props.push(dv.getUint8(off) !== 0); off += 1; }
    else if (t === 'I') { props.push(dv.getInt32(off, true)); off += 4; }
    else if (t === 'F') { props.push(dv.getFloat32(off, true)); off += 4; }
    else if (t === 'D') { props.push(dv.getFloat64(off, true)); off += 8; }
    else if (t === 'L') { props.push(dv.getBigInt64(off, true)); off += 8; }
    else if (t === 'S' || t === 'R') {
      const ln = dv.getUint32(off, true); off += 4;
      props.push(t === 'S' ? dec.decode(new Uint8Array(dv.buffer, dv.byteOffset + off, ln))
        : new Uint8Array(dv.buffer, dv.byteOffset + off, ln));
      off += ln;
    } else if ('fdlib'.includes(t)) {
      const count = dv.getUint32(off, true);
      const enc = dv.getUint32(off + 4, true);
      const clen = dv.getUint32(off + 8, true);
      off += 12;
      if (enc !== 0) throw new Error(`test parser: compressed array (enc=${enc}) not supported`);
      const esz = { f: 4, d: 8, l: 8, i: 4, b: 1 }[t];
      if (clen !== count * esz) throw new Error('test parser: array byte length mismatch');
      const vals = [];
      for (let i = 0; i < count; i++) {
        const o = off + i * esz;
        if (t === 'f') vals.push(dv.getFloat32(o, true));
        else if (t === 'd') vals.push(dv.getFloat64(o, true));
        else if (t === 'l') vals.push(dv.getBigInt64(o, true));
        else if (t === 'i') vals.push(dv.getInt32(o, true));
        else vals.push(dv.getUint8(o) !== 0);
      }
      props.push(vals);
      off += clen;
    } else throw new Error(`test parser: unknown property type '${t}'`);
  }
  if (off !== end) throw new Error('test parser: property list overrun');
  return props;
}
function parseNode(dv, off) {
  const endOffset = dv.getUint32(off, true);
  if (endOffset === 0) return { node: null, next: off + 13 };
  const numProps = dv.getUint32(off + 4, true);
  const propLen = dv.getUint32(off + 8, true);
  const nameLen = dv.getUint8(off + 12);
  const name = dec.decode(new Uint8Array(dv.buffer, dv.byteOffset + off + 13, nameLen));
  const props = parseProps(dv, off + 13 + nameLen, propLen);
  const children = [];
  let p = off + 13 + nameLen + propLen;
  while (p < endOffset) {
    const child = parseNode(dv, p);
    if (child.node) children.push(child.node);
    p = child.next;
  }
  if (p !== endOffset) throw new Error(`test parser: node '${name}' endOffset mismatch (${p} != ${endOffset})`);
  if (children.length !== 0 && numProps !== props.length) throw new Error('prop count mismatch');
  return { node: { name, props, children, offset: off, endOffset }, next: endOffset };
}
function parseFbx(buf) {
  const dv = new DataView(buf);
  const nodes = [];
  let p = 27;
  while (p < buf.byteLength) {
    const { node, next } = parseNode(dv, p);
    if (!node) break; // top-level null record: end of node list
    nodes.push(node);
    p = next;
  }
  return { version: dv.getUint32(23, true), nodes, endOfNodes: p };
}
function findAll(nodes, name, out = []) {
  for (const n of nodes) {
    if (n.name === name) out.push(n);
    findAll(n.children, name, out);
  }
  return out;
}
function findOne(nodes, name) { return findAll(nodes, name)[0] || null; }
function childOf(n, name) { return (n.children || []).find((c) => c.name === name) || null; }
function props70Map(n) {
  const p70 = childOf(n, 'Properties70');
  const map = {};
  if (!p70) return map;
  for (const p of p70.children) {
    if (p.name !== 'P' || p.props.length < 4) continue;
    const key = p.props[0];
    map[key] = p.props.slice(4); // values after name/type/flags/animflags
  }
  return map;
}

// ---------- synthetic scene ----------
// 3 bones (Hips y=1.0 -> Spine +0.2 -> Head +0.3), 1 skinned cylinder
// (y 0..1.5, 4 height levels), 1 clip 'Wave': Spine rotates X 0->30->0
// and Z 0->10, Hips bobs +0.05 m on Y.
function buildScene() {
  const scene = new THREE.Group();
  const hips = new THREE.Bone(); hips.name = 'Hips'; hips.position.set(0, 1.0, 0);
  const spine = new THREE.Bone(); spine.name = 'Spine'; spine.position.set(0, 0.2, 0);
  const head = new THREE.Bone(); head.name = 'Head'; head.position.set(0, 0.3, 0);
  hips.add(spine); spine.add(head);
  const geo = new THREE.CylinderGeometry(0.2, 0.25, 1.5, 8, 3);
  geo.translate(0, 0.75, 0);
  const pos = geo.attributes.position;
  const skinIndex = new Uint16Array(pos.count * 4);
  const skinWeight = new Float32Array(pos.count * 4);
  for (let v = 0; v < pos.count; v++) {
    const y = pos.getY(v);
    let pairs;
    if (y < 0.25) pairs = [[0, 1.0]];
    else if (y < 0.75) pairs = [[0, 0.5], [1, 0.3]]; // sum 0.8 -> must normalise to 1
    else if (y < 1.25) pairs = [[1, 0.6], [2, 0.4]];
    else pairs = [[2, 1.0]];
    pairs.forEach(([bi, w], k) => { skinIndex[v * 4 + k] = bi; skinWeight[v * 4 + k] = w; });
  }
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4));
  const mat = new THREE.MeshLambertMaterial({ color: 0xcc8844 });
  mat.name = 'SkinMat';
  const mesh = new THREE.SkinnedMesh(geo, mat);
  mesh.name = 'Body';
  mesh.add(hips);
  scene.add(mesh);
  scene.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton([hips, spine, head]);
  mesh.bind(skeleton, mesh.matrixWorld);
  scene.updateMatrixWorld(true);
  return { scene, mesh, bones: [hips, spine, head], vertexCount: pos.count };
}
const procClips = [{
  name: 'Wave', duration: 1.0,
  tracks: [
    { bone: 'spine', axis: 'x', unit: 'deg', times: [0, 0.5, 1], values: [0, 30, 0] },
    { bone: 'spine', axis: 'z', unit: 'deg', times: [0, 1], values: [0, 10] },
    { bone: 'hips', axis: 'y', unit: 'm', times: [0, 0.5, 1], values: [0, 0.05, 0] },
  ],
}];
const roleBoneMap = {
  hips: 'Hips', spine: 'Spine', head: 'Head',
  upperArmL: 'ArmL', upperArmR: 'ArmR', thighL: 'LegL', thighR: 'LegR',
};

const { scene, mesh, vertexCount } = buildScene();
const blob = await exportCharacterFBX(scene, procClips, roleBoneMap);
check('export returns a Blob', blob instanceof Blob, `type=${blob.type}`);
const buf = await blob.arrayBuffer();
check('blob is not header-only', buf.byteLength > 2000, `${buf.byteLength} bytes`);
const dv = new DataView(buf);

// (a) magic + version
{
  const magic = new Uint8Array(buf, 0, 23);
  check('magic is Kaydara FBX Binary 23-byte header',
    magic.length === MAGIC.length && magic.every((v, i) => v === MAGIC[i]));
  check('version is 7400', dv.getUint32(23, true) === 7400, `got ${dv.getUint32(23, true)}`);
  check('exported FBX_VERSION constant is 7400', FBX_VERSION === 7400);
}

// (b) node structure via the minimal parser
const parsed = parseFbx(buf);
check('parser consumed nodes without error (endOffset chain valid)', parsed.nodes.length >= 10,
  `${parsed.nodes.length} top-level nodes`);
const topNames = parsed.nodes.map((n) => n.name);
for (const need of ['FBXHeaderExtension', 'GlobalSettings', 'Documents', 'Definitions', 'Objects', 'Connections', 'Takes']) {
  check(`top-level node ${need} present`, topNames.includes(need));
}
const objects = findOne(parsed.nodes, 'Objects');
const geos = findAll([objects], 'Geometry');
check('exactly 1 Geometry node', geos.length === 1);
{
  const verts = childOf(geos[0], 'Vertices');
  const poly = childOf(geos[0], 'PolygonVertexIndex');
  check('Geometry has Vertices (not header-only)', !!verts && verts.props[0].length === vertexCount * 3,
    `${verts ? verts.props[0].length : 0} doubles for ${vertexCount} verts`);
  check('Geometry has PolygonVertexIndex (triangles)', !!poly && poly.props[0].length > 0 && poly.props[0].length % 3 === 0,
    `${poly ? poly.props[0].length : 0} corners`);
  check('Geometry has normals layer', !!childOf(geos[0], 'LayerElementNormal'));
  check('Geometry has UV layer', !!childOf(geos[0], 'LayerElementUV'));
  const normals = childOf(childOf(geos[0], 'LayerElementNormal'), 'Normals');
  check('normals are per-corner (ByPolygonVertex x3)', !!normals && normals.props[0].length === poly.props[0].length * 3);
}
const models = findAll([objects], 'Model');
check('Model nodes: 1 mesh + 3 bones', models.length === 4, `${models.length}`);
const limbModels = models.filter((m) => m.props[2] === 'LimbNode');
check('3 LimbNode bone models', limbModels.length === 3);
const deformers = findAll([objects], 'Deformer');
const skins = deformers.filter((d) => d.props[2] === 'Skin');
const clusters = deformers.filter((d) => d.props[2] === 'Cluster');
check('1 Skin deformer', skins.length === 1);
check('3 Cluster deformers (one per influencing bone)', clusters.length === 3, `${clusters.length}`);
// Cluster matrices (Blender convention): Transform = boneWorld^-1 @ meshWorld,
// TransformLink = boneWorld, TransformAssociateModel = identity (no Armature
// Null). In this scene the mesh world matrix is identity and the bones are
// pure Y translations, so Transform is the inverse translation.
{
  const expectT = { Hips: -1, Spine: -1.2, Head: -1.5 }; // translation Y of Transform
  const expectLink = { Hips: 1, Spine: 1.2, Head: 1.5 }; // translation Y of TransformLink
  for (const cl of clusters) {
    const bone = cl.props[1].split('\x00')[0].replace('SubDeformer::', '');
    const t = childOf(cl, 'Transform').props[0];
    const tl = childOf(cl, 'TransformLink').props[0];
    const tam = childOf(cl, 'TransformAssociateModel').props[0];
    check(`cluster ${bone}: Transform = bone^-1 @ mesh (Y ${expectT[bone]})`,
      Math.abs(t[13] - expectT[bone]) < 1e-9 && t[12] === 0 && t[14] === 0 && t[0] === 1 && t[5] === 1 && t[10] === 1 && t[15] === 1,
      `T=(${t[12]},${t[13]},${t[14]})`);
    check(`cluster ${bone}: TransformLink = bone world (Y ${expectLink[bone]})`,
      Math.abs(tl[13] - expectLink[bone]) < 1e-9 && tl[12] === 0 && tl[14] === 0,
      `TL=(${tl[12]},${tl[13]},${tl[14]})`);
    check(`cluster ${bone}: TransformAssociateModel = identity`,
      tam.every((v, i) => v === (i % 5 === 0 ? 1 : 0)), `TAM[13]=${tam[13]}`);
  }
}
check('BindPose present', findAll([objects], 'Pose').length === 1);
check('1 Material (Lambert)', findAll([objects], 'Material').length === 1);
const stacks = findAll([objects], 'AnimationStack');
const layers = findAll([objects], 'AnimationLayer');
const curveNodes = findAll([objects], 'AnimationCurveNode');
const curves = findAll([objects], 'AnimationCurve');
check('1 AnimStack (Wave)', stacks.length === 1);
check('1 AnimLayer', layers.length === 1);
check('2 AnimCurveNodes (R for Spine + T for Hips)', curveNodes.length === 2, `${curveNodes.length}`);
check('6 AnimCurves (2 nodes x 3 axes)', curves.length === 6, `${curves.length}`);

// Connections: map curve -> curveNode -> model, and node -> channel.
const conns = findOne(parsed.nodes, 'Connections');
const cList = (conns ? conns.children : []).map((c) => c.props);
const curveToNode = new Map(); // curveId -> { nodeId, axis }
const nodeToModel = new Map(); // curveNodeId -> { modelId, channel }
const nodeName = new Map(); // id -> object name (without \x00\x01 suffix)
for (const o of findAll([objects], 'Model')) nodeName.set(o.props[0], o.props[1].split('\x00')[0]);
for (const o of curveNodes) nodeName.set(o.props[0], o.props[1].split('\x00')[0]);
for (const [type, child, parent, prop] of cList) {
  if (type === 'OP' && typeof prop === 'string' && prop.startsWith('d|')) {
    curveToNode.set(child, { nodeId: parent, axis: prop.slice(2) });
  }
  if (type === 'OP' && typeof prop === 'string' && prop.startsWith('Lcl ')) {
    nodeToModel.set(child, { modelId: parent, channel: prop });
  }
}
function curveNodeFor(boneName, channel) {
  // Curve nodes are named exactly 'T'/'R'/'S' (Blender convention, and what
  // three.js FBXLoader requires); the bone comes from the OP connection.
  for (const cn of curveNodes) {
    if (nodeName.get(cn.props[0]) !== channel) continue;
    const link = nodeToModel.get(cn.props[0]);
    if (link && nodeName.get(link.modelId) === boneName) return cn;
  }
  return null;
}
function curveValues(boneName, channel, axis) {
  const cn = curveNodeFor(boneName, channel);
  if (!cn) return null;
  const id = cn.props[0];
  for (const [curveId, link] of curveToNode) {
    if (link.nodeId === id && link.axis === axis) {
      const curve = curves.find((c) => c.props[0] === curveId);
      const kt = childOf(curve, 'KeyTime').props[0];
      const kv = childOf(curve, 'KeyValueFloat').props[0];
      return { keyTimes: kt, values: kv };
    }
  }
  return null;
}
const TICK = BigInt(FBX_KTIME_PER_SECOND);
const expectTimes = [0n, TICK / 2n, TICK];

// (c) skin weights: per-vertex sum == 1, <= 4 influences
{
  const perVert = new Map(); // vertex -> { sum, count }
  for (const cl of clusters) {
    const idx = childOf(cl, 'Indexes').props[0];
    const wts = childOf(cl, 'Weights').props[0];
    check('cluster Indexes/Weights same length', idx.length === wts.length, `${cl.props[1]}`);
    for (let i = 0; i < idx.length; i++) {
      const e = perVert.get(idx[i]) || { sum: 0, count: 0 };
      e.sum += wts[i]; e.count++;
      perVert.set(idx[i], e);
    }
  }
  let maxErr = 0, maxCount = 0;
  for (const [v, e] of perVert) { maxErr = Math.max(maxErr, Math.abs(e.sum - 1)); maxCount = Math.max(maxCount, e.count); }
  check('every mesh vertex is skinned', perVert.size === vertexCount, `${perVert.size}/${vertexCount}`);
  check('per-vertex weight sum == 1 (normalised, incl. 0.8-sum band)', maxErr < 1e-6, `max err ${maxErr}`);
  check('<= 4 influences per vertex', maxCount <= 4, `max ${maxCount}`);
}

// (d) key counts + rotation values (through quaternion -> Euler XYZ)
{
  const rx = curveValues('Spine', 'R', 'X');
  const ry = curveValues('Spine', 'R', 'Y');
  const rz = curveValues('Spine', 'R', 'Z');
  check('Spine R X curve: 3 keys', rx && rx.keyTimes.length === 3, rx ? `${rx.keyTimes.length}` : 'missing');
  check('Spine R KeyTime ticks are 0 / 0.5s / 1s',
    rx && rx.keyTimes.length === 3 && rx.keyTimes.every((t, i) => t === expectTimes[i]),
    rx ? rx.keyTimes.join(',') : 'missing');
  check('Spine R X values are the clip X track [0, 30, 0]', rx && arrClose(rx.values, [0, 30, 0], 1e-4),
    rx ? rx.values.join(',') : 'missing');
  check('Spine R Y values are 0 (no Y track)', ry && arrClose(ry.values, [0, 0, 0], 1e-4));
  check('Spine R Z values are [0, 0, 10] (nearest-key sampling of the 2-key Z track)',
    rz && arrClose(rz.values, [0, 0, 10], 1e-4), rz ? rz.values.join(',') : 'missing');
  const tx = curveValues('Hips', 'T', 'X');
  const ty = curveValues('Hips', 'T', 'Y');
  const tz = curveValues('Hips', 'T', 'Z');
  check('Hips T curves: 3 keys each',
    tx && ty && tz && tx.keyTimes.length === 3 && ty.keyTimes.length === 3 && tz.keyTimes.length === 3);
  // (e) metre track -> absolute translation (base Hips y=1.0 + bob)
  check('Hips T Y is absolute: base 1.0 + bob [0, 0.05, 0]',
    ty && arrClose(ty.values, [1.0, 1.05, 1.0], 1e-6), ty ? ty.values.join(',') : 'missing');
  check('Hips T X/Z stay at rest 0', tx && tz && arrClose(tx.values, [0, 0, 0]) && arrClose(tz.values, [0, 0, 0]));
  // AnimCurveNode defaults carry the rest pose (Blender convention).
  const spineR = curveNodeFor('Spine', 'R');
  const hipsT = curveNodeFor('Hips', 'T');
  const dSpine = props70Map(spineR);
  const dHips = props70Map(hipsT);
  check('Spine R defaults are rest Euler (0,0,0)',
    dSpine['d|X'] && arrClose([dSpine['d|X'][0], dSpine['d|Y'][0], dSpine['d|Z'][0]], [0, 0, 0]));
  check('Hips T defaults are rest position (0,1,0)',
    dHips['d|X'] && arrClose([dHips['d|X'][0], dHips['d|Y'][0], dHips['d|Z'][0]], [0, 1, 0]));
}

// (f) UnitScaleFactor == 100
{
  const gs = findOne(parsed.nodes, 'GlobalSettings');
  const p = props70Map(gs);
  check('GlobalSettings UnitScaleFactor == 100',
    p.UnitScaleFactor && p.UnitScaleFactor[0] === 100, `got ${p.UnitScaleFactor && p.UnitScaleFactor[0]}`);
  check('GlobalSettings UpAxis == 1 (Y-up)', p.UpAxis && p.UpAxis[0] === 1);
  check('AnimStack LocalStop == 1s in ticks',
    stacks.length === 1 && props70Map(stacks[0]).LocalStop && props70Map(stacks[0]).LocalStop[0] === TICK);
}

// (f2) REGRESSION 2026-12-01: armL/armR must map to DIFFERENT bones.
// The writer once shipped KEY_TO_ROLE armL -> 'upperArmR' (copied from a
// misread of export.js, whose map is armL -> 'upperArmL'). Both arms then
// animated the right arm and UpperArmL had no curves at all (caught on the
// real boss1 Walk export: 60 fcurves / 6 bones instead of 70 / 7).
{
  const s2 = new THREE.Group();
  const hips2 = new THREE.Bone(); hips2.name = 'Hips'; hips2.position.set(0, 1.0, 0);
  const spine2 = new THREE.Bone(); spine2.name = 'Spine'; spine2.position.set(0, 0.2, 0);
  const armL2 = new THREE.Bone(); armL2.name = 'ArmL'; armL2.position.set(-0.25, 0.15, 0);
  const armR2 = new THREE.Bone(); armR2.name = 'ArmR'; armR2.position.set(0.25, 0.15, 0);
  hips2.add(spine2); spine2.add(armL2); spine2.add(armR2);
  const geo2 = new THREE.BoxGeometry(0.6, 1.2, 0.3);
  geo2.translate(0, 0.9, 0);
  const pos2 = geo2.attributes.position;
  const si2 = new Uint16Array(pos2.count * 4);
  const sw2 = new Float32Array(pos2.count * 4);
  for (let v = 0; v < pos2.count; v++) {
    const x = pos2.getX(v);
    const bi = x < -0.1 ? 2 : x > 0.1 ? 3 : 0; // left verts -> ArmL, right -> ArmR, mid -> Hips
    si2[v * 4] = bi; sw2[v * 4] = 1;
  }
  geo2.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si2, 4));
  geo2.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw2, 4));
  const mesh2 = new THREE.SkinnedMesh(geo2, new THREE.MeshLambertMaterial({ color: 0x4488cc }));
  mesh2.name = 'Body2';
  mesh2.add(hips2);
  s2.add(mesh2);
  s2.updateMatrixWorld(true);
  mesh2.bind(new THREE.Skeleton([hips2, spine2, armL2, armR2]), mesh2.matrixWorld);
  const armClip = [{
    name: 'ArmTest', duration: 1.0,
    tracks: [
      { bone: 'armL', axis: 'x', unit: 'deg', times: [0, 0.5, 1], values: [0, 20, 0] },
      { bone: 'armR', axis: 'x', unit: 'deg', times: [0, 0.5, 1], values: [0, 40, 0] },
    ],
  }];
  const blob2 = await exportCharacterFBX(s2, armClip, roleBoneMap);
  const buf2 = await blob2.arrayBuffer();
  const parsed2 = parseFbx(buf2);
  const objects2 = findOne(parsed2.nodes, 'Objects');
  const cns2 = findAll([objects2], 'AnimationCurveNode');
  const cvs2 = findAll([objects2], 'AnimationCurve');
  const conns2 = findOne(parsed2.nodes, 'Connections');
  const cList2 = (conns2 ? conns2.children : []).map((c) => c.props);
  const name2 = new Map();
  for (const o of findAll([objects2], 'Model')) name2.set(o.props[0], o.props[1].split('\x00')[0]);
  for (const o of cns2) name2.set(o.props[0], o.props[1].split('\x00')[0]);
  const nodeToModel2 = new Map();
  const curveToNode2 = new Map();
  for (const [type, child, parent, prop] of cList2) {
    if (type === 'OP' && typeof prop === 'string' && prop.startsWith('Lcl ')) nodeToModel2.set(child, { modelId: parent, channel: prop });
    if (type === 'OP' && typeof prop === 'string' && prop.startsWith('d|')) curveToNode2.set(child, { nodeId: parent, axis: prop.slice(2) });
  }
  function vals2(boneName, channel, axis) {
    for (const cn of cns2) {
      if (name2.get(cn.props[0]) !== channel) continue;
      const link = nodeToModel2.get(cn.props[0]);
      if (!link || name2.get(link.modelId) !== boneName) continue;
      for (const [curveId, l] of curveToNode2) {
        if (l.nodeId === cn.props[0] && l.axis === axis) {
          const curve = cvs2.find((c) => c.props[0] === curveId);
          return childOf(curve, 'KeyValueFloat').props[0];
        }
      }
    }
    return null;
  }
  const vL = vals2('ArmL', 'R', 'X');
  const vR = vals2('ArmR', 'R', 'X');
  check('armL animates ArmL (R X curve exists)', !!vL, vL ? vL.join(',') : 'missing');
  check('armR animates ArmR (R X curve exists)', !!vR, vR ? vR.join(',') : 'missing');
  check('armL X peak is 20 (not merged onto ArmR)', vL && arrClose(vL, [0, 20, 0], 1e-4), vL ? vL.join(',') : 'missing');
  check('armR X peak is 40 (distinct from ArmL)', vR && arrClose(vR, [0, 40, 0], 1e-4), vR ? vR.join(',') : 'missing');
}

// (g) FBXLoader round-trip
{
  let loaded = null, loadErr = null;
  try {
    loaded = new FBXLoader().parse(buf.slice(0), '');
  } catch (e) { loadErr = e; }
  check('three FBXLoader parses the file', !!loaded && !loadErr, loadErr ? String(loadErr) : '');
  if (loaded) {
    const skinned = [];
    const allBones = [];
    loaded.traverse((o) => {
      if (o.isSkinnedMesh) skinned.push(o);
      if (o.isBone) allBones.push(o);
    });
    check('FBXLoader: 1 skinned mesh', skinned.length === 1, `${skinned.length}`);
    check('FBXLoader: 3 bones named Hips/Spine/Head', allBones.length === 3
      && ['Hips', 'Spine', 'Head'].every((n) => allBones.some((b) => b.name === n)),
      allBones.map((b) => b.name).join(','));
    if (skinned.length === 1) {
      const g = skinned[0].geometry;
      // FBXLoader de-indexes geometry to one vertex per polygon corner.
      const poly = childOf(geos[0], 'PolygonVertexIndex');
      check('FBXLoader: vertex count == polygon-corner count (de-indexed)',
        g.attributes.position.count === poly.props[0].length,
        `${g.attributes.position.count} vs ${poly.props[0].length}`);
      const uniq = new Set();
      for (let i = 0; i < g.attributes.position.count; i++) {
        uniq.add([g.attributes.position.getX(i).toFixed(4), g.attributes.position.getY(i).toFixed(4), g.attributes.position.getZ(i).toFixed(4)].join(','));
      }
      // Source cylinder has 70 verts but only 38 unique positions (seam +
      // cap duplicates); the FBX must preserve the same unique set.
      const srcUniq = new Set();
      const srcPos = mesh.geometry.attributes.position;
      for (let i = 0; i < srcPos.count; i++) {
        srcUniq.add([srcPos.getX(i).toFixed(4), srcPos.getY(i).toFixed(4), srcPos.getZ(i).toFixed(4)].join(','));
      }
      check('FBXLoader: unique positions match source geometry', uniq.size === srcUniq.size,
        `${uniq.size} vs ${srcUniq.size}`);
      const sw = g.attributes.skinWeight;
      let maxErr = 0;
      if (sw) {
        for (let v = 0; v < g.attributes.position.count; v++) {
          let s = 0;
          for (let k = 0; k < 4; k++) s += sw.array[v * 4 + k];
          maxErr = Math.max(maxErr, Math.abs(s - 1));
        }
      }
      check('FBXLoader: skin weights sum to 1 per vertex', !!sw && maxErr < 1e-5, `max err ${maxErr}`);
      g.computeBoundingBox();
      check('FBXLoader: mesh height is 1.5 m (not 150)',
        Math.abs((g.boundingBox.max.y - g.boundingBox.min.y) - 1.5) < 1e-4,
        `${g.boundingBox.max.y - g.boundingBox.min.y}`);
    }
    check('FBXLoader: 1 animation clip named Wave',
      loaded.animations.length === 1 && loaded.animations[0].name === 'Wave',
      loaded.animations.map((a) => a.name).join(','));
    if (loaded.animations.length === 1) {
      const clip = loaded.animations[0];
      const rot = clip.tracks.find((t) => t.name === 'Spine.quaternion');
      const posT = clip.tracks.find((t) => t.name === 'Hips.position');
      check('FBXLoader: Spine quaternion track with 3 keys', !!rot && rot.times.length === 3,
        rot ? `${rot.times.length} keys` : 'missing');
      if (rot) {
        const expectQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(30), 0, 0, 'XYZ'));
        const got = new THREE.Quaternion(rot.values[4], rot.values[5], rot.values[6], rot.values[7]);
        // Tolerance 1e-3 rad: the track stores quaternions as float32, whose
        // quantisation alone is ~3.3e-4 rad at this angle (measured).
        check('FBXLoader: Spine rotation at t=0.5 is 30 deg about X (XYZ order)',
          Math.abs(got.angleTo(expectQ)) < 1e-3, `angle diff ${got.angleTo(expectQ)}`);
      }
      check('FBXLoader: Hips position track is absolute [0,1,0] -> [0,1.05,0] -> [0,1,0]',
        !!posT && arrClose(Array.from(posT.values), [0, 1, 0, 0, 1.05, 0, 0, 1, 0], 1e-5),
        posT ? Array.from(posT.values).map((v) => v.toFixed(3)).join(',') : 'missing');
    }
  }
}

// Guards: abort + empty scene refusal (never a header-only file).
{
  let aborted = false;
  try {
    await exportCharacterFBX(scene, procClips, roleBoneMap, { signal: AbortSignal.abort() });
  } catch (e) { aborted = /abort/i.test(e.message || e.name || ''); }
  check('aborted signal rejects', aborted);
  let refused = false;
  try {
    await exportCharacterFBX(new THREE.Group(), [], {});
  } catch (e) { refused = /no mesh geometry/.test(e.message); }
  check('empty scene is refused (no header-only file)', refused);
}

console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), pass, fail, failures }, null, 2));
if (fail) process.exit(1);
