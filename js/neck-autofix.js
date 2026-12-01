// neck-autofix.js — automatic Neck/Head geometry fix ("Tự động sửa lỗi skeleton").
// Pure module (no THREE, no DOM). Imported by js/app.js for the
// #btn-neck-autofix handler; the Node harness (test/test-neck-autofix.js)
// imports the same functions and measures them on the real nv2 files.
//
// THE PROBLEM (observed live on 3DLabTools + in this clone):
// a mesh-only character whose head/neck shell is hollow around the central
// axis fails the Neck/Head surrounding-geometry check with 0 vertices near
// the Neck points: "Skeleton not usable: Neck has no surrounding geometry.
// Skin weights were not generated." The manual fix (NeckFix v3, done in
// Blender in another chat, proven on nv2: 0 -> 306 verts at Neck, the real
// site then generated Standard 64) adds a solid neck cylinder + head core
// hidden inside the hollow shell. This module computes the same fix from
// the mesh itself, in the browser, with one button press.
//
// THE RECIPE (fractions of the character height H; the axis is x=0, z=0 —
// exactly the points js/rig.js checkNeckHeadGeometry measures, so the fix
// is verified by the same function that reported the error):
//   - neck cylinder: y 0.60H -> 0.94H, radius tapering 0.045H -> 0.030H
//     (must stay < the 0.05*H check radius, otherwise its wall vertices do
//     not count; and < the shell's inner radius, so it stays hidden).
//   - one dense ball (UV sphere, radius 0.035H) centred on EACH of the 6
//     check points (neck 0.78/0.80/0.82H, head 0.88/0.90/0.92H) — every
//     ball vertex is within 0.035 of its point, so each point gets ~100
//     vertices from its own ball plus neighbours and the cylinder.
//   - head ellipsoid: centre [0, 0.90H, 0], radii (0.055H, 0.065H, 0.055H).
// Target: every check point >= 50 vertices within 0.05*H (self-imposed bar,
// measured, not assumed — the module re-runs the check on the merged mesh
// and refuses if the bar is not met).
//
// HONESTY RULES (the module refuses rather than fakes):
//   - already usable -> 'already-usable' (no-op, adds nothing).
//   - already rigged (opts.hasRig) -> 'already-rigged' (no-op).
//   - not an upright biped (Y is not the largest bbox dimension, or the
//     x=0/z=0 axis does not pass through the footprint, e.g. a horizontal
//     quadruped like the soidown wolf) -> 'not-upright' + reason.
//   - bodyForm 'quadruped' (from detectBodyForm) -> 'not-applicable' +
//     reason: the human neck check does not apply to a horizontal body —
//     NOT a hard refusal and NOT in NECK_FIX_FALLBACK_OK; the pipeline
//     routes to the quadruped module instead of rigging on with human joints.
//   - any added vertex fails the hidden test -> 'not-hidden' + detail, and
//     NO geometry is returned (nothing is added).
//   - counts after the fix below the bar -> 'counts-too-low'.
// HIDDEN TEST (silhouette enclosure, measured on the real mesh): an added
// vertex at height y is hidden iff it lies inside the mesh bbox AND, in
// the horizontal slab |y_orig - y| <= 0.03H, original vertices exist in all
// 8 angular sectors around the axis and the vertex radius is smaller than
// the shell radius in its own sector — i.e. shell geometry lies beyond it
// in every horizontal direction, so it cannot poke out of the silhouette.
// The shell radius is taken over the vertex's sector AND its two neighbours:
// the app measures on SAMPLED positions (~4000 verts), where a single
// 45-degree sector can be nearly empty and give a false refusal (measured
// on nv2_1: 2/1024 verts failed on sampling noise alone, r=0.021 vs 0.021,
// while the same verts pass on full positions). The all-sectors-non-empty
// requirement still proves the shell surrounds the axis. LIMIT: this proves
// enclosure inside the horizontal silhouette, not invisibility through a
// head/torso gap; for nv2 the gap is <= ~0.02H and the cylinder reads as a
// neck (same as the proven Blender NeckFix). The docs state this limit plainly.

