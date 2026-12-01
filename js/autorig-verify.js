// autorig-verify.js — CHECK + FIX loop for "Auto Rig Pro Gen AI — rig
// WITHOUT guessing bones" (pure, no THREE, no DOM; runs in Node and in
// the browser on the same plain-data input).
//
// The loop is measure -> place-check -> fix -> re-measure, at most
// maxRounds measurement rounds, until every gate passes or the budget
// runs out. It NEVER invents a joint position: a displaced joint is only
// snapped to a landmark returned by the caller-supplied opts.remeasure
// callback (the measurement function of the autorig-measure module). When
// no remeasure callback is supplied, or it returns nothing usable, the
// joint is reported in `unfixed` with the real reason — never silently
// "fixed".
//
// Gates (all four must pass; nothing is reported "fixed" while any gate
// still fails):
//   testRig  scoreTestRig score >= 70 (TEST_RIG_PASS)
//   mapping  mapped / total roles >= 80% (target 23/23 for a biped)
//   neck     checkNeckHeadGeometry usable (neck + head geometry present)
//   poses    poseChecks passed / total >= 50% (POSES_MIN_FRAC, self-defined:
//            the 14 pose checks are strict — p95 <= 2.0 and max <= 20 — so
//            a rig that holds half of them under extreme poses is usable
//            while the full count is always reported, never hidden)
// The loop ALSO keeps going while a high-severity per-joint issue remains
// (a joint outside the mesh): one displaced joint only costs ~0.4 points
// of the aggregate score, so the testRig gate alone would let it through
// unrepaired. A high-severity issue that no fix can remove (e.g. missing
// neck geometry, no remeasure callback) still ends the loop after the fix
// phase finds nothing applicable — it is reported unfixed, never looped on.
//
// Read-only imports (no other module is touched, nothing is mutated
// outside the returned copies):
//   js/testrig-measure.js  measureTestRig, jointsInsideList, symmetryDiff
//   js/testrig.js          scoreTestRig, TEST_RIG_PASS
//   js/mapping.js          autoMap, autoMapWithFallbacks, autoMapQuadruped,
//                          autoMapMonster, autoMapByTopology, ROLES
//   js/rig.js              countVertsNear, checkNeckHeadGeometry,
//                          neckCheckAxis, skinWeights, detectBodyForm
//   js/autorig-calibration.js  getCalibration, resolveCalibrationForm
//                          (perJointErrorMm only — the ground-truth
//                          table; read-only, no placement here)
//
// Per-joint error (calibration round): the returned object also carries
// `perJointErrorMm` = perJointErrorMm(joints, mapping.map, form, height,
// feetY) — a NUMBER per joint in millimetres against the measured
// ground-truth table (see that function), so a verify report shows the
// error per joint instead of only pass/fail. Joints/roles without
// calibration data are left out, never invented.
// verifyRig(input, opts) — input:
//   positions    flat xyz array, or [[x,y,z],...] triples (REQUIRED)
//   indices      flat triangle indices, or null (no triangles: the
//                joints-inside check is unmeasured, never guessed)
//   joints       [{name, parent, position:[x,y,z]}] (REQUIRED)
//   mapping      {roleId: boneName|null} or null (computed when absent)
//   height       character height in metres (computed from the mesh bbox
//                when absent)
//   form         'human' | 'quadruped' | 'monster-biped' | 'monster' |
//                a detectBodyForm result object, or null (auto-detected
//                from the mesh when small enough, else biped)
//   skinJoints   flat n*4 joint indices (into the joints array), or null
//   skinWeights  flat n*4 weights, or null
// opts:
//   maxRounds    measurement rounds, default 3. A fix applied in round k
//                is re-measured in round k+1, so maxRounds rounds allow
//                maxRounds-1 fix rounds; fixes still pending in the last
//                round are reported unfixed with reason 'max-rounds-reached'.
//   remeasure    (jointName, ctx) => [x,y,z] | {position} | {landmark} |
//                null. Sync only. ctx = {joint, joints, positions
//                (triples), indices, height, role, mapping}. When absent,
//                displaced joints are unfixed with 'no-remeasure'.
//   onProgress   ({round, maxRounds, phase, score, gates}) => void,
//                phase 'measure' | 'fix' | 'done'. Never throws the loop.
//
// Returns:
//   { rounds, gates: {testRig, mapping, neck, poses},
//     testRig: {score, passed, poses: {passed, total}, tests},
//     mapping: {map, mapped, total, percent, method},
//     neck: {pass, detail},
//     issues: [{joint, role, severity, detail, fix}],
//     fixed: [{joint, role, action, before, after}],
//     unfixed: [{joint, role, reason}],
//     joints, mapping (final map is also in mapping.map) }
// `joints` and the mapping are the FINAL versions (after all fixes).
// `issues` describes the LAST measured round; `fixed` accumulates every
// fix applied across rounds; `unfixed` accumulates every issue that could
// not be fixed, with the real reason per joint/role.

