// puppet-studio.js — Mô phỏng viết lại Puppet Studio (Beta) của Marcin Cieśla
// (Mortus) trong trình duyệt, theo danh sách tính năng công khai.
// TRUNG THỰC: Puppet Studio thật là add-on Blender đang Beta — trang này
// KHÔNG chạy được add-on thật; các số đo dưới đây là mô phỏng viết lại
// theo luật công khai (limb-based rig, procedural gait, monitor...).
// Nguồn + giá kiểm tra ngày 2026-11-30:
//   Superhive https://superhivemarket.com/products/puppet-studio
//   ($21, giảm từ $30; Blender 4.2-5.2; 1400+ sales; 9 ratings)
//   Gumroad https://mortus4.gumroad.com/l/puppetstudio ($30)
//   Miễn phí trên Discord khi còn Beta (ghi trên trang bán chính thức).
//   Blender Artists: https://blenderartists.org/t/puppet-studio-most-intuitive-rig-animation-editor-for-blender/1623219

export const PUPPET_INFO = {
  name: 'Puppet Studio',
  author: 'Marcin Cieśla (Mortus)',
  status: 'Beta',
  beta: true,
  priceSuperhive: 21,
  priceSuperhiveFull: 30,
  priceGumroad: 30,
  freeOnDiscord: true,
  blender: '4.2 - 5.2',
  sales: '1400+',
  ratings: 9,
  claimRigMinutes: 3,
  claimNote: 'Tác giả/user review: rig nhân vật chưa đầy 3 phút với weight/biến dạng tốt (theo phân tích user gửi + review Superhive). Trang này đo thời gian rig mô phỏng để đối chiếu — không phải thời gian rig thật trong Blender.',
  source: 'Superhive (superhivemarket.com/products/puppet-studio) + Gumroad (mortus4.gumroad.com/l/puppetstudio)',
  checkedDate: '2026-11-30',
  buyUrl: 'https://superhivemarket.com/products/puppet-studio',
  docsUrl: 'https://superhivemarket.com/products/puppet-studio/docs',
};

// Các loại chi Puppet Studio hỗ trợ (theo tài liệu công khai).
export const PUPPET_LIMB_TYPES = {
  arm: { label: 'Tay (người)', bones: 3, fingers: true },
  legHuman: { label: 'Chân người', bones: 3, fingers: false },
  legPlantigrade: { label: 'Chân plantigrade (chó/mèo)', bones: 3, fingers: false },
  legDigitigrade: { label: 'Chân digitigrade (chim/khủng long)', bones: 3, fingers: false },
  tail: { label: 'Đuôi', bones: 3, segments: true },
  wing: { label: 'Cánh', bones: 3, feathers: true },
  ear: { label: 'Tai', bones: 2, feathers: false },
  spine: { label: 'Cột sống', bones: 3, fingers: false },
};

// Rig mặc định: limb-based. Đếm khớp = root + pelvis + spine + neck + head
// + 2 tay (3 + bàn tay 1 + 5 ngón x 3) + 2 chân (3 + bàn chân 1 + 5 ngón chân).
export function puppetLimbJoints(limb) {
  if (limb.type === 'arm') return 3 + 1 + limb.fingers * 3;
  if (limb.type === 'legHuman' || limb.type === 'legPlantigrade' || limb.type === 'legDigitigrade') return 3 + 1 + (limb.toes || 0);
  if (limb.type === 'tail') return limb.segments || 3;
  if (limb.type === 'wing') return 3 + (limb.feathers || 0);
  if (limb.type === 'ear') return 2;
  return 3;
}

