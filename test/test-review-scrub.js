// test-review-scrub.js — pure REVIEW-preview + timeline-scrub logic
// (boss1-Walk fix, errors 7 + 9). Tests js/review-scrub.js only: the
// DOM/viewer wiring in js/app.js + js/viewer.js is verified by the real
// headless-Chromium probe (fix-boss1-walk-test/review-scrub/).
//
// CONTRACT (what the browser probe must then confirm on the real page):
//  (A) REVIEW preview picks the FIRST REVIEW result (not the source clip,
//      not a stale previewClipId) — firstReviewClipId / isReviewClip.
//  (B) Scrub SEEKS for real: slider fraction -> clip time
//      (seekTimeFromFrac), clip time -> slider 0..100
//      (sliderValueFromTime), label "0.75 / 1.33s" (formatTimeLabel).
//  (C) Phát resumes FROM the scrubbed position, not from 0
//      (resolvePlayStartTime: pending seek of the SAME clip wins,
//      another clip / no seek -> 0).
//  (D) Card status: the playing clip reads 'playing' ("Đang chạy"),
//      other clips keep their retarget status / 'notRun' ("Chưa chạy")
//      (clipCardStatus).
// Run: node test/test-review-scrub.js (writes test-review-scrub.json)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  clamp01, seekTimeFromFrac, sliderValueFromTime, formatTimeLabel,
  firstReviewClipId, reviewClipIds, isReviewClip, clipCardStatus,
  resolvePlayStartTime, bumpPlayGeneration,
} from '../js/review-scrub.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-review-scrub.json');

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// ---------- A. REVIEW preview picks the retargeted (REVIEW) clip ----------
const RESULTS = [
  { clipId: 'basic_walk', status: 'Ready' },
  { clipId: 'basic_attack', status: 'REVIEW' },
  { clipId: 'basic_jump', status: 'REVIEW' },
  { clipId: 'basic_wave', status: 'FAIL' },
];
check('firstReviewClipId: first REVIEW, not Ready/FAIL',
  firstReviewClipId(RESULTS) === 'basic_attack', JSON.stringify(RESULTS.map((r) => r.status)));
check('firstReviewClipId: null when no REVIEW result',
  firstReviewClipId([{ clipId: 'a', status: 'Ready' }, { clipId: 'b', status: 'FAIL' }]) === null);
check('firstReviewClipId: null/empty input is safe',
  firstReviewClipId(null) === null && firstReviewClipId([]) === null);
check('reviewClipIds: all REVIEW ids in order',
  JSON.stringify(reviewClipIds(RESULTS)) === JSON.stringify(['basic_attack', 'basic_jump']));
check('isReviewClip: REVIEW clip true, Ready/FAIL clip false',
  isReviewClip('basic_attack', RESULTS) === true
  && isReviewClip('basic_walk', RESULTS) === false
  && isReviewClip('basic_wave', RESULTS) === false
  && isReviewClip('nope', RESULTS) === false);

// ---------- B. Scrub seeks for real ----------
// The live bug: slider 25%/75% only changed the slider value while the
// label stayed "0.75 / 1.33s" and Phát resumed from 0.75 s.
const DUR = 1.33;
check('seekTimeFromFrac: 25% of 1.33s = 0.3325s',
  near(seekTimeFromFrac(0.25, DUR), 0.3325), `got ${seekTimeFromFrac(0.25, DUR)}`);
check('seekTimeFromFrac: 75% of 1.33s = 0.9975s',
  near(seekTimeFromFrac(0.75, DUR), 0.9975), `got ${seekTimeFromFrac(0.75, DUR)}`);
check('seekTimeFromFrac: Home (0) = 0s, End (1) = duration',
  seekTimeFromFrac(0, DUR) === 0 && near(seekTimeFromFrac(1, DUR), DUR));
check('seekTimeFromFrac: clamps out-of-range fractions, safe on bad duration',
  seekTimeFromFrac(-0.5, DUR) === 0 && near(seekTimeFromFrac(1.5, DUR), DUR)
  && seekTimeFromFrac(0.5, 0) === 0 && seekTimeFromFrac(0.5, NaN) === 0
  && seekTimeFromFrac(NaN, DUR) === 0);
check('sliderValueFromTime: 0.75s / 1.33s = 56 (the frozen-knob case: label and knob must agree)',
  sliderValueFromTime(0.75, DUR) === 56, `got ${sliderValueFromTime(0.75, DUR)}`);
check('sliderValueFromTime: 25% time -> 25, 75% time -> 75, ends 0/100',
  sliderValueFromTime(0.3325, DUR) === 25 && sliderValueFromTime(0.9975, DUR) === 75
  && sliderValueFromTime(0, DUR) === 0 && sliderValueFromTime(DUR, DUR) === 100);
