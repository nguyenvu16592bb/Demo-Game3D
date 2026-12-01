// testrig.js — 3DLabTools-STYLE Test Rig scoring (pure).
// IMPORTANT: this scoring is SELF-DEFINED (calibrated below), not the
// official 3DLabTools algorithm. PASS >= 70. It measures, on real mesh/rig
// data: skin weights, unweighted verts, joints inside the mesh, feet on the
// ground, left/right symmetry, Neck/Head surrounding geometry, and an
// LBS edge-stretch estimate (p95 + max) from a Head-pitch / arm-raise pose.
// Calibration: the real Blender rig (nv2_Rigged.glb) scores ~75-85 PASS under
// the extreme-pose test. KNOWN DIVERGENCE: nv2_NeckFix.glb with the clone's
// generated Standard 64 rig scores ~85 PASS here, while the real tool gave
// FAIL 68/100 — the real failure was driven by 3DLabTools' OWN auto-skinning
// (max stretch 110x), not by the skeleton. The clone's nearest-bone
// 2-bone skinning is smoother (instability max 9.80x, p95 1.27), so the
// clone reports its own honest measurement instead of forcing 68.
// (Was ~92 / max 6.13x / p95 1.04 before the H3 rig fix in round 3, which
// separated stacked joints; the old score was inflated by zero-length
// segments. See test/test-nv2.js + docs/PHASES.md Phase 6.)
// See test/test-nv2.js + docs/PHASES.md Phase 6.
export const TEST_RIG_PASS = 70;

export function scoreTestRig(m) {
  const tests = [];
  const add = (id, label, max, points, passed, severity, fix) =>
    tests.push({ id, label, max, points: Math.round(points * 10) / 10, passed, severity, fix });

  // 1. Skin weights sum to 1.0 (max 15)
  const wScore = m.weightMaxDev == null ? 0 : Math.max(0, 15 * (1 - Math.min(1, m.weightMaxDev / 0.01)));
  add('weights', 'Skin weights sum to 1.0', 15, wScore, m.weightMaxDev != null && m.weightMaxDev <= 0.001,
    m.weightMaxDev > 0.01 ? 'Critical' : 'Low',
    'Re-skin: weights must sum to 1.0 on every vertex.');
  // 2. Unweighted verts (max 10)
  const uw = m.unweightedFrac == null ? 1 : m.unweightedFrac;
  add('unweighted', 'Every vertex weighted', 10, 10 * (1 - Math.min(1, uw)), uw === 0,
    uw > 0.01 ? 'High' : 'Low', 'Bind the unweighted vertices to their nearest bone.');
  // 3. Joints inside mesh (max 15)
  const jScore = m.jointsInsideFrac == null ? 0 : 15 * m.jointsInsideFrac;
  add('joints-inside', 'Joints inside mesh volume', 15, jScore, m.jointsInsideFrac >= 0.9,
    m.jointsInsideFrac < 0.5 ? 'Critical' : 'Medium',
    'Move joints inside the mesh (check Neck/Head first).');
  // 4. Feet on ground (max 10)
  const feetOk = m.feetMinY != null && Math.abs(m.feetMinY) <= 0.01;
  add('feet-ground', 'Feet on ground (min Y ≈ 0)', 10, feetOk ? 10 : Math.max(0, 10 - Math.abs(m.feetMinY || 0) * 100),
    feetOk, 'Medium', 'Ground-snap the model: lowest vertex Y must be 0.');
  // 5. Symmetry (max 10)
  const sym = m.symmetryDiff == null ? 1 : m.symmetryDiff;
  add('symmetry', 'Left/right bone symmetry', 10, 10 * (1 - Math.min(1, sym)), sym <= 0.05,
    sym > 0.2 ? 'High' : 'Low', 'Mirror the longer side onto the shorter side.');
  // 6. Neck/Head geometry (max 10)
  const neckOk = (m.neckVertsNear || 0) > 0 && (m.headVertsNear || 0) > 0;
  add('neck-geometry', 'Neck/Head surrounding geometry', 10, neckOk ? 10 : 0, neckOk,
    'Critical', 'Add real solid neck geometry inside the mesh (hidden cylinder) — see docs/PHASES.md Phase 2.');
  // 7. Stretch p95 (max 15)
  // BOSS1-TESTRIG65-FIX 2026-12-01: unmeasured stretch scores 0, NOT perfect.
  // null used to default to 1.0 (perfect): on boss1 at mapping 5/23 the
  // extreme pose cannot resolve upperArmL, so stretch was unmeasured and the
  // rig got 30 free points (88; 58 with this fix alone, 68 with the
  // symmetry fix in testrig-measure.js included) — the whole 88->65 drop.
  // Unmeasured must fail, like weights/joints-inside/symmetry already do
  // when null. (feet-ground null->10 stays: deliberate for floating forms.)
  const p95 = m.stretchP95 == null ? Infinity : m.stretchP95;
  const p95Score = p95 <= 1.5 ? 15 : p95 <= 3 ? 15 * (3 - p95) / 1.5 : 0;
  add('stretch-p95', 'Pose deformation stretch (p95)', 15, p95Score, p95 <= 1.5,
    p95 > 3 ? 'High' : 'Medium', 'A few vertices stretch hard — check skin weights near the neck/core and helmet/horns.');
  // 8. Stretch max (max 15)
  const mx = m.stretchMax == null ? Infinity : m.stretchMax;
  const mxScore = mx <= 2 ? 15 : mx <= 10 ? 15 * (10 - mx) / 8 : mx <= 50 ? 5 * (50 - mx) / 40 : 0;
  add('stretch-max', 'Pose deformation stretch (max)', 15, mxScore, mx <= 2,
    mx > 10 ? 'High' : 'Low', 'Isolated vertices stretch — usually added neck/core verts or props weighted to the wrong bone.');

  const score = Math.round(tests.reduce((s, t) => s + t.points, 0));
  const issues = tests.filter((t) => !t.passed);
  const severity = { Critical: 0, High: 0, Medium: 0, Low: 0 };
  for (const t of issues) severity[t.severity] = (severity[t.severity] || 0) + 1;
  return { score, passed: score >= TEST_RIG_PASS, tests, issues,
    issueCount: issues.length, severity, selfDefined: true };
}