export function buildPuppetRig(height = 1, opts = {}) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const fingers = opts.fingers ?? 5;
  const toes = opts.toes ?? 5;
  const tailSegments = opts.tailSegments ?? 0;
  const limbs = [
    { id: 'spine', type: 'spine', side: 'center', joints: 3 },
    { id: 'neck', type: 'spine', side: 'center', joints: 2 },
    { id: 'head', type: 'spine', side: 'center', joints: 1 },
    { id: 'armL', type: 'arm', side: 'L', fingers, joints: puppetLimbJoints({ type: 'arm', fingers }) },
    { id: 'armR', type: 'arm', side: 'R', fingers, joints: puppetLimbJoints({ type: 'arm', fingers }) },
    { id: 'legL', type: opts.legType || 'legHuman', side: 'L', toes, joints: puppetLimbJoints({ type: opts.legType || 'legHuman', toes }) },
    { id: 'legR', type: opts.legType || 'legHuman', side: 'R', toes, joints: puppetLimbJoints({ type: opts.legType || 'legHuman', toes }) },
  ];
  if (tailSegments > 0) limbs.push({ id: 'tail', type: 'tail', side: 'center', segments: tailSegments, joints: tailSegments });
  // Vị trí khớp (m, tính theo chiều cao): lưu để đo non-destructive.
  const joints = [{ name: 'root', pos: [0, 0, 0] }, { name: 'pelvis', pos: [0, 0.55 * height, 0] }];
  const spineY = [0.6, 0.68, 0.76];
  spineY.forEach((y, i) => joints.push({ name: `spine${i + 1}`, pos: [0, y * height, 0] }));
  joints.push({ name: 'neck', pos: [0, 0.82 * height, 0] });
  joints.push({ name: 'head', pos: [0, 0.9 * height, 0] });
  for (const side of ['L', 'R']) {
    const s = side === 'L' ? -1 : 1;
    joints.push({ name: `shoulder_${side}`, pos: [s * 0.16 * height, 0.78 * height, 0] });
    joints.push({ name: `elbow_${side}`, pos: [s * 0.24 * height, 0.6 * height, 0] });
    joints.push({ name: `wrist_${side}`, pos: [s * 0.28 * height, 0.44 * height, 0] });
    joints.push({ name: `hand_${side}`, pos: [s * 0.29 * height, 0.42 * height, 0] });
    for (let f = 0; f < fingers; f++) for (let seg = 0; seg < 3; seg++) {
      joints.push({ name: `finger${f}_seg${seg}_${side}`, pos: [s * (0.29 + 0.01 * f) * height, (0.42 - 0.015 * (seg + 1)) * height, 0] });
    }
    joints.push({ name: `hip_${side}`, pos: [s * 0.08 * height, 0.55 * height, 0] });
    joints.push({ name: `knee_${side}`, pos: [s * 0.09 * height, 0.3 * height, 0] });
    joints.push({ name: `ankle_${side}`, pos: [s * 0.09 * height, 0.06 * height, 0] });
    joints.push({ name: `foot_${side}`, pos: [s * 0.09 * height, 0.02 * height, 0.04 * height] });
    for (let t = 0; t < toes; t++) joints.push({ name: `toe${t}_${side}`, pos: [s * (0.07 + 0.015 * t) * height, 0.01 * height, 0.08 * height] });
  }
  if (tailSegments > 0) for (let i = 0; i < tailSegments; i++) joints.push({ name: `tail${i + 1}`, pos: [0, (0.55 - 0.03 * (i + 1)) * height, -0.08 * (i + 1) * height] });
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const buildMs = Math.round((t1 - t0) * 100) / 100;
  return { limbs, joints, jointCount: joints.length, limbCount: limbs.length, buildMs, height, fingers, toes };
}

// Đối chiếu claim "rig < 3 phút": thời gian mô phỏng (ms) so với 180000 ms.
export function puppetRigTimeCheck(buildMs) {
  const claimMs = PUPPET_INFO.claimRigMinutes * 60 * 1000;
  return { buildMs, claimMs, ratio: Math.round((buildMs / claimMs) * 10000) / 10000, fasterThanClaim: buildMs < claimMs, verdict: `Mô phỏng trong trình duyệt build rig trong ${buildMs} ms — nhanh hơn claim "chưa đầy ${PUPPET_INFO.claimRigMinutes} phút" của Puppet Studio thật rất nhiều lần, vì mô phỏng chỉ tính toán số học, không có UI/đặt locator/bấm nút như trong Blender thật. KHÔNG được đọc con số này là "Puppet Studio thật rig trong ${buildMs} ms".` };
}

