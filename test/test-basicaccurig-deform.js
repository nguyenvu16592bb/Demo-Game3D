// test-basicaccurig-deform.js — Deformation regression tests for the
// Basic AccuRIG page (tools/basicaccurig.html) — fix round 2026-12-01.
// Run: node test/test-basicaccurig-deform.js
// BASELINE PINNING: every check pins the CURRENT behaviour of the code.
// A check that fails here means the code changed since the baseline was
// taken — do NOT "fix" the test to make it pass, and do NOT edit the
// source modules to make the test pass. A check explicitly marked
// "DANG FAIL, CHO SUA" (currently failing behaviour) stays failing until
// the fix round lands the real fix.
// Real files (read-only): ~/workspace/nhanvat23/ (nv3_1, nv3_NeckFix,
// nv3_Rigged), ~/workspace/boss1-smooth/boss1_rigged_14clips_SMOOTHED.glb,
// ~/workspace/user/files/1df8389b-a905-4194-a50a-9b36afd1ab4c_0_ypi7.glb
// (skipped cleanly if missing). No THREE, no DOM — pure modules + glb-read.
// Format: one line per check, final summary line "N PASS / M FAIL".
import { existsSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';
import { prepChecklist, autoFixPrep } from '../js/basicaccurig-prep.js';
import { detectHumanoid } from '../js/basicaccurig-detect.js';
import { generateRig, measureBodyProportions } from '../js/rig.js';
import { computeAutoWeights } from '../js/auto-weights.js';
import { weightForFromSegments } from '../js/rig-autogen.js';
import { hingeAxisCheck, fixHingeRoll, HINGE_AXIS_MIN_DOT } from '../js/autorig-armaxis.js';
import { compareRetarget, estimateFacialBones, applyBodyPreset, suggestBodyPreset, buildReportCard, rigSegmentsFor } from '../js/basicaccurig-max.js';

const WS = join(homedir(), 'workspace');
const MODELS = join(WS, 'nhanvat23');
let pass = 0, fail = 0;
const failedNames = [];
function check(name, ok, detail = '') {
  if (ok) { pass++; console.log(`PASS ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; failedNames.push(name); console.log(`FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ---------- synthetic point clouds (deterministic, seeded — same family
// as test-basicaccurig.js; headR param lets us build a chibi head) ----------
function makeRng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
function fillCylinder(out, a, b, r, n, rng) {
  for (let i = 0; i < n; i++) {
    const t = rng();
    const rr = Math.sqrt(rng()) * r, ang = rng() * Math.PI * 2;
    const cx = a[0] + (b[0] - a[0]) * t, cy = a[1] + (b[1] - a[1]) * t, cz = a[2] + (b[2] - a[2]) * t;
    out.push(cx + rr * Math.cos(ang), cy, cz + rr * Math.sin(ang));
  }
}
function fillBall(out, c, r, n, rng) {
  for (let i = 0; i < n; i++) {
    const rr = Math.cbrt(rng()) * r, th = rng() * Math.PI * 2, ph = Math.acos(2 * rng() - 1);
    out.push(c[0] + rr * Math.sin(ph) * Math.cos(th), c[1] + rr * Math.cos(ph), c[2] + rr * Math.sin(ph) * Math.sin(th));
  }
}
function pushLimb(out, a, b, r, n = 40) {
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const cx = a[0] + (b[0] - a[0]) * t, cy = a[1] + (b[1] - a[1]) * t, cz = a[2] + (b[2] - a[2]) * t;
    const ang = (i * 2.39996) % (Math.PI * 2);
    out.push(cx + r * Math.cos(ang), cy, cz + r * Math.sin(ang));
    if (i % 4 === 0) out.push(cx, cy, cz);
  }
}
function pushBall(out, c, r, n = 24) {
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2, u = ((i * 7) % n) / n * Math.PI;
    out.push(c[0] + r * Math.sin(u) * Math.cos(t), c[1] + r * Math.cos(u), c[2] + r * Math.sin(u) * Math.sin(t));
    out.push(c[0] + r * 0.5 * Math.sin(u) * Math.cos(t), c[1] + r * 0.5 * Math.cos(u), c[2] + r * 0.5 * Math.sin(u) * Math.sin(t));
  }
  out.push(c[0], c[1], c[2]);
}
function synthHumanoid(headR = 0.07) {
  const rng = makeRng(20261130);
  const p = [];
  fillCylinder(p, [0, 0.50, 0], [0, 0.85, 0], 0.10, 1200, rng); // torso
  fillBall(p, [0, 0.92, 0], headR, 600, rng); // head
  fillCylinder(p, [0, 0.80, 0], [0, 0.86, 0], 0.035, 300, rng); // neck
  fillCylinder(p, [0.10, 0.78, 0], [0.24, 0.78, 0], 0.035, 500, rng); // arm L (T-pose)
  fillCylinder(p, [-0.10, 0.78, 0], [-0.24, 0.78, 0], 0.035, 500, rng); // arm R
  fillBall(p, [0.25, 0.78, 0], 0.03, 200, rng); fillBall(p, [-0.25, 0.78, 0], 0.03, 200, rng); // hands
  fillCylinder(p, [0.06, 0.50, 0], [0.07, 0.06, 0], 0.05, 600, rng); // leg L
  fillCylinder(p, [-0.06, 0.50, 0], [-0.07, 0.06, 0], 0.05, 600, rng); // leg R
  fillBall(p, [0.07, 0.03, 0.05], 0.03, 200, rng); fillBall(p, [-0.07, 0.03, 0.05], 0.03, 200, rng); // feet touch y=0
  return p;
}
function synthQuadruped() {
  const p = [];
  pushLimb(p, [-0.80, 0.35, 0], [0.80, 0.35, 0], 0.22, 80); // long body
  pushBall(p, [0.95, 0.45, 0], 0.18, 30); // head
  pushLimb(p, [-0.60, 0.35, 0.12], [-0.60, 0.02, 0.12], 0.05, 24); // leg FL
  pushLimb(p, [-0.60, 0.35, -0.12], [-0.60, 0.02, -0.12], 0.05, 24); // leg FR
  pushLimb(p, [0.60, 0.35, 0.12], [0.60, 0.02, 0.12], 0.05, 24); // leg BL
  pushLimb(p, [0.60, 0.35, -0.12], [0.60, 0.02, -0.12], 0.05, 24); // leg BR
  pushLimb(p, [-0.95, 0.45, 0], [-1.20, 0.55, 0], 0.03, 16); // tail
  return p;
}
function bboxOf(positions) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    minX = Math.min(minX, positions[i]); maxX = Math.max(maxX, positions[i]);
    minY = Math.min(minY, positions[i + 1]); maxY = Math.max(maxY, positions[i + 1]);
    minZ = Math.min(minZ, positions[i + 2]); maxZ = Math.max(maxZ, positions[i + 2]);
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}
function meshInput(positions, opts = {}) {
  const bbox = bboxOf(positions);
  return {
    positions, bbox, height: bbox.max[1] - bbox.min[1],
    meshes: opts.meshes ?? 1,
    indices: opts.indices ?? null,
    transform: opts.transform || { needsBake: false },
    materialCount: opts.materialCount ?? 1,
  };
}
function triplesOf(positions) {
  const t = [];
  for (let i = 0; i < positions.length; i += 3) t.push([positions[i], positions[i + 1], positions[i + 2]]);
  return t;
}
function analyzeGLB(filePath) {
  const gltf = parseGLB(filePath);
  const worlds = nodeWorlds(gltf);
  const meshes = gltf.json.meshes || [];
  const positions = [];
  const prims = [];
  for (let ni = 0; ni < gltf.json.nodes.length; ni++) {
    const node = gltf.json.nodes[ni];
    if (node.mesh === undefined) continue;
    const mesh = meshes[node.mesh];
    for (const prim of mesh.primitives) {
      const pos = readAccessor(gltf, prim.attributes.POSITION);
      const idx = prim.indices !== undefined ? readAccessor(gltf, prim.indices) : null;
      const off = positions.length / 3;
      for (let i = 0; i < pos.count; i++) {
        const p = applyMat(worlds[ni], [pos.data[i * 3], pos.data[i * 3 + 1], pos.data[i * 3 + 2]]);
        positions.push(p[0], p[1], p[2]);
      }
      prims.push({ pos, idx, off });
    }
  }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    minX = Math.min(minX, positions[i]); maxX = Math.max(maxX, positions[i]); minY = Math.min(minY, positions[i + 1]); maxY = Math.max(maxY, positions[i + 1]);
    minZ = Math.min(minZ, positions[i + 2]); maxZ = Math.max(maxZ, positions[i + 2]);
  }
  const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
  const rigPositions = positions.map((v, i) => (i % 3 === 0 ? v - cx : i % 3 === 1 ? v - minY : v - cz));
  const indices = [];
  for (const p of prims) if (p.idx) for (let i = 0; i < p.idx.count; i++) indices.push(p.off + p.idx.data[i]);
  return { positions, rigPositions, indices, height: maxY - minY, bbox: { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] }, verts: positions.length / 3, gltf };
}
// Skin weights straight from a rigged GLB: per-vertex sum of WEIGHTS_0.
function skinWeightReport(gltf) {
  const out = [];
  for (const mesh of gltf.json.meshes || []) {
    for (const prim of mesh.primitives) {
      if (prim.attributes.JOINTS_0 === undefined || prim.attributes.WEIGHTS_0 === undefined) {
        out.push({ skinned: false, verts: gltf.json.accessors[prim.attributes.POSITION].count });
        continue;
      }
      const w = readAccessor(gltf, prim.attributes.WEIGHTS_0);
      let zero = 0, maxDev = 0, bad = 0;
      for (let v = 0; v < w.count; v++) {
        let s = 0;
        for (let k = 0; k < 4; k++) s += w.data[v * 4 + k];
        if (s === 0) zero++;
        const d = Math.abs(s - 1);
        if (d > maxDev) maxDev = d;
        if (d > 1e-3) bad++;
      }
      out.push({ skinned: true, verts: w.count, zeroWeightVerts: zero, maxDev, vertsDevOver1e3: bad });
    }
  }
  return out;
}
const measured = {};

