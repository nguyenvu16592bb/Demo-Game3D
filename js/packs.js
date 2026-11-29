// packs.js — animation pack data + PROCEDURAL clip generator (pure).
// Pack/clip names + durations are the exact observed data from
// 3dlabtools.com/vi/tools/animation. The clips themselves are PROCEDURAL
// (generated locally with sine-based keyframes, seamless loops) — the
// original source FBX files are NOT in this repo. Labelled honestly in UI.
import packsData from '../data/packs.json' with { type: 'json' };

export const PACKS = packsData.packs;
export const TOTAL_CLIPS = PACKS.reduce((n, p) => n + p.clips.length, 0);

export function getPack(packId) { return PACKS.find((p) => p.id === packId) || null; }
export function getClip(packId, clipId) {
  const pack = getPack(packId);
  return pack ? pack.clips.find((c) => c.id === clipId) || null : null;
}
export function searchClips(packId, query) {
  const pack = getPack(packId);
  if (!pack) return [];
  const q = (query || '').toLowerCase();
  return q ? pack.clips.filter((c) => c.name.toLowerCase().includes(q)) : pack.clips;
}

// Display label for a pack's source skeleton: sourced packs show their real
// joint count ("161 joints"); clone-original procedural packs have no source
// skeleton (sourceSkeletonJoints 0) and show "procedural" instead of "0 joints".
export function packJointsLabel(pack) {
  return (pack.sourceSkeletonJoints || 0) > 0 ? `${pack.sourceSkeletonJoints} joints` : 'procedural';
}

