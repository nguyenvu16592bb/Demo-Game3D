// test-blender-library-wasm.js — Test module wasm Blender web
// (js/blender-library-wasm.js): detect WebGPU (mock), cổng COOP/COEP,
// tiến độ + Hủy thật, format helpers. Không chạm DOM / THREE / mạng thật:
// fetch được mock hoàn toàn.
// Run: node test/test-blender-library-wasm.js — writes test/test-blender-library-wasm.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BLENDER_WASM_INFO, BLENDER_WASM_LIMITS,
  clampPercent, formatBytes, formatSpeed, formatETA, formatElapsed, estimateETA,
  progressSnapshot, hasSharedArrayBuffer, isCrossOriginIsolated, checkIsolation,
  detectWebGPU, gateBlenderWasm, loadBlenderWasm,
} from '../js/blender-library-wasm.js';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-blender-library-wasm.json');

let pass = 0, fail = 0;
const results = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  results[name] = cond ? 'PASS' : `FAIL — ${detail}`;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// ---------- 1. Thông tin đã xác minh ----------
check('INFO version là 5.3 (không phải 5.1)', BLENDER_WASM_INFO.version === '5.3');
check('INFO repoUrl là URL đã fetch được', BLENDER_WASM_INFO.repoUrl === 'https://github.com/HeyPuter/blender-wasm');
check('INFO demoUrl là URL đã fetch mở được', BLENDER_WASM_INFO.demoUrl === 'https://developer.puter.com/labs/blender-web/');
check('INFO tải lần đầu ~62 MB', BLENDER_WASM_INFO.approxDownloadBytes === 62 * 1024 * 1024);
check('INFO RAM ~1 GB', BLENDER_WASM_INFO.approxMemoryBytes === 1024 * 1024 * 1024);
check('INFO cần WebGPU + cross-origin isolation', BLENDER_WASM_INFO.requiresWebGPU === true && BLENDER_WASM_INFO.requiresCrossOriginIsolation === true);
check('INFO không có CDN/loader chính thức (không đoán URL)', BLENDER_WASM_INFO.hasOfficialCdnLoader === false);
check('INFO chưa cấu hình asset wasm tự host', BLENDER_WASM_INFO.assetUrl === null);
check('LIMITS ghi đủ 5 giới hạn (EEVEE yếu, lưu file, import, trình duyệt, không cần cài)',
  BLENDER_WASM_LIMITS.length === 5
  && BLENDER_WASM_LIMITS.some((s) => /EEVEE/.test(s))
  && BLENDER_WASM_LIMITS.some((s) => /tải \.blend về máy/.test(s))
  && BLENDER_WASM_LIMITS.some((s) => /File > Import/.test(s))
  && BLENDER_WASM_LIMITS.some((s) => /Không cần cài Blender/.test(s)));

// ---------- 2. Format helpers ----------
check('formatBytes 0 B', formatBytes(0) === '0 B');
check('formatBytes 62 MB', formatBytes(62 * 1024 * 1024) === '62.0 MB');
check('formatBytes 1 GB', formatBytes(1024 * 1024 * 1024) === '1.00 GB');
check('formatBytes null -> —', formatBytes(null) === '—');
check('formatSpeed 0 -> —', formatSpeed(0) === '—');
check('formatSpeed 2.5 MB/s', formatSpeed(2.5 * 1024 * 1024) === '2.5 MB/s');
check('formatETA 45 s', formatETA(45) === '45 s');
check('formatETA 90 s -> phút', formatETA(90) === '1.5 phút');
check('formatETA null -> null (không bịa)', formatETA(null) === null);
check('formatElapsed 65 s', formatElapsed(65000) === '1 phút 5 s');
check('clampPercent 150 -> 100', clampPercent(150) === 100);
check('clampPercent NaN -> null', clampPercent(NaN) === null);
check('estimateETA 50% trong 10 s -> 10 s', approx(estimateETA(50, 100, 10000), 10));
check('estimateETA chưa có tốc độ -> null', estimateETA(0, 100, 10000) === null);
check('estimateETA không biết tổng -> null', estimateETA(50, null, 10000) === null);
check('estimateETA tải xong -> 0', estimateETA(100, 100, 10000) === 0);
{
  const s = progressSnapshot(50, 100, 0, 10000);
  check('progressSnapshot 50% + ETA 10 s', s.percent === 50 && approx(s.etaSec, 10) && approx(s.speedBps, 5));
  const s2 = progressSnapshot(30, null, 0, 5000);
  check('progressSnapshot không biết tổng -> percent null (không bịa %)', s2.percent === null && s2.total === null);
}