// ---------- 1. prepChecklist — pin counts on chibi / human / beast ----------
{
  const good = meshInput(synthHumanoid(0.07));
  const res = prepChecklist(good);
  const byId = Object.fromEntries(res.checks.map((c) => [c.id, c.status]));
  check('prep: synthetic humanoid returns 15 checks', res.checks.length === 15, `n=${res.checks.length}`);
  check('prep: synthetic humanoid counts are 12 pass / 3 warn / 0 fail', res.passed === 12 && res.warned === 3 && res.failed === 0, `pass=${res.passed} warn=${res.warned} fail=${res.failed}`);
  check('prep: humanoid pose/limbs/head-ratio/scale/origin/horizontal/extra all pass',
    byId.pose === 'pass' && byId['limbs-separated'] === 'pass' && byId['head-ratio'] === 'pass' && byId.scale === 'pass' && byId.origin === 'pass' && byId.horizontal === 'pass' && byId['extra-limbs'] === 'pass',
    `pose=${byId.pose} limbs=${byId['limbs-separated']} head=${byId['head-ratio']}`);
  check('prep: humanoid head-ratio detail says ~15%', /15%/.test(res.checks.find((c) => c.id === 'head-ratio').detail), res.checks.find((c) => c.id === 'head-ratio').detail);
  check('prep: pass + warn + fail adds up to 15', res.passed + res.warned + res.failed === 15);
  measured.prepHumanoid = { passed: res.passed, warned: res.warned, failed: res.failed };
}
{
  // KNOWN GAP (pinned, not a test bug): checkHeadRatio measures head
  // HEIGHT above the chin line (headTop - minY - 0.85H). When the head is
  // the topmost point that is identically 0.15H — so even a chibi head
  // ball 2x normal radius still reports "pass ~15%". A chibi is NOT
  // caught by this check; the fix round must add a width-based head
  // check (or reuse measureBodyRatio's head-ball ratio, which does see
  // chibi ~0.19). Do NOT "fix" this test by loosening the chibi mesh.
  const chibi = meshInput(synthHumanoid(0.13));
  const res = prepChecklist(chibi);
  const byId = Object.fromEntries(res.checks.map((c) => [c.id, c.status]));
  check('prep: CHIBI head (r=0.13, ~2x normal) still gets head-ratio = pass — KNOWN GAP, fix round must add a width-based check',
    byId['head-ratio'] === 'pass' && /15%/.test(res.checks.find((c) => c.id === 'head-ratio').detail),
    res.checks.find((c) => c.id === 'head-ratio').detail);
  check('prep: chibi counts are 12 pass / 3 warn / 0 fail (same as humanoid)', res.passed === 12 && res.warned === 3 && res.failed === 0, `pass=${res.passed} warn=${res.warned} fail=${res.failed}`);
  measured.prepChibi013 = { passed: res.passed, warned: res.warned, failed: res.failed, headDetail: res.checks.find((c) => c.id === 'head-ratio').detail };
}
{
  const chibiBig = meshInput(synthHumanoid(0.16));
  const res = prepChecklist(chibiBig);
  const byId = Object.fromEntries(res.checks.map((c) => [c.id, c.status]));
  check('prep: CHIBI head (r=0.16) still gets head-ratio = pass — same gap', byId['head-ratio'] === 'pass', res.checks.find((c) => c.id === 'head-ratio').detail);
  // The oversized head spills verts into the arm zone, so the check set
  // shifts (limbs-separated pass -> warn) while the totals stay 12/3/0 —
  // the checks interact; the fix round must not read one check in isolation.
  check('prep: chibi r=0.16 limbs-separated = warn (head verts spill into the arm zone)', byId['limbs-separated'] === 'warn', `limbs=${byId['limbs-separated']}`);
  check('prep: chibi r=0.16 counts stay 12 pass / 3 warn / 0 fail', res.passed === 12 && res.warned === 3 && res.failed === 0, `pass=${res.passed} warn=${res.warned} fail=${res.failed}`);
  measured.prepChibi016 = { passed: res.passed, warned: res.warned, failed: res.failed, limbs: byId['limbs-separated'] };
}
{
  const quad = meshInput(synthQuadruped());
  const res = prepChecklist(quad);
  const byId = Object.fromEntries(res.checks.map((c) => [c.id, c.status]));
  check('prep: quadruped-like mesh fails horizontal (longer than tall)', byId.horizontal === 'fail', `horiz=${byId.horizontal}`);
  check('prep: quadruped-like mesh flags extra-limbs (tail)', byId['extra-limbs'] === 'fail' || byId['extra-limbs'] === 'warn', `extra=${byId['extra-limbs']}`);
  check('prep: quadruped-like mesh has >= 2 fails', res.failed >= 2, `fails=${res.failed}`);
  check('prep: quadruped pass + warn + fail adds up to 15', res.passed + res.warned + res.failed === 15);
  measured.prepQuadruped = { passed: res.passed, warned: res.warned, failed: res.failed, fails: res.checks.filter((c) => c.status === 'fail').map((c) => c.id) };
}

