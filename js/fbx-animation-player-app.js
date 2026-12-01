// fbx-animation-player-app.js — FBX Animation Player (browser app).
// CHỈ XEM clip có sẵn trong file FBX: không rig lại, không sửa rig /
// mapping / clip. Nạp .fbx -> FBXLoader (three r160, import map) ->
// AnimationMixer phát đúng clip gốc của file.
//
// FIX DỒN TƯ THẾ (lỗi đã biết trên animation.html, 2026-11-30):
// đổi clip mà không bấm Stop thì tư thế clip cũ bị snapshot vào clip mới
// (đo thật: Attack giữa chừng -> Idle: tay phải kẹt 70°, cột sống xoắn
// 25°). switchClip() ở đây LUÔN: stopAllAction() rồi viewer.resetPose()
// (về tư thế nghỉ THẬT đã snapshot lúc nạp) TRƯỚC KHI tạo action mới.
//
// Pure helpers ở đầu file được export và Node-safe (không import three,
// không chạm DOM) để test/test-fbx-animation-player.js kiểm được.
// Phần trình duyệt chỉ chạy khi `document` tồn tại và nạp three /
// FBXLoader / Viewer bằng dynamic import (import map của trang).
import { autoMap } from './mapping.js';
import { t, getLang } from './i18n.js';

// Chuỗi mới dùng t('fbxMocap...') — key chưa có trong js/i18n.js (coordinator
// gộp sau) nên t() trả lại đúng key; mt() rơi về chuỗi VI ghi sẵn. Không sửa
// js/i18n.js trực tiếp. Bảng key đầy đủ (VI + EN) nằm trong báo cáo bàn giao.
export function mt(key, fallback) {
  const v = t(getLang(), key);
  return v === key ? fallback : v;
}

export const DISPLAY_FPS = 30;
export const SPEEDS = [0.25, 0.5, 1, 2];
export const FBX_TICKS_PER_SECOND = 46186158000;