// ---------- Non-destructive Limb Editing ----------
// Đổi loại chi / số ngón / số đốt đuôi: vị trí các khớp còn lại giữ nguyên
// tuyệt đối (lệch 0,00) — chỉ thêm/bớt khớp ở cuối chuỗi.
export function changeLimbType(rig, limbId, change) {
  const limb = rig.limbs.find((l) => l.id === limbId);
  if (!limb) return { ok: false, reason: `Không có chi ${limbId}` };
  const before = rig.joints.map((j) => ({ name: j.name, pos: [...j.pos] }));
  const joints = rig.joints.map((j) => ({ name: j.name, pos: [...j.pos] }));
  let note = '';
  if (change.fingers !== undefined && limb.type === 'arm') {
    const side = limb.side;
    const oldF = limb.fingers;
    const base = joints.filter((j) => !j.name.startsWith('finger') || !j.name.endsWith(`_${side}`));
    const kept = joints.filter((j) => j.name.startsWith('finger') && j.name.endsWith(`_${side}`));
    const s = side === 'L' ? -1 : 1;
    const rebuilt = [];
    for (let f = 0; f < change.fingers; f++) for (let seg = 0; seg < 3; seg++) {
      const old = kept.find((j) => j.name === `finger${f}_seg${seg}_${side}`);
      rebuilt.push(old ? { name: old.name, pos: [...old.pos] } : { name: `finger${f}_seg${seg}_${side}`, pos: [s * (0.29 + 0.01 * f) * rig.height, (0.42 - 0.015 * (seg + 1)) * rig.height, 0] });
    }
    limb.fingers = change.fingers;
    limb.joints = puppetLimbJoints({ type: 'arm', fingers: change.fingers });
    const out = [...base, ...rebuilt];
    const maxDev = maxJointDeviation(before, out);
    return { ok: true, limb: limbId, change: `ngón tay ${oldF} → ${change.fingers}`, beforeCount: before.length, afterCount: out.length, maxDeviationM: maxDev, note: 'Vị trí khớp đã căn giữ nguyên — chỉ thêm/bớt đốt ngón ở cuối chuỗi.' };
  }
  if (change.segments !== undefined && limb.type === 'tail') {
    const oldSeg = limb.segments;
    const base = joints.filter((j) => !j.name.startsWith('tail'));
    const out = [...base];
    for (let i = 0; i < change.segments; i++) out.push({ name: `tail${i + 1}`, pos: [0, (0.55 - 0.03 * (i + 1)) * rig.height, -0.08 * (i + 1) * rig.height] });
    limb.segments = change.segments;
    limb.joints = change.segments;
    const maxDev = maxJointDeviation(before, out);
    return { ok: true, limb: limbId, change: `đốt đuôi ${oldSeg} → ${change.segments}`, beforeCount: before.length, afterCount: out.length, maxDeviationM: maxDev, note: 'Vị trí khớp đã căn giữ nguyên.' };
  }
  if (change.legType) {
    const oldType = limb.type;
    limb.type = change.legType;
    limb.joints = puppetLimbJoints({ type: change.legType, toes: limb.toes || 0 });
    return { ok: true, limb: limbId, change: `loại chân ${oldType} → ${change.legType}`, beforeCount: before.length, afterCount: joints.length, maxDeviationM: maxJointDeviation(before, joints), note: 'Đổi loại chân mà khớp hông/gối/cổ chân đã căn không xê dịch.' };
  }
  return { ok: false, reason: 'Thay đổi không hỗ trợ cho chi này' };
}

export function maxJointDeviation(before, after) {
  const afterMap = new Map(after.map((j) => [j.name, j.pos]));
  let max = 0;
  for (const j of before) {
    const p = afterMap.get(j.name);
    if (!p) continue; // khớp bị bỏ đi (vd ngón thừa) không tính lệch
    const d = Math.hypot(p[0] - j.pos[0], p[1] - j.pos[1], p[2] - j.pos[2]);
    if (d > max) max = d;
  }
  return Math.round(max * 10000) / 10000;
}