// ---------- 2. hinge axis |dot| — js/autorig-armaxis.js hingeAxisCheck ----------
// Gate: HINGE_AXIS_MIN_DOT = 0.9995 (<= 1.81 deg off, drift at 90 deg flex
// <= 3.2% of distal length). The module's own honest-limit note says a
// fresh production rig sits at 0.85-0.99 because the rest limb hangs with
// a frontal carrying angle — that is EXPECTED, not a clip bug, and the
// gate is a RIG BUILD target (fixArmRoll), never a playback gate.
// So this section PINS the measured dots; it does NOT assert passed=true.
check('hinge: gate constant is 0.9995', HINGE_AXIS_MIN_DOT === 0.9995, `gate=${HINGE_AXIS_MIN_DOT}`);
{
  const rig = generateRig('standard64', 1.0);
  const h = hingeAxisCheck(rig.joints, [0, 0, 1]);
  const byKey = Object.fromEntries(h.joints.map((r) => [`${r.kind}_${r.side}`, r]));
  check('hinge: standard64 rig measures 8 hinge joints (2 elbow + 2 wrist + 2 knee + 2 ankle)', h.joints.length === 8, `n=${h.joints.length}`);
  check('hinge: all 8 rows carry joint/kind/side/dot/pass/drift90Mm/distalLenM',
    h.joints.every((r) => r.joint && r.kind && r.side && typeof r.dot === 'number' && typeof r.pass === 'boolean' && typeof r.drift90Mm === 'number' && typeof r.distalLenM === 'number'));
  check('hinge: every |dot| is in [0, 1]', h.joints.every((r) => r.dot >= 0 && r.dot <= 1), h.joints.map((r) => `${r.joint}=${r.dot}`).join(' '));
  check('hinge: elbow |dot| pins at 0.9899 both sides (below the 0.9995 build gate — expected rest carrying angle, NOT a clip bug)',
    byKey.elbow_L?.dot === 0.9899 && byKey.elbow_R?.dot === 0.9899, `L=${byKey.elbow_L?.dot} R=${byKey.elbow_R?.dot}`);
  // FIX-D (wrist distal fix, js/autorig-armaxis.js): 0.5145 cũ là ARTIFACT
  // đo — check lấy child ĐẦU TIÊN của cổ tay làm hướng bàn tay, mà trên
  // Standard/Advanced đó là Thumb01 (lệch ~50° so với cẳng tay). Check
  // mới lấy child THẲNG với cẳng tay nhất (dot > 0.5) — cổ tay đo đúng 1.0.
  check('hinge: wrist |dot| pins at 1.0 both sides AFTER the distal fix (0.5145 before was a measurement artifact — Thumb01 hijacked the hand direction)',
    byKey.wrist_L?.dot === 1 && byKey.wrist_R?.dot === 1, `L=${byKey.wrist_L?.dot} R=${byKey.wrist_R?.dot}`);
  check('hinge: knee + ankle |dot| pin at exactly 1.0 (sagittal, no roll error)', byKey.knee_L?.dot === 1 && byKey.knee_R?.dot === 1 && byKey.ankle_L?.dot === 1 && byKey.ankle_R?.dot === 1,
    `kneeL=${byKey.knee_L?.dot} kneeR=${byKey.knee_R?.dot} ankleL=${byKey.ankle_L?.dot} ankleR=${byKey.ankle_R?.dot}`);
  check('hinge: overall passed=false on the fresh generated rig (elbow below the 0.9995 BUILD gate — ĐANG GHI NHẬN, CHỜ SỬA ở tầng build, không phải lỗi clip)',
    h.passed === false, `passed=${h.passed} lowDots=${h.issues.filter((i) => i.code === 'hinge-dot-low').length}`);
  check('hinge: 2 hinge-dot-low issues (2 elbows only — wrists fixed by the distal rule)', h.issues.filter((i) => i.code === 'hinge-dot-low').length === 2, h.issues.map((i) => i.code).join(','));
  // Drift formula, recomputed independently from the reported row values:
  // drift90Mm = distalLenM * sqrt(1 - dot^2) * 1000 (tolerance 0.5 mm
  // covers the module's 4dp dot / 3dp length / 0.1 mm rounding).
  check('hinge: drift90Mm matches distalLen * sqrt(1 - dot^2) * 1000 on every row',
    h.joints.every((r) => Math.abs(r.drift90Mm - r.distalLenM * Math.sqrt(Math.max(0, 1 - r.dot * r.dot)) * 1000) <= 0.5),
    h.joints.map((r) => `${r.joint} drift=${r.drift90Mm}`).join(' '));
  // Independent recomputation of the knee dot from raw joint positions:
  // flexAxis = normalize(cross(foot - calf, facing)); clipAxis = local X
  // (no restQuats passed, so parent world quat is identity); dot =
  // |flexAxis . clipAxis|. This validates the formula, not the module.
  const posByName = {};
  rig.joints.forEach((j) => { posByName[j.name] = j.position; });
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const kneeFlex = norm(cross(sub(posByName.Foot_L, posByName.Calf_L), [0, 0, 1]));
  const kneeDot = Math.abs(dot3(kneeFlex, [1, 0, 0]));
  check('hinge: knee-L dot recomputed from raw positions equals the reported row dot', approx(kneeDot, byKey.knee_L.dot, 1e-4), `recomputed=${kneeDot.toFixed(4)} reported=${byKey.knee_L?.dot}`);
  measured.hinge = { passed: h.passed, rows: h.joints.map((r) => ({ joint: r.joint, kind: r.kind, side: r.side, dot: r.dot, drift90Mm: r.drift90Mm, distalLenM: r.distalLenM })) };
}
// Dot-formula sanity (the standard |dot| formula the module uses):
// |dot(normalize(cross(distalDir, facing)), clipAxis)| — parallel = 1,
// perpendicular = 0, 45 deg = sqrt(2)/2.
{
  const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const hingeDot = (distalDir, facing, clipAxis) => Math.abs(dot3(norm(cross(distalDir, facing)), norm(clipAxis)));
  check('hinge-formula: parallel axes give |dot| = 1', approx(hingeDot([0, -1, 0], [0, 0, 1], [-1, 0, 0]), 1, 1e-9), `dot=${hingeDot([0, -1, 0], [0, 0, 1], [-1, 0, 0])}`);
  check('hinge-formula: perpendicular axes give |dot| = 0', approx(hingeDot([0, -1, 0], [0, 0, 1], [0, 1, 0]), 0, 1e-9), `dot=${hingeDot([0, -1, 0], [0, 0, 1], [0, 1, 0])}`);
  check('hinge-formula: 45 deg off gives |dot| = sqrt(2)/2', approx(hingeDot([0, -1, 0], [0, 0, 1], [-Math.SQRT1_2, Math.SQRT1_2, 0]), Math.SQRT1_2, 1e-9), `dot=${hingeDot([0, -1, 0], [0, 0, 1], [-Math.SQRT1_2, Math.SQRT1_2, 0])}`);
  check('hinge-formula: 0.9995 gate means <= 1.81 deg off axis', approx(Math.acos(0.9995) * 180 / Math.PI, 1.81, 0.01), `angle=${(Math.acos(0.9995) * 180 / Math.PI).toFixed(2)} deg`);
}

// ---------- 3. skin weights — total = 1 per vertex, unassigned count ----------
{
  // Bone Heat on a real mesh (sampled every 5th vert of NeckFix, 7,951
  // verts — full 37k-vert Bone Heat is browser work, not a Node test).
  const an = analyzeGLB(join(MODELS, 'nhanvat2_NeckFix.glb'));
  const rig = generateRig('standard64', an.height);
  const posByName = {};
  rig.joints.forEach((j) => { posByName[j.name] = j.position; });
  const segments = rig.joints.map((j) => ({ a: j.parent ? posByName[j.parent] : j.position, b: j.position, joint: j.name }));
  const sampled = triplesOf(an.rigPositions).filter((_, i) => i % 5 === 0);
  const w = computeAutoWeights(sampled, null, segments);
  check('weights: Bone Heat on sampled NeckFix reports source bone-heat', w.source === 'bone-heat', `source=${w.source}`);
  check('weights: Bone Heat leaves 0 vertices unweighted (sampled)', w.unweighted === 0, `unweighted=${w.unweighted}/${sampled.length}`);
  check('weights: Bone Heat maxDev < 1e-9 (weights sum to 1)', w.maxDev < 1e-9, `maxDev=${w.maxDev}`);
  // Recompute the per-vertex sums from the returned weights array itself
  // (do not just trust the maxDev field).
  let worst = 0, zeroW = 0;
  for (const list of w.weights) {
    const s = list.reduce((a, b) => a + b.w, 0);
    if (s === 0) zeroW++;
    worst = Math.max(worst, Math.abs(s - 1));
  }
  check('weights: every sampled vertex sums to 1 within 1e-9 (recomputed from the weights array)', worst < 1e-9 && zeroW === 0, `worstDev=${worst} zeroWeightVerts=${zeroW}`);
  const w2 = computeAutoWeights(sampled, null, segments, { mode: 'nearest-bone' });
  check('weights: nearest-bone mode reports source nearest-bone, 0 unweighted, maxDev 0', w2.source === 'nearest-bone' && w2.unweighted === 0 && w2.maxDev === 0, `source=${w2.source} unweighted=${w2.unweighted} maxDev=${w2.maxDev}`);
  // weightForFromSegments — the pure bind function the page measures with:
  // every sampled vertex must get >= 1 joint and sum to ~1.
  const weightFor = weightForFromSegments(an.rigPositions.filter((_, i) => Math.floor(i / 3) % 5 === 0), segments);
  let unassigned = 0, worstWf = 0;
  const nSampled = Math.floor(an.rigPositions.length / 3 / 5);
  for (let vi = 0; vi < nSampled; vi++) {
    const list = weightFor(vi) || [];
    if (!list.length) { unassigned++; continue; }
    worstWf = Math.max(worstWf, Math.abs(list.reduce((a, b) => a + b.w, 0) - 1));
  }
  check('weights: weightForFromSegments assigns every sampled vertex (>= 1 joint, sum ~1)', unassigned === 0 && worstWf < 1e-9, `unassigned=${unassigned}/${nSampled} worstDev=${worstWf}`);
  measured.weightsSampled = { verts: sampled.length, boneHeat: { source: w.source, unweighted: w.unweighted, maxDev: w.maxDev }, nearest: { source: w2.source, unweighted: w2.unweighted, maxDev: w2.maxDev }, weightForUnassigned: unassigned };
}
{
  // Real rigged files: read the skin straight from the GLB.
  const boss = analyzeGLB(join(WS, 'boss1-smooth', 'boss1_rigged_14clips_SMOOTHED.glb'));
  const bossSkin = skinWeightReport(boss.gltf);
  check('weights: boss1 GLB has 1 skinned primitive, 38,764 verts', bossSkin.length === 1 && bossSkin[0].skinned === true && bossSkin[0].verts === 38764, `prims=${bossSkin.length} verts=${bossSkin[0]?.verts}`);
  // NOTE: GLB stores WEIGHTS_0 as float32, so vertex sums deviate from 1
  // by float32 rounding (~5e-8 here) — exact 0 is impossible for a real
  // file. The pinned property is: 0 zero-weight verts AND every sum within
  // 1e-6 of 1 (and 0 verts deviating > 1e-3).
  check('weights: boss1 has 0 zero-weight verts and maxDev < 1e-6 (every vertex sums to 1 within float32 rounding)', bossSkin[0].zeroWeightVerts === 0 && bossSkin[0].maxDev < 1e-6 && bossSkin[0].vertsDevOver1e3 === 0, `zero=${bossSkin[0].zeroWeightVerts} maxDev=${bossSkin[0].maxDev}`);
  measured.weightsBoss1 = bossSkin[0];
  const nv2 = analyzeGLB(join(MODELS, 'nhanvat2_Rigged.glb'));
  const nv2Skin = skinWeightReport(nv2.gltf);
  check('weights: nv2_Rigged GLB has 1 skinned primitive, 37,637 verts', nv2Skin.length === 1 && nv2Skin[0].skinned === true && nv2Skin[0].verts === 37637, `prims=${nv2Skin.length} verts=${nv2Skin[0]?.verts}`);
  check('weights: nv2_Rigged has 0 zero-weight verts and maxDev < 1e-6 (float32 rounding, see note above)', nv2Skin[0].zeroWeightVerts === 0 && nv2Skin[0].maxDev < 1e-6 && nv2Skin[0].vertsDevOver1e3 === 0, `zero=${nv2Skin[0].zeroWeightVerts} maxDev=${nv2Skin[0].maxDev}`);
  measured.weightsNv2Rigged = nv2Skin[0];
  const neck = analyzeGLB(join(MODELS, 'nhanvat2_NeckFix.glb'));
  const neckSkin = skinWeightReport(neck.gltf);
  check('weights: NeckFix (mesh-only) has NO skin — 0 skinned primitives, as expected before Bind', neckSkin.every((p) => p.skinned === false), `prims=${neckSkin.length} skinned=${neckSkin.filter((p) => p.skinned).length}`);
  measured.weightsNeckFix = { prims: neckSkin.length, skinned: neckSkin.filter((p) => p.skinned).length };
}

