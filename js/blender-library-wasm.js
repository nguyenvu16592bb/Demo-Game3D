// js/blender-library-wasm.js — Blender web (blender-wasm) — pure logic.
// Trang gọi: tools/blender-library.html. Pure ES module: không chạm DOM /
// THREE / Node API lúc import, nên test Node import trực tiếp được.
//
// NGHIÊN CỨU ĐÃ XÁC MINH (2026-12-01, xem ~/workspace/blender-library-test/wasm/RESEARCH.md):
// - Dự án: HeyPuter/blender-wasm — https://github.com/HeyPuter/blender-wasm
//   (README chỉ có hướng dẫn build: make all / make blender-web / cd demo /
//   pnpm dev — KHÔNG công bố URL CDN hay loader/snippet nhúng nào).
// - Bản demo do Puter host (đã fetch mở được 2026-12-01):
//   https://developer.puter.com/labs/blender-web/
//   "Blender compiled to WebAssembly with a WebGPU backend."
// - Phiên bản giao diện: Blender 5.3 (theo trang Practical Web Tools đã
//   fetch: "The real Blender 5.3 interface, not a lookalike" — KHÔNG phải
//   5.1). Blender Foundation KHÔNG phát hành bản web này.
// - Tải lần đầu ~62 MB, chạy cần ~1 GB RAM; chỉ Chrome/Edge máy tính +
//   WebGPU; điện thoại KHÔNG chạy được.
// - COOP/COEP: bản wasm đa luồng CẦN SharedArrayBuffer, mà trình duyệt chỉ
//   cấp khi trang được phục vụ với COOP: same-origin + COEP: require-corp
//   (crossOriginIsolated === true). Workflow build của chính repo ghi:
//   demo là "static site that MUST be served cross-origin-isolated".
//   ĐÃ ĐO BẰNG curl 2026-12-01:
//   * GitHub Pages (nguyenvu16592bb.github.io/Demo-Game3D/...) KHÔNG gửi
//     COOP/COEP -> crossOriginIsolated === false -> bản wasm đa luồng
//     KHÔNG chạy được trong trang trên GitHub Pages.
//   * Bản demo Puter CÓ gửi cả hai header (COOP: same-origin,
//     COEP: require-corp) -> chạy được ở đó.
//   -> Trên GitHub Pages nút wasm trong trang PHẢI bị vô hiệu hóa kèm lý do
//     + link ra bản demo Puter. Không có bản wasm tự host nào được cấu hình
//     (BLENDER_WASM_INFO.assetUrl === null) vì repo không công bố URL
//     asset tải trực tiếp nào đã xác minh được.
// - Không EEVEE trên máy yếu (viewport WebGPU, render nặng chậm hơn bản
//   desktop nhiều); lưu file phải tải .blend về máy (đóng tab là mất nếu
//   chưa lưu); Import GLB/FBX qua menu File > Import trong Blender.

export const BLENDER_WASM_INFO = {
  version: '5.3',
  project: 'HeyPuter/blender-wasm',
  repoUrl: 'https://github.com/HeyPuter/blender-wasm',
  demoUrl: 'https://developer.puter.com/labs/blender-web/',
  demoHost: 'Puter Labs (developer.puter.com)',
  // Tải lần đầu ~62 MB, RAM ~1 GB (theo trang Practical Web Tools đã fetch).
  approxDownloadBytes: 62 * 1024 * 1024,
  approxMemoryBytes: 1024 * 1024 * 1024,
  requiresWebGPU: true,
  requiresCrossOriginIsolation: true,
  // Không có URL CDN/loader chính thức nào được công bố (README chỉ có
  // hướng dẫn tự build) — không đoán URL.
  hasOfficialCdnLoader: false,
  // Chưa có asset wasm tự host nào được cấu hình cho trang này.
  assetUrl: null,
};

export const BLENDER_WASM_LIMITS = [
  'Không có EEVEE đầy đủ trên máy yếu — viewport WebGPU, scene nặng render chậm hơn nhiều so với Blender desktop có GPU rời.',
  'Lưu file phải tải .blend về máy — đóng tab mà chưa lưu là mất việc.',
  'Import GLB/FBX qua menu File > Import trong Blender (không kéo-thả file vào trang này để mở Blender).',
  'Chỉ chạy trên Chrome/Edge máy tính có WebGPU — điện thoại và Safari không chạy được.',
  'Không cần cài Blender — bản wasm chạy trong trình duyệt; mọi thứ làm xong xuất GLB dùng được ngay trong trình duyệt.',
];

// ---------- helpers thuần ----------
export function clampPercent(p) {
  if (!Number.isFinite(p)) return null;
  return Math.min(100, Math.max(0, p));
}