check('sliderValueFromTime: safe on duration <= 0',
  sliderValueFromTime(1, 0) === 0 && sliderValueFromTime(1, -2) === 0);
check('formatTimeLabel: the exact label the bug report quotes',
  formatTimeLabel(0.75, 1.33) === '0.75 / 1.33s', formatTimeLabel(0.75, 1.33));
check('formatTimeLabel: scrubbed 25% reads 0.33 / 1.33s, not stuck at 0.75',
  formatTimeLabel(seekTimeFromFrac(0.25, DUR), DUR) === '0.33 / 1.33s');
check('clamp01: bounds + NaN-safe',
  clamp01(-1) === 0 && clamp01(2) === 1 && clamp01(0.5) === 0.5 && clamp01(NaN) === 0);

// Round-trip: slider -> time -> slider is the identity (knob follows time).
check('round-trip: frac -> time -> slider value is identity',
  [0, 0.25, 0.5, 0.75, 1].every((f) => sliderValueFromTime(seekTimeFromFrac(f, DUR), DUR) === Math.round(f * 100)));

// ---------- C. Phát resumes from the scrubbed position ----------
check('resolvePlayStartTime: pending seek of the SAME clip wins',
  near(resolvePlayStartTime({ clipId: 'basic_walk', pendingSeek: { clipId: 'basic_walk', time: 0.9975 } }), 0.9975));
check('resolvePlayStartTime: no pending seek -> 0 (fresh play restarts)',
  resolvePlayStartTime({ clipId: 'basic_walk', pendingSeek: null }) === 0);
check('resolvePlayStartTime: pending seek of ANOTHER clip is ignored (stale previewClipId case)',
  resolvePlayStartTime({ clipId: 'basic_walk', pendingSeek: { clipId: 'basic_attack', time: 0.5 } }) === 0);
check('resolvePlayStartTime: Home seek (0) -> 0, End seek -> duration',
  resolvePlayStartTime({ clipId: 'c', pendingSeek: { clipId: 'c', time: 0 } }) === 0
  && near(resolvePlayStartTime({ clipId: 'c', pendingSeek: { clipId: 'c', time: 1.33 } }), 1.33));

// ---------- D. Card status: "Đang chạy" while playing, else retarget status ----------
const res = (clipId) => RESULTS.find((r) => r.clipId === clipId);
check('clipCardStatus: playing clip -> playing (Đang chạy)',
  clipCardStatus({ clipId: 'basic_walk', playingClipId: 'basic_walk', isPlaying: true, result: res('basic_walk') }) === 'playing');
check('clipCardStatus: another clip keeps its retarget status while one plays',
  clipCardStatus({ clipId: 'basic_attack', playingClipId: 'basic_walk', isPlaying: true, result: res('basic_attack') }) === 'REVIEW'
  && clipCardStatus({ clipId: 'basic_wave', playingClipId: 'basic_walk', isPlaying: true, result: res('basic_wave') }) === 'FAIL');
check('clipCardStatus: stopped -> retarget status, never stuck on playing',
  clipCardStatus({ clipId: 'basic_walk', playingClipId: null, isPlaying: false, result: res('basic_walk') }) === 'Ready');
check('clipCardStatus: no result and not playing -> notRun (Chưa chạy)',
  clipCardStatus({ clipId: 'fresh_clip', playingClipId: null, isPlaying: false, result: undefined }) === 'notRun');
check('clipCardStatus: playingClipId mismatch is not playing even with isPlaying',
  clipCardStatus({ clipId: 'basic_walk', playingClipId: 'basic_attack', isPlaying: true, result: res('basic_walk') }) === 'Ready');

// ---------- E. User Stop bumps the play generation (no engine resurrect) ----------
// The Stop button calls bumpPlayGeneration(viewer._rbdPlayGen) so the
// deform guard's repairPlaybackWithEngine() replay gate (generation
// unchanged since the repair started) refuses to replay a clip the
// user just stopped. The engine's own internal stops never bump.
check('bumpPlayGeneration: 5 -> 6, 0 -> 1',
  bumpPlayGeneration(5) === 6 && bumpPlayGeneration(0) === 1);
check('bumpPlayGeneration: undefined / non-numeric guard starts at 1',
  bumpPlayGeneration(undefined) === 1 && bumpPlayGeneration(null) === 1 && bumpPlayGeneration('x') === 1);
check('bumpPlayGeneration: bumping changes the generation the repair gate compares',
  bumpPlayGeneration(5) !== 5);

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  module: 'js/review-scrub.js',
  pass, fail,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