// ---------- 4. retarget 64-vs-21 — compareRetarget ----------
// FIX-D: devDeg CŨ đo hiệu góc nâng (elevation) — với clip xoay 90°
// quanh trục Z, hiệu này đồng nhất = 90° với mọi đoạn xương hướng xuống
// nên metric MÙ: dịch khớp nghỉ 50 mm ở H=1.8 đo ra 0.00° (H=1 chỉ
// 11.42° vì đoạn xương bị đẩy qua ngưỡng ngang). devDeg MỚI là góc 3D
// thật giữa 2 hướng đoạn xương sau pose + devMm (mm) + devMmPerH.
{
  const rig64 = generateRig('standard64', 1.0);
  const mixamoNames = ['Hips', 'Spine', 'Spine1', 'Neck', 'Head', 'LeftShoulder', 'RightShoulder', 'LeftArm', 'RightArm', 'LeftForeArm', 'RightForeArm', 'LeftHand', 'RightHand', 'LeftUpLeg', 'RightUpLeg', 'LeftLeg', 'RightLeg', 'LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase'];
  const basic35 = generateRig('basic35', 1.0);
  const mixamoJoints = basic35.joints.filter((j) => mixamoNames.includes(j.name));
  check('retarget: Mixamo-21 subset has exactly 21 joints', mixamoJoints.length === 21, `n=${mixamoJoints.length}`);
  const rots = [
    { role: 'upperArmL', axis: [0, 0, 1], angleDeg: 90 },
    { role: 'upperArmR', axis: [0, 0, 1], angleDeg: -90 },
    { role: 'thighL', axis: [1, 0, 0], angleDeg: -45 },
  ];
  const cmp = compareRetarget(rots, { joints: rig64.joints }, { joints: mixamoJoints }, { height: 1.0 });
  check('retarget: 3 roles compared on fresh rigs', cmp.compared === 3, `compared=${cmp.compared}`);
  check('retarget: maxDev pins at 0 deg on fresh generated rigs (identical rest directions)', cmp.maxDevDeg === 0, `maxDev=${cmp.maxDevDeg} deg`);
  check('retarget: meanDev pins at 0 deg on fresh generated rigs', cmp.meanDevDeg === 0, `meanDev=${cmp.meanDevDeg} deg`);
  check('retarget: every per-role devDeg is 0', cmp.perRole.every((r) => r.devDeg === 0), cmp.perRole.map((r) => `${r.role}=${r.devDeg}`).join(' '));
  check('retarget: maxDevMm pins at 0 mm on fresh rigs', cmp.maxDevMm === 0, `maxDevMm=${cmp.maxDevMm} mm`);
  check('retarget: every per-role devMmPerH is 0 on fresh rigs', cmp.perRole.every((r) => r.devMmPerH === 0), cmp.perRole.map((r) => `${r.role}=${r.devMmPerH}`).join(' '));
  // Sensitivity: moving ONE rest joint must raise the deviation — this is
  // what separates "retarget error" from "drift caused by editing the
  // rest pose" (live browser case: 140.29 deg on an edited rig).
  // Same +50/-30 mm move at BOTH heights: the OLD elevation metric read
  // 11.42 deg at H=1 but 0.00 deg at H=1.8 (blind). The NEW 3D metric
  // reads 22.81 deg (H=1) and 10.95 deg (H=1.8); devMm is the same
  // 58.3 mm at both heights (same absolute move); devMmPerH normalises
  // it: 58.3 mm/H at H=1 vs 32.4 mm/H at H=1.8.
  const movedAt = (H) => {
    const r64 = generateRig('standard64', H);
    const b35 = generateRig('basic35', H);
    const mj = b35.joints.filter((j) => mixamoNames.includes(j.name));
    const movedJoints = r64.joints.map((j) => ({ ...j, position: [...j.position] }));
    const upperArm = movedJoints.find((j) => j.name === 'UpperArm_L');
    upperArm.position[0] += 0.05; upperArm.position[1] -= 0.03;
    return compareRetarget(rots, { joints: movedJoints }, { joints: mj }, { height: H });
  };
  const cmpMoved = movedAt(1.0);
  check('retarget: moving one rest joint raises maxDev (metric is rest-pose sensitive)', cmpMoved.maxDevDeg != null && cmpMoved.maxDevDeg > cmp.maxDevDeg, `fresh maxDev=${cmp.maxDevDeg} deg moved maxDev=${cmpMoved.maxDevDeg} deg`);
  check('retarget: moved H=1 maxDevDeg pins at 22.81 (new 3D angle)', cmpMoved.maxDevDeg === 22.81, `maxDev=${cmpMoved.maxDevDeg} deg`);
  check('retarget: moved H=1 maxDevMm pins at 58.3 mm', cmpMoved.maxDevMm === 58.3, `maxDevMm=${cmpMoved.maxDevMm} mm`);
  check('retarget: moved H=1 maxDevMmPerH pins at 58.3 mm/H', cmpMoved.maxDevMmPerH === 58.3, `maxDevMmPerH=${cmpMoved.maxDevMmPerH}`);
  const cmpMoved18 = movedAt(1.8);
  check('retarget: moved H=1.8 maxDevDeg is NOT 0 (old metric was blind here)', cmpMoved18.maxDevDeg != null && cmpMoved18.maxDevDeg > 5 && cmpMoved18.maxDevDeg < 15, `maxDev=${cmpMoved18.maxDevDeg} deg`);
  check('retarget: moved H=1.8 maxDevDeg pins at 10.95', cmpMoved18.maxDevDeg === 10.95, `maxDev=${cmpMoved18.maxDevDeg} deg`);
  check('retarget: moved H=1.8 maxDevMm is the same 58.3 mm (same absolute move)', cmpMoved18.maxDevMm === 58.3, `maxDevMm=${cmpMoved18.maxDevMm} mm`);
  check('retarget: moved H=1.8 maxDevMmPerH pins at 32.4 mm/H (normalised)', cmpMoved18.maxDevMmPerH === 32.4, `maxDevMmPerH=${cmpMoved18.maxDevMmPerH}`);
  // Honesty: a role missing on one rig is reported, not silently skipped.
  const cmpMissing = compareRetarget([{ role: 'tailTip', axis: [0, 0, 1], angleDeg: 30 }], { joints: rig64.joints }, { joints: mixamoJoints });
  check('retarget: unknown role reports devDeg null + devMm null + a reason (not a fake 0)', cmpMissing.perRole[0].devDeg === null && cmpMissing.perRole[0].devMm === null && cmpMissing.perRole[0].reason && cmpMissing.compared === 0,
    `dev=${cmpMissing.perRole[0].devDeg} devMm=${cmpMissing.perRole[0].devMm} reason=${cmpMissing.perRole[0].reason} compared=${cmpMissing.compared}`);
  measured.retarget = { compared: cmp.compared, maxDevDeg: cmp.maxDevDeg, meanDevDeg: cmp.meanDevDeg, movedMaxDevDeg: cmpMoved.maxDevDeg, movedMaxDevDegH18: cmpMoved18.maxDevDeg, movedMaxDevMm: cmpMoved.maxDevMm, movedMaxDevMmPerH: cmpMoved.maxDevMmPerH, movedMaxDevMmPerH18: cmpMoved18.maxDevMmPerH };
}