import { measureTestRig, jointsInsideList } from './testrig-measure.js';
import { scoreTestRig, TEST_RIG_PASS } from './testrig.js';
import {
  autoMapWithFallbacks, autoMapQuadruped, autoMapMonster,
  autoMapByTopology, ROLES,
} from './mapping.js';
import {
  countVertsNear, checkNeckHeadGeometry, neckCheckAxis, skinWeights,
  detectBodyForm,
} from './rig.js';
import { getCalibration, resolveCalibrationForm } from './autorig-calibration.js';

export const VERIFY_TEST_RIG_MIN_SCORE = TEST_RIG_PASS;
export const VERIFY_MAPPING_MIN_COVERAGE = 0.8;
export const VERIFY_POSES_MIN_FRAC = 0.5;
export const VERIFY_SYMMETRY_MAX_REL_DIFF = 0.1;
export const VERIFY_JOINT_NEAR_RADIUS_FRAC = 0.05;

// Expected rest height of each biped role, as a fraction of the character
// height above the feet. Used ONLY to spot a mapping that points a role at
// a bone in the wrong body region (e.g. head -> foot): a mapped bone more
// than VERIFY_MAP_Y_TOL above/below its role's expected height is treated
// as a wrong mapping and re-mapped by name. It never moves a joint.
const EXPECTED_Y_FRAC = {
  hips: 0.52, spine: 0.60, spine2: 0.68, chest: 0.72, upperChest: 0.76,
  neck: 0.80, head: 0.90,
  shoulderL: 0.78, shoulderR: 0.78, upperArmL: 0.76, upperArmR: 0.76,
  foreArmL: 0.63, foreArmR: 0.63, handL: 0.49, handR: 0.49,
  thighL: 0.50, thighR: 0.50, calfL: 0.28, calfR: 0.28,
  footL: 0.06, footR: 0.06, toeL: 0.02, toeR: 0.02,
};
const VERIFY_MAP_Y_TOL = 0.25;

const SEVERITY_OF_TEST_SEVERITY = { Critical: 'high', High: 'high', Medium: 'medium', Low: 'low' };

function isFiniteVec(v) {
  return Array.isArray(v) && v.length === 3 && v.every((x) => Number.isFinite(x));
}

function cloneJoints(joints) {
  return (joints || []).map((j) => ({
    name: j.name, parent: j.parent ?? null, position: [...(j.position || [0, 0, 0])],
  }));
}

function flattenPositions(positions) {
  if (!positions || !positions.length) return [];
  if (Array.isArray(positions[0])) {
    const out = [];
    for (const p of positions) out.push(p[0], p[1], p[2]);
    return out;
  }
  return [...positions];
}

function triplesOf(flat) {
  const out = [];
  for (let i = 0; i + 2 < flat.length; i += 3) out.push([flat[i], flat[i + 1], flat[i + 2]]);
  return out;
}

function meshHeight(triples, givenHeight) {
  if (givenHeight != null && Number.isFinite(givenHeight) && givenHeight > 0) return givenHeight;
  let minY = Infinity, maxY = -Infinity;
  for (const p of triples) { if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1]; }
  return isFinite(maxY) && isFinite(minY) && maxY > minY ? maxY - minY : 1;
}

function feetMinY(triples) {
  let minY = Infinity;
  for (const p of triples) if (p[1] < minY) minY = p[1];
  return isFinite(minY) ? minY : 0;
}

function jointPosMap(joints) {
  const out = {};
  for (const j of joints) out[j.name] = [...j.position];
  return out;
}

function buildSegments(joints) {
  const byName = new Map(joints.map((j) => [j.name, j]));
  return joints.map((j) => {
    const parent = j.parent ? byName.get(j.parent) : null;
    return { a: parent ? [...parent.position] : [...j.position], b: [...j.position], joint: j.name };
  });
}

// ---------- form / mapping ----------