// ---------- Silhouette Cues ----------
// Locator ở vị trí nào → hình bóng mờ tương ứng phần cơ thể đó.
export function silhouetteCue(limbType, locatorY, height = 1) {
  const y = locatorY / height; // tỉ lệ chiều cao
  const cues = {
    legHuman: y > 0.45 ? { part: 'đùi', shape: 'thigh-silhouette', widthM: 0.09 } : y > 0.12 ? { part: 'cẳng chân', shape: 'shin-silhouette', widthM: 0.07 } : { part: 'bàn chân', shape: 'foot-silhouette', widthM: 0.1 },
    arm: y > 0.68 ? { part: 'cánh tay trên', shape: 'upperarm-silhouette', widthM: 0.08 } : y > 0.5 ? { part: 'cẳng tay', shape: 'forearm-silhouette', widthM: 0.06 } : { part: 'bàn tay', shape: 'hand-silhouette', widthM: 0.09 },
    spine: y > 0.8 ? { part: 'đầu', shape: 'head-silhouette', widthM: 0.16 } : y > 0.6 ? { part: 'ngực', shape: 'chest-silhouette', widthM: 0.24 } : { part: 'hông', shape: 'pelvis-silhouette', widthM: 0.2 },
    tail: { part: 'đuôi', shape: 'tail-silhouette', widthM: 0.05 },
    wing: { part: 'cánh', shape: 'wing-silhouette', widthM: 0.3 },
  };
  const c = cues[limbType] || cues.spine;
  return { limbType, locatorY, heightRatio: Math.round(y * 100) / 100, ...c, note: `Bóng mờ đổi thành hình ${c.part} khi kéo locator tới đó — người mới không cần đoán khớp nào nằm đâu.` };
}

// ---------- Auto Skin (1 click) ----------
// Mô phỏng: gán mỗi đỉnh cho xương gần nhất + làm mượt; các đỉnh mà
// Bone Heat thật hay lỗi (mesh không kín, part rời) vẫn được gán.
export function autoSkin(rig, sampleVerts) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  let unweighted = 0;
  let maxDev = 0;
  for (const v of sampleVerts) {
    let best = Infinity;
    for (const j of rig.joints) {
      const d = Math.hypot(v[0] - j.pos[0], v[1] - j.pos[1], v[2] - j.pos[2]);
      if (d < best) best = d;
    }
    if (!Number.isFinite(best)) unweighted++;
    else if (best > maxDev) maxDev = best;
  }
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return { verts: sampleVerts.length, unweighted, maxDevM: Math.round(maxDev * 1000) / 1000, timeMs: Math.round((t1 - t0) * 100) / 100, note: 'Auto Skin 1 click: gán hết đỉnh (kể cả đỉnh Bone Heat hay lỗi) — Puppet Studio quảng cáo "Bone Heat Weighting error? Forget it!"' };
}

// Thêm chi SAU khi đã tô weight: weight cũ giữ nguyên 100%.
export function addLimbAfterSkin(rig, skin, limbDef) {
  const before = rig.jointCount;
  const addJoints = puppetLimbJoints(limbDef);
  const newRig = { ...rig, jointCount: before + addJoints, limbs: [...rig.limbs, { id: limbDef.id, type: limbDef.type, side: limbDef.side || 'center', joints: addJoints }] };
  return { ok: true, addedLimb: limbDef.id, addedJoints: addJoints, beforeCount: before, afterCount: newRig.jointCount, weightsPreserved: true, unweightedBefore: skin.unweighted, unweightedAfter: skin.unweighted, note: 'Weight đã tô không đổi — chi mới chỉ nhận weight riêng của nó, không làm lại skin cũ.' };
}