// ---------- 5. real files — prep + detect pins (nv3, boss1, user file) ----------
function realFilePin(filePath, label, asserts) {
  if (!existsSync(filePath)) {
    check(`real: ${label} file present`, false, 'missing ' + filePath);
    return null;
  }
  const an = analyzeGLB(filePath);
  const d = detectHumanoid(an.positions, triplesOf(an.positions), an.height, an.bbox);
  const res = prepChecklist({ ...meshInput(an.positions), indices: an.indices.length ? an.indices : null });
  asserts(an, d, res);
  return { an, d, res };
}
{
  const r = realFilePin(join(MODELS, 'nhanvat3_1.glb'), 'nv3_1', (an, d, res) => {
    check('real: nv3_1 detected as humanoid, not refused', d.kind === 'humanoid' && d.refuse === false, `kind=${d.kind} overall=${d.overall}`);
    check('real: nv3_1 overall confidence pins at 66', d.overall === 66, `overall=${d.overall}`);
    check('real: nv3_1 neck confidence = 0 (same neck bug as nv2_1 — ĐANG FAIL, CHỜ SỬA)', d.confidence.neck.confidence === 0, `neck=${d.confidence.neck.confidence}`);
    check('real: nv3_1 prep counts pin at 11 pass / 4 warn / 0 fail', res.passed === 11 && res.warned === 4 && res.failed === 0, `pass=${res.passed} warn=${res.warned} fail=${res.failed}`);
  });
  if (r) measured.nv3_1 = { verts: r.an.verts, height: r.an.height, overall: r.d.overall, neck: r.d.confidence.neck.confidence, head: r.d.confidence.head.confidence, prep: { passed: r.res.passed, warned: r.res.warned, failed: r.res.failed } };
}
{
  const r = realFilePin(join(MODELS, 'nhanvat3_NeckFix.glb'), 'nv3_NeckFix', (an, d, res) => {
    check('real: nv3_NeckFix detected as humanoid, not refused', d.kind === 'humanoid' && d.refuse === false, `kind=${d.kind} overall=${d.overall}`);
    check('real: nv3_NeckFix overall confidence pins at 77', d.overall === 77, `overall=${d.overall}`);
    check('real: nv3_NeckFix head + neck confidence = 100', d.confidence.head.confidence === 100 && d.confidence.neck.confidence === 100, `head=${d.confidence.head.confidence} neck=${d.confidence.neck.confidence}`);
    check('real: nv3_NeckFix prep counts pin at 11 pass / 4 warn / 0 fail', res.passed === 11 && res.warned === 4 && res.failed === 0, `pass=${res.passed} warn=${res.warned} fail=${res.failed}`);
  });
  if (r) measured.nv3_NeckFix = { verts: r.an.verts, height: r.an.height, overall: r.d.overall, neck: r.d.confidence.neck.confidence, head: r.d.confidence.head.confidence, prep: { passed: r.res.passed, warned: r.res.warned, failed: r.res.failed } };
}
{
  const r = realFilePin(join(MODELS, 'nhanvat3_Rigged.glb'), 'nv3_Rigged', (an, d, res) => {
    check('real: nv3_Rigged detected as humanoid, not refused', d.kind === 'humanoid' && d.refuse === false, `kind=${d.kind} overall=${d.overall}`);
    check('real: nv3_Rigged overall confidence pins at 66, neck still 0 (detect reads mesh verts, rig does not fix it)', d.overall === 66 && d.confidence.neck.confidence === 0, `overall=${d.overall} neck=${d.confidence.neck.confidence}`);
    check('real: nv3_Rigged prep counts pin at 11 pass / 4 warn / 0 fail', res.passed === 11 && res.warned === 4 && res.failed === 0, `pass=${res.passed} warn=${res.warned} fail=${res.failed}`);
  });
  if (r) measured.nv3_Rigged = { verts: r.an.verts, height: r.an.height, overall: r.d.overall, neck: r.d.confidence.neck.confidence, prep: { passed: r.res.passed, warned: r.res.warned, failed: r.res.failed } };
}
{
  const r = realFilePin(join(WS, 'boss1-smooth', 'boss1_rigged_14clips_SMOOTHED.glb'), 'boss1', (an, d, res) => {
    check('real: boss1 detected as humanoid, not refused', d.kind === 'humanoid' && d.refuse === false, `kind=${d.kind} overall=${d.overall}`);
    check('real: boss1 overall confidence pins at 58', d.overall === 58, `overall=${d.overall}`);
    check('real: boss1 head + neck confidence = 100', d.confidence.head.confidence === 100 && d.confidence.neck.confidence === 100, `head=${d.confidence.head.confidence} neck=${d.confidence.neck.confidence}`);
    const byId = Object.fromEntries(res.checks.map((c) => [c.id, c.status]));
    check('real: boss1 prep counts pin at 9 pass / 5 warn / 1 fail', res.passed === 9 && res.warned === 5 && res.failed === 1, `pass=${res.passed} warn=${res.warned} fail=${res.failed}`);
    check('real: boss1 prep fails ONLY horizontal (wide boss bbox, not a rig error — needs browser visual check)', byId.horizontal === 'fail' && res.checks.filter((c) => c.status === 'fail').length === 1, `fails=${res.checks.filter((c) => c.status === 'fail').map((c) => c.id).join(',')}`);
  });
  if (r) measured.boss1 = { verts: r.an.verts, height: r.an.height, overall: r.d.overall, neck: r.d.confidence.neck.confidence, head: r.d.confidence.head.confidence, prep: { passed: r.res.passed, warned: r.res.warned, failed: r.res.failed, fails: r.res.checks.filter((c) => c.status === 'fail').map((c) => ({ id: c.id, detail: c.detail })) } };
}
{
  // Unknown user upload — FIXED BEHAVIOUR (sửa chuẩn hóa Y 2026-12-01):
  // trước sửa: prep 7/5/3 (lỗi giả limbs-separated, head-ratio, origin),
  // detect unknown overall 30 refuse=true. Sau sửa: chỉ còn lỗi origin
  // THẬT (chân ở y=-0,90 m, sửa được bằng "Tự sửa"), detect humanoid
  // overall 89 refuse=false. Hai check GHIM dưới đây pin hành vi đã sửa —
  // nếu chúng fail nghĩa là sửa bị hồi quy, không phải test sai.
  const p = join(WS, 'user', 'files', '1df8389b-a905-4194-a50a-9b36afd1ab4c_0_ypi7.glb');
  if (!existsSync(p)) {
    check('real: user upload file present', false, 'missing ' + p);
  } else {
    const an = analyzeGLB(p);
    const d = detectHumanoid(an.positions, triplesOf(an.positions), an.height, an.bbox);
    const res = prepChecklist({ ...meshInput(an.positions), indices: an.indices.length ? an.indices : null });
    check('real: user upload returns 15 prep checks, counts add up', res.checks.length === 15 && res.passed + res.warned + res.failed === 15, `pass=${res.passed} warn=${res.warned} fail=${res.failed}`);
    check('real: user upload prep fails ONLY origin (false fails fixed)', res.failed === 1 && res.checks.filter((c) => c.status === 'fail').map((c) => c.id).join(',') === 'origin', `fails=${res.checks.filter((c) => c.status === 'fail').map((c) => c.id).join(',') || 'none'}`);
    check('real: user upload detect returns a kind + overall number', typeof d.kind === 'string' && typeof d.overall === 'number', `kind=${d.kind} overall=${d.overall} refuse=${d.refuse}`);
    check('real: user upload detect is humanoid, not refused (Y-fix)', d.kind === 'humanoid' && d.refuse === false && d.overall >= 50, `kind=${d.kind} overall=${d.overall} refuse=${d.refuse}`);
    measured.userUpload_1df8389b = { verts: an.verts, height: an.height, kind: d.kind, refuse: d.refuse, overall: d.overall, neck: d.confidence.neck.confidence, head: d.confidence.head.confidence, prep: { passed: res.passed, warned: res.warned, failed: res.failed, fails: res.checks.filter((c) => c.status === 'fail').map((c) => c.id) } };
    console.log(`  user upload measured: kind=${d.kind} refuse=${d.refuse} overall=${d.overall} prep=${res.passed}/${res.warned}/${res.failed} fails=${measured.userUpload_1df8389b.prep.fails.join(',') || 'none'}`);
  }
}

