// state.js — workflow state machine (pure, no DOM, no THREE).
// 5 workflow steps (observed on 3DLabTools): Character, Rig, Animation, Retarget, Export.
// 7 phases in this clone: 1 Import, 2 Rig, 3 Mapping, 4 Animation packs,
// 5 Retarget, 6 Test Rig, 7 Export. Each step unlocks only when its gate passes.
export const STEPS = [
  { id: 'character', n: 1, vi: 'Nhân vật', en: 'Character', gate: 'characterLoaded' },
  { id: 'rig', n: 2, vi: 'Bộ xương', en: 'Rig', gate: 'rigUsable' },
  { id: 'animation', n: 3, vi: 'Hoạt ảnh', en: 'Animation', gate: 'clipSelected' },
  { id: 'retarget', n: 4, vi: 'Retarget', en: 'Retarget', gate: 'retargetDone' },
  { id: 'export', n: 5, vi: 'Xuất', en: 'Export', gate: 'hasAcceptedClip' },
];

export function freshState() {
  return {
    lang: 'vi',
    character: null, // {name,size,tris,verts,meshes,skinnedMeshes,bones:[names],height,bbox}
    rigUsable: false,
    rigStatus: 'NOT_LOADED', // NOT_LOADED | RIGGED_NEEDS_MAPPING | RIG_COMPLETE | NOT_USABLE
    rigProfile: null, // 'basic35' | 'standard64' | 'advanced133'
    generatedRig: null,
    rigOverlayOn: false, // "Bộ xương" button state: overlay (generated rig) + SkeletonHelper (imported rig) both follow this flag
    mapping: null, // {role: boneName|null, coverage, warnings[]}
    mappingComplete: false,
    packs: [],
    selectedPackId: null,
    selectedClipIds: new Set(),
    previewClipId: null,
    mocapClips: [], // imported real-mocap clips (js/mocap-import.js) — session-only, NOT cleared by resetForNewCharacter: the clips are source-agnostic (role-key tracks) and re-bind to the new character's mapping when rendered
    retargetResults: [], // {clipId, status:'Ready'|'REVIEW'|'FAIL', notes[]}
    deformationResults: [], // M4: {clipId, p95, max, passed, frame, amp} | {clipId, measured:false, reason} — peak-frame stretch of retargeted clips
    similarityResults: {}, // M6: clipId -> scoreVideoSimilarity result (or {status:'UNMEASURED', reason}) — depends on the CURRENT rig, so it is cleared when the rig changes
    appliedClipIds: new Set(),
    acceptedClipIds: new Set(),
    testRig: null, // {score, passed, tests[], issues}
    poseChecks: null, // {passed, total: 14, results[]} — H5, measured, not scored
    testRigUnmeasured: [], // fields measureTestRig could not measure (shown as "chưa đo được")
    testRigSkinSource: null, // 'real' | 'nearest-bone' | null
    rigAccepted: false, // skeleton accepted despite Test Rig < 70 ("Vẫn chấp nhận")
    autogen: null, // Auto Gen result (js/rig-autogen.js) — clone-only feature
    autogenOriginal: null, // rig before Auto Gen, for "Restore previous rig"
    rigAISkin: null, // RIG-AI region skin for a GENERATED rig ({skinJoints, skinWeights}) — the app's Test Rig uses it instead of nearest-bone skin; cleared when a new rig is generated
    autoRigBound: false, // Auto Rig bound REAL THREE bones (SkinnedMesh + Skeleton) — the skin is live, not a computed overlay; Test Rig then measures the real bound skin
    autoRigReport: null, // last Auto Rig pipeline report (per-step results + measurements)
    bindReport: null, // last standalone Bind report (per-step results + measurements; the Undo snapshot itself lives in app.js, not state)
    autoRigFinalized: false, // Calibrate Finalize (AccuRIG wizard) locked the rig
    exportManifest: null,
    stepStates: { character: 'pending', rig: 'pending', animation: 'pending', retarget: 'pending', export: 'pending' },
  };
}

export function gates(state) {
  return {
    characterLoaded: !!state.character,
    rigUsable: state.rigUsable === true,
    clipSelected: state.selectedClipIds.size > 0,
    retargetGenerated: state.retargetResults.length > 0,
    // Retarget is done ONLY after Apply — generating alone never completes
    // the step (round 3: fixes the round-2 debt where the gate followed
    // retargetGenerated and app.js had to correct the display).
    retargetDone: state.appliedClipIds.size > 0,
    hasAcceptedClip: state.acceptedClipIds.size > 0,
  };
}

// Recompute step states from gates. A step is 'done' when its gate passes,
// 'active' when it is the next unfinished step, else 'pending'.
// Export also needs a test-rig pass? No — export gate is only accepted clips,
// matching the observed tool (Test Rig is advisory in Validation tab).
export function computeSteps(state) {
  const g = gates(state);
  const out = {};
  let seenActive = false;
  for (const s of STEPS) {
    if (g[s.gate]) { out[s.id] = 'done'; continue; }
    if (!seenActive) { out[s.id] = 'active'; seenActive = true; }
    else out[s.id] = 'pending';
  }
  state.stepStates = out;
  return out;
}

export function nextStepLabel(state) {
  const g = gates(state);
  if (!g.characterLoaded) return 'character';
  if (!g.rigUsable) return 'rig';
  if (!g.clipSelected) return 'animation';
  if (!g.retargetDone) return 'retarget';
  if (!g.hasAcceptedClip) return 'retarget';
  return 'export';
}

// Importing a new character resets everything that depends on it.
export function resetForNewCharacter(state) {
  state.rigUsable = false;
  state.rigStatus = 'NOT_LOADED';
  state.rigProfile = null;
  state.generatedRig = null;
  state.rigOverlayOn = false;
  state.mapping = null;
  state.mappingComplete = false;
  state.selectedClipIds = new Set();
  state.previewClipId = null;
  state.retargetResults = [];
  state.deformationResults = [];
  state.similarityResults = {};
  state.appliedClipIds = new Set();
  state.acceptedClipIds = new Set();
  state.testRig = null;
  state.poseChecks = null;
  state.testRigUnmeasured = [];
  state.testRigSkinSource = null;
  state.rigAccepted = false;
  state.autogen = null;
  state.autogenOriginal = null;
  state.rigAISkin = null;
  state.autoRigBound = false;
  state.autoRigReport = null;
  state.bindReport = null;
  state.autoRigFinalized = false;
  state.exportManifest = null;
  // NOTE: state.mocapClips is NOT cleared here — the imported mocap library
  // lives for the whole session (page reload loses it); only the selection
  // and retarget results above are reset. Bindings are refreshed against
  // the new mapping when the library renders (app.js renderMocapLibrary).
  computeSteps(state);
  return state;
}

export function canEnterRetarget(state) {
  return gates(state).characterLoaded && gates(state).rigUsable;
}