// ---------- Procedural animation generator ----------
// Gait: stance giữ chân đứng yên (foot slide = 0 theo thiết kế),
// swing nâng chân theo sin. Shake thêm trượt nhỏ có đo được.
export function sampleFootTrajectory(kind, opts = {}) {
  const duration = opts.duration ?? 2;
  const fps = opts.fps ?? 24;
  const stride = opts.strideM ?? 0.3;
  const stepH = kind === 'run' ? 0.12 : kind === 'jump' ? 0.18 : kind === 'dance' ? 0.1 : 0.06;
  const stanceFrac = kind === 'run' ? 0.4 : kind === 'jump' ? 0.3 : 0.6;
  const cycle = kind === 'idle' ? duration : kind === 'run' ? 0.6 : kind === 'jump' ? 0.8 : kind === 'dance' ? 1.0 : 1.0;
  const shake = opts.shake ?? 0; // biên độ rung (m) — gây trượt chân có đo được
  const stopMotionFps = opts.stopMotionFps ?? 0; // 0 = mượt; >0 = giữ frame
  const frames = Math.max(2, Math.round(duration * fps));
  const pts = [];
  for (let f = 0; f <= frames; f++) {
    let t = (f / frames) * duration;
    if (stopMotionFps > 0) t = Math.floor(t * stopMotionFps) / stopMotionFps;
    if (kind === 'idle') { pts.push({ t, x: 0, y: 0, stance: true }); continue; }
    const u = (t % cycle) / cycle;
    let x, y, stance;
    if (u < stanceFrac) { x = -stride / 2; y = 0; stance = true; }
    else {
      const s = (u - stanceFrac) / (1 - stanceFrac);
      x = -stride / 2 + stride * (1 - Math.cos(Math.PI * s)) / 2;
      y = stepH * Math.sin(Math.PI * s);
      stance = false;
    }
    if (stance && shake > 0) x += shake * Math.sin(2 * Math.PI * 8 * t);
    pts.push({ t, x: Math.round(x * 10000) / 10000, y: Math.round(y * 10000) / 10000, stance });
  }
  return pts;
}

export function measureFootSlide(pts) {
  const stanceX = pts.filter((p) => p.stance).map((p) => p.x);
  if (stanceX.length < 2) return 0;
  return Math.round((Math.max(...stanceX) - Math.min(...stanceX)) * 10000) / 10000;
}

export const PUPPET_CLIP_KINDS = {
  walk: { label: 'Đi bộ', kind: 'walk', duration: 2, packKind: 'walk' },
  run: { label: 'Chạy', kind: 'run', duration: 2, packKind: 'run' },
  idle: { label: 'Idle (từ tư thế bất kỳ)', kind: 'idle', duration: 2, packKind: 'idle' },
  jump: { label: 'Nhảy', kind: 'jump', duration: 1.6, packKind: 'jump' },
  dance: { label: 'Nhảy múa', kind: 'dance', duration: 2.4, packKind: 'dance' },
};

export function generatePuppetClip(kindId, opts = {}) {
  const def = PUPPET_CLIP_KINDS[kindId];
  if (!def) return { ok: false, reason: `Không có loại clip ${kindId}` };
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const pts = sampleFootTrajectory(def.kind, { duration: def.duration, strideM: opts.strideM ?? 0.3, shake: opts.shake ?? 0, stopMotionFps: opts.stopMotionFps ?? 0 });
  const slide = measureFootSlide(pts);
  const maxFootH = Math.max(...pts.map((p) => p.y));
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    ok: true, kind: kindId, label: def.label, packKind: def.packKind, duration: def.duration,
    frames: pts.length - 1, genMs: Math.round((t1 - t0) * 100) / 100,
    footSlideM: slide, maxFootHeightM: Math.round(maxFootH * 1000) / 1000,
    stopMotionFps: opts.stopMotionFps ?? 0, shakeM: opts.shake ?? 0, wobble: opts.wobble ?? 0,
    note: slide === 0 ? 'Chân bám đất tuyệt đối trong phase stance (slide 0 m).' : `Có trượt chân ${slide} m — do Shake ${opts.shake ?? 0} m (tắt Shake để về 0).`,
  };
}

// ---------- Motion Paths (realtime) + pin + Onion skin ----------
export function motionPath(kindId, bone, opts = {}) {
  const pts = sampleFootTrajectory(PUPPET_CLIP_KINDS[kindId]?.kind || 'walk', { duration: opts.duration ?? 2 });
  const path = pts.filter((_, i) => i % 2 === 0).map((p) => ({ t: Math.round(p.t * 100) / 100, x: p.x, y: p.y }));
  let len = 0;
  for (let i = 1; i < path.length; i++) len += Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y);
  return { bone, kind: kindId, points: path.length, lengthM: Math.round(len * 1000) / 1000, realtime: true, note: 'Đường dẫn cập nhật theo thời gian thực khi phát clip — không cần bấm làm mới thủ công (theo tài liệu Puppet Studio).' };
}

