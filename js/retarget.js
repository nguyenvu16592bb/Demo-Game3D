// retarget.js — Generate Retarget / Apply Selected (pure).
// Statuses mirror the observed real tool (2026-11-29, real nv2 files):
// - FAIL: any REQUIRED role is unresolved (ambiguous or missing) — EVEN when
//   mapping coverage is >= 80%. Observed: rigged 21-bone file, mapping 19/23
//   (82.6%), Generate Retarget wave_hello FAIL — 3 High issues (Spine
//   ambiguous, Chest missing, retarget validation failed) and the message
//   "1 animation failed validation and cannot be applied". FAIL can never be
//   applied or exported (no override).
// - REVIEW: skeleton accepted ("Vẫn chấp nhận") but Test Rig < 70, or attack
//   clips, or coverage < 95%. Needs an explicit "Confirm retarget review" +
//   "Accept & Apply" after previewing the deformation.
// - BLOCKED: Test Rig ran and scored < 70 but the skeleton was NOT explicitly
//   accepted yet ("Vẫn chấp nhận bộ xương" not pressed). Generate is refused
//   at the pure-function level too (the app also blocks it in the UI, see
//   js/app.js onGenerateRetarget). Accepting the skeleton turns a later
//   Generate into REVIEW; BLOCKED can never be applied or exported.
// - Ready: full mapping (23/23) + Test Rig >= 70 (or no Test Rig run yet).
// "Required" = the roles whose unresolved state is High severity in the
// mapping (see mapping.js): Spine + Chest on a Mixamo 21-bone rig.
// Spine2 / UpperChest missing are Medium and do NOT fail validation.
export function requiredUnresolved(mapping, unresolvedRequired) {
  if (Array.isArray(unresolvedRequired) && unresolvedRequired.length > 0) {
    return unresolvedRequired.map((u) => (typeof u === 'string'
      ? { role: u, level: 'High', text: `${u} unresolved — required role has no usable bone.` }
      : { role: u.role ?? null, level: u.level || 'High', text: u.text || `${u.role || 'role'} unresolved.` }));
  }
  if (mapping && Array.isArray(mapping.warnings)) {
    return mapping.warnings
      .filter((w) => w.level === 'High')
      .map((w) => ({ role: w.role ?? null, level: 'High', text: w.text }));
  }
  return [];
}

function failResult(clipId, issues, notes) {
  return { clipId, status: 'FAIL', issues, notes };
}

export function generateRetarget(selectedClips, { coverage, rigUsable, mapping, unresolvedRequired, testRigScore, rigAccepted } = {}) {
  if (!rigUsable) {
    return selectedClips.map((c) => failResult(c.id,
      [{ severity: 'High', role: null, text: 'No usable rig — retargeting is not a substitute for rigging.' }],
      ['No usable rig — retargeting is not a substitute for rigging.']));
  }
  if (coverage < 0.8) {
    return selectedClips.map((c) => failResult(c.id,
      [{ severity: 'High', role: null, text: `Mapping coverage ${Math.round(coverage * 100)}% < 80% — fix the mapping first.` }],
      [`Mapping coverage ${Math.round(coverage * 100)}% < 80% — fix the mapping first.`]));
  }
  const unresolved = requiredUnresolved(mapping, unresolvedRequired);
  if (unresolved.length > 0) {
    const issues = [
      ...unresolved.map((u) => ({ severity: 'High', role: u.role, text: u.text })),
      { severity: 'High', role: null, text: 'Retarget validation failed — required roles are unresolved.' },
    ];
    const notes = [...unresolved.map((u) => u.text), '1 animation failed validation and cannot be applied'];
    return selectedClips.map((c) => ({ clipId: c.id, status: 'FAIL', issues, notes }));
  }
  const testRigLow = typeof testRigScore === 'number' && testRigScore < 70;
  if (testRigLow && !rigAccepted) {
    // Test Rig failed and the skeleton was NOT explicitly accepted yet:
    // refuse to generate at the pure-function level too (the app also
    // blocks Generate in the UI). Not a FAIL — pressing "Vẫn chấp nhận
    // bộ xương" and generating again yields REVIEW instead.
    return selectedClips.map((c) => ({ clipId: c.id, status: 'BLOCKED',
      issues: [{ severity: 'High', role: null, text: `Test Rig ${testRigScore}/100 < 70 — skeleton not accepted yet.` }],
      notes: [`Test Rig ${testRigScore}/100 < 70 — bấm "Vẫn chấp nhận bộ xương" trước khi Generate Retarget.`] }));
  }
  return selectedClips.map((c) => {
    if (testRigLow && rigAccepted) {
      return { clipId: c.id, status: 'REVIEW',
        notes: [`Test Rig ${testRigScore}/100 < 70 — skeleton accepted anyway ("Vẫn chấp nhận"). Review the deformation on the target mesh before accepting.`] };
    }
    if (c.kind === 'attack') {
      return { clipId: c.id, status: 'REVIEW',
        notes: ['Strong spine rotation + wide arm swing — check shoulder distortion, hand pose and end pose on the target mesh before accepting.'] };
    }
    if (coverage < 0.95) {
      return { clipId: c.id, status: 'REVIEW',
        notes: [`Mapping coverage ${Math.round(coverage * 100)}% < 95% — review foot contact and limb extension on the full clip.`] };
    }
    return { clipId: c.id, status: 'Ready',
      notes: ['Foot contact, limb extension and end pose look consistent.'] };
  });
}

// Apply Selected. `confirmedReview` must be true for REVIEW results to apply.
export function applySelected(results, { confirmedReview }) {
  const applied = [], accepted = [], blocked = [];
  for (const r of results) {
    if (r.status === 'Ready') { applied.push(r.clipId); accepted.push(r.clipId); }
    else if (r.status === 'REVIEW') {
      if (confirmedReview) { applied.push(r.clipId); accepted.push(r.clipId); }
      else blocked.push({ clipId: r.clipId, reason: 'REVIEW needs "Confirm retarget review" + "Accept & Apply" first.' });
    } else blocked.push({ clipId: r.clipId, reason: r.status === 'BLOCKED'
      ? 'Test Rig < 70 and skeleton not accepted yet — press "Vẫn chấp nhận bộ xương" first.'
      : 'FAIL results cannot be applied or exported.' });
  }
  return { applied, accepted, blocked };
}

export function exportableClips(results, acceptedIds) {
  return results.filter((r) => r.status !== 'FAIL' && r.status !== 'BLOCKED' && acceptedIds.has(r.clipId)).map((r) => r.clipId);
}