// ---------- 3. detectWebGPU (mock navigator) ----------
{
  const r1 = await detectWebGPU(undefined);
  check('detectWebGPU không có navigator -> false/no-webgpu-api', r1.supported === false && r1.reason === 'no-webgpu-api');
  const r2 = await detectWebGPU({});
  check('detectWebGPU không có gpu -> false', r2.supported === false && r2.reason === 'no-webgpu-api');
  const r3 = await detectWebGPU({ gpu: { requestAdapter: async () => null } });
  check('detectWebGPU adapter null -> false/no-adapter', r3.supported === false && r3.reason === 'no-adapter');
  const r4 = await detectWebGPU({ gpu: { requestAdapter: async () => { throw new Error('denied'); } } });
  check('detectWebGPU requestAdapter throw -> false/adapter-error (không throw ra ngoài)', r4.supported === false && r4.reason === 'adapter-error');
  const r5 = await detectWebGPU({ gpu: { requestAdapter: async () => ({ requestAdapterInfo: async () => ({ vendor: 'swiftshader', architecture: 'cpu' }) }) } });
  check('detectWebGPU adapter OK -> true + info', r5.supported === true && r5.adapter.vendor === 'swiftshader');
  const r6 = await detectWebGPU({ gpu: { requestAdapter: () => new Promise(() => {}) } }, { timeoutMs: 50 });
  check('detectWebGPU requestAdapter treo -> false/adapter-timeout sau 50 ms', r6.supported === false && r6.reason === 'adapter-timeout');
}

// ---------- 4. COOP/COEP gate ----------
// GitHub Pages: crossOriginIsolated=false, SharedArrayBuffer undefined.
check('checkIsolation GitHub Pages: isolated=false, SAB=false',
  (() => { const c = checkIsolation({ crossOriginIsolated: false, SharedArrayBuffer: undefined }); return c.crossOriginIsolated === false && c.sharedArrayBuffer === false; })());
check('checkIsolation Puter demo: isolated=true, SAB có',
  (() => { const c = checkIsolation({ crossOriginIsolated: true, SharedArrayBuffer: function () {} }); return c.crossOriginIsolated === true && c.sharedArrayBuffer === true; })());
check('hasSharedArrayBuffer env thiếu -> false', hasSharedArrayBuffer({ SharedArrayBuffer: undefined }) === false);
check('isCrossOriginIsolated env false -> false', isCrossOriginIsolated({ crossOriginIsolated: false }) === false);
{
  const noGpu = gateBlenderWasm({ webgpu: { supported: false }, isolation: { crossOriginIsolated: true, sharedArrayBuffer: true }, assetUrl: 'https://x/blender.wasm' });
  check('gate NO_WEBGPU khi không có WebGPU', noGpu.allowed === false && noGpu.code === 'NO_WEBGPU');
  const noIso = gateBlenderWasm({ webgpu: { supported: true }, isolation: { crossOriginIsolated: false, sharedArrayBuffer: false } });
  check('gate NO_ISOLATION trên GitHub Pages (không COOP/COEP)', noIso.allowed === false && noIso.code === 'NO_ISOLATION' && /GitHub Pages/.test(noIso.reason));
  const noAsset = gateBlenderWasm({ webgpu: { supported: true }, isolation: { crossOriginIsolated: true, sharedArrayBuffer: true }, assetUrl: null });
  check('gate NO_ASSET khi đã isolated nhưng chưa có asset', noAsset.allowed === false && noAsset.code === 'NO_ASSET');
  const ready = gateBlenderWasm({ webgpu: { supported: true }, isolation: { crossOriginIsolated: true, sharedArrayBuffer: true }, assetUrl: 'https://x/blender.wasm' });
  check('gate READY khi đủ cả 3 điều kiện', ready.allowed === true && ready.code === 'READY' && ready.assetUrl === 'https://x/blender.wasm');
  const defaultAsset = gateBlenderWasm({ webgpu: { supported: true }, isolation: { crossOriginIsolated: true, sharedArrayBuffer: true } });
  check('gate mặc định dùng assetUrl null của INFO -> NO_ASSET', defaultAsset.allowed === false && defaultAsset.code === 'NO_ASSET');
}

