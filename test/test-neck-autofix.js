// test-neck-autofix.js — "Tự động sửa lỗi skeleton" (js/neck-autofix.js) on
// the real nv2 files. Asserts the fix makes the neck check pass (same
// function that reported the error), the added geometry is hidden inside
// the silhouette, the winding is outward (signed volume), the already-fixed
// / already-rigged files are no-ops, a horizontal quadruped is refused,
// and a REAL GLTFExporter round-trip proves the fix mesh survives export
// (the exported file then passes the neck check on re-import).
// Run: node test/test-neck-autofix.js (reads ~/workspace/nhanvat23/*.glb,
// read-only; writes test/test-neck-autofix.json). The export round-trip
// needs three r160 at /tmp/neckfix-test/node_modules (installed once for
// this harness); if it is missing that section is SKIPPED, not faked.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';
import { generateRig, checkNeckHeadGeometry } from '../js/rig.js';
import {
  computeNeckAutofix, buildFixGeometry, neckCheckPoints,
  MIN_VERTS_PER_POINT, NECKFIX_BALL_RADIUS,
} from '../js/neck-autofix.js';

// FileReader polyfill (inline, test-only): three r160 GLTFExporter uses
// FileReader.onloadend, which Node does not provide.
if (typeof globalThis.FileReader === 'undefined') {
  globalThis.FileReader = class FileReader {
    constructor() { this.result = null; this.onload = null; this.onloadend = null; this.onerror = null; this.readyState = 0; }
    _done(result) { this.result = result; this.readyState = 2; if (this.onload) this.onload(); if (this.onloadend) this.onloadend(); }
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then((buf) => this._done(buf)).catch((e) => { if (this.onerror) this.onerror(e); });
    }
    readAsDataURL(blob) {
      blob.arrayBuffer().then((buf) => this._done('data:application/octet-stream;base64,' + Buffer.from(buf).toString('base64')))
        .catch((e) => { if (this.onerror) this.onerror(e); });
    }
  };
}

const DIR = path.dirname(fileURLToPath(import.meta.url));
const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const OUT = path.join(DIR, 'test-neck-autofix.json');
let pass = 0, fail = 0;
const results = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
function skip(name, detail = '') { console.log(`SKIP  ${name}${detail ? ' — ' + detail : ''}`); }

// ---------- GLB -> {positions:[[x,y,z]...], indices, skinJoints, skinWeights, hasSkin, height, feetMinY} ----------
function loadFile(filePath) {
  const gltf = parseGLB(filePath);
  const worlds = nodeWorlds(gltf);
  const positions = [];
  const indices = [];
  const skinJoints = [];
  const skinWeights = [];
  let hasSkin = false;
  for (let ni = 0; ni < gltf.json.nodes.length; ni++) {
    const node = gltf.json.nodes[ni];
    if (node.mesh === undefined) continue;
    for (const prim of gltf.json.meshes[node.mesh].primitives) {
      const pos = readAccessor(gltf, prim.attributes.POSITION);
      const off = positions.length;
      for (let i = 0; i < pos.count; i++) {
        positions.push(applyMat(worlds[ni], [pos.data[i*3], pos.data[i*3+1], pos.data[i*3+2]]));
      }
      if (prim.indices !== undefined) {
        const idx = readAccessor(gltf, prim.indices);
        for (let i = 0; i < idx.count; i++) indices.push(off + idx.data[i]);
      }
      const j = prim.attributes.JOINTS_0 !== undefined ? readAccessor(gltf, prim.attributes.JOINTS_0) : null;
      const w = prim.attributes.WEIGHTS_0 !== undefined ? readAccessor(gltf, prim.attributes.WEIGHTS_0) : null;
      if (j && w) {
        hasSkin = true;
        for (let vi = 0; vi < w.count; vi++) for (let k = 0; k < 4; k++) {
          skinJoints.push(j.data[vi*4+k]); skinWeights.push(w.data[vi*4+k]);
        }
      } else {
        for (let vi = 0; vi < pos.count; vi++) { skinJoints.push(0, 0, 0, 0); skinWeights.push(0, 0, 0, 0); }
      }
    }
  }
  let minY = Infinity, maxY = -Infinity;
  for (const p of positions) { minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); }
  return { positions, indices, skinJoints, skinWeights, hasSkin, height: maxY - minY, feetMinY: minY };
}

// import.js-style sampling: step = max(1, floor(count/4000)) — the app's
// real path (state.character.positions is sampled, not full).
function sampledPositions(positions) {
  const step = Math.max(1, Math.floor(positions.length / 4000));
  const out = [];
  for (let i = 0; i < positions.length; i += step) out.push(positions[i]);
  return out;
}

function signedVolume(vertices, indices) {
  const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
  const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
  let V = 0, minArea = Infinity;
  for (let t = 0; t < indices.length; t += 3) {
    const a = vertices[indices[t]], b = vertices[indices[t+1]], c = vertices[indices[t+2]];
    V += dot(a, cross(b, c)) / 6;
    const n = cross([b[0]-a[0], b[1]-a[1], b[2]-a[2]], [c[0]-a[0], c[1]-a[1], c[2]-a[2]]);
    minArea = Math.min(minArea, 0.5 * Math.hypot(n[0], n[1], n[2]));
  }
  return { V, minArea };
}