function formKind(form, triples) {
  let f = null;
  if (typeof form === 'string') f = form;
  else if (form && typeof form === 'object') f = form.form || form.variantId || null;
  if (f) {
    const s = String(f).toLowerCase();
    if (s.includes('quad')) return 'quadruped';
    if (s.includes('monster')) return 'monster';
    return 'biped';
  }
  // No explicit form: measure the real body form when the mesh is small
  // enough for a cheap detection; otherwise assume biped (the common case)
  // instead of guessing from nothing.
  if (triples.length >= 20 && triples.length <= 20000) {
    try {
      const det = detectBodyForm(triples);
      if (det && det.form === 'quadruped') return 'quadruped';
      if (det && det.form === 'monster-biped') return 'monster';
    } catch (e) { /* fall through to biped */ }
  }
  return 'biped';
}

function mapForForm(kind, boneNames, joints) {
  if (kind === 'quadruped') {
    const r = autoMapQuadruped(boneNames);
    return { map: r.map, mapped: r.mapped, total: r.total, method: 'autoMapQuadruped' };
  }
  if (kind === 'monster') {
    const r = autoMapMonster(boneNames, joints);
    return { map: r.map, mapped: r.mapped, total: r.total, method: 'autoMapMonster' };
  }
  const r = autoMapWithFallbacks(boneNames);
  if (r.coverage < VERIFY_MAPPING_MIN_COVERAGE) {
    // Name-based mapping failed (e.g. generic bone_0..bone_N names):
    // fall back to topology (parent chain + positions), never to a guess.
    const topo = autoMapByTopology(joints);
    if (topo.coverage > r.coverage) {
      return { map: topo.map, mapped: topo.mapped, total: topo.total, method: 'autoMapByTopology' };
    }
  }
  return { map: r.map, mapped: r.mapped, total: r.total, method: 'autoMapWithFallbacks' };
}

// Roles whose mapped bone sits in the wrong body region (height check).
// Returns [{role, bone, expectedY, actualY}]. Biped roles only; quadruped
// and monster roles have no fixed height table.
function wrongMappedRoles(map, joints, height, feetY) {
  const byName = new Map(joints.map((j) => [j.name, j]));
  const wrong = [];
  for (const role of Object.keys(EXPECTED_Y_FRAC)) {
    const bone = map ? map[role] : null;
    if (!bone || !byName.has(bone)) continue;
    const y = byName.get(bone).position[1];
    const yFrac = (y - feetY) / height;
    if (Math.abs(yFrac - EXPECTED_Y_FRAC[role]) > VERIFY_MAP_Y_TOL) {
      wrong.push({ role, bone, expectedY: EXPECTED_Y_FRAC[role] * height + feetY, actualY: y });
    }
  }
  return wrong;
}

// ---------- per-joint checks ----------

function leftRightPairs(joints) {
  const byName = new Map(joints.map((j) => [j.name, j]));
  const pairs = [];
  const seen = new Set();
  const mirrorName = (name) => {
    if (name.startsWith('Left')) return 'Right' + name.slice(4);
    if (name.startsWith('Right')) return 'Left' + name.slice(5);
    if (/_L$/.test(name)) return name.replace(/_L$/, '_R');
    if (/_R$/.test(name)) return name.replace(/_R$/, '_L');
    if (/\.L$/.test(name)) return name.replace(/\.L$/, '.R');
    if (/\.R$/.test(name)) return name.replace(/\.R$/, '.L');
    return null;
  };
  for (const j of joints) {
    const other = mirrorName(j.name);
    if (!other || !byName.has(other) || seen.has(j.name) || seen.has(other)) continue;
    seen.add(j.name); seen.add(other);
    const isLeft = j.name.startsWith('Left') || /[._]L$/.test(j.name);
    pairs.push({ left: isLeft ? j : byName.get(other), right: isLeft ? byName.get(other) : j });
  }
  return pairs;
}