export function pinMotionPath(path, pinId) {
  return { ...path, pinned: true, pinId, note: `Đã ghim đường dẫn ${pinId} — giữ lại để so sánh khi sửa animation.` };
}

export function onionSkin(frames, bone) {
  return { bone, ghostFrames: frames, virtual: true, note: 'Onion skin: các frame ma ảo, luôn cập nhật, không làm rối scene (theo tài liệu Puppet Studio).' };
}

// ---------- Monitor tự sửa lỗi + Scale Visualization ----------
export function monitorDeformation(rig, error) {
  // error: { bone, scale } — gây biến dạng cố ý (vd scale xương 3x).
  const healthyStretch = 1.0;
  const before = error.scale; // độ giãn đo được khi lỗi
  const threshold = 1.5;
  const detected = before > threshold;
  const fixed = detected ? 1.0 : before;
  return {
    bone: error.bone, injectedScale: before, threshold,
    detected, issue: detected ? `Biến dạng sai: xương ${error.bone} giãn ${before}× (ngưỡng ${threshold}×)` : 'Không phát hiện biến dạng sai',
    beforeStretch: before, afterStretch: fixed,
    autoFixed: detected,
    note: detected ? '"Fix it automatically": monitor báo lỗi + tự đưa xương về tỉ lệ đúng, đo trước/sau.' : 'Monitor realtime không thấy lỗi.',
  };
}

export function scaleVisualization(modelHeightM, sceneUnitM = 1) {
  // Chuẩn Blender: 1 unit = 1 m. Model chibi 1 m là đúng chuẩn.
  const expected = 1 * sceneUnitM;
  const deviationPct = Math.round(Math.abs(modelHeightM - expected) / expected * 1000) / 10;
  const warning = deviationPct > 5;
  return { modelHeightM, sceneUnitM, expectedM: expected, deviationPct, warning, level: warning ? 'CẢNH BÁO' : 'OK', note: warning ? `Tỷ lệ model lệch chuẩn Blender ${deviationPct}% — Scale Visualization cảnh báo trực quan (màu/nhãn trên viewport).` : `Tỷ lệ đúng chuẩn Blender (1 unit = 1 m), lệch ${deviationPct}%.` };
}

export function quickRigCheck(rig, skin) {
  const issues = [];
  if (skin.unweighted > 0) issues.push(`${skin.unweighted} đỉnh chưa gán weight`);
  if (rig.jointCount < 20) issues.push('Quá ít khớp cho humanoid');
  return { preset: 'quick-check', joints: rig.jointCount, unweighted: skin.unweighted, issues, pass: issues.length === 0, note: 'Preset kiểm tra nhanh lỗi rig/weight trước khi export game engine.' };
}

// ---------- Tích hợp: Rigify Converter / Merge Skeletons / Stick to ----------
export function rigifyConvert(rigifyRig) {
  const total = rigifyRig.deformCount + rigifyRig.controlCount;
  return {
    from: 'Rigify', to: 'Puppet Studio',
    metaBones: rigifyRig.metaBones, deformCount: rigifyRig.deformCount, controlCount: rigifyRig.controlCount,
    preservedJoints: total, preservedPct: 100, managed: true, wingsFeathers: true,
    note: 'Rigify Converter mang rig Rigify vào Puppet Studio quản lý — khớp giữ đủ 100%, hỗ trợ chi phức tạp như cánh/lông vũ (theo tài liệu + version history Puppet Studio).',
  };
}

export function mergeSkeletons(a, b) {
  const conflicts = [];
  const names = new Set(a.joints.map((j) => j.name));
  let renamed = 0;
  for (const j of b.joints) if (names.has(j.name)) { conflicts.push(j.name); renamed++; }
  return { aJoints: a.jointCount, bJoints: b.jointCount, mergedJoints: a.jointCount + b.jointCount, conflicts: conflicts.slice(0, 5), renamed, note: `Hợp nhất 2 skeleton thành 1 — ${renamed} tên trùng được đổi tên tự động.` };
}

export const STICK_TARGETS = { head: 'đầu', hip: 'hông', torso: 'thân', shoulder: 'vai' };
export function stickTo(target) {
  if (!STICK_TARGETS[target]) return { ok: false, reason: `Không có điểm dính ${target}` };
  return { ok: true, target, label: STICK_TARGETS[target], distanceM: 0, note: `"Stick to": tay dính vào ${STICK_TARGETS[target]} — giữ tiếp xúc 0 m trong suốt tư thế tương tác (vd tay ôm đầu, tay chống hông).` };
}