import { countVertsNear, checkNeckHeadGeometry, neckCheckAxis, detectBodyForm } from './rig.js';

// Check points — MUST match js/rig.js checkNeckHeadGeometry exactly
// (neck 0.78/0.80/0.82H, head 0.88/0.90/0.92H, x=0, z=0, radius 0.05*H).
// Khi có proportions đo được: neckCheckPoints(height, neckCheckAxis(p))
// trả đúng các điểm mà checkNeckHeadGeometry đo (trục dịch theo đầu/cổ
// thật — gù, đầu to, cổ dài). Không truyền axis = mặc định cũ.
export const NECK_CHECK_FRACS = { neck: [0.78, 0.80, 0.82], head: [0.88, 0.90, 0.92] };
// Fraction of H — the effective check radius is CHECK_RADIUS * H
// (js/rig.js checkNeckHeadGeometry uses 0.05 * height). Kept exported for
// the harness; no code path uses the bare 0.05 as an absolute radius.
export const CHECK_RADIUS = 0.05;
export const MIN_VERTS_PER_POINT = 50; // self-imposed bar for a robust fix

// Fix geometry (fractions of H).
export const NECKFIX_CYLINDER = { y0: 0.60, y1: 0.94, rBottom: 0.045, rTop: 0.030, rings: 35, radial: 12 };
export const NECKFIX_BALL_RADIUS = 0.035;
export const NECKFIX_HEAD_ELLIPSOID = { centerY: 0.90, rx: 0.055, ry: 0.065, rz: 0.055 };
export const NECKFIX_BALL_BANDS = 8;
export const NECKFIX_BALL_SEGMENTS = 12;

export function neckCheckPoints(height, neckAxis = null) {
  const axis = neckAxis || { x: 0, z: 0, neck: NECK_CHECK_FRACS.neck, head: NECK_CHECK_FRACS.head };
  return {
    neck: axis.neck.map((f) => [axis.x * height, f * height, axis.z * height]),
    head: axis.head.map((f) => [axis.x * height, f * height, axis.z * height]),
  };
}

export function bboxOf(positions) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of positions) {
    for (let k = 0; k < 3; k++) { if (p[k] < min[k]) min[k] = p[k]; if (p[k] > max[k]) max[k] = p[k]; }
  }
  return { min, max, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] };
}

// Upright-biped guard: Y must be the largest bbox dimension (a horizontal
// quadruped's length beats its height) and the check axis (x=0, z=0) must
// pass through the footprint — otherwise the Neck/Head points measured by
// js/rig.js are meaningless for this mesh and no fix is attempted.
// form = 'quadruped' (từ detectBodyForm) → kiểm tra cổ kiểu người KHÔNG
// ÁP DỤNG: trả {ok:false, notApplicable:true} để pipeline chuyển sang
// dạng thú, thay vì từ chối cứng 'not-upright'.
export function uprightCheck(bbox, form = null) {
  if (form === 'quadruped') {
    return { ok: false, notApplicable: true,
      reason: 'Kiểm tra cổ kiểu người không áp dụng cho thân ngang 4 chân — chuyển sang dạng thú (rig 4 chân, xem js/rig-quadruped.js).' };
  }
  const { min, max, size } = bbox;
  if (!(size[1] >= size[0] && size[1] >= size[2])) {
    return { ok: false, reason: `Không phải dạng người đứng thẳng: chiều cao Y ${size[1].toFixed(2)}m nhỏ hơn chiều dài/rộng (X ${size[0].toFixed(2)}m, Z ${size[2].toFixed(2)}m) — có thể là quadruped nằm ngang, không tự sửa được.` };
  }
  if (min[0] > 0 || max[0] < 0 || min[2] > 0 || max[2] < 0) {
    return { ok: false, reason: 'Trục cổ (x=0, z=0) không đi qua thân nhân vật — nhân vật lệch khỏi gốc tọa độ, không tự sửa được.' };
  }
  return { ok: true, reason: null };
}