function segmentLength(joint, joints) {
  const byName = new Map(joints.map((j) => [j.name, j]));
  const parent = joint.parent ? byName.get(joint.parent) : null;
  if (!parent) return null;
  const a = joint.position, b = parent.position;
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function symmetryIssues(joints) {
  const out = [];
  for (const { left, right } of leftRightPairs(joints)) {
    const ll = segmentLength(left, joints), rl = segmentLength(right, joints);
    if (ll == null || rl == null || Math.max(ll, rl) <= 1e-9) continue;
    const diff = Math.abs(ll - rl) / Math.max(ll, rl);
    if (diff > VERIFY_SYMMETRY_MAX_REL_DIFF) {
      out.push({ left: left.name, right: right.name, diff,
        detail: `left/right segment lengths differ by ${(diff * 100).toFixed(1)}% (${left.name} ${ll.toFixed(3)} m vs ${right.name} ${rl.toFixed(3)} m)` });
    }
  }
  return out;
}

// ---------- per-joint error vs ground truth (calibration round) ----------
// perJointErrorMm(joints, mapping, form, height, feetY): for every joint
// whose role has calibration data (js/autorig-calibration.js), the distance
// in millimetres between the joint and the MEASURED ground-truth position
// for that role, scaled from the calibration source height to this rig's
// height (expected = measured * height / sourceHeight, feet at feetY).
// This is a NUMBER per joint, not just pass/fail: a rig placed by pure
// height ratio reports the ratio error itself (chibi mean ~65 mm), a rig
// placed with calibration reports the residual (~0 mm on the calibration
// file, ~5 mm on a second file of the same form). Roles/joints without
// calibration data are left out (never invented). Pure function.
// Returns { form, heightM, scale, entries: [{joint, role, errorMm,
// expected}], meanMm, maxMm, count } — meanMm/maxMm are null when no
// joint could be measured.
export function perJointErrorMm(joints, mapping, form, height, feetY = 0) {
  const formId = typeof form === 'string' ? form
    : (form && typeof form === 'object' ? (form.variantId || form.form || form.id || null) : null);
  const H = Number(height);
  const empty = (calForm) => ({ form: calForm, heightM: Number.isFinite(H) ? H : null, scale: null,
    entries: [], meanMm: null, maxMm: null, count: 0 });
  if (!Array.isArray(joints) || !joints.length || !Number.isFinite(H) || H <= 0) return empty(null);
  const calForm = resolveCalibrationForm(formId, H);
  if (!calForm) return empty(null);
  const entry = getCalibration(calForm);
  if (!entry || !entry.joints) return empty(calForm);
  const scale = H / entry.heightM;
  const map = mapping && typeof mapping === 'object' ? mapping : {};
  const roleOfBone = {};
  for (const [role, bone] of Object.entries(map)) if (bone) roleOfBone[bone] = role;
  const entries = [];
  for (const j of joints) {
    if (!j || !isFiniteVec(j.position)) continue;
    const role = roleOfBone[j.name];
    if (!role) continue;
    const row = entry.joints[role];
    if (!row || !isFiniteVec(row.measured)) continue;
    const expected = [row.measured[0] * scale, row.measured[1] * scale + feetY, row.measured[2] * scale];
    const errorMm = Math.hypot(j.position[0] - expected[0], j.position[1] - expected[1], j.position[2] - expected[2]) * 1000;
    entries.push({ joint: j.name, role, errorMm: Math.round(errorMm * 10) / 10, expected: expected.map((v) => Math.round(v * 10000) / 10000) });
  }
  if (!entries.length) return { form: calForm, heightM: H, scale: Math.round(scale * 10000) / 10000, entries, meanMm: null, maxMm: null, count: 0 };
  const meanMm = Math.round(entries.reduce((a, e) => a + e.errorMm, 0) / entries.length * 10) / 10;
  const maxMm = Math.max(...entries.map((e) => e.errorMm));
  return { form: calForm, heightM: H, scale: Math.round(scale * 10000) / 10000, entries, meanMm, maxMm, count: entries.length };
}

// ---------- remeasure ----------

function readLandmark(ret) {
  if (!ret) return null;
  if (isFiniteVec(ret)) return [...ret];
  if (isFiniteVec(ret.position)) return [...ret.position];
  if (isFiniteVec(ret.landmark)) return [...ret.landmark];
  return null;
}

// ---------- main entry ----------

export function verifyRig(input, opts = {}) {
  const maxRounds = opts.maxRounds != null ? Math.max(1, Math.floor(opts.maxRounds)) : 3;
  const remeasure = typeof opts.remeasure === 'function' ? opts.remeasure : null;
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
  const report = (phase, round, score, gates) => {
    if (!onProgress) return;
    try { onProgress({ round, maxRounds, phase, score: score ?? null, gates: gates ?? null }); } catch (e) { /* progress must never break the loop */ }
  };

  const flat = flattenPositions(input ? input.positions : null);
  const triples = triplesOf(flat);
  const indices = input && Array.isArray(input.indices) && input.indices.length ? [...input.indices] : null;
  const height = meshHeight(triples, input ? input.height : null);
  const feetY = feetMinY(triples);
  let joints = cloneJoints(input ? input.joints : null);
  const jointNames = joints.map((j) => j.name);
  const kind = formKind(input ? input.form : null, triples);

  // Caller-supplied skin (flat n*4). When absent, measureTestRig skins by
  // nearest bone from the segments below — the module never invents skin.
  let skinJoints = input && input.skinJoints ? [...input.skinJoints] : null;
  let skinWeightsArr = input && input.skinWeights ? [...input.skinWeights] : null;
  const hasRealSkin = !!(skinJoints && skinWeightsArr);

  // Mapping: computed once when absent; a supplied mapping is kept and only
  // its wrong roles are re-mapped (recorded as fixes).
  let mappingRes = null;
  let mappingWasSupplied = !!(input && input.mapping);
  if (input && input.mapping) {
    const supplied = { ...input.mapping };
    const mapped = ROLES.filter((r) => supplied[r.id]).length;
    mappingRes = { map: supplied, mapped, total: ROLES.length, method: 'supplied' };
    if (kind !== 'biped') {
      // A supplied biped map does not cover quadruped/monster roles:
      // recompute for the real form instead of scoring a wrong table.
      mappingRes = mapForForm(kind, jointNames, joints);
      mappingWasSupplied = false;
    }
  } else {
    mappingRes = mapForForm(kind, jointNames, joints);
  }

  const fixed = [];
  const unfixed = [];
  const unfixedKeys = new Set();
  const addUnfixed = (entry) => {
    const key = `${entry.role || ''}|${entry.joint || ''}`;
    if (unfixedKeys.has(key)) return;
    unfixedKeys.add(key);
    unfixed.push(entry);
  };

  let rounds = 0;
  let lastScore = null;
  let lastMeasure = null;
  let lastGates = { testRig: false, mapping: false, neck: false, poses: false };
  let lastIssues = [];
  let lastNeck = { pass: false, detail: null };

  if (!joints.length || !triples.length) {
    const reason = !joints.length ? 'no joints supplied' : 'no mesh positions supplied';
    lastIssues = [{ joint: null, role: null, severity: 'high', detail: reason, fix: 'supply joints and mesh positions' }];
    addUnfixed({ joint: null, role: null, reason });
    return {
      rounds: 0,
      gates: lastGates,
      testRig: { score: 0, passed: false, poses: { passed: 0, total: 0 }, tests: [] },
      mapping: { map: mappingRes.map, mapped: mappingRes.mapped, total: mappingRes.total, percent: 0, method: mappingRes.method },
      perJointErrorMm: perJointErrorMm(joints, mappingRes.map, input ? input.form : null, height, feetY),
      neck: { pass: false, detail: null },
      issues: lastIssues, fixed, unfixed, joints,
    };
  }

  for (let round = 1; round <= maxRounds; round++) {
    rounds = round;
    report('measure', round, lastScore ? lastScore.score : null, round > 1 ? lastGates : null);

    // (1) Mapping: re-map roles that point at a bone in the wrong body
    // region. A supplied wrong mapping is fixed here, before measuring,
    // so the measurement below already uses the corrected map.
    if (kind === 'biped') {
      const wrong = wrongMappedRoles(mappingRes.map, joints, height, feetY);
      if (wrong.length) {
        const fresh = autoMapWithFallbacks(jointNames);
        for (const w of wrong) {
          const replacement = fresh.map[w.role] || null;
          if (replacement && replacement !== w.bone) {
            const before = mappingRes.map[w.role];
            mappingRes.map = { ...mappingRes.map, [w.role]: replacement };
            mappingRes.mapped = Object.values(mappingRes.map).filter(Boolean).length;
            if (mappingWasSupplied) {
              fixed.push({ joint: null, role: w.role, action: 'remap-role',
                before, after: replacement });
            }
          } else {
            addUnfixed({ joint: null, role: w.role, reason: 'no-bone-for-role' });
          }
        }
      }
    }
    // Roles still pointing at a bone that does not exist cannot be scored
    // as mapped: drop them so the coverage number stays honest.
    {
      const byName = new Set(jointNames);
      let dropped = false;
      for (const role of Object.keys(mappingRes.map)) {
        if (mappingRes.map[role] && !byName.has(mappingRes.map[role])) {
          mappingRes.map = { ...mappingRes.map, [role]: null };
          dropped = true;
        }
      }
      if (dropped) mappingRes.mapped = Object.values(mappingRes.map).filter(Boolean).length;
    }
    const mappingPercent = mappingRes.total ? mappingRes.mapped / mappingRes.total : 0;

    // (2) Test Rig measurement + score on the current joints.
    const segments = buildSegments(joints);
    const measureInput = {
      positions: flat, indices, jointNames, jointPositions: jointPosMap(joints),
      segments, height, feetMinY: feetY, mapping: mappingRes.map,
    };
    if (hasRealSkin) { measureInput.skinJoints = skinJoints; measureInput.skinWeights = skinWeightsArr; }
    let m;
    try {
      m = measureTestRig(measureInput);
    } catch (e) {
      lastIssues = [{ joint: null, role: null, severity: 'high', detail: `measureTestRig failed: ${e.message}`, fix: 'fix the measurement input (positions / joints)' }];
      addUnfixed({ joint: null, role: null, reason: `measure-failed: ${e.message}` });
      break;
    }
    lastMeasure = m;
    const scored = scoreTestRig(m);
    lastScore = scored;

    // (3) Neck check on the real mesh (axis from the measured proportions
    // inside checkNeckHeadGeometry; neckCheckAxis echoes the axis used).
    const neckCheck = checkNeckHeadGeometry(triples, height);
    const axis = neckCheckAxis(null);
    lastNeck = { pass: !!neckCheck.usable, detail: { ...neckCheck, axis } };

    // (4) Per-joint checks: inside the mesh, nearby vertices, symmetry,
    // and the pose checks from the measurement.
    const insideList = jointsInsideList(flat, indices, jointPosMap(joints));
    const insideByName = new Map(insideList.map((r) => [r.name, r]));
    const nearRadius = VERIFY_JOINT_NEAR_RADIUS_FRAC * height;
    const symIssues = symmetryIssues(joints);

    const issues = [];
    for (const t of scored.tests) {
      if (!t.passed) {
        issues.push({ joint: null, role: t.id, severity: SEVERITY_OF_TEST_SEVERITY[t.severity] || 'medium',
          detail: `${t.label}: ${t.points}/${t.max} points`, fix: t.fix });
      }
    }
    for (const r of insideList) {
      if (r.unmeasured) {
        issues.push({ joint: r.name, role: null, severity: 'low',
          detail: 'joints-inside unmeasured (no triangle indices)', fix: 'supply triangle indices to measure inside/outside' });
      } else if (!r.inside) {
        const near = countVertsNear(triples, jointPosMap(joints)[r.name], nearRadius);
        issues.push({ joint: r.name, role: null, severity: 'high',
          detail: `joint is outside the mesh volume (${near} mesh vertices within ${(nearRadius * 1000).toFixed(0)} mm)`,
          fix: 'snap to the measured landmark via opts.remeasure' });
      }
    }
    for (const s of symIssues) {
      issues.push({ joint: s.left, role: null, severity: 'medium', detail: s.detail,
        fix: 'snap the wrong side to its measured landmark via opts.remeasure' });
      issues.push({ joint: s.right, role: null, severity: 'medium', detail: s.detail,
        fix: 'snap the wrong side to its measured landmark via opts.remeasure' });
    }
    for (const p of (m.poseChecks ? m.poseChecks.results : [])) {
      if (p.passed === false) {
        issues.push({ joint: null, role: p.id, severity: 'medium',
          detail: `pose ${p.label} failed (p95 ${p.p95 != null ? p.p95.toFixed(2) : '?'}, max ${p.max != null ? p.max.toFixed(2) : '?'})${p.reason ? `: ${p.reason}` : ''}`,
          fix: 're-bind skin weights, then re-measure' });
      }
    }
    if (!neckCheck.usable) {
      issues.push({ joint: null, role: 'neck', severity: 'high',
        detail: neckCheck.error || 'neck/head surrounding geometry missing',
        fix: 'add real neck/head geometry (neck-autofix) — not a joint move' });
    }
    lastIssues = issues;

    const posesPassed = m.poseChecks ? m.poseChecks.passed : 0;
    const posesTotal = m.poseChecks ? m.poseChecks.total : 0;
    const gates = {
      testRig: scored.passed,
      mapping: mappingPercent >= VERIFY_MAPPING_MIN_COVERAGE,
      neck: !!neckCheck.usable,
      poses: posesTotal > 0 ? (posesPassed / posesTotal) >= VERIFY_POSES_MIN_FRAC : false,
    };
    lastGates = gates;
    const allPass = gates.testRig && gates.mapping && gates.neck && gates.poses;
    // A joint outside the mesh is high-severity and blocks the loop even
    // when the aggregate score still clears 70 (see header).
    const hasBlockingJointIssue = issues.some((i) => i.severity === 'high');
    if (allPass && !hasBlockingJointIssue) break;

    // No budget left to apply a fix and re-measure it: report every still
    // fixable issue as unfixed with the real budget reason.
    if (round === maxRounds) {
      for (const r of insideList) {
        if (!r.unmeasured && !r.inside) addUnfixed({ joint: r.name, role: null, reason: 'max-rounds-reached' });
      }
      for (const s of symIssues) {
        addUnfixed({ joint: s.left, role: null, reason: 'max-rounds-reached' });
        addUnfixed({ joint: s.right, role: null, reason: 'max-rounds-reached' });
      }
      if (!gates.neck) addUnfixed({ joint: null, role: 'neck', reason: 'neck-geometry-missing' });
      if (!gates.mapping) {
        for (const role of Object.keys(mappingRes.map)) {
          if (!mappingRes.map[role]) addUnfixed({ joint: null, role, reason: 'role-unmapped-after-remap' });
        }
      }
      for (const p of (m.poseChecks ? m.poseChecks.results : [])) {
        if (p.passed === false) addUnfixed({ joint: null, role: p.id, reason: 'pose-still-failing' });
      }
      if (!gates.testRig) {
        for (const t of scored.tests) {
          if (!t.passed) addUnfixed({ joint: null, role: t.id, reason: 'test-still-failing' });
        }
      }
      break;
    }

    // ---- fixes for this round (applied, then re-measured next round) ----
    report('fix', round, scored.score, gates);
    let appliedAny = false;

    // (a) Snap displaced joints to measured landmarks. A joint qualifies
    // when the ray-cast says it is outside the mesh. The landmark comes
    // ONLY from opts.remeasure — never invented here.
    const snapped = new Set();
    const snapCandidates = insideList.filter((r) => !r.unmeasured && !r.inside).map((r) => r.name);
    // Symmetry outliers whose side is wrong are also snap candidates when
    // they are not already outside: ask for both sides and keep the pair
    // only if the landmarks actually restore symmetry.
    const symCandidateNames = [];
    for (const s of symIssues) {
      if (!snapCandidates.includes(s.left)) symCandidateNames.push(s.left);
      if (!snapCandidates.includes(s.right)) symCandidateNames.push(s.right);
    }
    const roleOfBone = {};
    for (const [role, bone] of Object.entries(mappingRes.map)) if (bone) roleOfBone[bone] = role;
    const trySnap = (jointName, { symmetryPair = null } = {}) => {
      const joint = joints.find((j) => j.name === jointName);
      if (!joint) return false;
      if (!remeasure) {
        addUnfixed({ joint: jointName, role: roleOfBone[jointName] || null, reason: 'no-remeasure' });
        return false;
      }
      let ret;
      try {
        ret = remeasure(jointName, { joint: { ...joint, position: [...joint.position] }, joints: cloneJoints(joints),
          positions: triples, indices, height, role: roleOfBone[jointName] || null, mapping: { ...mappingRes.map } });
      } catch (e) {
        addUnfixed({ joint: jointName, role: roleOfBone[jointName] || null, reason: `remeasure-threw: ${e.message}` });
        return false;
      }
      const landmark = readLandmark(ret);
      if (!landmark) {
        addUnfixed({ joint: jointName, role: roleOfBone[jointName] || null, reason: 'remeasure-returned-null' });
        return false;
      }
      if (symmetryPair) {
        // Both sides must move toward symmetry; a single-side snap that
        // leaves the pair asymmetric is not applied.
        const other = joints.find((j) => j.name === symmetryPair);
        if (!other) return false;
        const beforeDiff = (() => {
          const a = segmentLength(joint, joints), b = segmentLength(other, joints);
          return a != null && b != null ? Math.abs(a - b) / Math.max(a, b) : 1;
        })();
        const trial = cloneJoints(joints);
        trial.find((j) => j.name === jointName).position = [...landmark];
        const afterDiff = (() => {
          const a = segmentLength(trial.find((j) => j.name === jointName), trial);
          const b = segmentLength(trial.find((j) => j.name === symmetryPair), trial);
          return a != null && b != null ? Math.abs(a - b) / Math.max(a, b) : 1;
        })();
        if (afterDiff >= beforeDiff) {
          addUnfixed({ joint: jointName, role: roleOfBone[jointName] || null, reason: 'remeasure-could-not-resolve-asymmetry' });
          return false;
        }
      }
      // Accept only a landmark that actually sits on/near the mesh.
      const near = countVertsNear(triples, landmark, nearRadius);
      if (near === 0) {
        addUnfixed({ joint: jointName, role: roleOfBone[jointName] || null, reason: 'remeasure-landmark-still-outside' });
        return false;
      }
      const before = [...joint.position];
      joint.position = [...landmark];
      snapped.add(jointName);
      fixed.push({ joint: jointName, role: roleOfBone[jointName] || null, action: 'snap-to-landmark', before, after: [...landmark] });
      return true;
    };
    for (const name of snapCandidates) {
      if (trySnap(name)) appliedAny = true;
    }
    // Symmetry-only candidates: snap in left/right pairs.
    for (const s of symIssues) {
      const l = s.left, r = s.right;
      if (snapped.has(l) || snapped.has(r)) continue; // already fixed via outside-snap
      if (!symCandidateNames.includes(l) && !symCandidateNames.includes(r)) continue;
      // Snap the side whose segment is longer first; the pair check inside
      // trySnap guards against making it worse.
      const ll = segmentLength(joints.find((j) => j.name === l), joints);
      const rl = segmentLength(joints.find((j) => j.name === r), joints);
      const first = ll != null && rl != null && ll >= rl ? l : r;
      const second = first === l ? r : l;
      if (trySnap(first, { symmetryPair: second })) appliedAny = true;
      else if (trySnap(second, { symmetryPair: first })) appliedAny = true;
    }

    // (b) Re-bind bad skin weights with rig.js skinWeights (nearest bone).
    // Only when the caller supplied real skin that is actually bad; the
    // nearest-bone skin used otherwise is already the re-bind result.
    if (hasRealSkin && lastMeasure && (lastMeasure.unweightedFrac > 0.01 ||
        (lastMeasure.weightMaxDev != null && lastMeasure.weightMaxDev > 0.01))) {
      const beforeUnweighted = lastMeasure.unweightedFrac;
      const beforeMaxDev = lastMeasure.weightMaxDev;
      const segs = buildSegments(joints);
      const skin = skinWeights(triples, segs.map((s) => ({ a: s.a, b: s.b })));
      const jointIndex = new Map(joints.map((j, i) => [j.name, i]));
      const newJoints = [], newWeights = [];
      let unweightedAfter = 0, maxDevAfter = 0;
      for (let vi = 0; vi < triples.length; vi++) {
        const ws = skin.weights[vi] || [];
        const js = [0, 0, 0, 0], ww = [0, 0, 0, 0];
        ws.slice(0, 2).forEach((w, k) => {
          const segName = segs[w.bone] ? segs[w.bone].joint : null;
          js[k] = segName != null && jointIndex.has(segName) ? jointIndex.get(segName) : 0;
          ww[k] = w.w;
        });
        const sum = ww.reduce((a, b) => a + b, 0);
        maxDevAfter = Math.max(maxDevAfter, Math.abs(sum - 1));
        if (Math.max(...ww) === 0) unweightedAfter++;
        newJoints.push(...js); newWeights.push(...ww);
      }
      skinJoints = newJoints; skinWeightsArr = newWeights;
      fixed.push({ joint: null, role: 'skin-weights', action: 'rebind-weights',
        before: { unweightedFrac: beforeUnweighted, weightMaxDev: beforeMaxDev },
        after: { unweightedFrac: triples.length ? unweightedAfter / triples.length : null, weightMaxDev: maxDevAfter } });
      appliedAny = true;
    } else if (hasRealSkin && lastMeasure && lastMeasure.unweightedFrac > 0.01) {
      addUnfixed({ joint: null, role: 'skin-weights', reason: 'unweighted-no-real-skin' });
    }

    // (c) Neck geometry cannot be fixed by moving joints: the check is
    // purely mesh-based. Record it honestly instead of pretending a snap
    // fixed it.
    if (!lastNeck.pass) {
      addUnfixed({ joint: null, role: 'neck', reason: 'neck-geometry-missing' });
    }
    // Unmapped roles with no bone at all cannot be invented either.
    if (!lastGates.mapping) {
      for (const role of Object.keys(mappingRes.map)) {
        if (!mappingRes.map[role]) addUnfixed({ joint: null, role, reason: 'no-bone-for-role' });
      }
    }

    if (!appliedAny) break; // nothing more can be done; report as-is
  }

  const mappingPercent = mappingRes.total ? mappingRes.mapped / mappingRes.total : 0;
  const posesPassed = lastMeasure && lastMeasure.poseChecks ? lastMeasure.poseChecks.passed : 0;
  const posesTotal = lastMeasure && lastMeasure.poseChecks ? lastMeasure.poseChecks.total : 0;
  report('done', rounds, lastScore ? lastScore.score : null, lastGates);

  const mappingOut = { map: mappingRes.map, mapped: mappingRes.mapped, total: mappingRes.total,
    percent: Math.round(mappingPercent * 1000) / 10, method: mappingRes.method };
  return {
    rounds,
    gates: lastGates,
    testRig: {
      score: lastScore ? lastScore.score : 0,
      passed: lastScore ? lastScore.passed : false,
      poses: { passed: posesPassed, total: posesTotal },
      tests: lastScore ? lastScore.tests : [],
    },
    mapping: mappingOut,
    perJointErrorMm: perJointErrorMm(joints, mappingRes.map, input ? input.form : null, height, feetY),
    neck: lastNeck,
    issues: lastIssues,
    fixed,
    unfixed,
    joints,
  };
}