export function formatBytes(n) {
  if (n == null || !Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB';
  return (n / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}

export function formatSpeed(bytesPerSec) {
  if (bytesPerSec == null || !Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '—';
  return formatBytes(bytesPerSec) + '/s';
}

// Giây -> chuỗi ngắn: 45 s, 1.5 phút, 2.0 giờ. null khi không đo được.
export function formatETA(seconds) {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return null;
  if (seconds < 60) return Math.round(seconds) + ' s';
  if (seconds < 3600) return (seconds / 60).toFixed(1) + ' phút';
  return (seconds / 3600).toFixed(1) + ' giờ';
}

export function formatElapsed(ms) {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '0 s';
  const s = Math.floor(ms / 1000);
  if (s < 60) return s + ' s';
  const m = Math.floor(s / 60);
  return m + ' phút ' + (s % 60) + ' s';
}

// ETA từ tốc độ đo thật; null khi chưa đo được tốc độ hoặc chưa biết tổng.
export function estimateETA(loaded, total, elapsedMs) {
  if (!total || !loaded || loaded <= 0 || !elapsedMs || elapsedMs <= 0) return null;
  if (loaded >= total) return 0;
  const speed = loaded / (elapsedMs / 1000); // bytes/s đo thật
  if (!Number.isFinite(speed) || speed <= 0) return null;
  return (total - loaded) / speed;
}

export function progressSnapshot(loaded, total, startedAt, nowMs) {
  const elapsedMs = Math.max(0, nowMs - startedAt);
  const percent = total ? clampPercent((loaded / total) * 100) : null;
  const speedBps = elapsedMs > 0 ? loaded / (elapsedMs / 1000) : null;
  return {
    loaded,
    total: total || null,
    percent,
    speedBps,
    etaSec: estimateETA(loaded, total, elapsedMs),
    elapsedMs,
    step: 'downloading',
  };
}

// ---------- kiểm tra môi trường ----------
export function hasSharedArrayBuffer(env = {}) {
  // 'in' chứ không phải !== undefined: test/bên gọi truyền explicit
  // undefined nghĩa là "không khả dụng" (vd. GitHub Pages), không được
  // rơi về global SharedArrayBuffer của Node.
  const sab = ('SharedArrayBuffer' in env)
    ? env.SharedArrayBuffer
    : (typeof SharedArrayBuffer !== 'undefined' ? SharedArrayBuffer : undefined);
  return typeof sab === 'function';
}

export function isCrossOriginIsolated(env = {}) {
  if (typeof env.crossOriginIsolated === 'boolean') return env.crossOriginIsolated;
  if (typeof self !== 'undefined' && typeof self.crossOriginIsolated === 'boolean') {
    return self.crossOriginIsolated;
  }
  return false;
}

// Trả về { crossOriginIsolated, sharedArrayBuffer, headersNeeded }.
export function checkIsolation(env = {}) {
  return {
    crossOriginIsolated: isCrossOriginIsolated(env),
    sharedArrayBuffer: hasSharedArrayBuffer(env),
    headersNeeded: ['Cross-Origin-Opener-Policy: same-origin', 'Cross-Origin-Embedder-Policy: require-corp'],
  };
}

// Kiểm tra WebGPU. `nav` mặc định là navigator của trình duyệt; test Node
// truyền mock { gpu: {...} }. Không throw — mọi lỗi trả về supported:false.
// opts.timeoutMs: giới hạn chờ requestAdapter (mặc định không giới hạn);
// hết giờ -> { supported:false, reason:'adapter-timeout' }. Trang luôn
// truyền timeout để 1 adapter treo không khóa trang (top-level await của
// module script chặn DOMContentLoaded).
export async function detectWebGPU(nav, opts = {}) {
  const n = nav !== undefined ? nav : (typeof navigator !== 'undefined' ? navigator : undefined);
  if (!n || !n.gpu || typeof n.gpu.requestAdapter !== 'function') {
    return { supported: false, adapter: null, reason: 'no-webgpu-api' };
  }
  let adapter = null;
  const timeoutMs = opts.timeoutMs;
  try {
    if (timeoutMs && timeoutMs > 0) {
      let timer = null;
      const timeout = new Promise((resolve) => {
        timer = setTimeout(() => resolve('__bl-timeout__'), timeoutMs);
      });
      const got = await Promise.race([n.gpu.requestAdapter(), timeout]);
      if (timer) clearTimeout(timer);
      if (got === '__bl-timeout__') {
        return { supported: false, adapter: null, reason: 'adapter-timeout' };
      }
      adapter = got;
    } else {
      adapter = await n.gpu.requestAdapter();
    }
  } catch (err) {
    return { supported: false, adapter: null, reason: 'adapter-error', message: String(err && err.message ? err.message : err) };
  }
  if (!adapter) {
    return { supported: false, adapter: null, reason: 'no-adapter' };
  }
  let info = null;
  try {
    if (typeof adapter.requestAdapterInfo === 'function') {
      info = await adapter.requestAdapterInfo();
    } else if (adapter.info) {
      info = adapter.info;
    }
  } catch (_err) { info = null; }
  return { supported: true, adapter: info || { vendor: 'unknown', architecture: 'unknown' }, reason: null };
}

// Cổng quyết định nút wasm: chỉ READY khi đủ cả 3 điều kiện.
// env = { webgpu: {supported}, isolation: checkIsolation(), assetUrl }.
// code: 'READY' | 'NO_WEBGPU' | 'NO_ISOLATION' | 'NO_ASSET'.
export function gateBlenderWasm(env = {}) {
  const webgpu = env.webgpu || { supported: false };
  if (!webgpu.supported) {
    return {
      allowed: false,
      code: 'NO_WEBGPU',
      reason: 'Máy này không chạy được Blender web (cần Chrome/Edge máy tính + WebGPU).',
    };
  }
  const iso = env.isolation || checkIsolation(env);
  if (!iso.crossOriginIsolated || !iso.sharedArrayBuffer) {
    return {
      allowed: false,
      code: 'NO_ISOLATION',
      reason: 'Trang này không được phục vụ với header COOP/COEP nên trình duyệt khóa SharedArrayBuffer — bản Blender wasm đa luồng không khởi động được ở đây (GitHub Pages không gửi được 2 header này). Dùng bản demo do Puter host.',
    };
  }
  const assetUrl = env.assetUrl !== undefined ? env.assetUrl : BLENDER_WASM_INFO.assetUrl;
  if (!assetUrl) {
    return {
      allowed: false,
      code: 'NO_ASSET',
      reason: 'Chưa có bản Blender wasm tự host nào được cấu hình (repo HeyPuter/blender-wasm không công bố URL CDN/loader) — dùng bản demo do Puter host.',
    };
  }
  return { allowed: true, code: 'READY', reason: null, assetUrl };
}

// ---------- tải wasm với tiến độ + Hủy thật ----------
// fetchImpl mặc định là fetch toàn cục; test Node truyền mock.
// onProgress(snapshot) sau mỗi chunk. signal (AbortSignal) hủy thật:
// reader.cancel() + không đọc tiếp chunk nào nữa.
// Trả về { bytes, ms }. Hủy -> throw Error name 'AbortError'.
// HTTP lỗi -> throw Error('HTTP {status} ...').
export async function loadBlenderWasm(url, opts = {}) {
  if (!url) throw new Error('loadBlenderWasm cần URL asset wasm.');
  const fetchImpl = opts.fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
  if (!fetchImpl) throw new Error('Trình duyệt này không có fetch — không tải được wasm.');
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
  const signal = opts.signal || null;
  const startedAt = (opts.now ? opts.now() : Date.now());
  const nowFn = opts.now || Date.now;

  if (signal && signal.aborted) {
    const err = new Error('Đã hủy tải Blender wasm.');
    err.name = 'AbortError';
    throw err;
  }
  const res = await fetchImpl(url, signal ? { signal } : undefined);
  if (!res || res.ok === false) {
    throw new Error('Không tải được Blender wasm (HTTP ' + (res ? res.status : 'unknown') + ').');
  }
  const totalHeader = res.headers && typeof res.headers.get === 'function'
    ? res.headers.get('content-length')
    : null;
  const total = totalHeader ? parseInt(totalHeader, 10) : (opts.totalBytes || null);
  const totalBytes = Number.isFinite(total) && total > 0 ? total : null;

  // Không có streaming body (mock / trình duyệt cũ): tải 1 lần rồi báo 100%.
  if (!res.body || typeof res.body.getReader !== 'function') {
    const buf = await res.arrayBuffer();
    const snap = progressSnapshot(buf.byteLength, totalBytes, startedAt, nowFn());
    snap.step = 'downloaded';
    if (onProgress) onProgress(snap);
    return { bytes: buf.byteLength, ms: nowFn() - startedAt };
  }

  const reader = res.body.getReader();
  let loaded = 0;
  try {
    for (;;) {
      if (signal && signal.aborted) {
        try { await reader.cancel(); } catch (_e) { /* bỏ qua */ }
        const err = new Error('Đã hủy tải Blender wasm.');
        err.name = 'AbortError';
        throw err;
      }
      const { done, value } = await reader.read();
      if (signal && signal.aborted) {
        try { await reader.cancel(); } catch (_e) { /* bỏ qua */ }
        const err = new Error('Đã hủy tải Blender wasm.');
        err.name = 'AbortError';
        throw err;
      }
      if (done) break;
      loaded += value ? value.byteLength : 0;
      if (onProgress) onProgress(progressSnapshot(loaded, totalBytes, startedAt, nowFn()));
    }
  } finally {
    try { reader.releaseLock(); } catch (_e) { /* bỏ qua */ }
  }
  const snap = progressSnapshot(loaded, totalBytes, startedAt, nowFn());
  snap.step = 'downloaded';
  if (onProgress) onProgress(snap);
  return { bytes: loaded, ms: nowFn() - startedAt };
}