// ---------- fallback decision (rig on without the fix?) ----------
// Statuses for which rigging on WITHOUT the added neck geometry is still
// meaningful: the character IS an upright biped, only the fix geometry
// cannot be hidden inside the shell ('not-hidden': a few top verts would
// poke out of a thin helmet crown) or the counts stay below the bar
// ('counts-too-low'). The pipeline then places the Neck joints by height
// ratio and skins them to the nearest head/chest verts, and Test Rig
// measures the real deformation afterwards — it never claims the neck is
// fixed. 'not-upright' (horizontal quadruped) stays a HARD refusal:
// height-ratio humanoid joints would be meaningless there, and so do
// 'already-usable' / 'already-rigged' (not a refusal that needs a fallback).
export const NECK_FIX_FALLBACK_OK = ['not-hidden', 'counts-too-low'];
export function canRigWithoutNeckFix(res) {
  return !!res && NECK_FIX_FALLBACK_OK.includes(res.status);
}

// ---------- indexed geometry builders (positions only; winding outward) ----------
// UV sphere: pole + (bands-1) rings + pole. Outward winding verified by the
// harness (face normal vs radial direction).
function uvSphere(center, radii, bands, segments) {
  const [cx, cy, cz] = center, [rx, ry, rz] = radii;
  const verts = [[cx, cy + ry, cz]]; // north pole, index 0
  for (let i = 1; i < bands; i++) {
    const phi = (i / bands) * Math.PI;
    const sp = Math.sin(phi), cp = Math.cos(phi);
    for (let j = 0; j < segments; j++) {
      const th = (j / segments) * Math.PI * 2;
      verts.push([cx + rx * sp * Math.cos(th), cy + ry * cp, cz + rz * sp * Math.sin(th)]);
    }
  }
  const south = verts.length;
  verts.push([cx, cy - ry, cz]); // south pole
  const ring = (i) => 1 + (i - 1) * segments; // ring i (1..bands-1) start index
  const idx = [];
  for (let j = 0; j < segments; j++) idx.push(0, ring(1) + ((j + 1) % segments), ring(1) + j); // top fan
  // Middle quads. NOTE the winding is the OPPOSITE of the cylinder's:
  // sphere rings go DOWN as i increases (phi grows), cylinder rings go UP,
  // so (a,b,c),(a,c,d) is outward here. (Measured: the cylinder pattern
  // gave negative signed volume for the spheres.)
  for (let i = 1; i < bands - 1; i++) {
    for (let j = 0; j < segments; j++) {
      const a = ring(i) + j, b = ring(i) + ((j + 1) % segments);
      const d = ring(i + 1) + j, c = ring(i + 1) + ((j + 1) % segments);
      idx.push(a, b, c, a, c, d);
    }
  }
  const last = ring(bands - 1);
  for (let j = 0; j < segments; j++) idx.push(south, last + j, last + ((j + 1) % segments)); // bottom fan
  return { verts, idx };
}

function cylinder(y0, y1, r0, r1, rings, segments) {
  const verts = [], idx = [];
  for (let i = 0; i < rings; i++) {
    const t = i / (rings - 1);
    const y = y0 + (y1 - y0) * t;
    const r = r0 + (r1 - r0) * t;
    for (let j = 0; j < segments; j++) {
      const th = (j / segments) * Math.PI * 2;
      verts.push([r * Math.cos(th), y, r * Math.sin(th)]);
    }
  }
  for (let i = 0; i < rings - 1; i++) {
    for (let j = 0; j < segments; j++) {
      const a = i * segments + j, b = i * segments + ((j + 1) % segments);
      const d = (i + 1) * segments + j, c = (i + 1) * segments + ((j + 1) % segments);
      idx.push(a, c, b, a, d, c);
    }
  }
  const bc = verts.length; verts.push([0, y0, 0]); // bottom cap centre
  const tc = verts.length; verts.push([0, y1, 0]); // top cap centre
  for (let j = 0; j < segments; j++) {
    const a = j, b = (j + 1) % segments;
    idx.push(bc, a, b);
    const a2 = (rings - 1) * segments + j, b2 = (rings - 1) * segments + ((j + 1) % segments);
    idx.push(tc, b2, a2);
  }
  return { verts, idx };
}

