// autogen-mapping.js — Auto Gen: fix ambiguous/missing mapping roles (pure).
// The real failure on a Mixamo 21-bone rig: Spine is ambiguous (Spine +
// Spine1 both match) and Chest is missing. This module ranks the candidate
// bones for a role and picks the one whose smoke retarget deforms least.
//   candidatesForRole(roleId, boneNames) — alias matches first (the exact
//     matches autoMap uses), then fuzzy name matches (normalized substring /
//     token overlap), each with a name-similarity score 0..1.
//   rankCandidates(roleId, boneNames, jointPositions) — the same list, with
//     a position score added when joint positions are known: a candidate
//     close to where the role should sit (height-ratio anchor) ranks higher.
//     Position anchors are fractions of the character height H.
//   pickMappingFix(mapping, boneNames, smokeByCandidate) — smokeByCandidate
//     is {[`${roleId}:${bone}`]: {p95, max, passed}} from a 1-clip smoke
//     retarget (procedural Idle / wave). For each High-warning role it picks
//     the candidate with the lowest p95 (tie: lowest max); a role with no
//     candidate or no smoke result is left unresolved and reported, never
//     guessed silently.
import { ROLES } from './mapping.js';

// Height-ratio anchors (fractions of H) for where each role's bone should
// sit — the same ratios js/rig.js places joints at (spine ~0.60-0.74H,
// chest ~0.72H, neck ~0.80H, head ~0.90H, shoulders ~0.78H, hips ~0.52H).
const ROLE_ANCHOR_Y = {
  hips: 0.52, spine: 0.60, spine2: 0.74, chest: 0.72, upperChest: 0.76,
  neck: 0.80, head: 0.90,
  shoulderL: 0.78, shoulderR: 0.78, upperArmL: 0.76, upperArmR: 0.76,
  foreArmL: 0.63, foreArmR: 0.63, handL: 0.49, handR: 0.49,
  thighL: 0.50, thighR: 0.50, calfL: 0.28, calfR: 0.28,
  footL: 0.06, footR: 0.06, toeL: 0.02, toeR: 0.02,
};

