// export-optimizer-autoclaw.js — AutoClaw loop: đo → tối ưu → đo lại →
// rollback bước rớt cổng. Pure (no DOM, no three.js, no network).
// Runs under plain Node (test/test-export-optimizer-autoclaw.js) and in
// the browser (builder 2's tools/export-optimizer.html).
//
// REUSE BY IMPORT (not rewritten):
// - js/export-optimizer-core.js — removeConstantTracks / reduceKeyframes /
//   resampleClip / quantizeClip / measureClipQuality / estimateClipBytes.
// - js/lod.js — decimate() + estimateGLBSize() + measureLODDeviation()
//   for the optional mesh step.
// - js/glb-optimizer-app.js — dedupePositions() / reductionPercent() for
//   the optional mesh-dedupe step.
// - js/fbx-optimizer-app.js — solveKeepRatio() to derive the mesh keep
//   ratio from a size target instead of hand-picking a %.
//
// HONEST LIMITS (same as core, plus):
// - No Draco/meshopt encoder in the browser; the browser does NOT export
//   FBX directly (FBX via a Blender script — builder 3). This loop
//   optimizes CLIP + optional MESH data in memory; the writer decides the
//   final container bytes, so "bytes saved" for quantization is an
//   ESTIMATE until a real writer re-encodes it.
// - A step is NEVER reported as "giữ nguyên chất lượng" unless the
//   MEASURED numbers pass the gates. A step that fails a gate is ROLLED
//   BACK (clips restored to before that step), the rollback + reason are
//   logged, and the verdict says so plainly.
// - Wrist travel is measured only when a skeleton + wrist nodes are
//   supplied; without them the wrist gate is SKIPPED and the report says
//   so (it is never silently claimed as passed).

import {
  DEFAULT_GATES, cloneClips, estimateClipBytes, estimateClipsBytes,
  removeConstantTracks, reduceKeyframes, resampleClip, quantizeClip,
  measureClipQuality,
} from './export-optimizer-core.js';
import { decimate, estimateGLBSize, measureLODDeviation } from './lod.js';
import { dedupePositions, reductionPercent } from './glb-optimizer-app.js';
import { solveKeepRatio } from './fbx-optimizer-app.js';

export { DEFAULT_GATES, decimate, estimateGLBSize, dedupePositions, reductionPercent, solveKeepRatio };

export const DEFAULT_STEPS = [
  { id: 'constant', label: 'Bỏ track hằng (không đổi)' },
  { id: 'reduce', label: 'Giảm keyframe (giới hạn sai số)', params: { maxAngleErrDeg: 0.5, maxPosErrMm: 1 } },
  { id: 'resample', label: 'Resample về fps thấp hơn', params: { fps: 24 } },
  { id: 'quantize', label: 'Lượng tử hóa keyframe', params: { mode: 'float16' } },
];

// Check one measured quality object against the gates. Returns
// { pass, failures: [reason, ...], wristChecked } — wristChecked is false
// when wrist travel could not be measured (no skeleton), so the caller
// can report the gate as SKIPPED, never as passed.
export function checkGates(quality, gates = {}) {
  const g = { ...DEFAULT_GATES, ...gates };
  const failures = [];
  if (quality.maxAngleErrDeg > g.maxAngleErrDeg) {
    failures.push(`lệch góc tối đa ${quality.maxAngleErrDeg.toFixed(4)}° > ${g.maxAngleErrDeg}°`);
  }
  if (quality.maxPosErrMm > g.maxPosErrMm) {
    failures.push(`lệch vị trí tối đa ${quality.maxPosErrMm.toFixed(4)} mm > ${g.maxPosErrMm} mm`);
  }
  let wristChecked = false;
  if (quality.wristMeasured && quality.wristTravelKeptPct !== null) {
    wristChecked = true;
    if (quality.wristTravelKeptPct < g.minWristTravelKeptPct) {
      failures.push(`quãng cổ tay giữ ${quality.wristTravelKeptPct.toFixed(2)}% < ${g.minWristTravelKeptPct}%`);
    }
  }
  return { pass: failures.length === 0, failures, wristChecked, gates: g };
}

function clipSetBytes(clips) { return estimateClipsBytes(clips); }