// Build the full fix geometry (world coords, axis x=0/z=0, y from 0).
// Returns { vertices: [[x,y,z]...], indices: [i0,i1,i2,...] }.
// proportions (đo được): bóng cổ/đầu đặt đúng điểm kiểm tra đo được
// (neckCheckAxis), tâm ellipsoid theo tâm đầu thật, đỉnh trụ kẹp không
// vượt đỉnh đầu thật − 0.02H (sừng/giáp không kéo trụ lên cao), toàn bộ
// trụ dịch theo trục cổ z (gù). Không có proportions = mặc định cũ.
export function buildFixGeometry(height, proportions = null) {
  const H = height;
  const c = NECKFIX_CYLINDER;
  const axis = neckCheckAxis(proportions);
  const headTopFrac = proportions && proportions.measured && proportions.headCenterYFrac != null && proportions.headFrac != null
    ? proportions.headCenterYFrac + proportions.headFrac / 2 : 1.0;
  const cylTop = Math.min(c.y1, Math.max(0.80, headTopFrac - 0.02));
  const cyl = cylinder(c.y0 * H, cylTop * H, c.rBottom * H, c.rTop * H, c.rings, c.radial);
  // Dịch trụ theo trục cổ đo được (x/z là phân số của H).
  for (const v of cyl.verts) { v[0] += axis.x * H; v[2] += axis.z * H; }
  const parts = [cyl];
  const pts = neckCheckPoints(H, axis);
  for (const group of [pts.neck, pts.head]) {
    for (const p of group) {
      parts.push(uvSphere(p, [NECKFIX_BALL_RADIUS * H, NECKFIX_BALL_RADIUS * H, NECKFIX_BALL_RADIUS * H],
        NECKFIX_BALL_BANDS, NECKFIX_BALL_SEGMENTS));
    }
  }
  const e = NECKFIX_HEAD_ELLIPSOID;
  const headCY = proportions && proportions.measured && proportions.headCenterYFrac != null
    ? proportions.headCenterYFrac : e.centerY;
  parts.push(uvSphere([axis.x * H, headCY * H, axis.z * H], [e.rx * H, e.ry * H, e.rz * H],
    NECKFIX_BALL_BANDS, NECKFIX_BALL_SEGMENTS));
  const vertices = [];
  const indices = [];
  for (const part of parts) {
    const base = vertices.length;
    for (const v of part.verts) vertices.push(v);
    for (const i of part.idx) indices.push(base + i);
  }
  return { vertices, indices };
}