// Procedural clip: keyframes for a set of bones, sine-based so the loop seam
// is exact (value at t=duration equals value at t=0). FPS 24, values in
// degrees (rotation) — the viewer converts to radians.
export const KIND_TRACKS = {
  idle: [
    { bone: 'spine', axis: 'x', amp: 2.5, cycles: 1, phase: 0 },
    { bone: 'armL', axis: 'z', amp: 3, cycles: 1, phase: 0 },
    { bone: 'armR', axis: 'z', amp: 3, cycles: 1, phase: 0.5 },
    { bone: 'hips', axis: 'y', amp: 0.005, cycles: 1, phase: 0, unit: 'm' },
  ],
  walk: [
    { bone: 'legL', axis: 'x', amp: 28, cycles: 1, phase: 0 },
    { bone: 'legR', axis: 'x', amp: 28, cycles: 1, phase: 0.5 },
    { bone: 'armL', axis: 'x', amp: 22, cycles: 1, phase: 0.5 },
    { bone: 'armR', axis: 'x', amp: 22, cycles: 1, phase: 0 },
    { bone: 'hips', axis: 'y', amp: 0.03, cycles: 2, phase: 0, unit: 'm' },
  ],
  run: [
    { bone: 'legL', axis: 'x', amp: 45, cycles: 1, phase: 0 },
    { bone: 'legR', axis: 'x', amp: 45, cycles: 1, phase: 0.5 },
    { bone: 'armL', axis: 'x', amp: 38, cycles: 1, phase: 0.5 },
    { bone: 'armR', axis: 'x', amp: 38, cycles: 1, phase: 0 },
    { bone: 'hips', axis: 'y', amp: 0.06, cycles: 2, phase: 0, unit: 'm' },
    { bone: 'spine', axis: 'x', amp: 8, cycles: 1, phase: 0 },
  ],
  attack: [
    { bone: 'armR', axis: 'x', amp: 70, cycles: 1, phase: 0.25, ease: true },
    { bone: 'spine', axis: 'y', amp: 25, cycles: 1, phase: 0.25, ease: true },
    { bone: 'armL', axis: 'x', amp: 20, cycles: 1, phase: 0 },
  ],
  sit: [
    { bone: 'legL', axis: 'x', amp: 80, cycles: 0.5, phase: 0, ease: true },
    { bone: 'legR', axis: 'x', amp: 80, cycles: 0.5, phase: 0, ease: true },
    { bone: 'spine', axis: 'x', amp: 10, cycles: 0.5, phase: 0, ease: true },
    { bone: 'hips', axis: 'y', amp: -0.35, cycles: 0.5, phase: 0, unit: 'm', ease: true },
  ],
  wave: [
    { bone: 'armR', axis: 'z', amp: 120, cycles: 0.5, phase: 0, ease: true },
    { bone: 'armR', axis: 'x', amp: 15, cycles: 3, phase: 0 },
  ],
  bow: [
    { bone: 'spine', axis: 'x', amp: 30, cycles: 1, phase: 0, ease: true },
    { bone: 'head', axis: 'x', amp: 15, cycles: 1, phase: 0, ease: true },
  ],
  gesture: [
    { bone: 'armR', axis: 'x', amp: 25, cycles: 1, phase: 0, ease: true },
    { bone: 'head', axis: 'y', amp: 12, cycles: 1, phase: 0 },
  ],
  // Kinds from the re-verified Motifect list (2026-11-29 ~07:01). Simple
  // sine/ease tracks so each kind moves plausibly; still PROCEDURAL.
  daily: [
    { bone: 'armR', axis: 'x', amp: 30, cycles: 1, phase: 0, ease: true },
    { bone: 'armL', axis: 'x', amp: 15, cycles: 1, phase: 0.5, ease: true },
    { bone: 'spine', axis: 'x', amp: 8, cycles: 1, phase: 0 },
    { bone: 'head', axis: 'x', amp: 8, cycles: 1, phase: 0 },
  ],
  carry: [
    { bone: 'armL', axis: 'x', amp: 45, cycles: 0.5, phase: 0, ease: true },
    { bone: 'armR', axis: 'x', amp: 45, cycles: 0.5, phase: 0, ease: true },
    { bone: 'spine', axis: 'x', amp: 10, cycles: 1, phase: 0 },
    { bone: 'legL', axis: 'x', amp: 20, cycles: 1, phase: 0 },
    { bone: 'legR', axis: 'x', amp: 20, cycles: 1, phase: 0.5 },
  ],
  locomotion: [
    { bone: 'legL', axis: 'x', amp: 35, cycles: 1, phase: 0 },
    { bone: 'legR', axis: 'x', amp: 35, cycles: 1, phase: 0.5 },
    { bone: 'armL', axis: 'x', amp: 18, cycles: 1, phase: 0.5 },
    { bone: 'armR', axis: 'x', amp: 18, cycles: 1, phase: 0 },
    { bone: 'hips', axis: 'y', amp: 0.04, cycles: 2, phase: 0, unit: 'm' },
  ],
  getup: [
    { bone: 'hips', axis: 'y', amp: 0.3, cycles: 0.5, phase: 0, unit: 'm', ease: true },
    { bone: 'legL', axis: 'x', amp: 60, cycles: 0.5, phase: 0, ease: true },
    { bone: 'legR', axis: 'x', amp: 60, cycles: 0.5, phase: 0, ease: true },
    { bone: 'spine', axis: 'x', amp: 15, cycles: 0.5, phase: 0, ease: true },
  ],
  greeting: [
    { bone: 'armR', axis: 'z', amp: 60, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'x', amp: 12, cycles: 1, phase: 0, ease: true },
    { bone: 'head', axis: 'x', amp: 8, cycles: 1, phase: 0 },
  ],
  dance: [
    { bone: 'hips', axis: 'y', amp: 0.05, cycles: 2, phase: 0, unit: 'm' },
    { bone: 'armL', axis: 'z', amp: 40, cycles: 2, phase: 0 },
    { bone: 'armR', axis: 'z', amp: 40, cycles: 2, phase: 0.5 },
    { bone: 'legL', axis: 'x', amp: 20, cycles: 2, phase: 0 },
    { bone: 'legR', axis: 'x', amp: 20, cycles: 2, phase: 0.5 },
  ],
  jump: [
    { bone: 'hips', axis: 'y', amp: 0.25, cycles: 1, phase: 0, unit: 'm', ease: true },
    { bone: 'legL', axis: 'x', amp: 40, cycles: 1, phase: 0, ease: true },
    { bone: 'legR', axis: 'x', amp: 40, cycles: 1, phase: 0, ease: true },
  ],
  fall: [
    { bone: 'hips', axis: 'y', amp: -0.45, cycles: 0.5, phase: 0, unit: 'm', ease: true },
    { bone: 'spine', axis: 'x', amp: 35, cycles: 0.5, phase: 0, ease: true },
    { bone: 'legL', axis: 'x', amp: 50, cycles: 0.5, phase: 0, ease: true },
  ],
  // Kinds for the three clone-original 12-clip packs (2026-11-29):
  // basic-states-12 / combat-12 / wuxia-12. Each kind moves a different
  // bone/axis/amp combination (no copy-paste renames); sine tracks use
  // integer cycles so the loop is naturally seamless, ease tracks are
  // 0 -> amp -> 0 bumps. Still PROCEDURAL, like every other kind here.
  // --- basic states ---
  slash: [ // diagonal sword slash, right arm across the body
    { bone: 'armR', axis: 'x', amp: 75, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'y', amp: 30, cycles: 1, phase: 0, ease: true },
    { bone: 'armR', axis: 'z', amp: 20, cycles: 1, phase: 0 },
  ],
  thrust: [ // straight forward thrust, hips dip into it
    { bone: 'armR', axis: 'x', amp: 55, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'x', amp: 12, cycles: 1, phase: 0, ease: true },
    { bone: 'hips', axis: 'y', amp: -0.05, cycles: 1, phase: 0, unit: 'm', ease: true },
    { bone: 'armL', axis: 'x', amp: -15, cycles: 1, phase: 0, ease: true },
  ],
  jab: [ // quick short jab — smaller + faster-feeling than thrust
    { bone: 'armR', axis: 'x', amp: 40, cycles: 1, phase: 0, ease: true },
    { bone: 'armR', axis: 'z', amp: 10, cycles: 2, phase: 0 },
    { bone: 'spine', axis: 'y', amp: 10, cycles: 1, phase: 0, ease: true },
  ],
  cross: [ // rear-hand cross punch across the body
    { bone: 'armR', axis: 'x', amp: 60, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'y', amp: 35, cycles: 1, phase: 0, ease: true },
    { bone: 'hips', axis: 'y', amp: -0.03, cycles: 1, phase: 0, unit: 'm', ease: true },
    { bone: 'head', axis: 'y', amp: 10, cycles: 1, phase: 0 },
  ],
  combo: [ // Hook + Uppercut in sequence — two alternating arm swings
    { bone: 'armR', axis: 'x', amp: 70, cycles: 2, phase: 0 },
    { bone: 'armL', axis: 'x', amp: 50, cycles: 2, phase: 0.5 },
    { bone: 'spine', axis: 'y', amp: 25, cycles: 2, phase: 0 },
    { bone: 'hips', axis: 'y', amp: 0.04, cycles: 2, phase: 0, unit: 'm' },
  ],
  // --- combat ---
  block: [ // both forearms up across the body, slight crouch
    { bone: 'armL', axis: 'z', amp: 70, cycles: 1, phase: 0, ease: true },
    { bone: 'armR', axis: 'z', amp: 70, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'x', amp: 8, cycles: 1, phase: 0, ease: true },
    { bone: 'hips', axis: 'y', amp: -0.04, cycles: 1, phase: 0, unit: 'm', ease: true },
  ],
  parry: [ // deflect to the side with the right forearm
    { bone: 'armR', axis: 'z', amp: 55, cycles: 1, phase: 0, ease: true },
    { bone: 'armR', axis: 'x', amp: 25, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'y', amp: 20, cycles: 1, phase: 0, ease: true },
    { bone: 'head', axis: 'y', amp: 12, cycles: 1, phase: 0 },
  ],
  dodge: [ // dodge roll — tuck low, both knees up
    { bone: 'hips', axis: 'y', amp: -0.15, cycles: 1, phase: 0, unit: 'm', ease: true },
    { bone: 'spine', axis: 'x', amp: 45, cycles: 1, phase: 0, ease: true },
    { bone: 'legL', axis: 'x', amp: 60, cycles: 1, phase: 0, ease: true },
    { bone: 'legR', axis: 'x', amp: 60, cycles: 1, phase: 0, ease: true },
    { bone: 'head', axis: 'x', amp: 20, cycles: 1, phase: 0, ease: true },
  ],
  kick: [ // front kick, right leg, hips rise
    { bone: 'legR', axis: 'x', amp: 65, cycles: 1, phase: 0, ease: true },
    { bone: 'hips', axis: 'y', amp: 0.08, cycles: 1, phase: 0, unit: 'm', ease: true },
    { bone: 'spine', axis: 'x', amp: -10, cycles: 1, phase: 0, ease: true },
    { bone: 'armL', axis: 'x', amp: 30, cycles: 1, phase: 0, ease: true },
  ],
  uppercut: [ // rising punch from below
    { bone: 'armR', axis: 'x', amp: 65, cycles: 1, phase: 0, ease: true },
    { bone: 'hips', axis: 'y', amp: 0.06, cycles: 1, phase: 0, unit: 'm', ease: true },
    { bone: 'spine', axis: 'x', amp: -12, cycles: 1, phase: 0, ease: true },
    { bone: 'armL', axis: 'z', amp: 20, cycles: 1, phase: 0 },
  ],
  hook: [ // horizontal hook punch
    { bone: 'armR', axis: 'z', amp: 55, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'y', amp: 40, cycles: 1, phase: 0, ease: true },
    { bone: 'hips', axis: 'y', amp: -0.02, cycles: 1, phase: 0, unit: 'm', ease: true },
    { bone: 'head', axis: 'y', amp: 15, cycles: 1, phase: 0 },
  ],
  spin: [ // 360° spin attack — full torso twist, both arms out
    { bone: 'spine', axis: 'y', amp: 70, cycles: 1, phase: 0 },
    { bone: 'armR', axis: 'z', amp: 60, cycles: 1, phase: 0 },
    { bone: 'armL', axis: 'z', amp: 60, cycles: 1, phase: 0.5 },
    { bone: 'hips', axis: 'y', amp: 0.03, cycles: 2, phase: 0, unit: 'm' },
  ],
  slam: [ // overhead power slam, both arms down together
    { bone: 'armR', axis: 'x', amp: 80, cycles: 1, phase: 0, ease: true },
    { bone: 'armL', axis: 'x', amp: 80, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'x', amp: 25, cycles: 1, phase: 0, ease: true },
    { bone: 'hips', axis: 'y', amp: -0.08, cycles: 1, phase: 0, unit: 'm', ease: true },
  ],
  lunge: [ // deep lunge thrust — front knee bent, back leg extended
    { bone: 'legL', axis: 'x', amp: 55, cycles: 1, phase: 0, ease: true },
    { bone: 'legR', axis: 'x', amp: -25, cycles: 1, phase: 0, ease: true },
    { bone: 'hips', axis: 'y', amp: -0.1, cycles: 1, phase: 0, unit: 'm', ease: true },
    { bone: 'armR', axis: 'x', amp: 60, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'x', amp: 15, cycles: 1, phase: 0, ease: true },
  ],
  counter: [ // slip sideways, then a straight counter punch
    { bone: 'spine', axis: 'y', amp: -25, cycles: 1, phase: 0, ease: true },
    { bone: 'armR', axis: 'x', amp: 70, cycles: 1, phase: 0, ease: true },
    { bone: 'legR', axis: 'x', amp: 20, cycles: 1, phase: 0, ease: true },
    { bone: 'head', axis: 'y', amp: -15, cycles: 1, phase: 0 },
  ],
  finisher: [ // big finishing flurry — both arms + torso, 2 cycles
    { bone: 'armR', axis: 'x', amp: 75, cycles: 2, phase: 0 },
    { bone: 'armL', axis: 'x', amp: 60, cycles: 2, phase: 0.5 },
    { bone: 'spine', axis: 'y', amp: 30, cycles: 2, phase: 0 },
    { bone: 'hips', axis: 'y', amp: 0.05, cycles: 2, phase: 0, unit: 'm' },
    { bone: 'legL', axis: 'x', amp: 25, cycles: 2, phase: 0 },
  ],
  // --- wuxia ---
  'staff-spin': [ // staff spinning overhead — both arms circling
    { bone: 'armR', axis: 'z', amp: 90, cycles: 2, phase: 0 },
    { bone: 'armL', axis: 'z', amp: 90, cycles: 2, phase: 0.5 },
    { bone: 'spine', axis: 'y', amp: 20, cycles: 2, phase: 0 },
    { bone: 'hips', axis: 'y', amp: 0.02, cycles: 2, phase: 0, unit: 'm' },
  ],
  'staff-sweep': [ // low staff sweep — bend low, legs wide
    { bone: 'armR', axis: 'x', amp: 50, cycles: 1, phase: 0, ease: true },
    { bone: 'armL', axis: 'x', amp: 50, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'x', amp: 30, cycles: 1, phase: 0, ease: true },
    { bone: 'legL', axis: 'x', amp: 45, cycles: 1, phase: 0, ease: true },
    { bone: 'legR', axis: 'x', amp: -30, cycles: 1, phase: 0, ease: true },
    { bone: 'hips', axis: 'y', amp: -0.12, cycles: 1, phase: 0, unit: 'm', ease: true },
  ],
  'sword-draw': [ // draw the sword from the hip, across the body
    { bone: 'armR', axis: 'x', amp: 45, cycles: 1, phase: 0, ease: true },
    { bone: 'armR', axis: 'z', amp: 60, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'y', amp: 25, cycles: 1, phase: 0, ease: true },
    { bone: 'head', axis: 'y', amp: 10, cycles: 1, phase: 0 },
    { bone: 'hips', axis: 'y', amp: -0.02, cycles: 1, phase: 0, unit: 'm', ease: true },
  ],
  'flying-kick': [ // jump kick — big hips rise, right leg out
    { bone: 'hips', axis: 'y', amp: 0.3, cycles: 1, phase: 0, unit: 'm', ease: true },
    { bone: 'legR', axis: 'x', amp: 70, cycles: 1, phase: 0, ease: true },
    { bone: 'legL', axis: 'x', amp: 30, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'x', amp: -15, cycles: 1, phase: 0, ease: true },
    { bone: 'armR', axis: 'z', amp: 40, cycles: 1, phase: 0 },
  ],
  palm: [ // open-palm strike, short and direct
    { bone: 'armR', axis: 'x', amp: 50, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'y', amp: 18, cycles: 1, phase: 0, ease: true },
    { bone: 'hips', axis: 'y', amp: -0.03, cycles: 1, phase: 0, unit: 'm', ease: true },
    { bone: 'armL', axis: 'x', amp: -20, cycles: 1, phase: 0, ease: true },
  ],
  qigong: [ // slow breathing stance — tiny slow sways
    { bone: 'spine', axis: 'x', amp: 6, cycles: 1, phase: 0 },
    { bone: 'armL', axis: 'z', amp: 25, cycles: 1, phase: 0 },
    { bone: 'armR', axis: 'z', amp: 25, cycles: 1, phase: 0.5 },
    { bone: 'hips', axis: 'y', amp: 0.02, cycles: 1, phase: 0, unit: 'm' },
    { bone: 'head', axis: 'x', amp: 5, cycles: 1, phase: 0 },
  ],
  drunken: [ // drunken swaying step — off-beat arms and legs
    { bone: 'spine', axis: 'y', amp: 20, cycles: 2, phase: 0 },
    { bone: 'hips', axis: 'y', amp: 0.04, cycles: 2, phase: 0, unit: 'm' },
    { bone: 'legL', axis: 'x', amp: 30, cycles: 1, phase: 0.25 },
    { bone: 'legR', axis: 'x', amp: 30, cycles: 1, phase: 0.75 },
    { bone: 'armL', axis: 'z', amp: 35, cycles: 2, phase: 0 },
    { bone: 'armR', axis: 'z', amp: 35, cycles: 2, phase: 0.5 },
  ],
  crane: [ // crane stance — right knee raised, arms like wings
    { bone: 'legR', axis: 'x', amp: 70, cycles: 1, phase: 0 },
    { bone: 'armL', axis: 'z', amp: 50, cycles: 1, phase: 0 },
    { bone: 'armR', axis: 'z', amp: 50, cycles: 1, phase: 0.5 },
    { bone: 'spine', axis: 'x', amp: 8, cycles: 1, phase: 0 },
    { bone: 'hips', axis: 'y', amp: 0.03, cycles: 1, phase: 0, unit: 'm' },
  ],
  tiger: [ // tiger claw double swipe
    { bone: 'armR', axis: 'x', amp: 60, cycles: 1, phase: 0, ease: true },
    { bone: 'armL', axis: 'x', amp: 60, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'x', amp: 20, cycles: 1, phase: 0, ease: true },
    { bone: 'head', axis: 'x', amp: 12, cycles: 1, phase: 0, ease: true },
    { bone: 'legL', axis: 'x', amp: 25, cycles: 1, phase: 0, ease: true },
  ],
  whip: [ // roundhouse whip kick
    { bone: 'legR', axis: 'x', amp: 55, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'y', amp: 30, cycles: 1, phase: 0, ease: true },
    { bone: 'hips', axis: 'y', amp: 0.05, cycles: 1, phase: 0, unit: 'm', ease: true },
    { bone: 'armR', axis: 'z', amp: 45, cycles: 1, phase: 0 },
  ],
  meditate: [ // seated meditation — barely moves, slow breath
    { bone: 'spine', axis: 'x', amp: 4, cycles: 1, phase: 0 },
    { bone: 'hips', axis: 'y', amp: 0.01, cycles: 1, phase: 0, unit: 'm' },
    { bone: 'armL', axis: 'z', amp: 15, cycles: 1, phase: 0 },
    { bone: 'armR', axis: 'z', amp: 15, cycles: 1, phase: 0.5 },
    { bone: 'head', axis: 'x', amp: 4, cycles: 1, phase: 0 },
  ],
  salute: [ // martial salute — fist and palm together, small bow
    { bone: 'armR', axis: 'z', amp: 45, cycles: 1, phase: 0, ease: true },
    { bone: 'armL', axis: 'z', amp: 45, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'x', amp: 18, cycles: 1, phase: 0, ease: true },
    { bone: 'head', axis: 'x', amp: 10, cycles: 1, phase: 0, ease: true },
  ],
};