// ---------- 6. placement policy (fix #2) — plain vs measured proportions ----------
// Kết quả đo 2026-12-01 (audit/measure-fix2.mjs): tỉ lệ đo được CẢI THIỆN
// boss1 (trung bình 152.2 → 99.8 mm) nhưng LÀM LỆCH nv2 (68.7 → 84.4 mm,
// tay 91.7 → 159 mm) vì armLenFrac đo trúng vạt áo choàng (0.501H so với
// thật 0.354H). Trang KHÔNG dùng tỉ lệ đo để đặt khớp (giữ tỉ lệ cố định)
// và chỉ báo cáo số đo; native-rig guard (giữ rig gốc, Bind chỉ kiểm tra)
// là phần chạy ở trình duyệt — kiểm bằng browser-checklist, không chạy
// được ở Node (cần THREE/DOM). Các check dưới GHIM chính sách này: nếu
// phép đo được sửa (armLen về đúng ~0.35H trên nv2) thì các check này fail
// có chủ đích → xem lại chính sách ở docs/BASICACCURIG-DEFORM.md §4.
const PLACE_AL = { Hips: ['Hips'], Neck: ['Neck'], Head: ['Head'], Shoulder_L: ['Shoulder.L', 'LeftShoulder'], Shoulder_R: ['Shoulder.R', 'RightShoulder'], UpperArm_L: ['UpperArm.L', 'LeftArm'], UpperArm_R: ['UpperArm.R', 'RightArm'], ForeArm_L: ['LowerArm.L', 'LeftForeArm'], ForeArm_R: ['LowerArm.R', 'RightForeArm'], Hand_L: ['Hand.L', 'LeftHand'], Hand_R: ['Hand.R', 'RightHand'], UpperLeg_L: ['UpperLeg.L', 'LeftUpLeg'], UpperLeg_R: ['UpperLeg.R', 'RightUpLeg'], LowerLeg_L: ['LowerLeg.L', 'LeftLeg'], LowerLeg_R: ['LowerLeg.R', 'RightLeg'], Foot_L: ['Foot.L', 'LeftFoot'], Foot_R: ['Foot.R', 'RightFoot'], Toe_L: ['Toe.L', 'LeftToeBase'], Toe_R: ['Toe.R', 'RightToeBase'] };
const PLACE_GENMAP = { Hips: 'Pelvis', UpperLeg_L: 'Thigh_L', UpperLeg_R: 'Thigh_R', LowerLeg_L: 'Calf_L', LowerLeg_R: 'Calf_R', Neck: 'Neck02', Shoulder_L: 'Clavicle_L', Shoulder_R: 'Clavicle_R' };
function placementError(filePath) {
  const an = analyzeGLB(filePath);
  const H = an.height;
  const cx = (an.bbox.min[0] + an.bbox.max[0]) / 2, cz = (an.bbox.min[2] + an.bbox.max[2]) / 2, fy = an.bbox.min[1];
  const worlds = nodeWorlds(an.gltf);
  const byName = {};
  for (const ji of (an.gltf.json.skins?.[0]?.joints || [])) {
    const ww = worlds[ji];
    byName[an.gltf.json.nodes[ji].name] = [ww[12], ww[13], ww[14]];
  }
  const armL = byName['UpperArm.L'] || byName['LeftArm'];
  const armR = byName['UpperArm.R'] || byName['RightArm'];
  const sx = (armL && armR) ? (armL[0] < armR[0] ? -1 : 1) : 1;
  const yLong = H >= 1.2 * Math.max(an.bbox.max[0] - an.bbox.min[0], an.bbox.max[2] - an.bbox.min[2]);
  const mp = measureBodyProportions(triplesOf(an.positions), null, yLong ? { upAxis: 'y' } : {});
  const score = (gen) => {
    const gp = {};
    gen.joints.forEach((j) => { gp[j.name] = j.position; });
    let n = 0, sum = 0, mx = 0;
    const per = {};
    for (const std of Object.keys(PLACE_AL)) {
      const nn = PLACE_AL[std].find((a) => byName[a]);
      const gname = PLACE_GENMAP[std] || std;
      const p0 = gp[gname];
      if (!nn || !p0) continue;
      const nv = [sx * (byName[nn][0] - cx), byName[nn][1] - fy, byName[nn][2] - cz];
      const d = Math.hypot(p0[0] - nv[0], p0[1] - nv[1], p0[2] - nv[2]) * 1000;
      n++; sum += d; mx = Math.max(mx, d); per[std] = +d.toFixed(1);
    }
    return { mean: sum / n, max: mx, per };
  };
  const plain = score(generateRig('standard64', H));
  const adapted = mp?.measured ? score(generateRig('standard64', H, { proportions: mp })) : null;
  return { H, armLenFrac: mp?.armLenFrac ?? null, plain, adapted };
}
{
  const p = join(MODELS, 'nhanvat2_Rigged.glb');
  if (!existsSync(p)) check('real: nv2_Rigged file present (placement)', false, 'missing ' + p);
  else {
    const r = placementError(p);
    check('real: nv2 plain placement mean <= 70mm (fixed ratios kept)', r.plain.mean <= 70, `mean=${r.plain.mean.toFixed(1)}mm max=${r.plain.max.toFixed(1)}mm`);
    check('real: nv2 plain placement max <= 110mm', r.plain.max <= 110, `max=${r.plain.max.toFixed(1)}mm`);
    check('real: nv2 measured armLen is poisoned 0.48-0.52H (robe) — policy: do NOT apply', r.armLenFrac != null && r.armLenFrac >= 0.48 && r.armLenFrac <= 0.52, `armLenFrac=${r.armLenFrac?.toFixed(3)}`);
    check('real: nv2 adapted is WORSE than plain (why page keeps fixed ratios)', r.adapted && r.adapted.mean > r.plain.mean, `adapted=${r.adapted.mean.toFixed(1)}mm plain=${r.plain.mean.toFixed(1)}mm hand=${r.adapted.per.Hand_L}mm vs ${r.plain.per.Hand_L}mm`);
    measured.placement_nv2 = { H: +r.H.toFixed(2), armLenFrac: +(r.armLenFrac ?? 0).toFixed(3), plainMeanMm: +r.plain.mean.toFixed(1), plainMaxMm: +r.plain.max.toFixed(1), adaptedMeanMm: r.adapted ? +r.adapted.mean.toFixed(1) : null };
    console.log(`  nv2 placement: plain ${r.plain.mean.toFixed(1)}/${r.plain.max.toFixed(1)}mm, adapted ${r.adapted.mean.toFixed(1)}/${r.adapted.max.toFixed(1)}mm, armLen=${r.armLenFrac?.toFixed(3)}H`);
  }
}
{
  const p = join(WS, 'boss1-smooth', 'boss1_rigged_14clips_SMOOTHED.glb');
  if (!existsSync(p)) check('real: boss1 file present (placement)', false, 'missing ' + p);
  else {
    const r = placementError(p);
    check('real: boss1 adapted BETTER than plain (measurement helps here)', r.adapted && r.adapted.mean < r.plain.mean, `adapted=${r.adapted.mean.toFixed(1)}mm plain=${r.plain.mean.toFixed(1)}mm`);
    check('real: boss1 plain placement mean pins 145-160mm', r.plain.mean >= 145 && r.plain.mean <= 160, `mean=${r.plain.mean.toFixed(1)}mm max=${r.plain.max.toFixed(1)}mm`);
    check('real: boss1 adapted placement mean pins 95-105mm', r.adapted && r.adapted.mean >= 95 && r.adapted.mean <= 105, `mean=${r.adapted.mean.toFixed(1)}mm max=${r.adapted.max.toFixed(1)}mm`);
    measured.placement_boss1 = { H: +r.H.toFixed(2), armLenFrac: +(r.armLenFrac ?? 0).toFixed(3), plainMeanMm: +r.plain.mean.toFixed(1), plainMaxMm: +r.plain.max.toFixed(1), adaptedMeanMm: r.adapted ? +r.adapted.mean.toFixed(1) : null };
    console.log(`  boss1 placement: plain ${r.plain.mean.toFixed(1)}/${r.plain.max.toFixed(1)}mm, adapted ${r.adapted.mean.toFixed(1)}/${r.adapted.max.toFixed(1)}mm, armLen=${r.armLenFrac?.toFixed(3)}H`);
  }
}

