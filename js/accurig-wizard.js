// accurig-wizard.js — "AccuRIG — Rig 5 bước" wizard (Part 3), browser class.
// The pure wizard logic (checks, shoulder/hand edits, bone definition,
// masking, validation) lives in js/accurig-core.js so the Node harness can
// test it without THREE; this file only renders the panel and wires the
// wizard to the app (pipeline, drag session, calibrate, export).
//
// A step-by-step wizard modelled on Reallusion AccuRIG 2.0 (manual
// 14/07/2025): Load Character → Check Model → Rig Body → Rig Hand →
// Calibrate → Add Motions → Share/Export. It REUSES the core Auto Rig
// pipeline (real bone bind + Bone Heat + Weight Paint + drag session) and
// adds only the wizard flow on top — nothing is rewritten.
//
// Honest scope (see docs/TOOLS-ROUND6-AUTO-RIG.md):
//   * AccuRIG is a free Windows desktop app by Reallusion; this is a
//     browser re-implementation of its FLOW, not the app itself.
//   * The T/A-pose check, facing estimate and symmetry check are heuristics
//     measured from the mesh — they warn, they do not hard-block.
//   * AccuRIG exports FBX/USD; the browser can only export GLB (and BVH
//     text for clips). ActorCore's 4,500-clip library, Share/iAvatar and
//     the paid Character Creator features are not here.
//   * BEYOND free AccuRIG (stated as such): Undo for marker dragging
//     (real AccuRIG has none) and Weight Paint (free AccuRIG has none;
//     only paid Character Creator does).
import * as THREE from 'three';
import { characterWorldBBox } from './auto-rig.js';
import { BODY_FORM_OPTIONS, detectBodyForm, setBodyFormOverride, getBodyFormDefinition } from './rig.js';
import { PACKS } from './packs.js';
import { CALIBRATE_REGIONS } from './auto-rig-bind.js';
import {
  WIZARD_STEPS, checkTPose, estimateFacing, pelvisCenterX, checkSymmetry,
  saveBoneDefinition, loadBoneDefinition,
} from './accurig-core.js';