export function generateProceduralClip(clip) {
  const tracks = KIND_TRACKS[clip.kind] || KIND_TRACKS.idle;
  const fps = 24;
  const frames = Math.max(2, Math.round(clip.duration * fps));
  const out = tracks.map((t) => {
    const times = [], values = [];
    for (let f = 0; f <= frames; f++) {
      const u = f / frames; // 0..1, u=1 is the seam (= u=0)
      const ang = 2 * Math.PI * t.cycles * u + t.phase * 2 * Math.PI;
      // ease tracks: smooth 0 -> amp -> 0 bump (seamless); others: sine.
      const v = t.ease ? t.amp * (1 - Math.cos(2 * Math.PI * u)) / 2 : Math.sin(ang) * t.amp;
      times.push(u * clip.duration);
      values.push(v);
    }
    // Force exact seam: last value = first value.
    values[values.length - 1] = values[0];
    return { bone: t.bone, axis: t.axis, unit: t.unit || 'deg', times, values };
  });
  return { id: clip.id, name: clip.name, duration: clip.duration, kind: clip.kind,
    fps, frames, procedural: true, tracks: out };
}

// Seam error: max |last - first| across tracks (must be 0).
export function clipSeamError(procClip) {
  return Math.max(...procClip.tracks.map((t) => Math.abs(t.values[t.values.length - 1] - t.values[0])));
}