// ---------- hidden test (silhouette enclosure) ----------
// An added vertex at height y is hidden iff it lies inside the mesh bbox
// AND, in the horizontal slab |y_orig - y| <= 0.03H, original vertices exist
// in all 8 angular sectors around the axis and the vertex radius is smaller
// than the shell radius (max original-vertex radius) in its own sector.
// Originals are bucketed by y for speed (positions can be ~40k).
export function silhouetteCheck(positions, vertices, height, bbox) {
  const H = height;
  const slab = 0.03 * H;
  const band = Math.max(slab, 1e-6);
  const buckets = new Map();
  for (const p of positions) {
    const k = Math.floor(p[1] / band);
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(p);
  }
  const sectorOf = (x, z) => {
    let a = Math.atan2(z, x) + Math.PI; // 0..2PI
    return Math.min(7, Math.floor((a / (2 * Math.PI)) * 8));
  };
  const failures = [];
  let checked = 0;
  for (const v of vertices) {
    checked++;
    // (a) inside bbox (small epsilon for float noise).
    const eps = 1e-6;
    if (v[0] < bbox.min[0] - eps || v[0] > bbox.max[0] + eps
      || v[1] < bbox.min[1] - eps || v[1] > bbox.max[1] + eps
      || v[2] < bbox.min[2] - eps || v[2] > bbox.max[2] + eps) {
      failures.push({ vertex: v, reason: 'outside-bbox' });
      continue;
    }
    // (b) slab originals around this height.
    const k0 = Math.floor((v[1] - slab) / band), k1 = Math.floor((v[1] + slab) / band);
    const maxR = new Array(8).fill(0);
    let inSlab = 0;
    for (let k = k0; k <= k1; k++) {
      const arr = buckets.get(k);
      if (!arr) continue;
      for (const p of arr) {
        if (Math.abs(p[1] - v[1]) > slab) continue;
        inSlab++;
        const r = Math.hypot(p[0], p[2]);
        const s = sectorOf(p[0], p[2]);
        if (r > maxR[s]) maxR[s] = r;
      }
    }
    if (inSlab === 0) { failures.push({ vertex: v, reason: 'empty-slab' }); continue; }
    const emptySectors = maxR.filter((r) => r === 0).length;
    if (emptySectors > 0) { failures.push({ vertex: v, reason: `gap-sectors:${emptySectors}` }); continue; }
    const rho = Math.hypot(v[0], v[2]);
    const s = sectorOf(v[0], v[2]);
    // Shell radius over the sector and its two neighbours (see header).
    const shellR = Math.max(maxR[(s + 7) % 8], maxR[s], maxR[(s + 1) % 8]);
    if (rho >= shellR + 1e-9) { failures.push({ vertex: v, reason: `outside-shell:r=${rho.toFixed(3)}>=${shellR.toFixed(3)}` }); continue; }
  }
  return { hidden: failures.length === 0, checked, failures: failures.slice(0, 10), failureCount: failures.length };
}