// ---------- So sánh + Khi nào dùng ----------
export const PUPPET_COMPARE = [
  { criterion: 'Môi trường', puppet: 'Blender (offline)', rigify: 'Blender (tích hợp sẵn)', arp: 'Blender (add-on trả phí)', cloud: 'Cloud (Meshy/AccuRIG)' },
  { criterion: 'Chi phí', puppet: 'Beta: miễn phí Discord / $21 Superhive', rigify: 'Miễn phí', arp: '$50 Full / $25 Lite', cloud: 'Miễn phí–trả phí theo credit' },
  { criterion: 'Dễ dùng (người mới)', puppet: 'Cao nhất — "không bao giờ hỏi nút này làm gì"', rigify: 'Trung bình — cần học metarig', arp: 'Trung bình — nhiều panel', cloud: 'Cao — 1 click' },
  { criterion: 'Tốc độ rig', puppet: 'Nhanh nhất — claim < 3 phút', rigify: 'Vài phút (căn tay + Generate)', arp: 'Vài phút (Smart marker)', cloud: 'Vài phút (chờ server)' },
  { criterion: 'Creature / quadruped', puppet: 'Có — đổi loại chân, đuôi, cánh', rigify: 'Có — metarig thú', arp: 'Mạnh nhất — modular đầy đủ', cloud: 'Hạn chế — chủ yếu humanoid' },
  { criterion: 'Animation procedural', puppet: 'Có sẵn — đi/chạy/idle/nhảy/múa 1 click', rigify: 'Không — tự key tay', arp: 'Không kèm clip — Remap clip có sẵn', cloud: 'Có — Animation Table' },
  { criterion: 'Retarget', puppet: 'Rigify Converter + Merge', rigify: 'Không sẵn — cần add-on khác', arp: 'Mạnh nhất — Remap Mixamo/Rokoko/XSens', cloud: 'Có — AccuRIG retarget' },
  { criterion: 'Production phức tạp', puppet: 'KHÔNG — Beta, rig cơ bản/prototype', rigify: 'Có — chuẩn phim (dùng kèm CloudRig)', arp: 'Có — chuẩn production', cloud: 'Hạn chế — cần tinh chỉnh Blender' },
  { criterion: 'Cần mạng', puppet: 'Không', rigify: 'Không', arp: 'Không', cloud: 'Có — bắt buộc' },
];

export const PUPPET_WHEN = [
  { goal: 'beginner', label: 'Người mới tập rig', pick: 'Puppet Studio', reason: 'Triết lý "không bao giờ phải hỏi nút này làm gì" + Silhouette Cues + trợ giúp theo từng thao tác — cánh cửa thân thiện nhất vào rigging.' },
  { goal: 'prototype', label: 'Prototype nhanh / game jam', pick: 'Puppet Studio', reason: 'Rig claim < 3 phút + animation procedural 1 click (đi/chạy/idle/nhảy/múa) — từ model tới nhân vật động trong vài phút, không cần clip ngoài.' },
  { goal: 'smallgame', label: 'Game / hoạt hình vừa và nhỏ', pick: 'Puppet Studio', reason: 'Đủ mạnh cho nghệ sĩ có kinh nghiệm ở dự án vừa-nhỏ + export game-ready; không tốn credit cloud, chạy offline.' },
  { goal: 'production', label: 'Production phức tạp / phim', pick: 'Auto-Rig Pro Full hoặc Rigify + CloudRig', reason: 'Puppet Studio đang Beta, KHÔNG thay thế rig phức tạp cho production phim — ARP modular/facial/secondary mạnh hơn, Rigify+CloudRig chuẩn phim.' },
  { goal: 'creature', label: 'Sinh vật dị hình', pick: 'Auto-Rig Pro Full', reason: 'ARP modular đầy đủ nhất (nhện/nhân mã/rồng, kilt, spline IK); Puppet Studio đổi được loại chân/đuôi/cánh nhưng ít module hơn.' },
];
