// retarget.js — Generate Retarget / Apply Selected (pure).
// Statuses mirror the observed tool: Ready applies directly, REVIEW needs an
// explicit "Confirm retarget review" + "Accept & Apply" after previewing,
// FAIL can never be applied or exported (no override).
export function generateRetarget(selectedClips, { coverage, rigUsable }) {
  if (!rigUsable) {
    return selectedClips.map((c) => ({ clipId: c.id, status: 'FAIL',
      notes: ['No usable rig — retargeting is not a substitute for rigging.'] }));
  }
  if (coverage < 0.8) {
    return selectedClips.map((c) => ({ clipId: c.id, status: 'FAIL',
      notes: [`Mapping coverage ${Math.round(coverage * 100)}% < 80% — fix the mapping first.`] }));
  }
  return selectedClips.map((c) => {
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
    } else blocked.push({ clipId: r.clipId, reason: 'FAIL results cannot be applied or exported.' });
  }
  return { applied, accepted, blocked };
}

export function exportableClips(results, acceptedIds) {
  return results.filter((r) => r.status !== 'FAIL' && acceptedIds.has(r.clipId)).map((r) => r.clipId);
}