// ---------- 7. fixHingeRoll — js/autorig-armaxis.js (FIX-D) ----------
// Re-roll rest quats để mọi trục bản lề đạt |dot| ≥ 0.9995 mà KHÔNG dời
// vị trí khớp. Trang chỉ ĐO + BÁO CÁO (chưa áp dụng restQuats — xem
// docs §4), nên các check dưới pin hành vi của hàm, không phải của trang.
// Số trước-sửa đo bằng identity rest + facing +Z (cùng input trang
// dùng); số "file rest" khác trong log Builder D dùng rest quats của file
// (boss1 elbow 0.7712) — khác input, không mâu thuẫn.
{
  const posKey = (joints) => JSON.stringify(joints.map((j) => j.position));
  const checkRoll = (label, joints) => {
    const before = hingeAxisCheck(joints, [0, 0, 1]);
    const beforePos = posKey(joints);
    const r = fixHingeRoll(joints, [0, 0, 1]);
    check(`hingeroll: ${label} before has low dots (below 0.9995)`, r.before.joints.some((x) => !x.pass), `low=${r.before.joints.filter((x) => !x.pass).map((x) => `${x.joint}:${x.dot}`).join(' ')}`);
    check(`hingeroll: ${label} after has ALL dots = 1.0`, r.after.joints.length > 0 && r.after.joints.every((x) => x.dot === 1), `dots=${r.after.joints.map((x) => `${x.joint}:${x.dot}`).join(' ')}`);
    check(`hingeroll: ${label} after has 0 low dots + 0 issues`, r.after.joints.filter((x) => !x.pass).length === 0 && r.issues.length === 0, `issues=${r.issues.map((i) => i.code).join(',') || 'none'}`);
    check(`hingeroll: ${label} joint positions unchanged`, posKey(joints) === beforePos, 'positions identical');
    check(`hingeroll: ${label} corrections recorded (rest quats changed)`, r.corrections.length > 0 && r.corrections.every((c) => c.correctionDeg > 0), `corrections=${r.corrections.length}`);
    return r;
  };
  const r64 = checkRoll('gen64 H=1', generateRig('standard64', 1.0).joints);
  check('hingeroll: gen64 H=1 before low = 2 elbows only (0.9899)', r64.before.joints.filter((x) => !x.pass).length === 2 && r64.before.joints.filter((x) => !x.pass).every((x) => x.dot === 0.9899), r64.before.joints.filter((x) => !x.pass).map((x) => `${x.joint}:${x.dot}`).join(' '));
  check('hingeroll: gen64 H=1 corrections = 14 bones', r64.corrections.length === 14, `n=${r64.corrections.length}`);
  const r64b = checkRoll('gen64 H=1.8', generateRig('standard64', 1.8).joints);
  check('hingeroll: gen64 H=1.8 before low = 2 elbows only (0.9899)', r64b.before.joints.filter((x) => !x.pass).length === 2, r64b.before.joints.filter((x) => !x.pass).map((x) => `${x.joint}:${x.dot}`).join(' '));
  measured.hingeRoll = { gen64BeforeLow: r64.before.joints.filter((x) => !x.pass).length, gen64Corrections: r64.corrections.length };
  // Native rigs from real files (positions only, identity rest).
  const nativeJoints = (filePath) => {
    const an = analyzeGLB(filePath);
    const worlds = nodeWorlds(an.gltf);
    const skin = an.gltf.json.skins?.[0];
    const nodes = an.gltf.json.nodes;
    const nameByIdx = new Map((skin?.joints || []).map((ji) => [ji, nodes[ji].name]));
    const out = [];
    for (const ji of (skin?.joints || [])) {
      const w = worlds[ji];
      out.push({ name: nodes[ji].name, parent: null, position: [w[12], w[13], w[14]] });
    }
    for (const ji of (skin?.joints || [])) {
      for (const c of nodes[ji].children || []) {
        if (nameByIdx.has(c)) {
          const child = out.find((o) => o.name === nameByIdx.get(c));
          if (child) child.parent = nameByIdx.get(ji);
        }
      }
    }
    const cx = (an.bbox.min[0] + an.bbox.max[0]) / 2, cz = (an.bbox.min[2] + an.bbox.max[2]) / 2, fy = an.bbox.min[1];
    for (const j of out) j.position = [j.position[0] - cx, j.position[1] - fy, j.position[2] - cz];
    return out;
  };
  const nativePins = [
    { key: 'nv2_Rigged', path: join(MODELS, 'nhanvat2_Rigged.glb'), elbowDot: 0.9417, low: 6 },
    { key: 'nv3_Rigged', path: join(MODELS, 'nhanvat3_Rigged.glb'), elbowDot: 0.9778, low: 6 },
    { key: 'boss1', path: join(WS, 'boss1-smooth', 'boss1_rigged_14clips_SMOOTHED.glb'), elbowDot: 0.9816, low: 4 },
  ];
  for (const np of nativePins) {
    if (!existsSync(np.path)) { check(`hingeroll: ${np.key} file present`, false, 'missing ' + np.path); continue; }
    const r = checkRoll(np.key, nativeJoints(np.path));
    const elbowRows = r.before.joints.filter((x) => x.kind === 'elbow');
    check(`hingeroll: ${np.key} before low = ${np.low} (elbows ${np.elbowDot})`, r.before.joints.filter((x) => !x.pass).length === np.low && elbowRows.every((x) => x.dot === np.elbowDot), `low=${r.before.joints.filter((x) => !x.pass).length} elbows=${elbowRows.map((x) => x.dot).join(',')}`);
    measured[`hingeRoll_${np.key}`] = { beforeLow: r.before.joints.filter((x) => !x.pass).length, corrections: r.corrections.length };
  }
}

// ---------- 8. facial eyeV3 — estimateFacialBones (FIX-D) ----------
// Mắt cũ (mean toàn bộ band theo dấu x) lệch z 64–116 mm; eyeV3 (sliver
// mặt trước + noseX + loại cầu mũi) đưa zGap về 4–20 mm. Hàm cũ lấy min y
// band [0.82, 0.88]H = cạnh band cố định 0.820H; hàm mới = mắt − 0.10H.
{
  const facialPins = [
    { key: 'nv2_1', path: join(MODELS, 'nhanvat2_1.glb'), sym: 11.3, zGap: 7.0, sliver: 38, jawY: 0.7856 },
    { key: 'nv3_1', path: join(MODELS, 'nhanvat3_1.glb'), sym: 2.2, zGap: 4.9, sliver: 13, jawY: 0.7858 },
    { key: 'boss1', path: join(WS, 'boss1-smooth', 'boss1_rigged_14clips_SMOOTHED.glb'), sym: 13.1, zGap: 6.7, sliver: 90, jawY: 0.7924 },
    { key: 'coco', path: join(WS, 'user', 'files', 'coco.glb'), sym: 1.5, zGap: 5.8, sliver: 133, jawY: 0.7971 },
    { key: 'user1df', path: join(WS, 'user', 'files', '1df8389b-a905-4194-a50a-9b36afd1ab4c_0_ypi7.glb'), sym: 2.8, zGap: 18.9, sliver: 30, jawY: 1.4049 },
  ];
  for (const fp of facialPins) {
    if (!existsSync(fp.path)) { check(`facial: ${fp.key} file present`, false, 'missing ' + fp.path); continue; }
    const an = analyzeGLB(fp.path);
    const rig = generateRig('standard64', an.height);
    const f = estimateFacialBones(rig.joints, an.rigPositions, an.height);
    check(`facial: ${fp.key} adds exactly 3 estimated bones`, f.ok === true && f.bones.length === 3, `bones=${f.bones.map((b) => b.name).join(',')}`);
    check(`facial: ${fp.key} eye symmetry pins at ${fp.sym} mm`, f.eyeSymMm != null && approx(f.eyeSymMm, fp.sym, 0.5), `sym=${f.eyeSymMm} mm`);
    check(`facial: ${fp.key} eye z-gap pins at ${fp.zGap} mm (old method: 64-116 mm)`, f.eyeZGapMm != null && approx(f.eyeZGapMm, fp.zGap, 0.5), `zGap=${f.eyeZGapMm} mm`);
    check(`facial: ${fp.key} sliver has ${fp.sliver} verts`, f.sliverN === fp.sliver, `sliver=${f.sliverN}`);
    check(`facial: ${fp.key} jaw y pins at ${fp.jawY} m (eye-relative, not the 0.82H band edge)`, f.jawY != null && approx(f.jawY, fp.jawY, 0.005), `jawY=${f.jawY} method=${f.jawMethod}`);
    check(`facial: ${fp.key} eye z-gap < 25 mm (old method failed this on every file)`, f.eyeZGapMm != null && f.eyeZGapMm < 25, `zGap=${f.eyeZGapMm} mm`);
    measured[`facial_${fp.key}`] = { symMm: f.eyeSymMm, zGapMm: f.eyeZGapMm, sliverN: f.sliverN, jawY: f.jawY };
  }
}

// ---------- 9. body preset — measured target + near-boundary (FIX-D) ----------
{
  const rig = generateRig('standard64', 1.0);
  const def = applyBodyPreset(rig.joints, 'chibi', 1.0);
  check('preset: default (no target) keeps old canned behaviour 0.20 -> 0.26 (scale 1.3)', approx(def.headRatioBefore, 0.2, 1e-9) && approx(def.headRatioAfter, 0.26, 1e-9) && def.headScale === 1.3, `before=${def.headRatioBefore} after=${def.headRatioAfter} scale=${def.headScale}`);
  const tgt = applyBodyPreset(rig.joints, 'chibi', 1.0, { targetHeadRatio: 0.1796 });
  check('preset: targeted 0.1796 lands at 0.1796 (not the canned 0.26)', approx(tgt.headRatioAfter, 0.1796, 1e-9) && tgt.targetFromMeasured === true, `after=${tgt.headRatioAfter} scale=${tgt.headScale}`);
  check('preset: targeted scale = target/before = 0.898', approx(tgt.headScale, 0.898, 1e-9), `scale=${tgt.headScale}`);
  const tgtUser = applyBodyPreset(rig.joints, 'child', 1.0, { targetHeadRatio: 0.1744 });
  check('preset: targeted 0.1744 (user file) lands at 0.1744', approx(tgtUser.headRatioAfter, 0.1744, 1e-9), `after=${tgtUser.headRatioAfter}`);
  check('preset: unknown preset id fails honestly', applyBodyPreset(rig.joints, 'nope', 1.0).ok === false, 'ok=false');
  const sUser = suggestBodyPreset(0.1744);
  check('preset: user ratio 0.1744 suggests child AND is near-boundary (gap 0.0006, nearest other = chibi)', sUser.preset === 'child' && sUser.nearBoundary === true && approx(sUser.boundaryGap, 0.0006, 1e-9) && sUser.nearestOther === 'chibi', `preset=${sUser.preset} gap=${sUser.boundaryGap} near=${sUser.nearBoundary} other=${sUser.nearestOther}`);
  const sNv2 = suggestBodyPreset(0.1796);
  check('preset: ratio 0.1796 suggests chibi, near-boundary (gap 0.0046)', sNv2.preset === 'chibi' && sNv2.nearBoundary === true && approx(sNv2.boundaryGap, 0.0046, 1e-9), `preset=${sNv2.preset} gap=${sNv2.boundaryGap}`);
  const sBoss = suggestBodyPreset(0.1903);
  check('preset: ratio 0.1903 suggests chibi, NOT near-boundary (gap 0.0153)', sBoss.preset === 'chibi' && sBoss.nearBoundary === false && approx(sBoss.boundaryGap, 0.0153, 1e-9), `preset=${sBoss.preset} gap=${sBoss.boundaryGap}`);
  const sStd = suggestBodyPreset(0.16);
  check('preset: ratio 0.16 suggests child, NOT near-boundary', sStd.preset === 'child' && sStd.nearBoundary === false, `preset=${sStd.preset} gap=${sStd.boundaryGap}`);
  check('preset: null ratio returns null preset + reason (not a fake preset)', suggestBodyPreset(null).preset === null, 'preset=null');
  measured.preset = { defaultAfter: def.headRatioAfter, targetedAfter: tgt.headRatioAfter, userGap: sUser.boundaryGap };
}

