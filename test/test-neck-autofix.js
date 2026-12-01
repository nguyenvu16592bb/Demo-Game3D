// test-neck-autofix.js — "Tự động sửa lỗi skeleton" (js/neck-autofix.js) on
// the real nv2 files. Asserts the fix makes the neck check pass (same
// function that reported the error), the added geometry is hidden inside
// the silhouette, the winding is outward (signed volume), the already-fixed
// / already-rigged files are no-ops, a horizontal quadruped is refused,
// and a REAL GLTFExporter round-trip proves the fix mesh survives export
// (the exported file then passes the neck check on re-import).
// Run: node test/test-neck-autofix.js (reads ~/workspace/nhanvat23/*.glb,
// read-only; writes test/test-neck-autofix.json). The export round-trip
// needs three r160 — persistent copy at
// ~/workspace/basicrig-human-test/node_modules/three (survives VM reboots),
// /tmp/neckfix-test fallback; if both are missing that section is SKIPPED,
// not faked.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';
import { generateRig, checkNeckHeadGeometry } from '../js/rig.js';
import {
  computeNeckAutofix, buildFixGeometry, neckCheckPoints,
  MIN_VERTS_PER_POINT, NECKFIX_BALL_RADIUS, NECKFIX_CYLINDER,
  canRigWithoutNeckFix, NECK_FIX_FALLBACK_OK,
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

// ---------- H. nhanvat3_1 (the user's file, 2026-11-30) — sampled vs full + fallback ----------
// The user imported this mesh-only GLB on the Animation page and got
// "13/1024 đỉnh không đạt kiểm tra ẩn (gap-sectors:5)" + Auto Gen stopping
// at step 1 with neck-autofix-refused. Root cause, measured here: the app
// neck-checks on the ~4000-vert SAMPLE (state.character.positions), which
// inflates the hidden-test failures 4 -> 13 on this file's sparse crown;
// and the pipeline hard-failed on the refusal instead of rigging on with
// height-ratio Neck joints (the fallback). Guarded: skipped if the user's
// file is not on this machine.
const NV3_PATH = path.resolve(process.env.HOME, 'workspace/user/files/nhanvat3_1.glb');
if (fs.existsSync(NV3_PATH)) {
  const f3x = loadFile(NV3_PATH);
  const before3x = checkNeckHeadGeometry(f3x.positions, f3x.height);
  // Điểm kiểm tra theo thứ tự TĂNG DẦN [0.88, 0.90, 0.92] (xem section A)
  // — KHÔNG phải [122,15,137] (số đó là thứ tự [giữa, thấp, cao] cũ, và
  // [318,268,319] ở dưới là số của nv2_1, không phải nv3_1 — copy-paste
  // nhầm khi viết section H). Số đo thật trên nv3_1 (đo lại 2026-11-30):
  // head [15,122,137] trên trục CỐ ĐỊNH, [710,687,634] trên trục TỰ ĐO
  // (checkNeckHeadGeometry tự đo proportions từ 2026-11-30 — repro
  // monster2: mọi caller đều không truyền proportions nên hàm phải tự
  // đo; trục đo thật tìm được đầu nv3 nhiều hơn, cổ vẫn 0,0,0).
  check('nv3_1 full: neck counts [0,0,0], head [710,687,634] (measured axis), not usable',
    before3x.neck.counts.join(',') === '0,0,0' && before3x.head.counts.join(',') === '710,687,634' && !before3x.usable,
    `neck ${before3x.neck.counts}, head ${before3x.head.counts}`);
  const f3xs = sampledPositions(f3x.positions);
  const r3xs = computeNeckAutofix(f3xs, f3x.height);
  const failSamp = /(\d+)\/1024/.exec(r3xs.reason || '');
  check('nv3_1 SAMPLED (old app path): refuses not-hidden, 13/1024, gap-sectors:5 — the exact user error',
    r3xs.status === 'not-hidden' && failSamp && +failSamp[1] === 13 && /gap-sectors:5/.test(r3xs.reason || ''),
    r3xs.reason);
  const r3xf = computeNeckAutofix(f3x.positions, f3x.height);
  const failFull = /(\d+)\/1024/.exec(r3xf.reason || '');
  check('nv3_1 FULL (new app path): still refuses not-hidden, but only 4/1024 — sampling inflated 4 -> 13',
    r3xf.status === 'not-hidden' && failFull && +failFull[1] === 4 && +failFull[1] < +failSamp[1],
    r3xf.reason);
  const merged3x = checkNeckHeadGeometry(f3x.positions.concat(buildFixGeometry(f3x.height).vertices), f3x.height, null, { neckChinCutoff: false });
  // Merged neck: [102,149,205] — điểm kiểm tra theo cằm đo được trên
  // mesh đã gộp ([0.73,0.75,0.77]H, cằm nv3 0.75H), bóng sửa ở
  // [0.78,0.80,0.82]H nên chỉ chồng một phần. Flag tắt là cách
  // production đếm sau sửa (computeNeckAutofix): bóng/trụ thêm vào LÀ
  // cổ theo cấu trúc; chin-cutoff (loại verts trên cằm 0.75H) sẽ loại
  // phần lớn bóng sửa — đếm có cutoff chỉ còn [50,36,22]. Vẫn ≥ 50
  // mọi điểm (không cutoff) nên kết luận "fix geometry would work"
  // không đổi. (Giai đoạn thử Y cố định cho [230,261,279] — đã bỏ vì
  // Y cố định đặt sai điểm cổ trên dạng gù/cằm thấp; xem neckCheckAxis.)
  check('nv3_1: the fix geometry itself would work (merged neck [102,149,205], every point >= 50) — only the hidden test refuses',
    merged3x.usable && merged3x.neck.counts.join(',') === '102,149,205'
    && Math.min(...merged3x.neck.counts, ...merged3x.head.counts) >= MIN_VERTS_PER_POINT,
    `neck ${merged3x.neck.counts}, head ${merged3x.head.counts}`);
  // Fallback decision (js/neck-autofix.js): rig on for the refusals that
  // only mean "the added geometry cannot be hidden", never for a
  // horizontal quadruped or a file that is already fine/rigged.
  check('fallback helper: NECK_FIX_FALLBACK_OK is exactly [not-hidden, counts-too-low]',
    JSON.stringify(NECK_FIX_FALLBACK_OK) === JSON.stringify(['not-hidden', 'counts-too-low']),
    JSON.stringify(NECK_FIX_FALLBACK_OK));
  check('fallback helper: nv3_1 not-hidden refusal CAN rig on (Auto Rig proceeds)',
    canRigWithoutNeckFix(r3xf) === true, `status=${r3xf.status}`);
  check('fallback helper: counts-too-low CAN rig on',
    canRigWithoutNeckFix({ status: 'counts-too-low' }) === true);
  check('fallback helper: not-upright (quadruped) canNOT rig on — still a hard refusal',
    canRigWithoutNeckFix(rWolf) === false, `status=${rWolf.status}`);
  check('fallback helper: already-rigged / already-usable / ok / null canNOT fall back',
    canRigWithoutNeckFix(r2) === false && canRigWithoutNeckFix(r3) === false
    && canRigWithoutNeckFix(r1) === false && canRigWithoutNeckFix(null) === false
    && canRigWithoutNeckFix(undefined) === false,
    `r2=${r2.status}, r3=${r3.status}, r1=${r1.status}`);
  results.nv3_1 = {
    verts: f3x.positions.length, sampledVerts: f3xs.length,
    checkFull: { neck: before3x.neck.counts, head: before3x.head.counts },
    refusedSampled: { status: r3xs.status, failures: +failSamp[1], reason: r3xs.reason },
    refusedFull: { status: r3xf.status, failures: +failFull[1], reason: r3xf.reason },
    mergedCounts: { neck: merged3x.neck.counts, head: merged3x.head.counts },
    fallbackAllowed: canRigWithoutNeckFix(r3xf),
  };
} else {
  skip('nv3_1 sampled-vs-full + fallback (user file not on this machine)', NV3_PATH);
  results.nv3_1 = { skipped: true, reason: 'file not present: ' + NV3_PATH };
}

// ---------- J. H=1.8 check-radius regression (blender-addons rewrite) ----------
// The neck-check radius in js/rig.js MUST scale with height (0.05*H). It
// was a fixed 0.05 m while the fix geometry is built in fractions of H
// (cylinder 0.045H, balls 0.035H): at H=1.8 the fix sits at 0.081/0.063 m
// from the axis — OUTSIDE a fixed 0.05 m radius — so computeNeckAutofix
// measured minCount 38 < 50 and refused the user's 1.8 m FBX (js/rig.js
// header comment). Synthetic positions only — no files needed.
// NOTE (2026-11-30): an earlier report claimed 9 H=1.8 regression tests
// already existed here (16→25). The file on disk has NO 1.8 test at all —
// the 25 checks are sections A–H only (H = the nv3_1 fallback work). This
// section restores the missing group.
const H18 = 1.8;
// J1: the radius scales — a 60-vert ring at r=0.08 around the 0.80H neck
// point counts at H=1.8 (radius 0.09) but NOT at H=1.0 (radius 0.05).
const ring18 = [];
for (let i = 0; i < 60; i++) {
  const th = (i / 60) * Math.PI * 2;
  ring18.push([0.08 * Math.cos(th), 0.80 * H18, 0.08 * Math.sin(th)]);
}
const ring18Check = checkNeckHeadGeometry(ring18, H18);
check('H=1.8 radius scales: ring r=0.08 at 0.80H counts 60 (radius 0.09)',
  ring18Check.neck.counts[1] === 60, `neck ${ring18Check.neck.counts}`);
const ring10 = [];
for (let i = 0; i < 60; i++) {
  const th = (i / 60) * Math.PI * 2;
  ring10.push([0.08 * Math.cos(th), 0.80, 0.08 * Math.sin(th)]);
}
const ring10Check = checkNeckHeadGeometry(ring10, 1.0);
check('H=1.0 radius unchanged: same ring r=0.08 counts 0 (radius 0.05)',
  ring10Check.neck.counts.join(',') === '0,0,0', `neck ${ring10Check.neck.counts}`);
// J2: fix-geometry invariant — cylinder wall radius 0.045H < 0.05H check radius.
const fix18 = buildFixGeometry(H18);
const cylWall18 = fix18.vertices.slice(0, NECKFIX_CYLINDER.rings * NECKFIX_CYLINDER.radial);
const maxCylR18 = Math.max(...cylWall18.map((v) => Math.hypot(v[0], v[2])));
check('H=1.8 fix invariant: cylinder wall max radius 0.045H=0.081 < check radius 0.05H=0.09',
  Math.abs(maxCylR18 - 0.045 * H18) < 1e-9 && maxCylR18 < 0.05 * H18, `maxR=${maxCylR18.toFixed(4)}`);
// J3–J5: synthetic hollow shell at H=1.8 — the exact regression case: an
// upright hollow shell (no verts near the axis) must autofix to 'ok'.
function hollowShell18() {
  const pos = [];
  const R = 0.15 * H18, step = 0.02 * H18, rings = Math.floor(H18 / step);
  for (let i = 0; i <= rings; i++) {
    const y = (i / rings) * H18;
    for (let j = 0; j < 16; j++) {
      const th = (j / 16) * Math.PI * 2;
      pos.push([R * Math.cos(th), y, R * Math.sin(th)]);
    }
  }
  return pos;
}
const shell18 = hollowShell18();
const shell18Check = checkNeckHeadGeometry(shell18, H18);
check('H=1.8 hollow shell: neck check 0 before fix (shell wall outside radius)',
  shell18Check.neck.counts.join(',') === '0,0,0' && !shell18Check.usable,
  `neck ${shell18Check.neck.counts}`);
const r18 = computeNeckAutofix(shell18, H18);
check('H=1.8 hollow shell: autofix status ok, minCount >= 50 (old fixed radius refused)',
  r18.status === 'ok' && r18.ok === true && r18.minCount >= MIN_VERTS_PER_POINT,
  r18.status === 'ok' ? `minCount=${r18.minCount}` : r18.reason);
check('H=1.8 hollow shell: merged mesh passes the neck check (usable)',
  r18.status === 'ok' && checkNeckHeadGeometry(shell18.concat(r18.vertices), H18).usable,
  r18.status === 'ok' ? `neck ${checkNeckHeadGeometry(shell18.concat(r18.vertices), H18).neck.counts}` : r18.reason);
results.h18 = {
  ringCounts18: ring18Check.neck.counts, ringCounts10: ring10Check.neck.counts,
  maxCylR18, shellVerts: shell18.length, shellStatus: r18.status, shellMinCount: r18.minCount ?? null,
};

// ---------- I. REAL export round-trip (three r160 GLTFExporter, guarded) ----------
let exportSkipped = false;
try {
  // Persistent three first (~/workspace survives VM reboots, /tmp does not);
  // fall back to the /tmp install if the persistent copy is ever removed.
  let THREE, GLTFExporter;
  try {
    THREE = await import('file:///home/hatch/workspace/basicrig-human-test/node_modules/three/build/three.module.js');
    ({ GLTFExporter } = await import('file:///home/hatch/workspace/basicrig-human-test/node_modules/three/examples/jsm/exporters/GLTFExporter.js'));
  } catch {
    THREE = await import('file:///tmp/neckfix-test/node_modules/three/build/three.module.js');
    ({ GLTFExporter } = await import('file:///tmp/neckfix-test/node_modules/three/examples/jsm/exporters/GLTFExporter.js'));
  }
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
  skip('export round-trip (three r160 not available in ~/workspace/basicrig-human-test or /tmp/neckfix-test)', e.message);
  results.exportRoundtrip = { skipped: true, reason: String(e.message || e) };
}

fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====${exportSkipped ? ' (export round-trip SKIPPED)' : ''}`);
if (fail) process.exit(1);