// Apply ONE built-in clip step to a clip list. Returns
// { clips, detail, skipped?, skipReason? } — detail carries the step's own
// measured numbers (removed channels, keys removed, quantization error...).
function applyClipStep(step, clips, opts) {
  const params = step.params || {};
  if (step.id === 'constant') {
    let removedTotal = 0, bytesSaved = 0, bakeableTotal = 0, bytesBakeable = 0;
    const removedDecl = [];
    const out = clips.map((c) => {
      const r = removeConstantTracks(c, params.epsilon ?? 1e-6);
      removedTotal += r.removedCount;
      bytesSaved += r.bytesSaved;
      bakeableTotal += r.bakeableCount;
      bytesBakeable += r.bytesBakeable;
      for (const t of r.removedChannels) removedDecl.push({ clip: c.name, node: t.node, path: t.path });
      return r.clip;
    });
    return { clips: out, detail: { removedChannels: removedTotal, bytesSaved, removedDecl, bakeableChannels: bakeableTotal, bytesBakeable } };
  }
  if (step.id === 'reduce') {
    let removedKeys = 0, bytesSaved = 0, maxAngle = 0, maxPos = 0;
    const out = clips.map((c) => {
      const r = reduceKeyframes(c, params);
      removedKeys += r.removedKeys;
      bytesSaved += r.bytesSaved;
      maxAngle = Math.max(maxAngle, r.maxAngleErrDeg);
      maxPos = Math.max(maxPos, r.maxPosErrMm);
      return r.clip;
    });
    return { clips: out, detail: { removedKeys, bytesSaved, maxAngleErrDeg: maxAngle, maxPosErrMm: maxPos } };
  }
  if (step.id === 'resample') {
    let applied = 0, skipped = 0, bytesSaved = 0, maxAngle = 0, maxPos = 0;
    const out = clips.map((c) => {
      const r = resampleClip(c, params.fps ?? 24, params);
      if (r.applied) { applied++; bytesSaved += r.bytesSaved || 0; }
      else skipped++;
      maxAngle = Math.max(maxAngle, r.maxAngleErrDeg || 0);
      maxPos = Math.max(maxPos, r.maxPosErrMm || 0);
      return r.clip;
    });
    return { clips: out, detail: { appliedClips: applied, skippedClips: skipped, bytesSaved, maxAngleErrDeg: maxAngle, maxPosErrMm: maxPos } };
  }
  if (step.id === 'quantize') {
    let bytesSaved = 0, maxAngle = 0, maxPos = 0;
    const out = clips.map((c) => {
      const r = quantizeClip(c, params.mode || 'float16');
      bytesSaved += r.bytesSaved;
      maxAngle = Math.max(maxAngle, r.maxAngleErrDeg);
      maxPos = Math.max(maxPos, r.maxPosErrMm);
      return r.clip;
    });
    return { clips: out, detail: { mode: params.mode || 'float16', bytesSaved, bytesSavedEstimated: true, maxAngleErrDeg: maxAngle, maxPosErrMm: maxPos } };
  }
  return { clips, skipped: true, skipReason: `bước '${step.id}' không có trong danh sách bước lõi — cần hooks.${step.id}()` };
}

// Measure the whole clip set against the ORIGINAL set (per clip, worst
// across clips). Constant tracks removed by earlier steps are declared so
// measureClipQuality() does not count their absence as error.
function measureSet(originalClips, currentClips, skeleton, wristNodes, removedDecl) {
  let worst = null;
  const perClip = [];
  for (let i = 0; i < originalClips.length; i++) {
    const q = measureClipQuality(originalClips[i], currentClips[i] || { name: originalClips[i].name, duration: 0, tracks: [] },
      { skeleton, wristNodes, removedConstantTracks: (removedDecl || []).filter((d) => d.clip === originalClips[i].name) });
    perClip.push({ clip: originalClips[i].name, ...q });
    if (!worst || q.maxAngleErrDeg > worst.maxAngleErrDeg || q.maxPosErrMm > worst.maxPosErrMm) worst = q;
  }
  if (!worst) return { maxAngleErrDeg: 0, meanAngleErrDeg: 0, maxPosErrMm: 0, meanPosErrMm: 0, wristMeasured: false, wristTravelKeptPct: null, perClip };
  // Wrist kept %: worst (lowest) across clips that measured it.
  const measured = perClip.filter((p) => p.wristMeasured && p.wristTravelKeptPct !== null);
  const wristKept = measured.length ? Math.min(...measured.map((p) => p.wristTravelKeptPct)) : null;
  return { ...worst, wristMeasured: measured.length > 0, wristTravelKeptPct: wristKept, perClip };
}