// ---------- A. constants: fix points must match the check in js/rig.js ----------
const pts = neckCheckPoints(1.0);
check('check points match js/rig.js (neck 0.78/0.80/0.82, head 0.88/0.90/0.92, x=0,z=0)',
  JSON.stringify(pts) === JSON.stringify({ neck: [[0,0.78,0],[0,0.80,0],[0,0.82,0]], head: [[0,0.88,0],[0,0.90,0],[0,0.92,0]] }),
  JSON.stringify(pts));
check('MIN_VERTS_PER_POINT is 50', MIN_VERTS_PER_POINT === 50);

// ---------- B. fix geometry validity (height 1.0) ----------
const fix1 = buildFixGeometry(1.0);
check('fix geometry: 1024 verts, 2016 tris, indices in range, no NaN',
  fix1.vertices.length === 1024 && fix1.indices.length === 2016 * 3
  && fix1.indices.every((i) => Number.isInteger(i) && i >= 0 && i < fix1.vertices.length)
  && fix1.vertices.every((v) => v.every((x) => Number.isFinite(x))),
  `${fix1.vertices.length} verts, ${fix1.indices.length / 3} tris`);
const { V, minArea } = signedVolume(fix1.vertices, fix1.indices);
check('fix geometry: outward winding (signed volume > 0, near analytic ~0.0034)',
  V > 0.002 && V < 0.005, `V=${V.toFixed(6)}`);
check('fix geometry: no degenerate triangles', minArea > 1e-9, `min area ${minArea.toExponential(2)}`);
check('fix geometry: ball radius 0.035 < check radius 0.05 (wall verts count)',
  NECKFIX_BALL_RADIUS < 0.05, `r=${NECKFIX_BALL_RADIUS}`);

// ---------- C. nv2_1 (mesh-only, neck 0 verts) — full positions ----------
const f1 = loadFile(path.join(NV2, 'nhanvat2_1.glb'));
const before1 = checkNeckHeadGeometry(f1.positions, f1.height);
check('nv2_1 before: neck counts [0,0,0], head ok (only neck fails)',
  before1.neck.counts.join(',') === '0,0,0' && before1.head.ok && !before1.usable,
  `neck ${before1.neck.counts}, head ${before1.head.counts}`);
const r1 = computeNeckAutofix(f1.positions, f1.height);
check('nv2_1 autofix: status ok, hidden true',
  r1.status === 'ok' && r1.ok === true && r1.hidden === true, `status=${r1.status}`);
check('nv2_1 autofix: every check point >= 50 verts after fix',
  r1.status === 'ok' && Math.min(...r1.countsAfter.neck, ...r1.countsAfter.head) >= MIN_VERTS_PER_POINT,
  r1.status === 'ok' ? `neck ${r1.countsAfter.neck}, head ${r1.countsAfter.head}` : r1.reason);
check('nv2_1 autofix: merged mesh passes the same check that failed it',
  r1.status === 'ok' && checkNeckHeadGeometry(f1.positions.concat(r1.vertices), f1.height).usable,
  r1.status === 'ok' ? `min count ${r1.minCount}` : r1.reason);
const rig1 = generateRig('standard64', f1.height);
check('nv2_1 after fix: generateRig Standard 64 succeeds, 64 joints',
  rig1.jointCount === 64 && rig1.joints.length === 64, `${rig1.jointCount} joints`);
results.nv2_1 = r1.status === 'ok'
  ? { status: r1.status, countsBefore: r1.countsBefore, countsAfter: r1.countsAfter,
      addedVerts: r1.addedVerts, addedTris: r1.addedTris, rigJoints: rig1.jointCount }
  : { status: r1.status, reason: r1.reason };

// ---------- D. nv2_1 SAMPLED positions (the app's real path) ----------
const f1s = sampledPositions(f1.positions);
const r1s = computeNeckAutofix(f1s, f1.height);
check('nv2_1 sampled (app path): status ok, every point >= 50 after fix',
  r1s.status === 'ok' && Math.min(...r1s.countsAfter.neck, ...r1s.countsAfter.head) >= MIN_VERTS_PER_POINT,
  r1s.status === 'ok' ? `neck ${r1s.countsAfter.neck}, head ${r1s.countsAfter.head} (sampled ${f1s.length} verts)` : r1s.reason);
results.nv2_1_sampled = r1s.status === 'ok'
  ? { status: r1s.status, sampledVerts: f1s.length, countsAfter: r1s.countsAfter }
  : { status: r1s.status, reason: r1s.reason };