export function formatBytes(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(2)} MB`;
}

// Giây -> "m:ss.t" (0:02.4, 1:05.3). Số không hợp lệ -> "—".
export function formatTime(sec) {
  if (sec === null || sec === undefined || !isFinite(sec) || sec < 0) return '—';
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}

export function timeToFrame(timeSec, fps = DISPLAY_FPS) {
  if (!isFinite(timeSec) || timeSec < 0) return 0;
  return Math.round(timeSec * fps);
}

export function frameToTime(frame, fps = DISPLAY_FPS) {
  if (!isFinite(frame) || frame < 0) return 0;
  return frame / fps;
}

export function frameCount(durationSec, fps = DISPLAY_FPS) {
  if (!isFinite(durationSec) || durationSec <= 0) return 0;
  return Math.round(durationSec * fps);
}

// Tên clip hiển thị: FBX đặt tên stack dạng "Armature|Attack\0\x01AnimStack"
// hoặc "mixamo.com\0\x01AnimStack" — lấy phần sau dấu '|' cuối, bỏ hậu tố.
export function displayClipName(name) {
  if (!name || typeof name !== 'string') return 'Clip không tên';
  const base = name.split('\0')[0];
  const short = base.split('|').pop().trim();
  return short || 'Clip không tên';
}

// Chỉ số clip tiếp theo trong playlist. Trả -1 khi đã hết danh sách và
// không lặp (người gọi dừng ở khung cuối thay vì quay lại clip đầu).
export function nextPlaylistIndex(current, count, loop) {
  if (!count || count <= 0) return -1;
  if (current + 1 < count) return current + 1;
  return loop ? 0 : -1;
}

// Góc (độ) giữa hai quaternion {x,y,z,w} — độ lệch của một xương so với
// tư thế nghỉ. 0 = đúng tư thế nghỉ, 180 = ngược hẳn.
export function quatAngleDeg(a, b) {
  const dot = Math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w);
  const c = Math.min(1, Math.max(-1, dot));
  return (2 * Math.acos(c) * 180) / Math.PI;
}

// Quaternion -> góc Euler XYZ (độ), CÙNG thuật toán với
// THREE.Euler.setFromQuaternion 'XYZ' (ma trận xoay + nhánh gimbal-lock):
// ở đúng pitch ±90° thì x = atan2(m32, m22), z = 0 — không trả 180° giả
// do atan2(0, -epsilon) như công thức asin trực tiếp.
export function quatToEulerDeg(q) {
  const { x, y, z, w } = q;
  const m11 = 1 - 2 * (y * y + z * z);
  const m12 = 2 * (x * y - z * w);
  const m13 = 2 * (x * z + y * w);
  const m22 = 1 - 2 * (x * x + z * z);
  const m23 = 2 * (y * z - x * w);
  const m32 = 2 * (y * z + x * w);
  const m33 = 1 - 2 * (x * x + y * y);
  const d = 180 / Math.PI;
  const sy = Math.min(1, Math.max(-1, m13));
  const ry = Math.asin(sy);
  let rx, rz;
  if (Math.abs(m13) < 0.9999999) {
    rx = Math.atan2(-m23, m33);
    rz = Math.atan2(-m12, m11);
  } else {
    rx = Math.atan2(m32, m22);
    rz = 0;
  }
  return { x: rx * d, y: ry * d, z: rz * d };
}

// Phân loại mức chuyển động của một xương theo độ lệch khỏi tư thế nghỉ.
export function classifyBoneMotion(deltaDeg) {
  if (deltaDeg >= 10) return 'hot';
  if (deltaDeg >= 3) return 'moving';
  return 'still';
}

// Xếp xương theo độ lệch giảm dần (xương chuyển động mạnh nhất lên đầu).
export function rankMovingBones(bones) {
  return [...bones].sort((a, b) => b.deltaDeg - a.deltaDeg);
}

// ---------- Motion Path: quãng di chuyển cổ tay / bàn chân (đo theo khung) ----------
// Mẫu vị trí world của 1 khớp: [{ t, pos: [x, y, z] }] (mét, theo thứ tự
// thời gian — trình duyệt lấy mẫu bằng cách bước mixer từng khung, xem
// measureTravel trong initApp). travelFromSamples trả về:
//   { frames, distanceM (quãng đường = tổng độ dài đoạn gấp khúc),
//     displacementM (dịch thẳng từ điểm đầu tới điểm cuối),
//     lateralM (dịch NGANG |Δx|), verticalM (|Δy|), forwardM (|Δz|),
//     startPos, endPos (vị trí TRƯỚC/SAU), maxStepM, avgStepM }.
// "Trước/sau" = vị trí khung đầu / khung cuối; "ngang" = lateralM.
// Trả null khi < 2 mẫu (không đủ dữ kiện, không bịa số 0 thành "đứng yên"
// mà ghi rõ là chưa đo được).
export function travelFromSamples(samples) {
  const s = (samples || []).filter((p) => p && Array.isArray(p.pos) && p.pos.length === 3
    && p.pos.every((v) => Number.isFinite(v)));
  if (s.length < 2) return null;
  let distance = 0;
  let maxStep = 0;
  for (let i = 1; i < s.length; i++) {
    const dx = s[i].pos[0] - s[i - 1].pos[0];
    const dy = s[i].pos[1] - s[i - 1].pos[1];
    const dz = s[i].pos[2] - s[i - 1].pos[2];
    const d = Math.hypot(dx, dy, dz);
    distance += d;
    if (d > maxStep) maxStep = d;
  }
  const a = s[0].pos;
  const b = s[s.length - 1].pos;
  return {
    frames: s.length,
    distanceM: distance,
    displacementM: Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]),
    lateralM: Math.abs(b[0] - a[0]),
    verticalM: Math.abs(b[1] - a[1]),
    forwardM: Math.abs(b[2] - a[2]),
    startPos: [...a],
    endPos: [...b],
    maxStepM: maxStep,
    avgStepM: distance / (s.length - 1),
  };
}

// 4 khớp đo: cổ tay trái/phải + bàn chân trái/phải. limbs:
// { wristL, wristR, footL, footR } — mỗi cái là mảng mẫu như trên
// (khớp nào không có xương thì để null/[] và báo 'no-bone', không bịa).
export const TRAVEL_LIMBS = [
  { id: 'wristL', label: 'Cổ tay trái', role: 'handL' },
  { id: 'wristR', label: 'Cổ tay phải', role: 'handR' },
  { id: 'footL', label: 'Bàn chân trái', role: 'footL' },
  { id: 'footR', label: 'Bàn chân phải', role: 'footR' },
];
export function limbTravelReport(limbs) {
  const out = {};
  let totalDistance = 0;
  let measured = 0;
  for (const limb of TRAVEL_LIMBS) {
    const travel = travelFromSamples((limbs || {})[limb.id]);
    out[limb.id] = { ...limb, travel, status: travel ? 'measured' : 'no-data' };
    if (travel) {
      totalDistance += travel.distanceM;
      measured++;
    }
  }
  return { limbs: out, totalDistanceM: totalDistance, measured, total: TRAVEL_LIMBS.length };
}

// So sánh 2 lần đo (vd clip trước/sau khi đổi clip, hoặc trước/sau khi
// retarget ở trang khác): { beforeM, afterM, deltaM, deltaPct }.
// deltaPct null khi before = 0 (không chia cho 0).
export function compareTravel(beforeM, afterM) {
  const b = Number(beforeM);
  const a = Number(afterM);
  if (!Number.isFinite(b) || !Number.isFinite(a)) return null;
  return {
    beforeM: b,
    afterM: a,
    deltaM: a - b,
    deltaPct: b === 0 ? null : ((a - b) / b) * 100,
  };
}

// Rút gọn mẫu vẽ Motion Path về tối đa maxPoints điểm (lấy đều, luôn giữ
// điểm đầu + cuối) — chỉ để vẽ/hiển thị, không dùng cho số đo (số đo dùng
// đủ mẫu trong travelFromSamples).
export function downsampleSamples(samples, maxPoints = 300) {
  const s = samples || [];
  if (s.length <= maxPoints || maxPoints < 2) return [...s];
  const out = [];
  for (let i = 0; i < maxPoints; i++) {
    out.push(s[Math.min(s.length - 1, Math.round((i * (s.length - 1)) / (maxPoints - 1)))]);
  }
  return out;
}

// Tìm xương cổ tay / bàn chân trong file theo vai trò 23 của js/mapping.js
// (autoMap — chỉ import, không sửa). Trả { wristL, wristR, footL, footR }
// (tên xương thật hoặc null). Clip nguồn video (GLB/BVH đã retarget từ
// studio) cũng đi qua đúng đường này — KHÔNG lọc theo nguồn clip, mọi clip
// trong file đều đo được như nhau.
export function resolveTravelBones(boneNames) {
  const mapping = autoMap(boneNames || []);
  return {
    wristL: mapping.map.handL || null,
    wristR: mapping.map.handR || null,
    footL: mapping.map.footL || null,
    footR: mapping.map.footR || null,
  };
}

// ---------- Minimal binary-FBX inventory (Node + browser safe) ----------
// Chỉ đọc tên AnimationStack + đếm node — KHÔNG giải nén mảng KeyTime,
// KHÔNG cần three.js. Dùng để kiểm kê file thật trong test và báo lỗi sớm
// khi file không phải FBX nhị phân (FBX ASCII vẫn mở được bằng FBXLoader
// ở trình duyệt, nhưng scanner này báo rõ là "không phải FBX nhị phân").
export function scanFBXStacks(input) {
  const u8 = input instanceof Uint8Array ? input
    : input instanceof ArrayBuffer ? new Uint8Array(input)
    : (typeof Buffer !== 'undefined' && Buffer.isBuffer(input))
      ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
      : null;
  if (!u8 || u8.length < 27) throw new Error('Không phải file FBX nhị phân (quá ngắn)');
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const magic = String.fromCharCode(...u8.subarray(0, 20));
  if (magic !== 'Kaydara FBX Binary  ' || u8[20] !== 0) {
    throw new Error('Không phải file FBX nhị phân (FBX ASCII vẫn mở được ở trình duyệt, nhưng không kiểm kê được bằng scanner này)');
  }
  const version = dv.getUint32(23, true);
  const is64 = version >= 7500;
  const headerSize = is64 ? 24 : 12;
  const dec = new TextDecoder('utf-8');
  const stacks = [];
  let animationCurveCount = 0;
  let animationCurveNodeCount = 0;
  let modelCount = 0;
  let nodeCount = 0;
  let guard = 0;

  function readUint(off, bytes) {
    if (bytes === 8) return Number(dv.getBigUint64(off, true));
    if (bytes === 4) return dv.getUint32(off, true);
    return dv.getUint8(off);
  }
  // Đọc 1 property, trả [value, nextOffset]. Mảng số chỉ được bỏ qua
  // (đọc header mảng rồi nhảy qua đúng số byte nén) — tên stack nằm ở
  // property chuỗi nên không cần giải nén gì cả.
  function readProp(off) {
    const type = String.fromCharCode(u8[off]);
    off += 1;
    switch (type) {
      case 'S': { const len = dv.getUint32(off, true); off += 4; const s = dec.decode(u8.subarray(off, off + len)); return [s, off + len]; }
      case 'I': return [dv.getInt32(off, true), off + 4];
      case 'L': return [Number(dv.getBigInt64(off, true)), off + 8];
      case 'F': return [dv.getFloat32(off, true), off + 4];
      case 'D': return [dv.getFloat64(off, true), off + 8];
      case 'Y': return [dv.getInt16(off, true), off + 2];
      case 'C': return [u8[off] !== 0, off + 1];
      case 'R': { const len = dv.getUint32(off, true); off += 4; return [null, off + len]; }
      case 'f': case 'd': case 'l': case 'i': case 'b': {
        off += 4; // số phần tử (không cần)
        off += 4; // encoding (0 = raw, 1 = zlib)
        const compLen = dv.getUint32(off, true); off += 4;
        return [null, off + compLen];
      }
      default: throw new Error(`File FBX lỗi: kiểu property không nhận ra '${type}' tại offset ${off - 1}`);
    }
  }
  function readNode(off) {
    if (++guard > 200000) throw new Error('File FBX lỗi: quá nhiều node (vòng lặp?)');
    if (off + headerSize > u8.length) throw new Error('File FBX lỗi: node vượt quá cuối file');
    const endOff = readUint(off, is64 ? 8 : 4);
    if (endOff === 0) return null; // null record = hết danh sách node con
    if (endOff <= off || endOff > u8.length) throw new Error('File FBX lỗi: endOffset của node không hợp lệ');
    const numProps = readUint(off + (is64 ? 8 : 4), is64 ? 8 : 4);
    const propLen = readUint(off + (is64 ? 16 : 8), is64 ? 8 : 4);
    const nameLen = u8[off + headerSize];
    if (nameLen > 100) throw new Error('File FBX lỗi: tên node quá dài');
    const name = dec.decode(u8.subarray(off + headerSize + 1, off + headerSize + 1 + nameLen));
    let p = off + headerSize + 1 + nameLen;
    const props = [];
    for (let i = 0; i < numProps; i++) {
      const [v, next] = readProp(p);
      props.push(v);
      p = next;
    }
    nodeCount++;
    if (name === 'AnimationStack') {
      stacks.push({ id: props[0], name: props[1], displayName: displayClipName(props[1]) });
    } else if (name === 'AnimationCurve') animationCurveCount++;
    else if (name === 'AnimationCurveNode') animationCurveNodeCount++;
    else if (name === 'Model') modelCount++;
    p = off + headerSize + 1 + nameLen + propLen;
    while (p < endOff) {
      const childEnd = readNode(p);
      if (childEnd === null) break;
      p = childEnd;
    }
    return endOff;
  }
  let off = 27;
  while (off < u8.length - 13) {
    const next = readNode(off);
    if (next === null) break;
    off = next;
  }
  return {
    version, stacks, stackCount: stacks.length,
    animationCurveCount, animationCurveNodeCount, modelCount, nodeCount,
  };
}

// ---------- browser app (guarded: never runs under Node) ----------
if (typeof document !== 'undefined') {
  initApp().catch((err) => {
    const t = document.getElementById('toast');
    if (t) { t.textContent = 'Lỗi: ' + err.message; t.classList.add('show'); }
    console.error(err);
  });
}

async function initApp() {
  const { Viewer } = await import('./viewer.js');
  const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
  const THREE = await import('three');
  const { ProgressBar } = await import('./progress-bar.js');
  const $ = (id) => document.getElementById(id);
  const toast = (msg) => { const t = $('toast'); t.textContent = msg; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 4000); };
  const viewer = new Viewer($('viewport'));
  const loader = new FBXLoader();

  let mixer = null;
  let clips = [];
  let currentIndex = -1;
  let currentAction = null;
  let playing = false;
  let loopOn = true;
  let autoplayOn = true;
  let speed = 1;
  let wire = false;
  let skeleton = false;
  let bones = []; // {object, name, rest:{x,y,z,w}, row, eulerCell, deltaCell}
  let isScrubbing = false;
  let loadSeq = 0;
  let boneTimer = 0;
  let fileMeta = null;

  const bar = new ProgressBar($('progress-box'), {
    label: '',
    cancellable: true,
    texts: {
      cancelBtn: 'Hủy',
      running: (d) => `Đang chạy ${d}`,
      done: (d) => `Xong trong ${d}`,
      stopped: (d) => `Dừng sau ${d}`,
      cancelledLabel: 'Đã hủy',
      cancelledAfter: (d) => `Đã hủy sau ${d}`,
      almostDone: 'Sắp xong',
      remaining: (d) => `Còn khoảng ${d} (ước tính)`,
    },
  });
  $('progress-box').style.display = 'none';

  function setStep(n) {
    document.querySelectorAll('#steps .step').forEach((el, i) => {
      el.classList.toggle('done', i < n);
      el.classList.toggle('active', i === n);
    });
    $('next-label').textContent = [
      'Tiếp theo: nhập một file .fbx.',
      'Tiếp theo: chọn một clip trong danh sách.',
      'Xong — phát, tua timeline, đổi clip, xem bảng xương.',
    ][n] || '';
  }
  setStep(0);

  $('btn-what').addEventListener('click', () => $('what-box').classList.toggle('open'));
  $('btn-import').addEventListener('click', () => $('file-input').click());
  $('btn-import2').addEventListener('click', () => $('file-input').click());

  // --- hiển thị ---
  const setWire = (v) => {
    wire = v;
    $('btn-wire2').classList.toggle('on', v);
    if (viewer.model) viewer.setDisplayMode(v ? 'wireframe' : 'material');
  };
  $('btn-wire2').addEventListener('click', () => setWire(!wire));
  const setSkeleton = (v) => {
    skeleton = v;
    $('btn-skeleton2').classList.toggle('on', v);
    viewer.setSkeletonVisible(v);
  };
  $('btn-skeleton2').addEventListener('click', () => setSkeleton(!skeleton));
  $('opt-grid').addEventListener('change', (e) => viewer.setGrid(e.target.checked));
  $('btn-fit').addEventListener('click', () => viewer.fitModel());
  $('btn-reset-view').addEventListener('click', () => { viewer.resetCamera(); if (viewer.model) viewer.fitModel(); });

  // --- tùy chọn phát lại ---
  $('opt-loop').addEventListener('change', (e) => {
    loopOn = e.target.checked;
    if (currentAction) {
      currentAction.setLoop(loopOn ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
      currentAction.clampWhenFinished = !loopOn;
    }
  });
  $('opt-autoplay').addEventListener('change', (e) => { autoplayOn = e.target.checked; });
  $('speed-select').addEventListener('change', (e) => {
    speed = parseFloat(e.target.value) || 1;
    if (currentAction) currentAction.timeScale = speed;
  });

  // --- nạp file: 3 bước thật, % = bước xong / tổng bước, Hủy thật ---
  function readFileAbortable(file, signal) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      const onAbort = () => { try { reader.abort(); } catch { /* noop */ } };
      if (signal) {
        if (signal.aborted) { reject(new DOMException('Đã hủy', 'AbortError')); return; }
        signal.addEventListener('abort', onAbort, { once: true });
      }
      reader.onload = () => {
        if (signal) signal.removeEventListener('abort', onAbort);
        resolve(reader.result);
      };
      reader.onerror = () => reject(reader.error || new Error('Không đọc được file'));
      reader.onabort = () => reject(new DOMException('Đã hủy', 'AbortError'));
      reader.readAsArrayBuffer(file);
    });
  }

  async function loadFile(file) {
    if (!file) return;
    if (!/\.fbx$/i.test(file.name)) { toast('Hãy chọn file .fbx.'); return; }
    const seq = ++loadSeq;
    $('progress-box').style.display = '';
    bar.start(3, 'Đọc file…');
    try {
      const buf = await readFileAbortable(file, bar.signal);
      if (bar.signal.aborted || seq !== loadSeq) return;
      bar.setProgress(1, 3, 'Phân tích FBX…');
      if (bar.signal.aborted || seq !== loadSeq) return;
      // FBXLoader r160 KHÔNG có parseAsync (chỉ GLTFLoader/GLTFExporter
      // mới có) — parse() là đồng bộ. Hủy chỉ có tác dụng giữa các bước:
      // nếu bấm Hủy đúng lúc đang phân tích, kết quả sẽ bị bỏ (kiểm tra
      // seq/abort ngay sau parse). parse() trả về THREE.Group trực tiếp,
      // KHÔNG phải {scene} như GLTFLoader.
      const fbx = loader.parse(buf, '');
      if (bar.signal.aborted || seq !== loadSeq) return;
      bar.setProgress(2, 3, 'Dựng clip + xương…');
      if (bar.signal.aborted || seq !== loadSeq) return;
      setupScene(fbx, file);
      bar.complete(`Đã tải ${file.name} — ${clips.length} clip`);
    } catch (err) {
      if (err && (err.name === 'AbortError' || (bar.signal && bar.signal.aborted))) return; // đã báo "Đã hủy" trên thanh
      console.error(err);
      bar.fail('Không tải được: ' + (err && err.message ? err.message : err));
      toast('Không tải được file: ' + (err && err.message ? err.message : err));
    }
  }

  $('file-input').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) loadFile(f);
    e.target.value = '';
  });
  const vp = $('viewport');
  vp.addEventListener('dragover', (e) => { e.preventDefault(); vp.classList.add('drop'); });
  vp.addEventListener('dragleave', () => vp.classList.remove('drop'));
  vp.addEventListener('drop', (e) => {
    e.preventDefault();
    vp.classList.remove('drop');
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) loadFile(f);
  });

  function setupScene(fbx, file) {
    if (mixer) mixer.stopAllAction();
    mixer = null;
    currentAction = null;
    currentIndex = -1;
    playing = false;
    bones = [];
    fileMeta = { name: file.name, size: file.size };
    viewer.setObject(fbx); // snapshot tư thế nghỉ + auto-fit camera
    if (skeleton) viewer.setSkeletonVisible(true);
    if (wire) viewer.setDisplayMode('wireframe');
    mixer = new THREE.AnimationMixer(fbx);
    mixer.addEventListener('finished', onClipFinished);
    clips = fbx.animations || [];
    // Xương theo thứ tự phân cấp trong file.
    fbx.traverse((o) => {
      if (!o.isBone) return;
      const rest = viewer.restPose.get(o);
      bones.push({
        object: o,
        name: o.name || '(không tên)',
        rest: rest
          ? { x: rest.quaternion.x, y: rest.quaternion.y, z: rest.quaternion.z, w: rest.quaternion.w }
          : { x: o.quaternion.x, y: o.quaternion.y, z: o.quaternion.z, w: o.quaternion.w },
        row: null, eulerCell: null, deltaCell: null,
      });
    });
    renderClipList();
    renderStats(fbx);
    buildBoneTable();
    $('empty-state').style.display = 'none';
    const st = $('char-status');
    st.textContent = `Đã tải: ${file.name} — ${clips.length} clip, ${bones.length} xương`;
    st.classList.remove('bad');
    st.classList.add('ok');
    setPlaybackEnabled(clips.length > 0);
    if (clips.length > 0) {
      switchClip(0, { autoplay: false }); // nạp clip đầu ở khung 0, chưa phát
      setStep(2);
    } else {
      setStep(1);
      $('clip-list').innerHTML = '<p class="muted">File này không có clip hoạt ảnh nào (chỉ có model đã rig / tĩnh). Hãy thử file .fbx khác có clip, ví dụ nhanvat2_Rigged_Anims.fbx (3 clip: Attack / Idle / Run).</p>';
      toast('File không có clip hoạt ảnh.');
    }
  }

  function renderClipList() {
    const box = $('clip-list');
    box.innerHTML = '';
    clips.forEach((clip, i) => {
      const b = document.createElement('button');
      b.className = 'clip-btn';
      b.type = 'button';
      b.innerHTML = `<b>${escapeHtml(displayClipName(clip.name))}</b><span>${formatTime(clip.duration)} · ${frameCount(clip.duration)} khung @${DISPLAY_FPS}fps</span>`;
      b.title = clip.name || '';
      b.addEventListener('click', () => switchClip(i, { autoplay: true }));
      box.appendChild(b);
    });
    $('clip-count').textContent = clips.length
      ? `${clips.length} clip trong file`
      : 'Chưa có clip — nhập file .fbx có hoạt ảnh.';
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function renderStats(fbx) {
    let tris = 0, verts = 0, meshes = 0;
    fbx.traverse((o) => {
      if (o.isMesh || o.isSkinnedMesh) {
        meshes++;
        const g = o.geometry;
        if (g && g.attributes && g.attributes.position) {
          verts += g.attributes.position.count;
          tris += Math.round((g.index ? g.index.count : g.attributes.position.count) / 3);
        }
      }
    });
    $('results').innerHTML = `<div class="stat-grid">
      <div><b>${clips.length}</b><span>Clip trong FBX</span></div>
      <div><b>${bones.length}</b><span>Xương</span></div>
      <div><b>${tris.toLocaleString('en-US')}</b><span>Tam giác</span></div>
      <div><b>${verts.toLocaleString('en-US')}</b><span>Đỉnh</span></div>
      <div><b>${meshes}</b><span>Mesh</span></div>
      <div><b>${formatBytes(fileMeta ? fileMeta.size : 0)}</b><span>Dung lượng file</span></div>
    </div>
    <p class="muted" style="margin-top:8px">File: ${escapeHtml(fileMeta ? fileMeta.name : '')} · Chỉ xem clip gốc trong file — trang này không rig lại, không sửa rig/mapping/clip.</p>
    <p class="muted">Clip: ${clips.map((c) => escapeHtml(displayClipName(c.name))).join(' · ') || '—'}</p>`;
  }

  function buildBoneTable() {
    const tbody = $('bone-rows');
    tbody.innerHTML = '';
    if (!bones.length) {
      tbody.innerHTML = '<tr><td colspan="3" class="muted">File này không có xương.</td></tr>';
      $('bone-moving-count').textContent = '';
      return;
    }
    for (const b of bones) {
      const tr = document.createElement('tr');
      const nameTd = document.createElement('td');
      nameTd.textContent = b.name;
      const eulerTd = document.createElement('td');
      eulerTd.className = 'num';
      const deltaTd = document.createElement('td');
      deltaTd.className = 'num';
      tr.appendChild(nameTd);
      tr.appendChild(eulerTd);
      tr.appendChild(deltaTd);
      tbody.appendChild(tr);
      b.row = tr; b.eulerCell = eulerTd; b.deltaCell = deltaTd;
    }
    updateBoneTable();
  }

  function updateBoneTable() {
    if (!bones.length) return;
    let moving = 0;
    let hot = 0;
    for (const b of bones) {
      const q = b.object.quaternion;
      const e = quatToEulerDeg(q);
      const delta = quatAngleDeg(q, b.rest);
      b.eulerCell.textContent = `${e.x.toFixed(0)}, ${e.y.toFixed(0)}, ${e.z.toFixed(0)}`;
      b.deltaCell.textContent = delta.toFixed(1) + '°';
      const cls = classifyBoneMotion(delta);
      b.row.classList.toggle('hot', cls === 'hot');
      b.row.classList.toggle('moving', cls === 'moving');
      if (cls !== 'still') moving++;
      if (cls === 'hot') hot++;
    }
    $('bone-moving-count').textContent = moving
      ? `${moving} xương đang chuyển động (${hot} mạnh ≥10°)`
      : 'Không có xương nào lệch khỏi tư thế nghỉ.';
  }

  // --- phát lại: đổi clip KHÔNG cần bấm Stop, không dồn tư thế ---
  function switchClip(index, { autoplay = true } = {}) {
    if (!mixer || !clips.length) return;
    currentIndex = ((index % clips.length) + clips.length) % clips.length;
    // 1. Dừng hẳn action cũ.
    if (currentAction) currentAction.stop();
    mixer.stopAllAction();
    currentAction = null;
    // 2. Reset về tư thế nghỉ THẬT trước khi action mới chạy.
    viewer.resetPose();
    // 3. Tạo + phát action mới từ clip gốc trong FBX.
    const clip = clips[currentIndex];
    currentAction = mixer.clipAction(clip);
    currentAction.reset();
    currentAction.setLoop(loopOn ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    currentAction.clampWhenFinished = !loopOn;
    currentAction.timeScale = speed;
    currentAction.paused = !autoplay;
    currentAction.play();
    playing = autoplay;
    mixer.update(0); // áp tư thế khung 0 ngay, kể cả khi tạm dừng
    document.querySelectorAll('#clip-list .clip-btn').forEach((el, i) => {
      el.classList.toggle('active', i === currentIndex);
    });
    $('seek').max = String(Math.max(frameCount(clip.duration), 1));
    $('seek').value = '0';
    boneTimer = 0;
    updateTimeUI();
    updateBoneTable();
    updatePlayButton();
  }

  function onClipFinished(e) {
    if (!e || e.action !== currentAction) return;
    if (loopOn) return; // LoopRepeat không bao giờ finished
    if (autoplayOn) {
      const next = nextPlaylistIndex(currentIndex, clips.length, false);
      if (next >= 0) { switchClip(next, { autoplay: true }); return; }
    }
    playing = false;
    updatePlayButton();
    updateTimeUI();
  }

  function setPlaying(v) {
    if (!currentAction) return;
    if (v && !loopOn && currentAction.time >= currentAction.getClip().duration - 1e-3) {
      currentAction.time = 0; // đã phát hết clip không lặp -> phát lại từ đầu
    }
    playing = v;
    currentAction.paused = !v;
    updatePlayButton();
  }

  function updatePlayButton() {
    $('btn-play').textContent = playing ? 'Tạm dừng' : 'Phát';
    $('btn-play').classList.toggle('on', playing);
  }

  function setPlaybackEnabled(enabled) {
    for (const id of ['btn-play', 'btn-stop', 'btn-prev', 'btn-next', 'seek', 'speed-select']) {
      $(id).disabled = !enabled;
    }
  }
  setPlaybackEnabled(false);

  $('btn-play').addEventListener('click', () => setPlaying(!playing));
  $('btn-stop').addEventListener('click', () => {
    // Dừng = về tư thế nghỉ + khung 0 (khác Tạm dừng là giữ nguyên khung).
    // Đi qua switchClip để hưởng đúng đường resetPose() chống dồn tư thế.
    if (currentIndex >= 0) switchClip(currentIndex, { autoplay: false });
  });
  $('btn-prev').addEventListener('click', () => {
    if (currentIndex >= 0) switchClip(currentIndex - 1, { autoplay: playing });
  });
  $('btn-next').addEventListener('click', () => {
    if (currentIndex >= 0) switchClip(currentIndex + 1, { autoplay: playing });
  });

  // Tua timeline: kéo tới khung bất kỳ (tạm dừng trong lúc tua).
  $('seek').addEventListener('input', () => {
    if (!currentAction) return;
    isScrubbing = true;
    const clip = clips[currentIndex];
    const t = Math.min(frameToTime(parseInt($('seek').value, 10) || 0), Math.max(clip.duration - 0.001, 0));
    playing = false;
    currentAction.paused = true;
    currentAction.time = t;
    mixer.update(0);
    updateTimeUI();
    updateBoneTable();
    updatePlayButton();
  });
  $('seek').addEventListener('change', () => { isScrubbing = false; });

  function updateTimeUI() {
    if (!currentAction || currentIndex < 0) {
      $('time-label').textContent = '— / —';
      $('frame-label').textContent = 'Khung — / —';
      return;
    }
    const clip = clips[currentIndex];
    const t = currentAction.time;
    if (!isScrubbing) $('seek').value = String(timeToFrame(t));
    $('time-label').textContent = `${formatTime(t)} / ${formatTime(clip.duration)}`;
    $('frame-label').textContent = `Khung ${timeToFrame(t)} / ${frameCount(clip.duration)}`;
  }

  // --- Motion Path: đo quãng di chuyển cổ tay / bàn chân theo khung ---
  // Lấy mẫu vị trí world của 4 khớp (cổ tay + bàn chân) bằng cách bước
  // mixer từng khung (tạm dừng phát trong lúc đo, xong khôi phục đúng trạng
  // thái cũ). Mọi clip trong file đều đo được như nhau — KHÔNG lọc theo
  // nguồn clip (clip CMU/pack/upload/video trích từ studio đều qua đây).
  // % thật theo chunk (30 khung/chunk) + Hủy thật qua bar.signal.
  let lastTravel = null; // { clipName, totalDistanceM } — để so trước/sau với lần đo trước
  function renderTravel(report, clipName) {
    const box = $('travel-results');
    if (!box) return;
    if (!report) {
      box.innerHTML = '<p class="muted">Không đo được — file không có xương cổ tay/bàn chân (cần vai trò handL/handR/footL/footR theo js/mapping.js).</p>';
      return;
    }
    const fmt = (v) => `${v.toFixed(3)} m`;
    const fmtPos = (p) => `(${p[0].toFixed(2)}, ${p[1].toFixed(2)}, ${p[2].toFixed(2)})`;
    let html = `<table id="travel-table"><thead><tr><th>Khớp</th><th>Quãng đường</th><th>Dịch thẳng</th><th>Ngang |Δx|</th><th>Dọc |Δy|</th><th>Trước → Sau</th><th>Bước lớn nhất/khung</th></tr></thead><tbody>`;
    for (const limb of TRAVEL_LIMBS) {
      const r = report.limbs[limb.id];
      if (!r.travel) {
        html += `<tr><td>${limb.label}</td><td colspan="6" class="muted">Không có xương này trong file — không đo được.</td></tr>`;
        continue;
      }
      const t = r.travel;
      html += `<tr><td>${limb.label}</td><td class="num">${fmt(t.distanceM)}</td><td class="num">${fmt(t.displacementM)}</td><td class="num">${fmt(t.lateralM)}</td><td class="num">${fmt(t.verticalM)}</td><td class="num">${fmtPos(t.startPos)} → ${fmtPos(t.endPos)}</td><td class="num">${(t.maxStepM * 1000).toFixed(1)} mm</td></tr>`;
    }
    html += `</tbody></table>`;
    html += `<p class="muted">Clip "${escapeHtml(clipName)}" · ${report.measured}/${report.total} khớp đo được · tổng quãng đường 4 khớp ${fmt(report.totalDistanceM)} · lấy mẫu ${DISPLAY_FPS} fps (tối đa 600 mẫu/khớp, bước nhảy ghi trong nhật ký đo). Đơn vị mét, theo vị trí world.</p>`;
    if (lastTravel && lastTravel.clipName !== clipName) {
      const cmp = compareTravel(lastTravel.totalDistanceM, report.totalDistanceM);
      if (cmp) {
        html += `<p class="muted">So với lần đo trước (clip "${escapeHtml(lastTravel.clipName)}"): tổng quãng đường ${cmp.deltaM >= 0 ? '+' : ''}${cmp.deltaM.toFixed(3)} m${cmp.deltaPct === null ? '' : ` (${cmp.deltaPct >= 0 ? '+' : ''}${cmp.deltaPct.toFixed(1)}%)`}.</p>`;
      }
    }
    box.innerHTML = html;
    lastTravel = { clipName, totalDistanceM: report.totalDistanceM };
  }

  async function measureTravel() {
    if (!mixer || !currentAction || currentIndex < 0) { toast(mt('fbxMocapTravelNeedClip', 'Chưa có clip để đo — nhập file .fbx có clip rồi chọn 1 clip.')); return; }
    const clip = clips[currentIndex];
    const boneByName = new Map(bones.map((b) => [b.name, b.object]));
    const travelBones = resolveTravelBones(bones.map((b) => b.name));
    const wanted = TRAVEL_LIMBS.filter((l) => travelBones[l.id] && boneByName.get(travelBones[l.id]));
    if (!wanted.length) { renderTravel(null, clip.name); return; }
    const totalFrames = Math.max(1, frameCount(clip.duration, DISPLAY_FPS));
    const step = Math.max(1, Math.ceil(totalFrames / 600));
    const samples = { wristL: [], wristR: [], footL: [], footR: [] };
    const wasPlaying = playing;
    currentAction.paused = true;
    playing = false;
    updatePlayButton();
    $('progress-box').style.display = '';
    const CHUNK = 30;
    const chunks = Math.ceil(totalFrames / CHUNK);
    bar.start(chunks, mt('fbxMocapTravelRunning', 'Đo quãng di chuyển…'));
    const v = new THREE.Vector3();
    try {
      for (let f = 0; f < totalFrames; f += CHUNK) {
        if (bar.signal.aborted) {
          bar.cancel();
          toast(mt('fbxMocapTravelCancelled', 'Đã hủy đo quãng di chuyển.'));
          return;
        }
        const end = Math.min(totalFrames, f + CHUNK);
        for (let k = f; k < end; k += step) {
          const t = Math.min(frameToTime(k, DISPLAY_FPS), Math.max(clip.duration - 0.001, 0));
          currentAction.time = t;
          mixer.update(0);
          for (const limb of wanted) {
            const obj = boneByName.get(travelBones[limb.id]);
            obj.getWorldPosition(v);
            samples[limb.id].push({ t, pos: [v.x, v.y, v.z] });
          }
        }
        bar.setProgress(Math.ceil(end / CHUNK), chunks, `Lấy mẫu khung ${end}/${totalFrames}`);
        await new Promise((r) => setTimeout(r, 0));
      }
      bar.complete(`Đã đo xong clip "${displayClipName(clip.name)}"`);
      renderTravel(limbTravelReport(samples), displayClipName(clip.name));
    } catch (err) {
      bar.fail('Không đo được: ' + (err && err.message ? err.message : err));
    } finally {
      currentAction.time = 0;
      mixer.update(0);
      playing = wasPlaying;
      currentAction.paused = !wasPlaying;
      updatePlayButton();
      updateBoneTable();
    }
  }
  $('btn-measure-travel').addEventListener('click', measureTravel);

  // Vòng lặp vẽ của Viewer gọi hook này mỗi khung hình.
  viewer.onTick = (dt) => {
    if (playing && mixer && currentAction && !currentAction.paused) mixer.update(dt);
    if (currentAction) updateTimeUI();
    boneTimer += dt;
    if (boneTimer >= 0.25) { boneTimer = 0; updateBoneTable(); }
  };
}