// ---------- 10. report card — field status + unmeasured reasons (FIX-D) ----------
{
  const partial = buildReportCard({ fileName: 'x.glb', jointCount: 64, vertCount: 299557, triCount: 500000, profileId: 'standard64', fingerCount: 5, stepTimesMs: { rig: 120 } });
  check('reportcard: partial card keeps nulls for unmeasured fields', partial.card.testRig === null && partial.card.extreme === null && partial.card.mapping === null && partial.card.health === null && partial.card.exportSize === null, 'nulls kept');
  check('reportcard: partial card fieldStatus marks all 5 as not-measured', Object.values(partial.card.fieldStatus).every((v) => v === 'not-measured'), JSON.stringify(partial.card.fieldStatus));
  check('reportcard: partial card unmeasured lists exactly the 5 missing fields with reasons', partial.card.unmeasured.length === 5 && partial.card.unmeasured.every((u) => u.field && u.reason) && partial.card.unmeasured.map((u) => u.field).join(',') === 'testRig,extreme,mapping,health,exportSize', partial.card.unmeasured.map((u) => u.field).join(','));
  const full = buildReportCard({ fileName: 'x.glb', jointCount: 64, testRig: { score: 80, poses: '14/14' }, extreme: { passed: 4, total: 5, score: 80 }, mapping: { mapped: 23, total: 23 }, health: { issues: 2, score: 78 }, exportSizeBytes: 3291580 });
  check('reportcard: full card has 0 unmeasured + all fieldStatus measured', full.card.unmeasured.length === 0 && Object.values(full.card.fieldStatus).every((v) => v === 'measured'), JSON.stringify(full.card.fieldStatus));
  check('reportcard: full card JSON parses, bones=64, testRig passed', JSON.parse(full.json).bones === 64 && JSON.parse(full.json).testRig.passed === true, 'json ok');
  measured.reportCard = { partialUnmeasured: partial.card.unmeasured.length, fullUnmeasured: full.card.unmeasured.length };
}

// ---------- 11. rigSegmentsFor — joint→child skin segments (FIX-D) ----------
// Old parent→joint convention labelled the upper-arm span "ForeArm" and
// the forearm span "Hand" (forearm verts got Hand weights) — measured
// dominant-bone agreement with native skins only ~20%. Joint→child
// labels each span with the joint that drives it; leaf joints (Head,
// fingertips) keep a parent→joint stub so they still have coverage.
{
  const rig = generateRig('standard64', 1.0);
  const posByName = {};
  rig.joints.forEach((j) => { posByName[j.name] = j.position; });
  const segs = rigSegmentsFor(rig.joints, posByName);
  const byJoint = Object.fromEntries(segs.map((s) => [s.joint, s]));
  const approxV = (a, b) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
  check('segments: one segment per joint (64)', segs.length === 64 && segs.every((s) => s.joint), `n=${segs.length}`);
  check('segments: UpperArm_L span is upper arm, labelled UpperArm_L (old code labelled it ForeArm_L)', approxV(byJoint.UpperArm_L.a, posByName.UpperArm_L) && approxV(byJoint.UpperArm_L.b, posByName.ForeArm_L), `a=${byJoint.UpperArm_L.a} b=${byJoint.UpperArm_L.b}`);
  check('segments: ForeArm_L span is forearm, labelled ForeArm_L (old code labelled it Hand_L)', approxV(byJoint.ForeArm_L.a, posByName.ForeArm_L) && approxV(byJoint.ForeArm_L.b, posByName.Hand_L), `a=${byJoint.ForeArm_L.a} b=${byJoint.ForeArm_L.b}`);
  check('segments: Hand_L span starts at the hand (finger span, not forearm)', approxV(byJoint.Hand_L.a, posByName.Hand_L), `a=${byJoint.Hand_L.a}`);
  check('segments: Thigh_L span is thigh, Calf_L span is calf', approxV(byJoint.Thigh_L.a, posByName.Thigh_L) && approxV(byJoint.Thigh_L.b, posByName.Calf_L) && approxV(byJoint.Calf_L.a, posByName.Calf_L) && approxV(byJoint.Calf_L.b, posByName.Foot_L), 'thigh/calf ok');
  check('segments: Head (leaf) keeps a parent→joint stub (Neck→Head)', approxV(byJoint.Head.a, posByName.Neck02) && approxV(byJoint.Head.b, posByName.Head), `a=${byJoint.Head.a} b=${byJoint.Head.b}`);
  check('segments: Pelvis span goes to its first child (Spine01)', approxV(byJoint.Pelvis.a, posByName.Pelvis) && approxV(byJoint.Pelvis.b, posByName.Spine01), `a=${byJoint.Pelvis.a} b=${byJoint.Pelvis.b}`);
  measured.segments = { count: segs.length, upperArmLabel: byJoint.UpperArm_L.joint, foreArmLabel: byJoint.ForeArm_L.joint };
}

// ---------- 12. origin autofix — autoFixPrep on the user file (FIX-D) ----------
// Baseline (audit/fixd-baseline2.mjs §7 + probe2): prep fails ONLY origin
// (chân ở y=-0.90 m); "Tự sửa" dời +0.900 m, chân chạm đất, prep 0 lỗi.
{
  const p = join(WS, 'user', 'files', '1df8389b-a905-4194-a50a-9b36afd1ab4c_0_ypi7.glb');
  if (!existsSync(p)) {
    check('autofix: user upload file present', false, 'missing ' + p);
  } else {
    const an = analyzeGLB(p);
    const input = { ...meshInput(an.positions), indices: an.indices.length ? an.indices : null };
    const before = prepChecklist(input);
    check('autofix: prep fails ONLY origin before the fix', before.failed === 1 && before.checks.filter((c) => c.status === 'fail').map((c) => c.id).join(',') === 'origin', `fails=${before.checks.filter((c) => c.status === 'fail').map((c) => c.id).join(',') || 'none'}`);
    const fx = autoFixPrep(input);
    check('autofix: shift is +0.900 m on Y (feet -0.90 m -> 0)', fx.shift && approx(fx.shift[1], 0.9, 1e-6) && approx(fx.shift[0], 0, 1e-6) && approx(fx.shift[2], 0, 1e-6), `shift=${fx.shift}`);
    check('autofix: height unchanged at 1.80 m (no rescale)', fx.heightAfter != null && approx(fx.heightAfter, 1.8, 1e-6), `heightAfter=${fx.heightAfter}`);
    check('autofix: applied list names the origin move', fx.applied.length === 1 && /Dời origin/.test(fx.applied[0]), fx.applied.join('; '));
    const afterInput = { ...meshInput(fx.positions), indices: an.indices.length ? an.indices : null };
    const after = prepChecklist(afterInput);
    check('autofix: prep has 0 fails after the fix', after.failed === 0, `fails=${after.checks.filter((c) => c.status === 'fail').map((c) => c.id).join(',') || 'none'}`);
    let minYAfter = Infinity;
    for (let i = 1; i < fx.positions.length; i += 3) if (fx.positions[i] < minYAfter) minYAfter = fx.positions[i];
    check('autofix: feet touch the ground after the fix (minY = 0)', approx(minYAfter, 0, 1e-9), `minY=${minYAfter}`);
    measured.autofix = { shiftY: fx.shift[1], heightAfter: fx.heightAfter, failsBefore: before.failed, failsAfter: after.failed };
  }
}

// ---------- summary ----------
console.log(`\n${pass} PASS / ${fail} FAIL`);
if (fail) console.log('failed: ' + failedNames.join(', '));
const outPath = join(dirname(fileURLToPath(import.meta.url)), 'test-basicaccurig-deform.json');
writeFileSync(outPath, JSON.stringify({ pass, fail, failed: failedNames, measured }, null, 2));
console.log('wrote ' + outPath);
process.exit(fail ? 1 : 0);