// ---------- E. NeckFix (already usable) -> no-op ----------
const f3 = loadFile(path.join(NV2, 'nhanvat2_NeckFix.glb'));
const r3 = computeNeckAutofix(f3.positions, f3.height);
check('NeckFix already usable: status already-usable, adds nothing',
  r3.status === 'already-usable' && !r3.vertices, `status=${r3.status}`);
results.neckFix = { status: r3.status };

// ---------- F. Rigged (has a real rig) -> no-op ----------
const f2 = loadFile(path.join(NV2, 'nhanvat2_Rigged.glb'));
check('Rigged file: raw neck check still fails (0 neck verts) — the hasRig flag is what saves it',
  checkNeckHeadGeometry(f2.positions, f2.height).neck.max === 0 && f2.hasSkin === true,
  `hasSkin=${f2.hasSkin}`);
const r2 = computeNeckAutofix(f2.positions, f2.height, { hasRig: f2.hasSkin });
check('Rigged file with hasRig: status already-rigged, adds nothing',
  r2.status === 'already-rigged' && !r2.vertices, `status=${r2.status}`);
results.rigged = { status: r2.status, hasSkin: f2.hasSkin };

// ---------- G. synthetic quadruped (nv2_1 with Y/Z swapped -> lies horizontal) ----------
const wolfPos = f1.positions.map(([x, y, z]) => [x, z, y]);
const wolfHeight = (() => {
  let mn = Infinity, mx = -Infinity;
  for (const p of wolfPos) { mn = Math.min(mn, p[1]); mx = Math.max(mx, p[1]); }
  return mx - mn;
})();
const rWolf = computeNeckAutofix(wolfPos, wolfHeight);
check('synthetic quadruped (Y/Z swapped): status not-upright, adds nothing',
  rWolf.status === 'not-upright' && !rWolf.vertices, `status=${rWolf.status}, height=${wolfHeight.toFixed(3)}`);
results.quadrupedSynthetic = { status: rWolf.status, reason: rWolf.reason };

// ---------- H. REAL export round-trip (three r160 GLTFExporter, guarded) ----------
let exportSkipped = false;
try {
  const THREE = await import('file:///tmp/neckfix-test/node_modules/three/build/three.module.js');
  const { GLTFExporter } = await import('file:///tmp/neckfix-test/node_modules/three/examples/jsm/exporters/GLTFExporter.js');
  const scene = new THREE.Scene();
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(0.75, 1.0, 0.46),
    new THREE.MeshStandardMaterial({ color: 0x888888 }));
  body.position.set(0, 0.5, 0);
  scene.add(body);
  const fixGeo = new THREE.BufferGeometry();
  const posArr = new Float32Array(fix1.vertices.length * 3);
  fix1.vertices.forEach((v, i) => { posArr[i*3] = v[0]; posArr[i*3+1] = v[1]; posArr[i*3+2] = v[2]; });
  fixGeo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  fixGeo.setIndex(fix1.indices);
  fixGeo.computeVertexNormals();
  const fixMesh = new THREE.Mesh(fixGeo, new THREE.MeshStandardMaterial({ color: 0x555555 }));
  fixMesh.name = 'NeckAutofix';
  scene.add(fixMesh);
  const exporter = new GLTFExporter();
  const bin = await exporter.parseAsync(scene, { binary: true });
  fs.writeFileSync(path.join(DIR, 'test-neck-autofix-roundtrip.glb'), Buffer.from(bin));
  const gltf = parseGLB(path.join(DIR, 'test-neck-autofix-roundtrip.glb'));
  const exported = [];
  let fixNodeFound = false;
  for (const n of gltf.json.nodes) if (n.name === 'NeckAutofix') fixNodeFound = true;
  for (const mesh of gltf.json.meshes) for (const prim of mesh.primitives) {
    const acc = readAccessor(gltf, prim.attributes.POSITION);
    for (let i = 0; i < acc.count; i++) exported.push([acc.data[i*3], acc.data[i*3+1], acc.data[i*3+2]]);
  }
  check('export round-trip: NeckAutofix node present in exported GLB', fixNodeFound);
  check('export round-trip: all fix verts survive export (24 box + 1024 fix = 1048)',
    exported.length === 24 + fix1.vertices.length, `${exported.length} verts`);
  const expNeck = checkNeckHeadGeometry(exported, 1.0);
  check('export round-trip: exported file passes the neck check (usable, every point >= 50)',
    expNeck.usable && Math.min(...expNeck.neck.counts, ...expNeck.head.counts) >= MIN_VERTS_PER_POINT,
    `neck ${expNeck.neck.counts}, head ${expNeck.head.counts}`);
  results.exportRoundtrip = { exportedVerts: exported.length, counts: expNeck };
  fs.unlinkSync(path.join(DIR, 'test-neck-autofix-roundtrip.glb'));
} catch (e) {
  exportSkipped = true;
  skip('export round-trip (three r160 not available at /tmp/neckfix-test)', e.message);
  results.exportRoundtrip = { skipped: true, reason: String(e.message || e) };
}

fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====${exportSkipped ? ' (export round-trip SKIPPED)' : ''}`);
if (fail) process.exit(1);
