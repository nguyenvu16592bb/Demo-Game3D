// autogen-profile.js — Auto Gen: pick the best rig profile (pure, no DOM).
// Runs Test Rig on all 3 profiles on the SAME file and keeps the winner.
// Winner rule (poses first, then score — the same rule autoGenRig uses to
// keep a round: fixing deformation matters more than the 100-point score):
//   1. most passed poses (X/14), 2. highest Test Rig score, 3. fewest joints
//      (cheaper rig wins a tie — Basic 35 beats Standard 64 on identical
//      poses+score).
// A profile result is {profileId, label, joints, score, poses, posesTotal,
// stretchP95, stretchMax, jointsInside}. Missing numbers (null) count as
// the worst possible value so an unmeasured profile can never win.

export function profileRankKey(r) {
  return {
    poses: typeof r.poses === 'number' ? r.poses : -1,
    score: typeof r.score === 'number' ? r.score : -1,
    joints: typeof r.joints === 'number' ? r.joints : Number.POSITIVE_INFINITY,
  };
}

// Returns the winning result object, or null when the list is empty.
// Ties on (poses, score) fall to the fewest joints; a full tie keeps the
// earliest entry in the input order (stable).
export function pickBestProfile(results) {
  if (!Array.isArray(results) || !results.length) return null;
  let best = null, bestKey = null;
  for (const r of results) {
    const k = profileRankKey(r);
    if (!best) { best = r; bestKey = k; continue; }
    const better = k.poses > bestKey.poses
      || (k.poses === bestKey.poses && k.score > bestKey.score)
      || (k.poses === bestKey.poses && k.score === bestKey.score && k.joints < bestKey.joints);
    if (better) { best = r; bestKey = k; }
  }
  return best;
}

// One comparison row per profile for the UI table: the winner is flagged
// and each row says WHY it lost (or that it won). Pure formatting.
export function profileComparisonRows(results) {
  const winner = pickBestProfile(results);
  return results.map((r) => {
    const k = profileRankKey(r);
    const isWinner = winner === r;
    let reason;
    if (isWinner) reason = 'winner';
    else if (k.poses < profileRankKey(winner).poses) reason = `fewer poses (${k.poses} < ${profileRankKey(winner).poses})`;
    else if (k.score < profileRankKey(winner).score) reason = `lower score (${k.score} < ${profileRankKey(winner).score})`;
    else reason = `more joints on a tie (${k.joints} > ${profileRankKey(winner).joints})`;
    return { ...r, winner: isWinner, reason };
  });
}

// Margin of the win, for the report: how many more poses / points the
// winner has over the runner-up (0 when there is only one profile).
export function winnerMargin(results) {
  if (!Array.isArray(results) || results.length < 2) return { poses: 0, score: 0 };
  const winner = pickBestProfile(results);
  const rest = results.filter((r) => r !== winner);
  const runnerUp = pickBestProfile(rest);
  return {
    poses: profileRankKey(winner).poses - profileRankKey(runnerUp).poses,
    score: profileRankKey(winner).score - profileRankKey(runnerUp).score,
  };
}