// ---------- browser wizard ----------
// api: {state, characterObj, viewer, runPipeline, recomputeSkinAndRebind,
//       fullRebind, enableDrag, disableDrag, dragSession, runCalibrate,
//       applyOffset, selectClip, generateRetarget, exportGLB, exportBVH,
//       downloadJson, toast, renderAll, getRigOffset, samplePositions,
//       setRigOverlay}
// The wizard panel (#accurig-panel) lives inside the Rig tab — a vertical
// full-width block, no absolute/fixed positioning, no overlap with the Rig
// tab buttons or the viewport toolbar.
export function createAccuRigWizard(api, panelEl) {
  const wiz = {
    open: false, step: 'load', handSide: 'right',
    centerLineX: null, centerLineSet: false,
    shoulders: { width: 1, height: 0, slope: 0 },
    fingersR: 5, fingersL: 5, handDoneR: false, handDoneL: false,
    calibrated: false, calibrateResult: null,
    poseOffsets: { neck: { x: 0, y: 0, z: 0 }, shoulder: { x: 0, y: 0, z: 0 }, spine: { x: 0, y: 0, z: 0 }, arms: { x: 0, y: 0, z: 0 } },
    selectedClipId: null, selectedPackId: null, maskedBones: [], finalized: false,
    checks: null, centerLineObj: null,
  };
  const $ = (sel) => panelEl.querySelector(sel);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // BOSS1-ACCURIG-FIX (lỗi 11): Hủy thật — các bước chạy Bone Heat (tạo
  // rig body, vai, ngón, offset, bind lại) throw BoneHeatCancelled khi
  // user bấm Hủy giữa chừng; báo "Đã hủy" thay vì để promise rejection
  // trôi (trước đây wizard im lặng / báo sai sau khi hủy).
  const CANCEL_MSG = 'Đã hủy — rig chưa đổi, bấm lại để chạy tiếp.';
  const isCancel = (e) => e && e.name === 'BoneHeatCancelled';

  function status(msg) { const el = $('#accurig-status'); if (el) el.textContent = msg; }
  function stepCtx() {
    return {
      character: api.state.character, rig: api.state.generatedRig || (api.state.autoRigBound ? true : null),
      handDoneR: wiz.handDoneR, handDoneL: wiz.handDoneL,
      calibrated: wiz.calibrated, clipSelected: !!wiz.selectedClipId,
    };
  }
  function runChecks() {
    const ch = api.state.character;
    if (!ch || !ch.positions) { wiz.checks = null; return; }
    const bbox = characterWorldBBox(api.characterObj);
    const centerX = wiz.centerLineX ?? bbox.center[0];
    wiz.checks = {
      tpose: checkTPose(ch.positions, ch.height, centerX),
      facing: estimateFacing(ch.positions, ch.height, bbox.center[2]),
      pelvisX: pelvisCenterX(ch.positions, ch.height),
      symmetry: checkSymmetry(ch.positions, centerX),
      bbox,
    };
  }
  function showCenterLine() {
    hideCenterLine();
    const ch = api.state.character;
    if (!ch) return;
    const x = wiz.centerLineX ?? characterWorldBBox(api.characterObj).center[0];
    const g = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(x, 0, 0), new THREE.Vector3(x, ch.height, 0),
    ]);
    const line = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xffd23f }));
    line.name = 'AccuRigCenterLine';
    api.viewer.scene.add(line);
    wiz.centerLineObj = line;
  }
  function hideCenterLine() {
    if (wiz.centerLineObj) { api.viewer.scene.remove(wiz.centerLineObj); wiz.centerLineObj = null; }
  }
  function clipOptions() {
    return PACKS.map((p) => `<optgroup label="${esc(p.label)}">${p.clips.map((c) => `<option value="${p.id}|${c.id}" ${wiz.selectedClipId === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</optgroup>`).join('');
  }
  function render() {
    if (!wiz.open) { panelEl.hidden = true; hideCenterLine(); return; }
    panelEl.hidden = false;
    const step = WIZARD_STEPS.find((s) => s.id === wiz.step);
    const idx = WIZARD_STEPS.findIndex((s) => s.id === wiz.step);
    const dots = WIZARD_STEPS.map((s, i) => `<span class="accurig-dot ${i === idx ? 'current' : i < idx ? 'done' : ''}" data-step="${s.id}">${s.n}. ${esc(s.label)}</span>`).join('');
    let body = '';
    if (wiz.step === 'load') body = renderLoad();
    else if (wiz.step === 'body') body = renderBody();
    else if (wiz.step === 'hand') body = renderHand();
    else if (wiz.step === 'calibrate') body = renderCalibrate();
    else if (wiz.step === 'motions') body = renderMotions();
    panelEl.innerHTML = `
      <div class="accurig-head"><strong>AccuRIG — Rig 5 bước</strong><button type="button" class="btn btn-sm" id="accurig-close">Đóng ✕</button></div>
      <div class="accurig-steps">${dots}</div>
      <div class="accurig-body">${body}</div>
      <div class="accurig-nav">
        <button type="button" class="btn btn-sm" id="accurig-back" ${idx === 0 ? 'disabled' : ''}>← Quay lại</button>
        <button type="button" class="btn btn-sm" id="accurig-next" ${idx === WIZARD_STEPS.length - 1 ? 'disabled' : ''}>Tiếp theo →</button>
      </div>
      <div id="accurig-status" class="accurig-status"></div>`;
    $('#accurig-close').onclick = () => close();
    $('#accurig-back').onclick = () => { if (idx > 0) goTo(WIZARD_STEPS[idx - 1].id); };
    $('#accurig-next').onclick = () => { if (idx < WIZARD_STEPS.length - 1) goTo(WIZARD_STEPS[idx + 1].id); };
    wireStep();
    if (wiz.step === 'load') showCenterLine(); else hideCenterLine();
  }
  function renderLoad() {
    const ch = api.state.character;
    if (!ch) return `<p>Chưa tải nhân vật. Hãy import GLB/FBX ở trên rồi mở lại wizard.</p>`;
    runChecks();
    const c = wiz.checks;
    const poseLine = c.tpose.pose === 'T' || c.tpose.pose === 'A'
      ? `Tư thế ${c.tpose.pose} ✓ (góc tay ${c.tpose.armAngleDeg}°, ${c.tpose.armVerts} đỉnh tay)`
      : `Tư thế: ${c.tpose.pose} — ${esc(c.tpose.warning)}`;
    return `
      <p><strong>Bước 1 — Load + Check Model.</strong> AccuRIG yêu cầu nhân vật ở tư thế T/A, quay mặt về phía trước, đối xứng 2 bên.</p>
      <ul class="accurig-checks">
        <li>${esc(poseLine)}</li>
        <li>Hướng mặt: ${esc(c.facing.facing)} (độ tin cậy ${c.facing.confidence})${c.facing.facing === '-Z' ? ' — đang quay lưng, bấm "Quay mặt về trước".' : ' ✓'}</li>
        <li>Đường trung tâm: x = ${(wiz.centerLineX ?? c.bbox.center[0]).toFixed(3)} m; pelvis x = ${c.pelvisX === null ? '?' : c.pelvisX.toFixed(3)} m${c.pelvisX !== null && Math.abs((wiz.centerLineX ?? c.bbox.center[0]) - c.pelvisX) < 0.01 ? ' ✓ đã căn' : ' — kéo thanh trượt hoặc bấm "Căn vào pelvis".'}</li>
        <li>Đối xứng: ${c.symmetry.ok ? '✓ cân' : '⚠ ' + esc(c.symmetry.warning)}</li>
      </ul>
      <label>Đường trung tâm (x, m)<input type="range" id="accurig-centerline" min="-0.2" max="0.2" step="0.001" value="${(wiz.centerLineX ?? c.bbox.center[0]).toFixed(3)}" style="width:100%"></label>
      <div class="accurig-row">
        <button type="button" class="btn btn-sm" id="accurig-align-pelvis">Căn vào pelvis</button>
        <button type="button" class="btn btn-sm" id="accurig-face-front">Quay mặt về trước</button>
        <button type="button" class="btn btn-sm" id="accurig-recheck">Kiểm tra lại</button>
      </div>`;
  }
  function renderBody() {
    const rig = api.state.generatedRig;
    return `
      <p><strong>Bước 2 — Rig Body.</strong> Tự đặt khớp theo profile đang chọn, rồi kéo chấm gizmo chỉnh khớp; dùng 6 góc camera để đặt khớp cho chuẩn.</p>
      <div class="accurig-row"><button type="button" class="btn btn-sm" id="accurig-gen-body">Tạo rig body (Auto Rig)</button></div>
      <div class="accurig-row"><label>Dạng cơ thể <select id="accurig-bodyform"><option value="auto" selected>Tự phát hiện</option>${BODY_FORM_OPTIONS.filter((o) => o.value !== 'auto').map((o) => `<option value="${o.value}">${o.label}</option>`).join('')}</select></label></div>
      <div class="accurig-row muted" id="accurig-bodyform-result">Chưa phát hiện dạng — mở Bước 2 sau khi nhập nhân vật để tự phát hiện.</div>
      <p>${rig ? `Đã có rig: ${rig.jointCount} khớp (${esc(rig.label)}).` : 'Chưa có rig.'}</p>
      <label>Vai rộng/hẹp <input type="range" id="accurig-sh-width" min="0.8" max="1.2" step="0.01" value="${wiz.shoulders.width}" style="width:100%"></label>
      <label>Vai cao/thấp (m) <input type="range" id="accurig-sh-height" min="-0.05" max="0.05" step="0.005" value="${wiz.shoulders.height}" style="width:100%"></label>
      <label>Vai xiên (m) <input type="range" id="accurig-sh-slope" min="-0.05" max="0.05" step="0.005" value="${wiz.shoulders.slope}" style="width:100%"></label>
      <div class="accurig-row"><button type="button" class="btn btn-sm" id="accurig-apply-shoulders">Áp dụng vai + Bind lại</button></div>
      <div class="accurig-row" id="accurig-cam-row">
        ${['Front', 'Back', 'Left', 'Right', 'Top', 'Bottom'].map((a) => `<button type="button" class="btn btn-sm accurig-cam" data-angle="${a}">${a}</button>`).join('')}
      </div>
      <div class="accurig-row">
        <button type="button" class="btn btn-sm" id="accurig-drag">Kéo chỉnh khớp</button>
        <button type="button" class="btn btn-sm" id="accurig-drag-undo">Hoàn tác</button>
        <button type="button" class="btn btn-sm" id="accurig-drag-reset">Đặt lại</button>
        <button type="button" class="btn btn-sm" id="accurig-rebind">Bind lại</button>
      </div>
      <label><input type="checkbox" id="accurig-mirror" ${api.dragSession.mirror ? 'checked' : ''}> Đối xứng khi kéo (trái ↔ phải)</label>`;
  }
  function renderHand() {
    const side = wiz.handSide;
    const fingers = side === 'right' ? wiz.fingersR : wiz.fingersL;
    return `
      <p><strong>Bước 3 — Rig Hand (${side === 'right' ? 'tay phải' : 'tay trái'}).</strong> AccuRIG rig tay phải trước, tay trái sau, mỗi tay riêng.</p>
      <label>Số ngón tay
        <select id="accurig-fingers">
          <option value="5" ${fingers === 5 ? 'selected' : ''}>5 ngón</option>
          <option value="3" ${fingers === 3 ? 'selected' : ''}>3 ngón (cái/trỏ/giữa)</option>
          <option value="0" ${fingers === 0 ? 'selected' : ''}>0 ngón (chibi không ngón rõ)</option>
        </select>
      </label>
      <div class="accurig-row"><button type="button" class="btn btn-sm" id="accurig-apply-fingers">Áp dụng số ngón + Bind lại</button></div>
      <p>${side === 'right' ? (wiz.handDoneR ? 'Tay phải đã xong ✓' : 'Tay phải chưa xong.') : (wiz.handDoneL ? 'Tay trái đã xong ✓' : 'Tay trái chưa xong.')}</p>
      <div class="accurig-row">
        <button type="button" class="btn btn-sm" id="accurig-drag-hand">Kéo chỉnh khớp ngón</button>
        <button type="button" class="btn btn-sm" id="accurig-hand-done">${side === 'right' ? 'Xong tay phải → Tay trái' : 'Xong tay trái → Calibrate'}</button>
      </div>`;
  }
  function renderCalibrate() {
    const r = wiz.calibrateResult;
    const poseList = r ? r.poses.map((p) => `<li>${esc(p.label)}: ${p.passed ? '✓' : '✗ p95 ' + p.p95.toFixed(2) + '×'}</li>`).join('') : '';
    const sliders = Object.entries(CALIBRATE_REGIONS).map(([id, reg]) => `
      <label>${esc(reg.label)} offset X (m) <input type="range" class="accurig-offset" data-region="${id}" data-axis="x" min="-0.05" max="0.05" step="0.005" value="${wiz.poseOffsets[id].x}" style="width:100%"></label>
      <label>${esc(reg.label)} offset Y (m) <input type="range" class="accurig-offset" data-region="${id}" data-axis="y" min="-0.05" max="0.05" step="0.005" value="${wiz.poseOffsets[id].y}" style="width:100%"></label>
      <label>${esc(reg.label)} offset Z (m) <input type="range" class="accurig-offset" data-region="${id}" data-axis="z" min="-0.05" max="0.05" step="0.005" value="${wiz.poseOffsets[id].z}" style="width:100%"></label>`).join('');
    return `
      <p><strong>Bước 4 — Calibrate.</strong> Chạy thử tư thế mẫu, chỉnh Pose Offset từng vùng nếu bị kẹp/cấn, rồi Finalize. Vẫn lỗi thì quay lại Bước 2 chỉnh khớp.</p>
      <div class="accurig-row">
        <button type="button" class="btn btn-sm" id="accurig-run-calibrate">Chạy thử tư thế mẫu</button>
        <button type="button" class="btn btn-sm" id="accurig-back-body">← Quay lại Bước 2</button>
      </div>
      ${r ? `<ul class="accurig-checks">${poseList}</ul><p>${r.failing.length ? `Còn lỗi: ${r.failing.map((f) => esc(f.label)).join(', ')} — chỉnh offset rồi chạy lại.` : 'Tất cả tư thế mẫu đều đạt ✓'}</p>` : ''}
      ${sliders}
      <div class="accurig-row"><button type="button" class="btn btn-sm" id="accurig-apply-offsets">Áp dụng offset + Bind lại</button></div>
      <div class="accurig-row">
        <span>Xem trước tư thế:</span>
        <button type="button" class="btn btn-sm accurig-pose" data-pose="tpose">T-pose</button>
        <button type="button" class="btn btn-sm accurig-pose" data-pose="raise">Giơ tay</button>
        <button type="button" class="btn btn-sm accurig-pose" data-pose="forward">Tay trước</button>
        <button type="button" class="btn btn-sm" id="accurig-pose-stop">Dừng</button>
      </div>
      <label>Hoặc phát clip: <select id="accurig-cal-clip"><option value="">— chọn clip —</option>${clipOptions()}</select></label>
      <div class="accurig-row"><button type="button" class="btn btn-sm" id="accurig-finalize">Finalize (khóa rig)</button></div>
      <p>${wiz.finalized ? 'Đã Finalize ✓' : 'Chưa Finalize.'}</p>`;
  }
  function renderMotions() {
    const used = wiz.selectedClipId ? api.clipUsedBonesFor(wiz.selectedClipId) : [];
    const all = api.state.generatedRig ? api.state.generatedRig.joints.map((j) => j.name) : [];
    const unused = all.filter((n) => !used.includes(n));
    return `
      <p><strong>Bước 5 — Add Motions + Export.</strong> Chọn clip gắn vào nhân vật, xuất GLB (trình duyệt chỉ xuất được GLB — FBX/USD của AccuRIG thật không làm được trong trình duyệt).</p>
      <label>Chọn clip <select id="accurig-clip"><option value="">— chọn clip —</option>${clipOptions()}</select></label>
      <div class="accurig-row">
        <button type="button" class="btn btn-sm" id="accurig-attach">Gắn clip (Retarget)</button>
        <button type="button" class="btn btn-sm" id="accurig-export-glb">Xuất GLB kèm clip</button>
        <button type="button" class="btn btn-sm" id="accurig-export-bvh">Xuất BVH</button>
      </div>
      <div class="accurig-row">
        <button type="button" class="btn btn-sm" id="accurig-save-def">Save Bone Definition</button>
        <button type="button" class="btn btn-sm" id="accurig-load-def">Load Bone Definition…</button>
        <input type="file" id="accurig-load-file" accept="application/json,.json" hidden>
      </div>
      <p>Mask Unused Bones — xương không dùng bởi clip đã chọn (${unused.length} xương) sẽ bị loại khỏi export BVH:</p>
      <div class="accurig-mask">${unused.slice(0, 40).map((n) => `<label><input type="checkbox" class="accurig-mask-cb" value="${esc(n)}" ${wiz.maskedBones.includes(n) ? 'checked' : ''}> ${esc(n)}</label>`).join('')}${unused.length > 40 ? `<p>…và ${unused.length - 40} xương nữa.</p>` : ''}</div>
      <div class="accurig-row"><button type="button" class="btn btn-sm" id="accurig-apply-mask">Áp dụng Mask</button></div>`;
  }
  function wireStep() {
    if (wiz.step === 'load') {
      const slider = $('#accurig-centerline');
      if (slider) slider.oninput = () => { wiz.centerLineX = parseFloat(slider.value); showCenterLine(); };
      const align = $('#accurig-align-pelvis');
      if (align) align.onclick = () => { if (wiz.checks && wiz.checks.pelvisX !== null) { wiz.centerLineX = wiz.checks.pelvisX; wiz.centerLineSet = true; render(); status('Đã căn đường trung tâm vào pelvis.'); } };
      const face = $('#accurig-face-front');
      if (face) face.onclick = () => {
        if (wiz.checks && wiz.checks.facing.facing === '-Z') {
          api.characterObj.rotation.y += Math.PI;
          api.samplePositions();
          render();
          status('Đã quay nhân vật 180° về phía trước.');
        } else status('Nhân vật đã quay mặt về phía trước.');
      };
      const recheck = $('#accurig-recheck');
      if (recheck) recheck.onclick = () => { runChecks(); render(); status('Đã kiểm tra lại.'); };
    }
    if (wiz.step === 'body') {
      const gen = $('#accurig-gen-body');
      if (gen) gen.onclick = async () => {
        status('Đang chạy Auto Rig…');
        const report = await api.runPipeline();
        if (!report) { status(api.wasCancelled && api.wasCancelled() ? CANCEL_MSG : 'Chưa chạy được Auto Rig (chưa có nhân vật hoặc đang chạy).'); return; }
        status(report.ok ? `Auto Rig xong: Test Rig ${report.testRig?.score ?? '?'}/100, mapping ${report.mapping?.mapped ?? '?'}/23.` : `Auto Rig chưa xong: ${report.reason || ''}`);
        render();
      };
      // Dạng cơ thể (multiform): chọn tay ghi cả session override (cho
      // generateRig trực tiếp) và api.bodyFormOverride (cho pipeline).
      // Mở Bước 2 thì hiển thị dạng tự phát hiện được từ mesh đã nhập.
      const bf = $('#accurig-bodyform');
      if (bf) {
        bf.onchange = () => {
          try {
            setBodyFormOverride(bf.value);
            api.bodyFormOverride = bf.value === 'auto' ? null : bf.value;
            const res = $('#accurig-bodyform-result');
            if (res) res.textContent = bf.value === 'auto'
              ? 'Tự phát hiện — pipeline sẽ đo dạng khi chạy Auto Rig.'
              : `Đã chọn: ${bf.options[bf.selectedIndex].textContent} — Auto Rig sẽ đặt khớp theo dạng này.`;
          } catch (e) { status('Lỗi dạng cơ thể: ' + e.message); }
        };
        try {
          const ch = api.state.character;
          const pos = ch && (ch.positionsFull || ch.positions);
          const res = $('#accurig-bodyform-result');
          if (pos && pos.length >= 60 && res) {
            const d = detectBodyForm(pos);
            // Ghi dạng phát hiện được vào cả 2 override khi user chưa
            // chọn tay (dropdown đang ở 'auto') — pipeline Auto Rig sẽ
            // đặt khớp theo dạng đó luôn (adapted là mặc định); user vẫn
            // sửa được bằng dropdown. variantId người có thể là id ghép
            // thì dùng heightClass; quái 2 chân thì variantId đã là id
            // định nghĩa; thú 4 chân thì pipeline tự xử lý (không ghi).
            if (bf.value === 'auto' && d.form !== 'quadruped') {
              const overrideId = d.form === 'monster-biped'
                ? (getBodyFormDefinition(d.variantId) ? d.variantId : 'human')
                : (getBodyFormDefinition(d.variantId) ? d.variantId : (d.heightClass || 'human'));
              try {
                setBodyFormOverride(overrideId);
                api.bodyFormOverride = overrideId;
                const hasOpt = [...bf.options].some((o) => o.value === overrideId);
                if (hasOpt) bf.value = overrideId;
              } catch (e) { /* giữ 'auto' */ }
            }
            res.textContent = `Phát hiện: ${d.variantLabel || d.form} — cao ${d.height ? d.height.toFixed(2) + ' m' : '?'} (${d.form}, ${d.confidence}). Đã ghi vào lựa chọn — Auto Rig sẽ đặt khớp theo dạng này; chọn dạng khác nếu sai.`;
          }
        } catch (e) { /* giữ dòng mặc định */ }
      }
      const applySh = $('#accurig-apply-shoulders');
      if (applySh) applySh.onclick = async () => {
        const rig = api.state.generatedRig;
        if (!rig) { status('Chưa có rig — bấm "Tạo rig body" trước.'); return; }
        wiz.shoulders = {
          width: parseFloat($('#accurig-sh-width').value),
          height: parseFloat($('#accurig-sh-height').value),
          slope: parseFloat($('#accurig-sh-slope').value),
        };
        let res = null, cancelled = false;
        try {
          res = await api.applyShoulders(wiz.shoulders);
        } catch (e) {
          if (isCancel(e)) cancelled = true;
          else throw e;
        }
        if (cancelled) { status(CANCEL_MSG); render(); return; }
        status(res ? `Đã chỉnh vai (rộng ${wiz.shoulders.width}×, cao ${wiz.shoulders.height} m, xiên ${wiz.shoulders.slope} m) + bind lại.` : 'Không áp dụng được vai.');
        render();
      };
      panelEl.querySelectorAll('.accurig-cam').forEach((b) => {
        b.onclick = () => { api.viewer.setCameraAngle(b.dataset.angle); };
      });
      const drag = $('#accurig-drag');
      if (drag) drag.onclick = () => {
        if (api.dragSession.active) { api.disableDrag(); drag.textContent = 'Kéo chỉnh khớp'; status('Đã tắt kéo khớp.'); }
        else {
          const joints = api.state.generatedRig?.joints;
          if (!joints) { status('Chưa có rig.'); return; }
          api.enableDrag(joints);
          drag.textContent = 'Đang kéo… (bấm để tắt)';
          status('Đang kéo khớp: kéo chấm cam trong viewport; kéo khớp trái thì khớp phải mirror theo.');
        }
      };
      const undo = $('#accurig-drag-undo');
      if (undo) undo.onclick = () => { status(api.dragSession.undo() ? 'Đã hoàn tác lần kéo trước.' : 'Không còn gì để hoàn tác.'); render(); };
      const reset = $('#accurig-drag-reset');
      if (reset) reset.onclick = () => { api.dragSession.resetJoints(); status('Đã đặt lại khớp về vị trí lúc bật kéo.'); render(); };
      const rebind = $('#accurig-rebind');
      if (rebind) rebind.onclick = async () => {
        status('Đang bind lại da theo khớp mới…');
        try {
          const res = await api.recomputeSkinAndRebind();
          status(`Đã bind lại: ${res.joints} khớp, ${res.unweighted} đỉnh chưa có trọng số.`);
        } catch (e) {
          if (isCancel(e)) status(CANCEL_MSG);
          else throw e;
        }
      };
      const mirror = $('#accurig-mirror');
      if (mirror) mirror.onchange = () => { api.dragSession.mirror = mirror.checked; };
    }
    if (wiz.step === 'hand') {
      const applyF = $('#accurig-apply-fingers');
      if (applyF) applyF.onclick = async () => {
        const n = parseInt($('#accurig-fingers').value, 10);
        if (wiz.handSide === 'right') wiz.fingersR = n; else wiz.fingersL = n;
        status(`Đang đặt ${n} ngón cho tay ${wiz.handSide === 'right' ? 'phải' : 'trái'}…`);
        let res = null, cancelled = false;
        try {
          res = await api.applyFingerCount(wiz.handSide, n);
        } catch (e) {
          if (isCancel(e)) cancelled = true;
          else throw e;
        }
        if (cancelled) { status(CANCEL_MSG); render(); return; }
        status(res ? `Đã đặt ${n} ngón (${res.added.length} khớp ngón mới, bỏ ${res.removed.length}) + bind lại.` : 'Không áp dụng được số ngón.');
        render();
      };
      const dragH = $('#accurig-drag-hand');
      if (dragH) dragH.onclick = () => {
        if (api.dragSession.active) { api.disableDrag(); dragH.textContent = 'Kéo chỉnh khớp ngón'; }
        else {
          const joints = api.state.generatedRig?.joints;
          if (!joints) { status('Chưa có rig.'); return; }
          api.enableDrag(joints);
          dragH.textContent = 'Đang kéo… (bấm để tắt)';
          status('Kéo từng khớp ngón trong viewport.');
        }
      };
      const done = $('#accurig-hand-done');
      if (done) done.onclick = () => {
        if (wiz.handSide === 'right') { wiz.handDoneR = true; wiz.handSide = 'left'; render(); status('Tay phải xong — sang tay trái.'); }
        else { wiz.handDoneL = true; goTo('calibrate'); status('Tay trái xong — sang Calibrate.'); }
      };
    }
    if (wiz.step === 'calibrate') {
      const run = $('#accurig-run-calibrate');
      if (run) run.onclick = () => {
        const res = api.runCalibrate();
        wiz.calibrateResult = res;
        wiz.calibrated = true;
        status(res.failing.length ? `Calibrate: ${res.poses.length - res.failing.length}/${res.poses.length} tư thế đạt — còn lỗi ${res.failing.map((f) => f.label).join(', ')}.` : `Calibrate: tất cả ${res.poses.length} tư thế mẫu đều đạt ✓`);
        render();
      };
      const back = $('#accurig-back-body');
      if (back) back.onclick = () => goTo('body');
      const applyOff = $('#accurig-apply-offsets');
      if (applyOff) applyOff.onclick = async () => {
        panelEl.querySelectorAll('.accurig-offset').forEach((el) => {
          wiz.poseOffsets[el.dataset.region][el.dataset.axis] = parseFloat(el.value);
        });
        status('Đang áp dụng offset + bind lại…');
        let res = null, cancelled = false;
        try {
          res = await api.applyOffsets(wiz.poseOffsets);
        } catch (e) {
          if (isCancel(e)) cancelled = true;
          else throw e;
        }
        if (cancelled) { status(CANCEL_MSG); render(); return; }
        status(res ? 'Đã áp dụng Pose Offset + bind lại — chạy lại tư thế mẫu để kiểm tra.' : 'Không áp dụng được offset.');
        render();
      };
      panelEl.querySelectorAll('.accurig-pose').forEach((b) => {
        b.onclick = () => { api.previewPose(b.dataset.pose); status(`Đang xem trước tư thế: ${b.textContent}.`); };
      });
      const stop = $('#accurig-pose-stop');
      if (stop) stop.onclick = () => { api.previewPose('tpose'); status('Đã về T-pose.'); };
      const clipSel = $('#accurig-cal-clip');
      if (clipSel) clipSel.onchange = () => {
        if (!clipSel.value) return;
        const [packId, clipId] = clipSel.value.split('|');
        api.selectClip(packId, clipId);
        status(`Đang phát clip ${clipId} để xem tư thế.`);
      };
      const fin = $('#accurig-finalize');
      if (fin) fin.onclick = () => {
        // finalizeRig() returns false when there is no rig to lock (see
        // js/app.js) — report that honestly instead of the old unconditional
        // "Đã Finalize — rig đã khóa" on a rig-less character.
        if (api.finalizeRig()) { wiz.finalized = true; status('Đã Finalize — rig đã khóa, sẵn sàng sang Bước 5.'); render(); }
        else status('Chưa Finalize được — chưa có rig. Hãy tạo rig ở Bước 2 trước.');
      };
    }
    if (wiz.step === 'motions') {
      const clipSel = $('#accurig-clip');
      if (clipSel) clipSel.onchange = () => {
        if (!clipSel.value) return;
        const [packId, clipId] = clipSel.value.split('|');
        wiz.selectedPackId = packId; wiz.selectedClipId = clipId;
        render();
      };
      const attach = $('#accurig-attach');
      if (attach) attach.onclick = async () => {
        if (!wiz.selectedClipId) { status('Chọn clip trước.'); return; }
        api.selectClip(wiz.selectedPackId, wiz.selectedClipId);
        await api.generateRetarget();
        status('Đã gắn clip — xem kết quả Retarget ở tab Retarget, bấm Apply rồi Xuất GLB.');
      };
      const expG = $('#accurig-export-glb');
      if (expG) expG.onclick = () => api.exportGLB();
      const expB = $('#accurig-export-bvh');
      if (expB) expB.onclick = () => api.exportBVH(wiz.selectedClipId, wiz.maskedBones);
      const save = $('#accurig-save-def');
      if (save) save.onclick = () => {
        const joints = api.state.generatedRig?.joints;
        if (!joints) { status('Chưa có rig.'); return; }
        api.downloadJson('bone-definition.json', saveBoneDefinition(joints, { profile: api.state.rigProfile, fingerCount: wiz.fingersR }));
        status('Đã tải Bone Definition (JSON).');
      };
      const loadBtn = $('#accurig-load-def');
      const loadFile = $('#accurig-load-file');
      if (loadBtn && loadFile) {
        loadBtn.onclick = () => loadFile.click();
        loadFile.onchange = async () => {
          const f = loadFile.files[0];
          if (!f) return;
          const text = await f.text();
          const res = loadBoneDefinition(text);
          if (!res.ok) { status(`Load Bone Definition lỗi: ${res.error}`); return; }
          const ok = await api.loadBoneDefinition(res);
          status(ok ? `Đã tải Bone Definition: ${res.joints.length} khớp + bind lại.` : 'Không áp dụng được Bone Definition.');
          render();
        };
      }
      const applyMask = $('#accurig-apply-mask');
      if (applyMask) applyMask.onclick = () => {
        wiz.maskedBones = [...panelEl.querySelectorAll('.accurig-mask-cb:checked')].map((cb) => cb.value);
        status(`Đã mask ${wiz.maskedBones.length} xương — sẽ loại khỏi export BVH.`);
      };
    }
  }
  function goTo(stepId) {
    wiz.step = stepId;
    render();
  }
  function open() {
    wiz.open = true;
    runChecks();
    render();
  }
  function close() {
    wiz.open = false;
    api.disableDrag();
    render();
  }
  return { open, close, goTo, render, getState: () => wiz,
    // Exposed for tests / debug: the pure helpers live in this module.
    runChecks: () => { runChecks(); return wiz.checks; } };
}
