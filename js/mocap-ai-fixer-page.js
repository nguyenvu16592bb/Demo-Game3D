// mocap-ai-fixer-page.js — glue DOM cho tools/mocap-ai-fixer.html.
// Engine thuần ở js/mocap-ai-fixer.js; file này chỉ nối UI với engine +
// các module repo (parseBVH, buildBVH, autogen-progress, rigbiendang,
// landmarksToClip, auditLandmarkFrames). Không sửa file repo khác.
import { parseBVH } from './mocap-bvh.js';
import { buildBVH } from './bvh-export.js';
import { wireAutoGenBar } from './autogen-progress.js';
import { detectDeformation } from './rigbiendang.js';
import { landmarksToClip } from './mediapipe-map.js';
import { auditLandmarkFrames, PRESET_SKELETON, PRESET_ROLE_BONE_MAP, roleClipToBVHFrames } from './videomocap-presets.js';
import * as Fix from './mocap-ai-fixer.js';
import { exportClipToGLB } from './mocap-ai-fixer-glb.js';

const $ = (id) => document.getElementById(id);
const state = { clip: null, clipName: '', audit: null, fixed: null, source: null, landmarksAudit: null, roleClip: null, bvhText: null };

function setStatus(text, ok) {
  const el = $('char-status');
  el.textContent = text;
  el.className = `status ${ok === true ? 'ok' : ok === false ? 'bad' : ''}`;
}
function download(filename, textOrBlob) {
  const blob = textOrBlob instanceof Blob ? textOrBlob : new Blob([textOrBlob], { type: 'text/plain' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function fmt(n, d = 1) { return (n == null || !Number.isFinite(n)) ? '—' : (+n).toFixed(d); }

// ---------- skeleton preview (canvas 2D, FK, mặt trước) ----------
const BONE_COLOR = '#4f8cff';
function drawSkeleton(canvas, clip, frame, { color = BONE_COLOR, title = '' } = {}) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#101218';
  ctx.fillRect(0, 0, W, H);
  if (!clip || frame == null || frame < 0 || frame >= clip.frames.length) {
    ctx.fillStyle = '#9aa0ae'; ctx.font = '13px system-ui';
    ctx.fillText('Chưa có clip', 12, 24);
    return;
  }
  let P;
  try { P = Fix.fkPositions(clip, frame); } catch (_) { return; }
  const pts = Object.values(P);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const scale = Math.min((W - 24) / Math.max(0.01, maxX - minX), (H - 30) / Math.max(0.01, maxY - minY));
  const ox = (W - (maxX - minX) * scale) / 2 - minX * scale;
  const oy = (H - 8 - (maxY - minY) * scale) / 2 + maxY * scale;
  const px = (p) => [ox + p[0] * scale, oy - p[1] * scale];
  ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.fillStyle = color;
  for (const j of clip.joints) {
    if (!j.parent || !P[j.parent] || !P[j.name]) continue;
    const [x1, y1] = px(P[j.parent]);
    const [x2, y2] = px(P[j.name]);
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  }
  for (const p of pts) {
    const [x, y] = px(p);
    ctx.beginPath(); ctx.arc(x, y, 2.5, 0, Math.PI * 2); ctx.fill();
  }
  if (title) {
    ctx.fillStyle = '#e8eaf0'; ctx.font = '12px system-ui';
    ctx.fillText(title, 8, H - 8);
  }
}

// ---------- biểu đồ góc khuỷu/gối theo frame ----------
const CHART_SERIES = [
  { key: 'elbow_L', color: '#4f8cff', label: 'Khuỷu trái' },
  { key: 'elbow_R', color: '#37b24d', label: 'Khuỷu phải' },
  { key: 'knee_L', color: '#f08c00', label: 'Gối trái' },
  { key: 'knee_R', color: '#e03131', label: 'Gối phải' },
];
function drawChart() {
  const canvas = $('angle-chart');
  const ctx = canvas.getContext('2d');
  // Vẽ đúng chiều rộng hiển thị (mặc định 900px sẽ bị bóp ở điện thoại).
  const cw = canvas.clientWidth || 900;
  if (canvas.width !== cw) canvas.width = cw;
  canvas.height = 220;
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#101218';
  ctx.fillRect(0, 0, W, H);
  const audit = state.audit;
  if (!audit || !audit.series) {
    ctx.fillStyle = '#9aa0ae'; ctx.font = '13px system-ui';
    ctx.fillText('Chưa có chẩn đoán', 12, 24);
    return;
  }
  const n = audit.frames_total;
  // Chú thích: đo trước, xếp 2 hàng khi hẹp để không chồng chữ; vùng vẽ
  // bắt đầu dưới chú thích.
  ctx.font = '12px system-ui';
  let lx = 8, ly = 14;
  const legendSpans = [];
  for (const s of CHART_SERIES) {
    const t = `— ${s.label}`;
    const w = ctx.measureText(t).width + 12;
    if (lx + w > W - 8 && lx > 8) { lx = 8; ly += 16; }
    legendSpans.push({ s, t, x: lx, y: ly });
    lx += w;
  }
  const plotTop = ly + 10;
  const X = (f) => 34 + (f / Math.max(1, n - 1)) * (W - 44);
  const Y = (v) => H - 22 - (Math.max(0, Math.min(180, v)) / 180) * (H - 22 - plotTop);
  ctx.strokeStyle = '#333845'; ctx.fillStyle = '#9aa0ae'; ctx.font = '11px system-ui';
  for (const v of [0, 45, 90, 135, 180]) {
    ctx.beginPath(); ctx.moveTo(34, Y(v)); ctx.lineTo(W - 10, Y(v)); ctx.stroke();
    ctx.fillText(`${v}°`, 6, Y(v) + 4);
  }
  for (const s of CHART_SERIES) {
    ctx.strokeStyle = s.color; ctx.lineWidth = 1.5; ctx.beginPath();
    let started = false;
    for (let f = 0; f < n; f++) {
      const v = audit.series[s.key][f];
      if (v == null) continue;
      if (!started) { ctx.moveTo(X(f), Y(v)); started = true; }
      else ctx.lineTo(X(f), Y(v));
    }
    ctx.stroke();
  }
  // Dấu cờ (chỉ khớp có trong biểu đồ).
  for (const fl of audit.audit_flags) {
    const s = CHART_SERIES.find((x) => x.key === fl.joint);
    if (!s) continue;
    ctx.fillStyle = '#e03131';
    ctx.beginPath(); ctx.arc(X(fl.frame), Y(fl.value_deg), 4, 0, Math.PI * 2); ctx.fill();
  }
  for (const { s, t, x, y } of legendSpans) {
    ctx.fillStyle = s.color;
    ctx.fillText(t, x, y);
  }
}

// ---------- render chẩn đoán ----------
function renderAudit() {
  const a = state.audit;
  if (!a) return;
  $('sum-frames').textContent = `${a.frames_total} frame`;
  $('sum-flags').textContent = `${a.audit_flag_count} cờ`;
  $('sum-spikes').textContent = `${a.angular_spike_count} spike`;
  $('sum-missing').textContent = `${a.frames_missing} frame mất`;
  // Audit landmarks không có bước góc TB → hiện '—' thay vì 'undefined'.
  $('sum-step').textContent = a.mean_abs_angular_step_all_deg == null ? '—' : `${fmt(a.mean_abs_angular_step_all_deg, 2)}°/frame`;
  const rows = a.audit_flags.map((f) => `<tr><td>${f.frame}</td><td>${f.time_s}s</td><td>${f.joint}</td><td>${f.value_deg}°</td><td>[${f.limit[0]}, ${f.limit[1]}]</td><td>+${f.over_deg}°</td></tr>`).join('');
  $('audit-body').innerHTML = rows || '<tr><td colspan="6">Không có cờ vượt giới hạn.</td></tr>';
  const spikes = a.angular_spike_flags.map((s) => `<tr><td>${s.frame}</td><td>${s.joint}</td><td>${s.deg_per_sec}°/s</td></tr>`).join('');
  $('spike-body').innerHTML = spikes || '<tr><td colspan="3">Không có spike góc.</td></tr>';
  const sumRows = Object.entries(a.audit).map(([j, s]) => `<tr><td>${j}</td><td>${fmt(s.min)}</td><td>${fmt(s.max)}</td><td>${fmt(s.mean)}</td></tr>`).join('');
  $('jointsum-body').innerHTML = sumRows;
  drawChart();
  const frame = currentFrame();
  drawSkeleton($('skel-before'), state.clip, frame, { title: `Gốc — frame ${frame}` });
  drawSkeleton($('skel-after'), state.fixed ? state.fixed.clip : state.clip, frame, { color: '#37b24d', title: `${state.fixed ? 'Đã sửa' : 'Gốc'} — frame ${frame}` });
  renderWorst();
  // Cross-check Rigbiendang tại frame lỗi nặng nhất (chỉ audit BVH mới có worst_frames).
  const worst = a.worst_frames && a.worst_frames[0];
  if (worst) {
    try {
      const poses = Fix.rigbiendangPoses(state.clip, worst.frame);
      const det = detectDeformation({ current: poses.current, rest: poses.rest });
      $('rigbiendang-box').innerHTML = `Cross-check Rigbiendang (js/rigbiendang.js detectDeformation) tại frame lỗi nặng nhất ${worst.frame}: `
        + (det.deformed
          ? `BIẾN DẠNG — lệch tối đa ${det.maxDeg}° (ngưỡng 15°), ${det.joints.length} khớp lệch: ${det.joints.slice(0, 4).map((j) => `${j.name} ${j.deg}°`).join(', ')}${det.joints.length > 4 ? '…' : ''}.`
          : `không biến dạng theo ngưỡng 15° (lệch tối đa ${det.maxDeg}°).`)
        + ` <span class="muted">So sánh ${det.compared} khớp với tư thế nghỉ.</span>`;
    } catch (err) {
      $('rigbiendang-box').textContent = `Không gọi được Rigbiendang cross-check: ${err.message}`;
    }
  }
  // Nút sửa chỉ bật khi có clip BVH 31 khớp (landmarks: state.clip null → tắt).
  $('btn-fix').disabled = !state.clip;
  $('btn-export-bvh').disabled = !state.fixed;
  $('btn-export-glb').disabled = !state.fixed;
  $('btn-export-report').disabled = false;
}
function currentFrame() {
  const v = parseInt($('frame-slider').value || '0', 10);
  return Number.isFinite(v) ? v : 0;
}
function renderWorst() {
  const a = state.audit;
  const box = $('worst-box');
  if (!a || !a.worst_frames || !a.worst_frames.length) {
    box.innerHTML = '<p class="muted">Không có frame lỗi — không có ảnh trước/sau.</p>';
    return;
  }
  box.innerHTML = a.worst_frames.map((w, i) => `
    <div class="worst-item">
      <canvas id="worst-before-${i}" width="180" height="220"></canvas>
      <canvas id="worst-after-${i}" width="180" height="220"></canvas>
      <p class="muted">Frame ${w.frame} (vượt ${w.over_deg}°) — trái: gốc, phải: đã sửa</p>
    </div>`).join('');
  a.worst_frames.forEach((w, i) => {
    drawSkeleton($(`worst-before-${i}`), state.clip, w.frame, { title: `Gốc f${w.frame}` });
    drawSkeleton($(`worst-after-${i}`), state.fixed ? state.fixed.clip : state.clip, w.frame, { color: '#37b24d', title: `Đã sửa f${w.frame}` });
  });
}

// ---------- nạp file ----------
async function loadBVHFile(file) {
  const text = await file.text();
  let parsedInfo = '';
  try {
    const { parsed, fuzzy, notes } = parseBVH(text, file.name);
    const anim = parsed.animations[0];
    parsedInfo = `parseBVH OK: ${parsed.sourceBones.length} khớp, ${anim.tracks[0].times.length} frame, ${fuzzy.length} khớp fuzzy${notes.length ? ` — ${notes.join('; ')}` : ''}. `;
  } catch (err) {
    setStatus(`BVH lỗi: ${err.message}`, false);
    return;
  }
  try {
    const clip = Fix.parseBVHRaw(text, file.name);
    state.clip = clip;
    state.clipName = file.name;
    state.source = 'bvh';
    state.fixed = null;
    state.audit = Fix.auditClip(clip);
    state.landmarksAudit = null;
    state.roleClip = null;
    $('frame-slider').max = String(clip.frames.length - 1);
    $('frame-slider').value = '0';
    $('frame-label').textContent = 'Frame 0';
    $('btn-export-bvh').disabled = true;
    $('btn-export-glb').disabled = true;
    $('landmark-note').textContent = '';
    setStatus(`${parsedInfo}Đã nạp ${file.name} — ${clip.frames.length} frame, ${clip.joints.length} khớp.`, true);
    renderAudit();
  } catch (err) {
    console.warn('[mocap-ai-fixer] loadBVH failed:', err);
    setStatus(`Không đọc được BVH: ${err.message}`, false);
  }
}
async function loadLandmarksFile(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch (err) {
    setStatus(`JSON lỗi: ${err.message}`, false);
    return;
  }
  // Chấp nhận {frames: [[33x[x,y,z]]]}, {landmarkFrames: [...]}, {frames:[{world:[...]}]}.
  let landmarkFrames = null;
  if (Array.isArray(data.landmarkFrames)) {
    landmarkFrames = data.landmarkFrames;
  } else if (Array.isArray(data.frames)) {
    const first = data.frames[0];
    if (Array.isArray(first) && Array.isArray(first[0])) {
      landmarkFrames = data.frames.map((L, i) => ({ time: i / 24, world: L.map((p) => [p[0], p[1], p[2], p[3] == null ? 1 : p[3]]) }));
    } else if (first && Array.isArray(first.world)) {
      landmarkFrames = data.frames;
    } else if (first && Array.isArray(first.landmarks)) {
      landmarkFrames = data.frames.map((f, i) => ({ time: i / 24, world: f.landmarks.map((p) => [p.x ?? p[0], p.y ?? p[1], p.z ?? p[2], p.visibility ?? 1]) }));
    }
  }
  if (!landmarkFrames || landmarkFrames.length < 2) {
    setStatus('JSON landmarks không đúng dạng (cần frames: 33 điểm/frame).', false);
    return;
  }
  const fps = 24;
  const audit = auditLandmarkFrames(landmarkFrames, Fix.LIMITS, fps);
  state.landmarksAudit = audit;
  state.clip = null;
  state.audit = audit;
  state.source = 'landmarks';
  state.fixed = null;
  state.clipName = file.name;
  $('landmark-note').innerHTML = `<p>Đã audit ${audit.frames_measured}/${audit.frames_total} frame landmark: <b>${audit.audit_flag_count} cờ</b>. `
    + `AI sửa theo góc khớp cần BVH 31 khớp — clip landmark chỉ chuyển được thành clip 7 khớp (nút bên dưới) và xuất BVH/GLB, không sửa được cờ landmark. `
    + `Muốn sửa cờ này: trích lại bằng pipeline Python (solve_clip.py) ra BVH rồi nạp vào đây.</p>`;
  // Bảng audit dùng chung.
  $('sum-frames').textContent = `${audit.frames_total} frame`;
  $('sum-flags').textContent = `${audit.audit_flag_count} cờ`;
  $('sum-spikes').textContent = `${audit.angular_spike_count} spike`;
  $('sum-missing').textContent = `${audit.frames_missing} frame mất`;
  $('sum-step').textContent = '—';
  $('audit-body').innerHTML = audit.audit_flags.map((f) => `<tr><td>${f.frame}</td><td>${f.time_s}s</td><td>${f.joint}</td><td>${f.value_deg}°</td><td>[${f.limit[0]}, ${f.limit[1]}]</td><td>+${f.over_deg}°</td></tr>`).join('') || '<tr><td colspan="6">Không có cờ vượt giới hạn.</td></tr>';
  $('spike-body').innerHTML = '<tr><td colspan="3">Không đo spike trên landmark.</td></tr>';
  $('jointsum-body').innerHTML = Object.entries(audit.audit).map(([j, s]) => `<tr><td>${j}</td><td>${fmt(s.min)}</td><td>${fmt(s.max)}</td><td>${fmt(s.mean)}</td></tr>`).join('');
  $('rigbiendang-box').textContent = 'Cross-check Rigbiendang chỉ chạy trên BVH (cần Euler từng khớp).';
  $('btn-fix').disabled = true;
  $('btn-convert-landmarks').disabled = false;
  setStatus(`Đã audit landmarks ${file.name} — ${audit.audit_flag_count} cờ.`, true);
  drawChart();
}
function convertLandmarksToClip() {
  if (!state.landmarksAudit) return;
  // Dùng lại landmarkFrames đã nạp: cần frames gốc {time, world:[{x,y,z,visibility}]}.
  const input = state._landmarkInput;
  if (!input) { setStatus('Thiếu dữ liệu landmark gốc để chuyển clip.', false); return; }
  try {
    const clip = landmarksToClip(input, { id: 'landmarks-clip', name: state.clipName, fps: 24, source: 'landmarks', smooth: true, outlierThreshold: 0.25 });
    state.roleClip = clip;
    $('landmark-note').innerHTML += `<p>Đã chuyển thành clip 7 khớp "${clip.name}": ${clip.frames} frame, ${clip.tracks.length} track, độ tin cậy trung bình ${fmt(clip.meanConfidence, 2)}. Xuất BVH/GLB 7 khớp ở mục Xuất (skeleton rút gọn).</p>`;
    $('btn-export-bvh').disabled = false;
    $('btn-export-glb').disabled = false;
    setStatus(`Đã chuyển landmarks thành clip ${clip.frames} frame.`, true);
  } catch (err) {
    setStatus(`Không chuyển được clip: ${err.message}`, false);
  }
}

// ---------- AI sửa ----------
async function runFix() {
  if (!state.clip || !state.audit) return;
  const { bar, signal } = wireAutoGenBar($('fix-progress'), { label: 'AI sửa tự động' });
  $('btn-fix').disabled = true;
  // Nút Hủy nằm trong thanh tiến trình (autogen-progress tạo sẵn) — bấm
  // Hủy thì signal abort, autoFixClip dừng giữa các bước, giữ kết quả
  // tới bước đã xong.
  const plan = Fix.buildPlan(state.audit, state.clip);
  const totalSteps = Math.max(1, plan.length * Fix.MAX_ROUNDS);
  let doneSteps = 0;
  const paint = (label) => { try { bar.setProgress(doneSteps, totalSteps, label); } catch (_) {} };
  paint(`Lập kế hoạch: ${plan.length} bước`);
  try {
    const res = await Fix.autoFixClip(state.clip, {
      maxRounds: Fix.MAX_ROUNDS,
      signal,
      onStep: async ({ round, step }) => {
        doneSteps++;
        paint(`Vòng ${round}: ${step.label}`);
      },
    });
    state.fixed = res;
    try { bar.complete(res.fixed ? 'Đã sửa xong' : 'Xong — còn cờ chưa sửa được'); } catch (_) {}
    const b = res.before, a = res.after;
    $('compare-body').innerHTML = `
      <tr><td>Cờ vượt giới hạn</td><td>${b.audit_flag_count}</td><td>${a.audit_flag_count}</td><td>${b.audit_flag_count - a.audit_flag_count >= 0 ? '−' : '+'}${Math.abs(b.audit_flag_count - a.audit_flag_count)}</td></tr>
      <tr><td>Spike góc</td><td>${b.angular_spike_count}</td><td>${a.angular_spike_count}</td><td>−${b.angular_spike_count - a.angular_spike_count}</td></tr>
      <tr><td>Frame mất</td><td>${b.frames_missing}</td><td>${a.frames_missing}</td><td>−${b.frames_missing - a.frames_missing}</td></tr>
      <tr><td>Bước góc trung bình</td><td>${b.mean_abs_angular_step_all_deg}°/frame</td><td>${a.mean_abs_angular_step_all_deg}°/frame</td><td>${a.mean_abs_angular_step_all_deg <= b.mean_abs_angular_step_all_deg ? 'không tăng ✓' : 'TĂNG — xem lại'}</td></tr>
      <tr><td>Vòng đã chạy</td><td colspan="2">${res.rounds}/${Fix.MAX_ROUNDS}${res.cancelled ? ' (đã hủy)' : ''}</td><td>${res.fixed ? 'Hết cờ ✓' : 'Còn cờ'}</td></tr>`;
    $('plan-body').innerHTML = res.steps.map((s) => `<tr><td>V${s.round}</td><td>${s.label}</td><td>${s.flags_before} → ${s.flags_after}</td><td>${s.spikes_before} → ${s.spikes_after}</td></tr>`).join('') || '<tr><td colspan="4">Không cần bước nào — clip đã sạch.</td></tr>';
    $('unfixable-body').innerHTML = res.unfixable.length
      ? res.unfixable.map((u) => `<tr><td>${u.frame}</td><td>${u.joint}</td><td>${u.value_deg}°</td><td>${u.reason}</td></tr>`).join('')
      : '<tr><td colspan="4">Không còn phần chưa sửa được.</td></tr>';
    $('btn-export-bvh').disabled = false;
    $('btn-export-glb').disabled = false;
    renderAudit();
    // Chip tóm tắt ở mục Chẩn đoán hiện số SAU sửa (bảng audit + biểu đồ
    // vẫn giữ chẩn đoán gốc để đối chiếu; số trước/sau đầy đủ ở bảng so sánh).
    $('sum-flags').textContent = `${a.audit_flag_count} cờ (sau sửa)`;
    $('sum-spikes').textContent = `${a.angular_spike_count} spike (sau sửa)`;
    $('sum-missing').textContent = `${a.frames_missing} frame mất (sau sửa)`;
    $('sum-step').textContent = `${a.mean_abs_angular_step_all_deg}°/frame (sau sửa)`;
    setStatus(res.fixed ? 'Đã sửa xong — hết cờ.' : `Xong — còn ${res.after.audit_flag_count} cờ chưa sửa được (xem bảng).`, res.fixed);
  } catch (err) {
    try { bar.fail(err.message); } catch (_) {}
    setStatus(`Sửa lỗi: ${err.message}`, false);
  } finally {
    $('btn-fix').disabled = false;
  }
}

// ---------- xuất ----------
function exportBVH() {
  try {
    if (state.fixed) {
      const { joints, frames } = Fix.toBVHFrames(state.fixed.clip);
      const out = buildBVH(joints, frames, { dt: state.fixed.clip.frameTime });
      download(state.clipName.replace(/\.bvh$/i, '') + '-fixed.bvh', out.text);
      const check = parseBVH(out.text, 'fixed.bvh');
      $('export-note').textContent = `BVH đã xuất: ${out.frames} frame, ${out.joints} khớp, ${out.channels} channel. Parse lại OK: ${check.parsed.sourceBones.length} khớp, ${check.parsed.animations[0].tracks[0].times.length} frame.`;
    } else if (state.roleClip) {
      // Clip 7 khớp từ landmarks: roleClipToBVHFrames (tự sample đúng theo
      // unit — không dùng procClipToBVHFrames vì nó để track bob ghi đè
      // xoay hips.y; xem js/videomocap-presets.js).
      const frames = roleClipToBVHFrames(state.roleClip, PRESET_SKELETON, PRESET_ROLE_BONE_MAP);
      const out = buildBVH(PRESET_SKELETON, frames, { dt: 1 / (state.roleClip.fps || 24) });
      download('landmarks-clip-7joints.bvh', out.text);
      $('export-note').textContent = `BVH 7 khớp đã xuất: ${out.frames} frame, ${out.joints} khớp (skeleton rút gọn — không phải CMU 31 khớp).`;
    }
  } catch (err) {
    $('export-note').textContent = `Xuất BVH lỗi: ${err.message}`;
  }
}
async function exportGLB() {
  $('export-note').textContent = 'Đang xuất GLB…';
  try {
    if (state.fixed) {
      const res = await exportClipToGLB(state.fixed.clip, { name: state.clipName.replace(/\.bvh$/i, '') + '-fixed' });
      download(state.clipName.replace(/\.bvh$/i, '') + '-fixed.glb', res.blob);
      $('export-note').textContent = `GLB đã xuất: ${(res.bytes / 1024).toFixed(1)} KB, tự kiểm lại: ${res.nodes} node, ${res.animations} animation (skeleton dạng node, không có mesh).`;
    } else if (state.roleClip) {
      $('export-note').textContent = 'GLB cho clip 7 khớp chưa hỗ trợ trên trang này — dùng BVH 7 khớp ở trên (skeleton rút gọn).';
    }
  } catch (err) {
    $('export-note').textContent = `Xuất GLB lỗi: ${err.message}`;
  }
}
function exportReport() {
  const a = state.fixed ? state.fixed.after : state.audit;
  if (!a || !state.clip) { $('export-note').textContent = 'Chưa có chẩn đoán để xuất báo cáo.'; return; }
  const report = Fix.buildReportJson(state.fixed ? state.fixed.clip : state.clip, a, { clipName: state.clipName, source: state.fixed ? 'mocap-ai-fixer (browser, đã sửa)' : 'mocap-ai-fixer (browser, gốc)' });
  download(state.clipName.replace(/\.bvh$/i, '') + '-report.json', JSON.stringify(report, null, 2));
  $('export-note').textContent = 'Báo cáo report.json đã xuất (đúng trường report.json của pipeline).';
}

// ---------- mẫu 5 clip ----------
function renderSampleMeta() {
  const sel = $('sample-select');
  sel.innerHTML = Fix.CLIP_META.map((c) => `<option value="${c.id}">${c.name} — ${c.frames} frame, ${c.audit_flag_count} cờ</option>`).join('');
  const show = () => {
    const c = Fix.CLIP_META.find((x) => x.id === sel.value);
    if (!c) return;
    $('sample-meta').innerHTML = `
      <table class="mapping"><tbody>
      <tr><td>File BVH gốc</td><td>${c.file} (không có trong repo — tải file lên để sửa)</td></tr>
      <tr><td>Frame</td><td>${c.frames} frame @ ${c.fps} fps</td></tr>
      <tr><td>Độ hiện diện TB</td><td>${c.mean_presence}</td></tr>
      <tr><td>Cờ audit (report.json)</td><td>${c.audit_flag_count} — ${c.flag_summary}</td></tr>
      <tr><td>Bước góc TB (report.json)</td><td>${c.mean_step_deg}°/frame</td></tr>
      <tr><td>Chiều cao ước lượng</td><td>${c.height_m} m</td></tr>
      <tr><td>Nguồn số liệu</td><td>${c.report}</td></tr>
      </tbody></table>`;
  };
  sel.addEventListener('change', show);
  show();
}

// ---------- khởi động ----------
function init() {
  // Vẽ lại biểu đồ/skeleton khi đổi cỡ cửa sổ (canvas chart vẽ theo chiều rộng thật).
  let rzT;
  window.addEventListener('resize', () => {
    clearTimeout(rzT);
    rzT = setTimeout(() => { if (state.audit) renderAudit(); }, 200);
  });
  $('btn-what').addEventListener('click', () => $('what-box').classList.toggle('open'));
  $('btn-load-bvh').addEventListener('click', () => $('bvh-input').click());
  $('bvh-input').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) loadBVHFile(f); e.target.value = ''; });
  $('btn-load-landmarks').addEventListener('click', () => $('landmarks-input').click());
  $('landmarks-input').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (f) {
      try {
        const raw = await f.text();
        state._landmarkInput = normalizeLandmarkInput(JSON.parse(raw));
      } catch (_) { state._landmarkInput = null; }
      loadLandmarksFile(f);
    }
    e.target.value = '';
  });
  $('btn-diagnose').addEventListener('click', () => { if (state.clip) { state.audit = Fix.auditClip(state.clip); renderAudit(); } });
  $('frame-slider').addEventListener('input', () => {
    const f = currentFrame();
    $('frame-label').textContent = `Frame ${f}`;
    drawSkeleton($('skel-before'), state.clip, f, { title: `Gốc — frame ${f}` });
    drawSkeleton($('skel-after'), state.fixed ? state.fixed.clip : state.clip, f, { color: '#37b24d', title: `${state.fixed ? 'Đã sửa' : 'Gốc'} — frame ${f}` });
  });
  $('btn-fix').addEventListener('click', runFix);
  $('btn-convert-landmarks').addEventListener('click', convertLandmarksToClip);
  $('btn-export-bvh').addEventListener('click', exportBVH);
  $('btn-export-glb').addEventListener('click', exportGLB);
  $('btn-export-report').addEventListener('click', exportReport);
  renderSampleMeta();
  drawChart();
  drawSkeleton($('skel-before'), null, -1);
  drawSkeleton($('skel-after'), null, -1);
}
function normalizeLandmarkInput(data) {
  if (Array.isArray(data.landmarkFrames)) {
    return data.landmarkFrames.map((fr) => ({
      time: fr.time || 0,
      world: fr.world.map((p) => ({ x: p[0], y: p[1], z: p[2], visibility: p[3] == null ? 1 : p[3] })),
    }));
  }
  if (Array.isArray(data.frames)) {
    const first = data.frames[0];
    if (Array.isArray(first) && Array.isArray(first[0])) {
      return data.frames.map((L, i) => ({ time: i / 24, world: L.map((p) => ({ x: p[0], y: p[1], z: p[2], visibility: p[3] == null ? 1 : p[3] })) }));
    }
    if (first && Array.isArray(first.world)) {
      return data.frames.map((fr) => ({ time: fr.time || 0, world: fr.world.map((p) => ({ x: p[0], y: p[1], z: p[2], visibility: p[3] == null ? 1 : p[3] })) }));
    }
    if (first && Array.isArray(first.landmarks)) {
      return data.frames.map((f, i) => ({ time: i / 24, world: f.landmarks.map((p) => ({ x: p.x ?? p[0], y: p.y ?? p[1], z: p.z ?? p[2], visibility: p.visibility ?? 1 })) }));
    }
  }
  return null;
}
init();