// ---------- 5. loadBlenderWasm với fetch mock ----------
// Mock reader: trả chunk theo lịch, tôn trọng AbortSignal qua signal.aborted.
function mockFetch(chunks, { total = null, ok = true, status = 200, delayMs = 0 } = {}) {
  return async (url, init = {}) => {
    const signal = init.signal;
    let i = 0;
    return {
      ok, status,
      headers: { get: (n) => (n.toLowerCase() === 'content-length' && total != null ? String(total) : null) },
      body: {
        getReader() {
          return {
            async read() {
              if (signal && signal.aborted) {
                const e = new Error('aborted'); e.name = 'AbortError'; throw e;
              }
              if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
              if (signal && signal.aborted) {
                const e = new Error('aborted'); e.name = 'AbortError'; throw e;
              }
              if (i >= chunks.length) return { done: true, value: undefined };
              return { done: false, value: chunks[i++] };
            },
            async cancel() { i = chunks.length; },
            releaseLock() {},
          };
        },
      },
    };
  };
}
{
  const chunks = [new Uint8Array(30), new Uint8Array(30), new Uint8Array(40)];
  const seen = [];
  let nowMs = 0;
  const res = await loadBlenderWasm('https://example.test/blender.wasm', {
    fetchImpl: mockFetch(chunks, { total: 100 }),
    onProgress: (s) => seen.push({ ...s }),
    now: () => nowMs += 1000,
  });
  check('load mock: đủ 100 bytes', res.bytes === 100);
  check('load mock: progress tăng đơn điệu tới 100%', seen.length >= 3 && seen[seen.length - 1].percent === 100 && seen.every((s, i) => i === 0 || s.loaded >= seen[i - 1].loaded));
  check('load mock: snapshot cuối step=downloaded', seen[seen.length - 1].step === 'downloaded');
}
{
  // Hủy thật: abort sau chunk đầu — không đọc tiếp chunk sau.
  const chunks = [new Uint8Array(10), new Uint8Array(10), new Uint8Array(10)];
  const seen = [];
  const ac = new AbortController();
  const fetchImpl = mockFetch(chunks, { total: 30, delayMs: 5 });
  const p = loadBlenderWasm('https://example.test/blender.wasm', {
    fetchImpl,
    signal: ac.signal,
    onProgress: (s) => { seen.push(s.loaded); if (s.loaded >= 10) ac.abort(); },
  });
  let errName = null;
  try { await p; } catch (e) { errName = e.name; }
  check('load Hủy: throw AbortError', errName === 'AbortError', `got ${errName}`);
  check('load Hủy: dừng sau chunk đầu, không tải tiếp', seen.length === 1 && seen[0] === 10, `seen=${JSON.stringify(seen)}`);
}
{
  // HTTP lỗi -> throw rõ ràng, không trả về rỗng.
  let threw = false;
  try {
    await loadBlenderWasm('https://example.test/missing.wasm', { fetchImpl: mockFetch([], { ok: false, status: 404 }) });
  } catch (e) { threw = /404/.test(e.message); }
  check('load HTTP 404 -> throw có mã 404', threw);
}
{
  // Không có content-length: total null, percent null — không bịa %.
  const seen = [];
  await loadBlenderWasm('https://example.test/blender.wasm', {
    fetchImpl: mockFetch([new Uint8Array(7)], { total: null }),
    onProgress: (s) => seen.push(s),
  });
  check('load không biết tổng: percent null', seen.length > 0 && seen[0].percent === null && seen[0].loaded === 7);
}
{
  // Không có URL -> throw; signal đã abort sẵn -> AbortError ngay.
  let threw = false;
  try { await loadBlenderWasm(null, {}); } catch (e) { threw = /cần URL/.test(e.message); }
  check('load URL rỗng -> throw', threw);
  const ac = new AbortController(); ac.abort();
  let errName = null;
  try { await loadBlenderWasm('https://example.test/x', { fetchImpl: mockFetch([]), signal: ac.signal }); } catch (e) { errName = e.name; }
  check('load signal abort sẵn -> AbortError ngay, không fetch', errName === 'AbortError');
}

// ---------- ghi kết quả ----------
const summary = { tool: 'test-blender-library-wasm', pass, fail, total: pass + fail, results };
fs.writeFileSync(OUT, JSON.stringify(summary, null, 2) + '\n');
console.log(`\n${pass} PASS / ${fail} FAIL — ${OUT}`);
if (fail) process.exit(1);