// optimizeWithGates(data, steps, gates, hooks)
//   data: { clips, skeleton?, wristNodes?, mesh?, totalBytes? }
//     mesh (optional): { positions, indices, attributes?, triangles, vertices,
//       hasNormals, hasUVs, hasSkin } — decimated by the 'mesh' step.
//   steps: [{ id, params }] — default DEFAULT_STEPS. Built-in clip ids:
//     'constant' | 'reduce' | 'resample' | 'quantize'; mesh ids:
//     'mesh-dedupe' (dedupePositions) | 'mesh' (decimate, params.keep or
//     params.targetBytes via solveKeepRatio). Any other id is delegated
//     to hooks[id](data, step) and must return { data, detail } or
//     { skipped: true, skipReason }.
//   gates: { maxAngleErrDeg, maxPosErrMm, minWristTravelKeptPct }.
//   hooks: { [stepId]: (data, step) => ({ data, detail } | { skipped, skipReason }) }
// Returns { clips, mesh, report } — report.steps[] each has
// { id, label, status: 'pass'|'rollback'|'skipped', bytesBefore, bytesAfter,
//   bytesSaved, maxAngleErrDeg, maxPosErrMm, wristTravelKeptPct, reason }.
// A 'rollback' step's bytes are restored to before that step; the report
// never claims quality was preserved when the numbers say otherwise.
export function optimizeWithGates(data, steps = DEFAULT_STEPS, gates = {}, hooks = {}) {
  const g = { ...DEFAULT_GATES, ...gates };
  const originalClips = cloneClips(data.clips || []);
  const skeleton = data.skeleton || null;
  const wristNodes = data.wristNodes || (skeleton ? skeleton.wristNodes : null);
  let currentClips = cloneClips(originalClips);
  let currentMesh = data.mesh ? { ...data.mesh } : null;
  // Mesh bytes baseline: estimate once so before/after bytes are comparable
  // (a mesh step must not look like it ADDS bytes by first estimating).
  if (currentMesh && currentMesh.estimatedBytes === undefined) {
    currentMesh.estimatedBytes = estimateGLBSize({ triangles: currentMesh.triangles || 0, vertices: currentMesh.vertices || 0, hasNormals: currentMesh.hasNormals !== false, hasUVs: currentMesh.hasUVs !== false, hasSkin: !!currentMesh.hasSkin });
  }
  const removedDecl = []; // constant tracks removed so far (declared to the measurer)
  const stepReports = [];
  const totalBytesBefore = (data.totalBytes ?? null) !== null
    ? data.totalBytes
    : clipSetBytes(originalClips) + (currentMesh ? estimateGLBSize({ triangles: currentMesh.triangles || 0, vertices: currentMesh.vertices || 0, hasNormals: currentMesh.hasNormals !== false, hasUVs: currentMesh.hasUVs !== false, hasSkin: !!currentMesh.hasSkin }) : 0);

  for (const step of steps || []) {
    const label = step.label || step.id;
    const bytesBefore = clipSetBytes(currentClips)
      + (currentMesh && currentMesh.estimatedBytes !== undefined ? currentMesh.estimatedBytes : 0);
    const snapshotClips = cloneClips(currentClips);
    const snapshotMesh = currentMesh ? { ...currentMesh, positions: currentMesh.positions?.slice?.() ?? currentMesh.positions, indices: currentMesh.indices?.slice?.() ?? currentMesh.indices } : null;
    const snapshotDeclLen = removedDecl.length;
    let result, meshDeviation = null;

    try {
      if (['constant', 'reduce', 'resample', 'quantize'].includes(step.id)) {
        result = applyClipStep(step, currentClips, { skeleton });
        if (result.detail && result.detail.removedDecl) removedDecl.push(...result.detail.removedDecl);
        currentClips = result.clips;
      } else if (step.id === 'mesh-dedupe' && currentMesh) {
        const dd = dedupePositions(currentMesh.positions, currentMesh.indices, { attributes: currentMesh.attributes || {} });
        currentMesh = { ...currentMesh, positions: dd.positions, indices: dd.indices, vertices: dd.vertices, triangles: Math.floor(dd.indices.length / 3), estimatedBytes: estimateGLBSize({ triangles: Math.floor(dd.indices.length / 3), vertices: dd.vertices, hasNormals: currentMesh.hasNormals !== false, hasUVs: currentMesh.hasUVs !== false, hasSkin: !!currentMesh.hasSkin }) };
        result = { detail: { removedVertices: dd.removedVertices, bytesSaved: bytesBefore - (clipSetBytes(currentClips) + currentMesh.estimatedBytes) } };
      } else if (step.id === 'mesh' && currentMesh) {
        let keep = step.params?.keep;
        if (keep === undefined && step.params?.targetBytes !== undefined) {
          const estGeo = estimateGLBSize({ triangles: currentMesh.triangles || 0, vertices: currentMesh.vertices || 0, hasNormals: currentMesh.hasNormals !== false, hasUVs: currentMesh.hasUVs !== false, hasSkin: !!currentMesh.hasSkin });
          keep = solveKeepRatio({ estGeoBytes: estGeo, estTexBytes: step.params?.estTexBytes || 0, targetBytes: step.params.targetBytes }).keep;
        }
        keep = Math.min(1, Math.max(0.05, keep ?? 0.5));
        const d = decimate(currentMesh.positions, currentMesh.indices, Math.max(4, Math.round((currentMesh.triangles || 0) * keep)), { attributes: currentMesh.attributes || {} });
        meshDeviation = measureLODDeviation(currentMesh.positions, currentMesh.indices, d.positions, d.indices, step.params?.height || 1);
        currentMesh = { ...currentMesh, positions: d.positions, indices: d.indices, vertices: d.vertices, triangles: d.triangles, estimatedBytes: estimateGLBSize({ triangles: d.triangles, vertices: d.vertices, hasNormals: currentMesh.hasNormals !== false, hasUVs: currentMesh.hasUVs !== false, hasSkin: !!currentMesh.hasSkin }) };
        result = { detail: { keep, trianglesBefore: snapshotMesh.triangles, trianglesAfter: d.triangles, deviation: meshDeviation } };
      } else if (hooks[step.id]) {
        const r = hooks[step.id]({ clips: currentClips, mesh: currentMesh, skeleton }, step);
        if (r && r.skipped) {
          stepReports.push({ id: step.id, label, status: 'skipped', bytesBefore, bytesAfter: bytesBefore, bytesSaved: 0, reason: r.skipReason || 'hook báo skip' });
          continue;
        }
        if (r && r.data) {
          if (r.data.clips) currentClips = r.data.clips;
          if (r.data.mesh) currentMesh = r.data.mesh;
        }
        result = { detail: (r && r.detail) || {} };
      } else {
        stepReports.push({ id: step.id, label, status: 'skipped', bytesBefore, bytesAfter: bytesBefore, bytesSaved: 0,
          reason: currentMesh ? `không có bước '${step.id}' và không có hooks.${step.id}()` : `bước '${step.id}' cần mesh/texture (không có dữ liệu mesh trong data) — cần callback từ app trình duyệt` });
        continue;
      }
    } catch (e) {
      currentClips = snapshotClips;
      currentMesh = snapshotMesh;
      removedDecl.length = snapshotDeclLen;
      stepReports.push({ id: step.id, label, status: 'rollback', bytesBefore, bytesAfter: bytesBefore, bytesSaved: 0,
        maxAngleErrDeg: null, maxPosErrMm: null, wristTravelKeptPct: null, reason: `bước lỗi, đã rollback: ${e?.message || e}` });
      continue;
    }

    // ĐO LẠI sau mỗi bước, so với GỐC (không phải so với bước trước).
    const quality = measureSet(originalClips, currentClips, skeleton, wristNodes, removedDecl);
    const check = checkGates(quality, g);
    const bytesAfter = clipSetBytes(currentClips)
      + (currentMesh && currentMesh.estimatedBytes !== undefined ? currentMesh.estimatedBytes : 0);
    const meshFailed = meshDeviation && meshDeviation.validation === 'fail';
    if (!check.pass || meshFailed) {
      const reasons = [...check.failures];
      if (meshFailed) reasons.push(`lệch hình mesh vượt ngưỡng (mean ${meshDeviation.meanPct.toFixed(3)}%, p95 ${meshDeviation.p95Pct.toFixed(3)}%)`);
      currentClips = snapshotClips;
      currentMesh = snapshotMesh;
      removedDecl.length = snapshotDeclLen;
      stepReports.push({ id: step.id, label, status: 'rollback', bytesBefore, bytesAfter: bytesBefore, bytesSaved: 0,
        maxAngleErrDeg: quality.maxAngleErrDeg, maxPosErrMm: quality.maxPosErrMm,
        wristTravelKeptPct: quality.wristTravelKeptPct, wristChecked: check.wristChecked,
        reason: `rớt cổng: ${reasons.join('; ')} — đã khôi phục dữ liệu trước bước này`,
        detail: result.detail || {} });
    } else {
      stepReports.push({ id: step.id, label, status: 'pass', bytesBefore, bytesAfter,
        bytesSaved: bytesBefore - bytesAfter,
        maxAngleErrDeg: quality.maxAngleErrDeg, maxPosErrMm: quality.maxPosErrMm,
        wristTravelKeptPct: quality.wristTravelKeptPct, wristChecked: check.wristChecked,
        reason: check.wristChecked ? '' : 'cổng cổ tay bỏ qua (không có skeleton/cổ tay để đo)',
        detail: result.detail || {} });
    }
  }

  const finalQuality = measureSet(originalClips, currentClips, skeleton, wristNodes, removedDecl);
  const finalCheck = checkGates(finalQuality, g);
  const totalBytesAfter = clipSetBytes(currentClips)
    + (currentMesh && currentMesh.estimatedBytes !== undefined ? currentMesh.estimatedBytes : 0);
  const rolledBack = stepReports.filter((s) => s.status === 'rollback');
  const verdict = !finalCheck.pass
    ? `KHÔNG ĐẠT cổng chất lượng (góc tối đa ${finalQuality.maxAngleErrDeg.toFixed(4)}°, vị trí tối đa ${finalQuality.maxPosErrMm.toFixed(4)} mm) — kết quả trả về KHÔNG giữ nguyên chất lượng như gốc.`
    : rolledBack.length
      ? `Giữ chất lượng trong cổng (góc tối đa ${finalQuality.maxAngleErrDeg.toFixed(4)}° ≤ ${g.maxAngleErrDeg}°, vị trí tối đa ${finalQuality.maxPosErrMm.toFixed(4)} mm ≤ ${g.maxPosErrMm} mm${finalCheck.wristChecked ? `, cổ tay giữ ${finalQuality.wristTravelKeptPct.toFixed(2)}%` : ', cổ tay KHÔNG đo được (không có skeleton)'}) — nhưng ${rolledBack.length} bước đã rollback: ${rolledBack.map((s) => s.id).join(', ')}.`
      : `Giữ chất lượng trong cổng (góc tối đa ${finalQuality.maxAngleErrDeg.toFixed(4)}° ≤ ${g.maxAngleErrDeg}°, vị trí tối đa ${finalQuality.maxPosErrMm.toFixed(4)} mm ≤ ${g.maxPosErrMm} mm${finalCheck.wristChecked ? `, cổ tay giữ ${finalQuality.wristTravelKeptPct.toFixed(2)}%` : ', cổ tay KHÔNG đo được (không có skeleton)'}) — mọi bước đều pass.`;
  return {
    clips: currentClips,
    mesh: currentMesh,
    qualityVsOriginal: finalQuality,
    report: {
      steps: stepReports,
      totalBytesBefore, totalBytesAfter,
      bytesSaved: totalBytesBefore - totalBytesAfter,
      reductionPct: totalBytesBefore > 0 ? reductionPercent(totalBytesBefore, totalBytesAfter) : null,
      gates: g,
      verdict,
      qualityPreserved: finalCheck.pass,
      rolledBackSteps: rolledBack.map((s) => s.id),
    },
  };
}