// ---------- main entry ----------
// positions: [[x,y,z],...] world positions (sampled is fine); height: bbox Y
// size; opts: { check?, hasRig?, bodyForm?, proportions? } — check is a
// precomputed checkNeckHeadGeometry result (recomputed if omitted); hasRig
// marks an already-rigged character (the button never shows for those, but
// the module refuses anyway); bodyForm = 'auto' | 'human' | 'monster-biped'
// | 'quadruped' | kết quả detectBodyForm (xem computeNeckAutofix);
// proportions = kết quả measureBodyProportions (đưa vào check + geometry).
// Returns a status object; on success { status:'ok', ok:true, hidden:true,
// vertices, indices, countsBefore, countsAfter, addedVerts, addedTris, ... }.
// On refusal { status, ok:false, hidden:false, reason, ... } and NO geometry.
export function computeNeckAutofix(positions, height, opts = {}) {
  const { check = null, hasRig = false, bodyForm = null, proportions: propsOpt = null } = opts;
  if (!positions || !positions.length || !(height > 0)) {
    return { status: 'no-positions', ok: false, hidden: false, reason: 'Không có hình học nhân vật để sửa.' };
  }
  // Dạng cơ thể: 'quadruped' → kiểm tra cổ kiểu người KHÔNG áp dụng
  // ('not-applicable', KHÔNG nằm trong NECK_FIX_FALLBACK_OK — pipeline
  // chuyển sang dạng thú thay vì rig tiếp bằng khớp người). Các dạng
  // khác: proportions đo được (nếu có) đưa vào check + geometry để cổ/đầu
  // theo tỉ lệ thật (gù, đầu to, cổ dài, sừng/giáp).
  let form = null, proportions = propsOpt;
  if (bodyForm) {
    if (typeof bodyForm === 'string') {
      form = bodyForm === 'auto' ? null : bodyForm;
    } else if (typeof bodyForm === 'object') {
      form = bodyForm.form || null;
      if (!proportions && bodyForm.proportions) proportions = bodyForm.proportions;
    }
    if (form == null && bodyForm === 'auto') {
      const det = detectBodyForm(positions);
      form = det.form;
      if (!proportions && det.proportions) proportions = det.proportions;
    }
  }
  if (form === 'quadruped') {
    const beforeQ = check || checkNeckHeadGeometry(positions, height);
    return { status: 'not-applicable', ok: false, hidden: false, form: 'quadruped',
      reason: 'Kiểm tra cổ kiểu người không áp dụng cho thân ngang 4 chân — chuyển sang dạng thú (rig 4 chân, xem js/rig-quadruped.js).',
      countsBefore: { neck: [...beforeQ.neck.counts], head: [...beforeQ.head.counts] } };
  }
  const before = check || checkNeckHeadGeometry(positions, height, proportions);
  const countsBefore = { neck: [...before.neck.counts], head: [...before.head.counts] };
  if (hasRig) {
    return { status: 'already-rigged', ok: false, hidden: true, reason: 'Nhân vật đã có bộ xương — không cần sửa cổ.', countsBefore };
  }
  if (before.usable) {
    return { status: 'already-usable', ok: false, hidden: true, reason: 'Cổ/đầu đã có hình học — không cần sửa.', countsBefore };
  }
  const bbox = bboxOf(positions);
  const upright = uprightCheck(bbox, form);
  if (!upright.ok) {
    return { status: 'not-upright', ok: false, hidden: false, reason: upright.reason, countsBefore, bbox };
  }
  const { vertices, indices } = buildFixGeometry(height, proportions);
  // Verify the counts on the MERGED mesh — the same function that reported
  // the error must now pass, with >= 50 verts at every check point.
  // Tắt chin-cutoff ở lần đếm này: bóng/trụ thêm vào LÀ cổ theo cấu trúc
  // (đặt đúng tại điểm kiểm tra) — ngưỡng cằm sẽ loại chính chúng khi
  // cằm đo được nằm dưới điểm kiểm tra (vỏ rỗng H=1.0: cằm pinch 0.75H
  // là đáy cầu đầu; đếm sau sửa chỉ còn [6,6,4] dù bóng đã đặt đúng chỗ).
  const merged = positions.concat(vertices);
  const after = checkNeckHeadGeometry(merged, height, proportions, { neckChinCutoff: false });
  const countsAfter = { neck: [...after.neck.counts], head: [...after.head.counts] };
  const minCount = Math.min(...countsAfter.neck, ...countsAfter.head);
  if (!after.usable || minCount < MIN_VERTS_PER_POINT) {
    return { status: 'counts-too-low', ok: false, hidden: false,
      reason: `Sau khi sửa vẫn chưa đủ đỉnh: điểm thấp nhất ${minCount} (cần >= ${MIN_VERTS_PER_POINT}).`,
      countsBefore, countsAfter, bbox };
  }
  // Verify every added vertex is hidden inside the silhouette.
  const sil = silhouetteCheck(positions, vertices, height, bbox);
  if (!sil.hidden) {
    const first = sil.failures[0];
    return { status: 'not-hidden', ok: false, hidden: false,
      reason: `Không chứng minh được hình học thêm vào nằm ẩn trong mesh: ${sil.failureCount}/${sil.checked} đỉnh không đạt kiểm tra ẩn (${first ? first.reason : '?'}) — không tự sửa để khỏi làm hỏng nhân vật.`,
      countsBefore, countsAfter, hiddenDetail: sil, bbox };
  }
  return {
    status: 'ok', ok: true, hidden: true, reason: null, form: form || null,
    vertices, indices,
    countsBefore, countsAfter,
    addedVerts: vertices.length, addedTris: indices.length / 3,
    bbox, minCount,
  };
}

// Re-exported for the harness (single source of truth for the check).
export { countVertsNear, checkNeckHeadGeometry };