function norm(name) {
  return String(name).replace(/^mixamorig:?/i, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

// Token-overlap name similarity 0..1 between a role label and a bone name.
export function nameSimilarity(roleId, boneName) {
  const role = ROLES.find((r) => r.id === roleId);
  if (!role) return 0;
  const bone = norm(boneName);
  // Exact alias match (after the same stripping autoMap does).
  const aliasHit = role.aliases.some((a) => norm(a) === bone);
  if (aliasHit) return 1;
  // Substring: the role label (or its alias stem) inside the bone name.
  // NOTE: only bone-contains-alias, never alias-contains-bone: the reverse
  // direction made 'Spine' a Chest candidate (it is a prefix of the alias
  // 'spine_03'), which is wrong — a spine bone is not a chest bone.
  const label = norm(role.label);
  if (bone.includes(label) || label.includes(bone)) return 0.85;
  const aliasStem = role.aliases.map(norm).find((a) => bone.includes(a));
  if (aliasStem) return 0.8;
  // Token overlap on the role id (e.g. 'upperarm' vs 'upperarm_l').
  const idNorm = norm(roleId);
  if (bone.includes(idNorm) || idNorm.includes(bone)) return 0.7;
  // Side token must match when the role is sided (L/R): a left bone is
  // never a candidate for a right role, however similar the name is.
  return 0;
}

function sideOfRole(roleId) {
  if (roleId.endsWith('L')) return 'L';
  if (roleId.endsWith('R')) return 'R';
  return null;
}

function sideOfBone(boneName) {
  const n = norm(boneName);
  if (/(^|_)l$|left|_l$/.test(n) || n.endsWith('l') && /^(left|upperarm|forearm|hand|thigh|calf|foot|toe|shoulder|clavicle)/.test(n)) return 'L';
  if (/(^|_)r$|right|_r$/.test(n)) return 'R';
  // Standard64 suffix form: UpperArm_L / Foot_R.
  const m = String(boneName).match(/_([LR])$/);
  if (m) return m[1];
  return null;
}

// All candidate bones for a role, best first. Alias matches come first
// (score 1), then fuzzy matches (>= 0.7). A bone on the WRONG side is
// never a candidate. Returns [{bone, nameScore}].
//
// Spine-chain fallback (Mixamo-style rigs): a Mixamo skeleton has no
// Chest/UpperChest bones — the chest-level bones ARE Spine1/Spine2.
// autoMap deliberately does NOT claim them (the real tool reports Chest
// missing, and the repo's tests pin that 19/23 behaviour), but the
// mapping FIXER may try them as candidates and keep whichever
// smoke-measures least — never guessed without a smoke result. Score
// 0.75: below an exact alias (1) so a real Chest/UpperChest bone always
// wins, and the position score (chest anchor 0.72H, upperChest 0.76H)
// ranks Spine1 vs Spine2 before the smoke test decides.
const CHAIN_FALLBACK = {
  chest: [/^spine0?1$/, /^spine0?2$/],
  upperChest: [/^spine0?2$/, /^spine0?1$/],
};
export function candidatesForRole(roleId, boneNames) {
  const role = ROLES.find((r) => r.id === roleId);
  if (!role || !Array.isArray(boneNames)) return [];
  const wantSide = sideOfRole(roleId);
  const out = [];
  for (const bone of boneNames) {
    const boneSide = sideOfBone(bone);
    if (wantSide && boneSide && boneSide !== wantSide) continue;
    const s = nameSimilarity(roleId, bone);
    if (s >= 0.7) out.push({ bone, nameScore: s });
  }
  const fallback = CHAIN_FALLBACK[roleId];
  if (fallback) {
    for (const re of fallback) {
      const hit = boneNames.find((b) => re.test(norm(b)));
      if (hit && !out.some((c) => c.bone === hit)) out.push({ bone: hit, nameScore: 0.75 });
    }
  }
  out.sort((a, b) => b.nameScore - a.nameScore || String(a.bone).localeCompare(String(b.bone)));
  return out;
}

// Position score 0..1: how close the candidate sits to the role anchor
// (y within 0.10H scores 1, fading to 0 at 0.30H). Null when no positions.
export function positionScore(roleId, boneName, jointPositions, height) {
  const anchor = ROLE_ANCHOR_Y[roleId];
  const p = jointPositions && jointPositions[boneName];
  if (anchor == null || !p || !height) return null;
  const dy = Math.abs(p[1] - anchor * height) / height;
  return Math.max(0, 1 - Math.max(0, dy - 0.10) / 0.20);
}

// Candidates with a combined score (name 0.6 + position 0.4 when positions
// are known, else name only). Returns [{bone, nameScore, posScore, score}].
export function rankCandidates(roleId, boneNames, jointPositions = null, height = 1) {
  return candidatesForRole(roleId, boneNames).map((c) => {
    const pos = positionScore(roleId, c.bone, jointPositions, height);
    const score = pos == null ? c.nameScore : c.nameScore * 0.6 + pos * 0.4;
    return { ...c, posScore: pos, score };
  }).sort((a, b) => b.score - a.score);
}

// Pick the fix for every High-warning role in `mapping`:
//   smokeByCandidate: { "spine:Spine": {p95, max, passed}, ... }
// For each problematic role, among the ranked candidates that HAVE a smoke
// result, pick the lowest p95 (tie: lowest max). Returns:
//   { fixed: [{role, bone, p95, max, candidates}], unresolved: [{role, reason, candidates}] }
export function pickMappingFix(mapping, boneNames, smokeByCandidate, jointPositions = null, height = 1) {
  const fixed = [], unresolved = [];
  const problems = (mapping && Array.isArray(mapping.warnings) ? mapping.warnings : [])
    .filter((w) => w.level === 'High');
  for (const w of problems) {
    const ranked = rankCandidates(w.role, boneNames, jointPositions, height);
    const withSmoke = ranked
      .map((c) => ({ ...c, smoke: smokeByCandidate ? smokeByCandidate[`${w.role}:${c.bone}`] : null }))
      .filter((c) => c.smoke && typeof c.smoke.p95 === 'number');
    if (!ranked.length) {
      unresolved.push({ role: w.role, reason: 'no candidate bone found', candidates: [] });
      continue;
    }
    if (!withSmoke.length) {
      unresolved.push({ role: w.role, reason: 'no smoke-test result for any candidate', candidates: ranked.map((c) => c.bone) });
      continue;
    }
    withSmoke.sort((a, b) => a.smoke.p95 - b.smoke.p95 || (a.smoke.max ?? 1e9) - (b.smoke.max ?? 1e9));
    const best = withSmoke[0];
    fixed.push({ role: w.role, bone: best.bone, p95: best.smoke.p95, max: best.smoke.max,
      candidates: ranked.map((c) => ({ bone: c.bone, score: c.score,
        p95: smokeByCandidate[`${w.role}:${c.bone}`]?.p95 ?? null })) });
  }
  return { fixed, unresolved };
}
